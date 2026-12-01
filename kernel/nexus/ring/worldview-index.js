import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import {projectVectors} from '../../memory/vector/projection.js';
import { cosineSimilarity } from '../../memory/vector/embed.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const usable = v => Array.isArray(v) && v.length > 0 && v.every(Number.isFinite) && v.some(n => n !== 0);

// A projection of committed judgments. Evidence and authority stay in the ring ledger.
export function openWorldviewIndex(file, { route, embed }) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS rules (id TEXT PRIMARY KEY, relation TEXT NOT NULL, conditions TEXT NOT NULL, exceptions TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS evidence (rule TEXT NOT NULL, basis TEXT NOT NULL, PRIMARY KEY(rule,basis));
    CREATE TABLE IF NOT EXISTS vectors (rule TEXT NOT NULL, space TEXT NOT NULL, values_json TEXT NOT NULL, PRIMARY KEY(rule,space));`);
  let closed = false;
  const saveRule = db.prepare('INSERT OR IGNORE INTO rules VALUES (?,?,?,?)');
  const link = db.prepare('INSERT OR IGNORE INTO evidence VALUES (?,?)');
  const rows = db.prepare(`SELECT r.*,e.basis,v.values_json FROM rules r JOIN evidence e ON r.id=e.rule
    LEFT JOIN vectors v ON r.id=v.rule AND v.space=? ORDER BY r.id,e.basis`);
  const saveVector = db.prepare('INSERT OR REPLACE INTO vectors VALUES (?,?,?)');
  const missingForBasis = db.prepare(`SELECT r.* FROM rules r JOIN evidence e ON e.rule=r.id
    WHERE e.basis=? AND NOT EXISTS (SELECT 1 FROM vectors v WHERE v.rule=r.id AND v.space=?)`);
  const ruleText = row => `${row.relation}\n${row.conditions}\n${row.exceptions}`;
  async function indexBasis(basis, {permit,signal}) {
    const space = route();
    const current = () => !closed && !signal?.aborted && space && route() === space && permit();
    if (!current()) return;
    const missing = missingForBasis.all(basis,space);
    if (!missing.length) return;
    const result = await embed(missing.map(ruleText),{modelSpace:space,signal,beforeSend:current});
    if (!current() || !result?.ok || result.vectors?.length !== missing.length || !result.vectors.every(usable)) return;
    db.exec('BEGIN');
    try {
      missing.forEach((row,i) => saveVector.run(row.id,space,JSON.stringify(result.vectors[i])));
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const missingPage = db.prepare(`SELECT r.* FROM rules r WHERE r.id>? AND NOT EXISTS
    (SELECT 1 FROM vectors v WHERE v.rule=r.id AND v.space=?) ORDER BY r.id LIMIT 32`);
  const ruleBases = db.prepare('SELECT basis FROM evidence WHERE rule=?');
  async function rebuildMissing({eligible,signal,modelSpace}) {
    const space = route(modelSpace);
    const current = () => !closed && !signal?.aborted && space && route(modelSpace) === space;
    let after = '';
    while (current()) {
      const page = missingPage.all(after,space);
      if (!page.length) return;
      after = page.at(-1).id;
      const candidates = page.map(rule => ({rule,bases:ruleBases.all(rule.id).map(row => row.basis)}));
      const allowed = eligible(new Set(candidates.flatMap(item => item.bases)));
      const selected = candidates.filter(item => item.bases.some(basis => allowed.has(basis)));
      if (selected.length) {
        const bases = new Set(selected.flatMap(item => item.bases));
        const beforeSend = () => {
          if (!current()) return false;
          const latest = eligible(bases);
          return selected.every(item => item.bases.some(basis => latest.has(basis)));
        };
        if (!beforeSend()) return;
        const result = await embed(selected.map(item => ruleText(item.rule)),{modelSpace:space,signal,beforeSend,explicit:Boolean(modelSpace)});
        if (!beforeSend()) return;
        if (!result?.ok || result.vectors?.length !== selected.length || !result.vectors.every(usable)) {
          if (modelSpace) throw Error('世界观模型编码失败，请检查模型后重试');
          return;
        }
        db.exec('BEGIN');
        try {
          selected.forEach(({rule},i) => saveVector.run(rule.id,space,JSON.stringify(result.vectors[i])));
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      }
      await new Promise(resolve => setImmediate(resolve));
    }
  }
  function record(thought) {
    if (closed || !thought?.basis || thought.state?.世界观处置 !== '采信') return;
    db.exec('BEGIN');
    try {
      for (const row of thought.state.可复用规律 ?? []) {
        const {关系,适用条件,已知反例} = row;
        const id = digest(JSON.stringify([关系,适用条件,已知反例]));
        saveRule.run(id,关系,适用条件,已知反例);
        link.run(id,thought.basis);
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  // Sources are checked for each embedding request and again before returning any hit.
  async function recall({text, currentBases, permit, signal, max = 4}) {
    const space = route();
    const current = () => !closed && !signal?.aborted && space && route() === space;
    if (!text?.trim() || !current() || !permit([])) return [];
    const candidates = new Map();
    for (const row of rows.all(space)) {
      if (!currentBases.has(row.basis) || !permit([row.basis])) continue;
      const item = candidates.get(row.id) ?? {...row, bases:[]};
      item.bases.push(row.basis);
      candidates.set(row.id,item);
    }
    if (!candidates.size) return [];
    const missing = [...candidates.values()].filter(row => !row.values_json).slice(0,32);
    const texts = missing.map(ruleText);
    const sources = missing.flatMap(row => row.bases);
    if (!current() || !permit(sources)) return [];
    const beforeSend = () => current() && permit([]) && permit(sources);
    const result = await embed([text,...texts], {modelSpace:space,signal,beforeSend});
    if (!current() || !permit(sources) || !result?.ok || result.vectors?.length !== missing.length+1) return [];
    const [query,...vectors] = result.vectors;
    if (!usable(query) || !vectors.every(v => usable(v) && v.length === query.length)) return [];
    missing.forEach((row,i) => { row.values_json = JSON.stringify(vectors[i]); saveVector.run(row.id,space,row.values_json); });
    return [...candidates.values()].filter(row => row.values_json && permit(row.bases)).map(row => ({
      id:row.id,关系:row.relation,适用条件:row.conditions,已知反例:row.exceptions,bases:row.bases,
      similarity:cosineSimilarity(query,JSON.parse(row.values_json)),
    })).filter(row => row.similarity > 0).sort((a,b) => b.similarity-a.similarity).slice(0,max);
  }
  const indexed = db.prepare(`SELECT r.id,r.relation,r.conditions,r.exceptions,e.basis FROM rules r
    JOIN vectors v ON v.rule=r.id AND v.space=? JOIN evidence e ON e.rule=r.id ORDER BY r.id,e.basis`);
  function listIndexed(eligible) {
    const space = !closed && route();
    if (!space) return {state:'unavailable',items:[]};
    const items = new Map();
    for (const row of indexed.iterate(space)) {
      if (!eligible.has(row.basis)) continue;
      if (!items.has(row.id)) items.set(row.id,{关系:row.relation,适用条件:row.conditions,已知反例:row.exceptions,依据:[]});
      items.get(row.id).依据.push(row.basis);
    }
    return {state:'known',items:[...items.values()]};
  }
  const ruleRows = db.prepare('SELECT r.*,e.basis FROM rules r JOIN evidence e ON e.rule=r.id ORDER BY r.rowid DESC');
  const keys = db.prepare('SELECT rule,space FROM vectors');
  function visibleRules(eligible) {
    const allowed=eligible(), visible=new Map();
    for (const r of ruleRows.iterate()) if (allowed.has(r.basis) && !visible.has(r.id)) {
      visible.set(r.id,{id:r.id,关系:r.relation,适用条件:r.conditions,已知反例:r.exceptions});
    }
    return visible;
  }
  function library({eligible,modelSpace,query='',page=0}) {
    const visible=visibleRules(eligible), counts=new Map(), indexed=new Set();
    for (const {rule,space} of keys.iterate()) if (visible.has(rule)) {
      counts.set(space,(counts.get(space)||0)+1);
      if (space===modelSpace) indexed.add(rule);
    }
    const items=[...visible.values()].filter(row=> (!modelSpace || indexed.has(row.id)) &&
      [row.关系,row.适用条件,row.已知反例].some(text=>text.toLowerCase().includes(query.toLowerCase())));
    return {total:visible.size,counts:Object.fromEntries(counts),matched:items.length,items:items.slice(page*30,page*30+30)};
  }
  async function projection({eligible,modelSpace,signal}) {
    const visible=visibleRules(eligible), items=[], vectors=[];
    const scan=db.prepare('SELECT rule,values_json FROM vectors WHERE space=? ORDER BY rule');
    let dim;
    for (const r of scan.iterate(modelSpace)) if (visible.has(r.rule)) {
      const v=JSON.parse(r.values_json);
      if (!usable(v) || (dim && dim!==v.length)) throw Error('模型空间向量维度不一致');
      dim=v.length; items.push(visible.get(r.rule)); vectors.push(v);
    }
    if (!items.length) return {modelSpace,points:[],total:0,returned:0};
    const cloud=await projectVectors({vectors:Float32Array.from(vectors.flat()),dim,limit:300,signal});
    // Even changes to points not sampled can affect which rows are returned.
    const latest=visibleRules(eligible);
    if (items.some(r=>!latest.has(r.id))) throw Error('规律可见范围已变化，请刷新');
    return {...cloud,modelSpace,points:cloud.points.map(({row,...coords})=>({...coords,...items[row],text:items[row].关系}))};
  }
  return {record,indexBasis,rebuildMissing,recall,listIndexed,library,projection,close() { if (!closed) { closed=true; db.close(); } }};
}
