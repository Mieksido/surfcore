import {createHash, randomUUID} from 'node:crypto';
import {closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const digest = text => createHash('sha256').update(text).digest('hex');
export const validIdentity = name => typeof name === 'string' && name.length > 0 && name.length <= 256 && name.trim() === name && !/[\x00-\x1f\x7f]/u.test(name);
export const validCard = text => typeof text === 'string' && !!text.trim() && text.length <= 48000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text);
const invalidStore = () => Object.assign(Error('无法校验已存的人格卡。'), {code:'nexus.card.unreadable'});

function readRow(file, legacyKey) {
  let raw;
  try { raw = readFileSync(file,'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw invalidStore(); }
  let row;
  try { row = JSON.parse(raw); } catch { throw invalidStore(); }
  if (!validCard(row?.text) || !Number.isSafeInteger(row.at) || row.digest !== digest(row.text)) throw invalidStore();
  if (legacyKey) {
    if (row.version !== 1 || !validIdentity(row.identity) || digest(row.identity) !== legacyKey) throw invalidStore();
    return {...row,label:row.identity};
  }
  if (row.version !== 2 || !validIdentity(row.label)) throw invalidStore();
  return row;
}

export function openPersonaCards(personasDir) {
  const slot = join(personasDir,'current-card.json');
  const legacy = key => readRow(join(personasDir,key,'persona-card.json'),key);
  function latestLegacy() {
    let entries;
    try { entries = readdirSync(personasDir,{withFileTypes:true}); }
    catch (error) { if (error.code === 'ENOENT') return null; throw invalidStore(); }
    let latest = null, damaged = false;
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
      try {
        const row = legacy(entry.name);
        if (row && (!latest || row.at > latest.at || (row.at === latest.at && row.label > latest.label))) latest = row;
      } catch { damaged = true; }
    }
    if (!latest && damaged) throw invalidStore();
    return latest;
  }
  function read(options) {
    const saved = readRow(slot);
    if (saved) return saved;
    if (!options) return latestLegacy();
    if (!validIdentity(options.identity)) return null;
    const existing = legacy(digest(options.identity));
    if (existing) return existing;
    const text = options.profile?.card;
    return validCard(text) ? {label:options.identity,text,digest:digest(text),fromGrant:true} : null;
  }
  function save(label,text) {
    if (!validIdentity(label) || !validCard(text)) throw Error('invalid persona card');
    const row = {version:2,label,text,digest:digest(text),at:Date.now()};
    mkdirSync(personasDir,{recursive:true});
    const temp = join(personasDir,randomUUID()+'.pending');
    const fd = openSync(temp,'wx',0o600);
    try {
      try { writeFileSync(fd,JSON.stringify(row)); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temp,slot);
      return row;
    } finally { rmSync(temp,{force:true}); }
  }
  function bind(options) {
    if (!validIdentity(options?.identity)) return options;
    const card = read(options);
    if (!card || card.fromGrant) return options;
    // A card changes prompt text only. The owner supplies identity, memory scope and permissions.
    return {...options,personaCardInjected:true,profile:{...options.profile,card:card.text}};
  }
  return {read,save,bind,hasCore:options=>!!read(options)};
}
