import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {cosineSimilarity} from './vector/embed.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sourceStamp=r=>hash([r.text,r.from,r.to,r.tags,r.media,r.source]);
const keyPrefix='derived/v1/';
export function openPersonaProjections(dir,{origin,spaceFor,embed}) {
  const stores=new Map();
  for(const lane of ['memory']) {
    const db=new DatabaseSync(join(dir,lane+'.sqlite'));
    db.exec(`PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, origin TEXT,basis TEXT,body TEXT,proof TEXT,active INTEGER);
      CREATE TABLE IF NOT EXISTS embeddings(id TEXT,space TEXT,vec TEXT,PRIMARY KEY(id,space));`);
    stores.set(lane,db);
  }
  let closed=false;
  function record(thought,proof) {
    if(!thought?.state || !thought.basis) return;
    const state=thought.state;
    if(!proof?.length) return;
    const write=(lane,body)=>{
      const id=keyPrefix+lane+'/'+hash([origin,thought.basis,body,proof]);
      stores.get(lane).prepare('INSERT OR IGNORE INTO items VALUES(?,?,?,?,?,1)').run(id,origin,thought.basis,JSON.stringify(body),JSON.stringify(proof));
    };
    if(thought.recognition) write('memory',{关键事实:thought.recognition.facts,标签:thought.recognition.tags,当时的分析:state.现状,当时的认识:state.世界观});
  }
  function evidence(id) {
    if(closed || typeof id!=='string' || !id.startsWith(keyPrefix)) return null;
    const db=stores.get(id.split('/')[2]);const row=db?.prepare('SELECT proof FROM items WHERE id=? AND active=1').get(id);
    return row ? JSON.parse(row.proof) : null;
  }
  // Rank the current persona's own archive on this machine before selecting material for a model.
  function localRows(lane,tags,space) {
    const rows=stores.get(lane).prepare('SELECT i.*,e.vec FROM items i LEFT JOIN embeddings e ON i.id=e.id AND e.space=? WHERE i.active=1 ORDER BY i.rowid DESC').all(space || '');
    const topic=new Set(tags || []);
    return rows.map(row=>({...row,score:(JSON.parse(row.body).标签 || []).filter(tag=>topic.has(tag)).length}));
  }
  function results(rows,max) {
    return rows.filter(row=>row.score>0).sort((a,b)=>b.score-a.score).slice(0,max).map(row=>({id:row.id,body:JSON.parse(row.body)}));
  }
  function recallLocal(lane,{tags,max=4}) {
    return results(localRows(lane,tags),max);
  }
  async function recall(lane,{text,tags,signal,permit,queryAllowed,max=4}) {
    const db=stores.get(lane),space=spaceFor(lane);
    const current=()=>!closed && !signal.aborted && spaceFor(lane)===space && queryAllowed();
    if(!text || !current()) return [];
    const ordered=localRows(lane,tags,space).filter(row=>permit(row.id));
    if(!ordered.length)return [];
    if(space) {
      const missing=ordered.filter(r=>!r.vec).slice(0,32);
      const beforeSend=()=>current() && missing.every(r=>permit(r.id));
      const result=beforeSend() && await embed([text,...missing.map(r=>r.body)],{lane,modelSpace:space,beforeSend,signal});
      if(!current())return [];
      if(result?.ok && result.vectors?.length===missing.length+1 && beforeSend()) {
        const [q,...vs]=result.vectors;
        for(const [i,r] of missing.entries()) {if(!Array.isArray(vs[i]) || !vs[i].length || !vs[i].every(Number.isFinite)) continue;r.vec=JSON.stringify(vs[i]);db.prepare('INSERT OR REPLACE INTO embeddings VALUES(?,?,?)').run(r.id,space,r.vec);}
        for(const r of ordered) if(r.vec) r.score+=Math.max(0,cosineSimilarity(q,JSON.parse(r.vec)));
      }
    }
    return results(ordered.filter(row=>permit(row.id)),max);
  }
  return {record,evidence,recall,recallLocal,close(){closed=true;for(const db of stores.values())db.close();}};
}
