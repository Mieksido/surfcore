import {addAbortListener} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const practiceRole = 'practice';
const fingerprint = text => createHash('sha256').update(text).digest('hex');

// The handoff remembers fingerprints. Text comes exclusively from the newly
// authorized prompt, including its approved goal, evidence and node outputs.
function responsePrints(text) {
  if (text.length > 20000) return [];
  try {
    return [...new Set(Object.values(JSON.parse(text)).filter(value =>
      typeof value === 'string' && value.length >= 4 && value.length <= 400).map(fingerprint))].slice(0,12);
  } catch { return []; }
}
function handoff(data, prints) {
  const values = new Set();
  const visit = item => {
    if (typeof item === 'string' && item.length >= 4 && item.length <= 400 && prints.has(fingerprint(item))) values.add(item);
    else if (item && typeof item === 'object') Object.values(item).forEach(visit);
  };
  if (prints.size) visit(data);
  return [...values];
}
// The host opens one database per persona, viewer kind and scope. Durable cursors
// survive restart. The current request supplies the freshly authorized node data.
export function openRoleSessions(path, {maxTurns = 32, maxBytes = 512 * 1024} = {}) {
  if (![maxTurns, maxBytes].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('invalid session rotation limits');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS lanes (
    role TEXT PRIMARY KEY, session TEXT NOT NULL, generation INTEGER NOT NULL, turn INTEGER NOT NULL,
    bytes INTEGER NOT NULL, lastAccepted TEXT, lastNode TEXT, prints TEXT)`);
  if (!db.prepare('PRAGMA table_info(lanes)').all().some(row => row.name === 'prints')) db.exec('ALTER TABLE lanes ADD COLUMN prints TEXT');
  const read = db.prepare('SELECT * FROM lanes WHERE role=?');
  const put = db.prepare(`INSERT INTO lanes(role,session,generation,turn,bytes) VALUES(?,?,?,?,?)
    ON CONFLICT(role) DO UPDATE SET session=excluded.session,generation=excluded.generation,turn=excluded.turn,bytes=excluded.bytes`);
  const accepted = db.prepare('UPDATE lanes SET lastAccepted=?,lastNode=?,prints=?,bytes=bytes+? WHERE role=? AND session=? AND turn=?');
  const tails = new Map();
  async function run(role, signal, work) {
    if (role !== practiceRole) throw Error('unknown model conversation role');
    signal?.throwIfAborted();
    const prior = tails.get(role) ?? Promise.resolve();
    const operation = prior.then(() => {
      signal?.throwIfAborted();
      return work();
    });
    const tail = operation.catch(() => {});
    tails.set(role,tail);
    void tail.then(() => { if (tails.get(role) === tail) tails.delete(role); });
    if (!signal) return operation;
    const cancel = Promise.withResolvers();
    const listener = addAbortListener(signal, () => cancel.reject(signal.reason));
    try { return await Promise.race([operation,cancel.promise]); }
    finally { listener[Symbol.dispose](); }
  }
  const cursor = db.prepare('SELECT generation,turn,lastNode FROM lanes WHERE role=?');
  function describe() {
    const saved = cursor.get(practiceRole);
    return [{role:practiceRole,...saved,state:tails.has(practiceRole) ? 'busy' : saved ? 'idle' : 'unused'}];
  }
  function begin({role, node, requestId, messages, schema}) {
    if (role !== practiceRole) throw Error('unknown model conversation role');
    db.exec('BEGIN IMMEDIATE');
    let previous, session, generation, turn, current;
    try {
      previous = read.get(role);
      const data = JSON.parse(messages[1].content);
      const retained = handoff(data,new Set(JSON.parse(previous?.prints ?? '[]')));
      function prepare(fresh) {
        generation = fresh ? (previous?.generation ?? 0) + 1 : previous.generation;
        turn = fresh ? 1 : previous.turn + 1;
        const continuation = {角色:role,轮次:generation,本轮序号:turn,上一已接收节点:previous?.lastNode ?? null,已获准续用的上一步内容:retained};
        current = messages.map((msg,i) => i === 1 ? {...msg,content:JSON.stringify({...data,会话续接:continuation})} : msg);
        return Buffer.byteLength(JSON.stringify([current,schema]));
      }
      let fresh = !previous || previous.turn >= maxTurns;
      let bytes = prepare(fresh);
      if (!fresh && previous.bytes + bytes > maxBytes) {
        fresh = true;
        bytes = prepare(true);
      }
      session = fresh ? randomUUID() : previous.session;
      put.run(role,session,generation,turn,bytes + (fresh ? 0 : previous.bytes));
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    const trace = {role,node,session,generation,turn,previousAccepted:previous?.lastAccepted ?? null};
    return {trace,messages:current,accept(text) {
      if (accepted.run(requestId,node,JSON.stringify(responsePrints(text)),Buffer.byteLength(text),role,session,turn).changes !== 1) throw Error('stale conversation turn');
    }};
  }
  return {run,begin,describe,close:() => db.close()};
}
