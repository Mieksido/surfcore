import {cosineSimilarity} from '../../memory/vector/embed.js';
import {inventoryCovers} from './inventory.mjs';
import {nodeRecords} from './node-records.mjs';

// The journal owns decisions. These rows are the searchable projection in the normal memory store.
export function createNodeIndex({kernel, context, scopeAccess, current, route, embed, mayEncodeInventory, onIssue}) {
  const {memory} = kernel;
  const stop = new AbortController();
  let pendingSnapshot, queued = false, processing;
  const alive = () => !stop.signal.aborted && current();
  const sameRoom = row => row.nodeMemory?.origin === context.origin && row.nodeMemory.persona === context.persona;
  const access = () => {
    const permitted = alive() && scopeAccess();
    return row => Boolean(permitted && sameRoom(row) && (row.nodeMemory.inventoryKind || permitted(row.nodeMemory)));
  };
  const detach = memory.nodeStore.attach(access);
  const save = () => {
    if (kernel.degraded) return false;
    const saved = kernel.save();
    return Boolean(saved && saved.ok !== false && !kernel.degraded);
  };
  function sync() {
    if (!alive() || !pendingSnapshot) return;
    const rows = nodeRecords(pendingSnapshot,context);
    memory.nodeStore.sync(rows,save,context.origin, item => !item.inventoryKind || inventoryCovers(pendingSnapshot.inventory,item));
    pendingSnapshot = undefined;
  }
  async function encode() {
    sync();
    const space = alive() && route();
    while (space && alive() && route() === space) {
      const canRead = access();
      const eligible = row => canRead(row) && (!row.nodeMemory.inventoryKind || mayEncodeInventory(space));
      const batch = memory.vector().filter(r => sameRoom(r) && r.vectors?.[space]?.status !== 'ready' && eligible(r)).slice(0,32);
      if (!batch.length) return;
      const beforeSend = () => alive() && route() === space && batch.every(row => access()(row) && (!row.nodeMemory.inventoryKind || mayEncodeInventory(space)));
      if (!beforeSend()) return;
      const result = await embed(batch.map(r=>r.text),{modelSpace:space,signal:stop.signal,beforeSend});
      if (!beforeSend()) return;
      if (!result?.ok || result.vectors?.length !== batch.length) throw Error('节点记忆等待当前模型重新编码');
      memory.nodeStore.index(batch,result.vectors,space,save);
    }
  }
  function flush() {
    sync();
    if (!processing) processing = Promise.resolve().then(encode).finally(()=>{processing=undefined;});
    return processing;
  }
  function committed(snapshot) {
    pendingSnapshot = snapshot;
    if (queued) return;
    queued = true;
    queueMicrotask(()=>{queued=false;if (alive()) Promise.resolve().then(flush).catch(onIssue);});
  }
  function rules() { return memory.vector().filter(r=>r.nodeMemory?.persona===context.persona && r.nodeMemory.rule && !r.tags.includes('过期')); }
  function evidence(id) {
    if (!alive()) return null;
    return rules().find(r=>r.id===id)?.nodeMemory.proof ?? null;
  }
  async function ranked(text, rows, allowed, signal, max) {
    const space = alive() && route();
    const valid = () => alive() && !signal?.aborted && route()===space;
    if (!space || !text?.trim() || !valid()) return [];
    const candidates = rows.filter(r=>r.vectors?.[space]?.status==='ready' && allowed(r));
    const beforeSend = () => valid() && candidates.some(r=>!r.tags.includes('过期') && allowed(r));
    if (!beforeSend()) return [];
    const result = await embed([text],{modelSpace:space,signal:signal?AbortSignal.any([signal,stop.signal]):stop.signal,beforeSend});
    if (!valid() || !result?.ok || !result.vectors?.[0]) return [];
    return candidates.filter(r=>!r.tags.includes('过期') && allowed(r)).map(row=>({row,
      similarity:cosineSimilarity(result.vectors[0],row.vectors[space].values)})).filter(hit=>hit.similarity>0)
      .sort((a,b)=>b.similarity-a.similarity).slice(0,max);
  }
  return {committed,flush,evidence,close(){stop.abort();detach();},
    async recall({text,currentBases,permit,signal,max=4}) {
      const hits=await ranked(text,rules().filter(sameRoom),r=>currentBases.has(r.nodeMemory.basis) && permit([r.nodeMemory.basis]),signal,max);
      return hits.map(({row,similarity})=>({id:row.id,...row.nodeMemory.rule,bases:[row.nodeMemory.basis],similarity}));
    },
    async sharedRecall({text,queryAllowed,permit,signal,max=4}) {
      const hits=await ranked(text,rules().filter(r=>!sameRoom(r) && r.nodeMemory.proof?.length),r=>queryAllowed() && permit(r.id),signal,max);
      return hits.map(({row})=>({id:row.id,body:row.nodeMemory.rule}));
    },
    listIndexed(eligible) {
      const space=alive() && route();
      const items=space ? rules().filter(r=>sameRoom(r) && eligible.has(r.nodeMemory.basis) && r.vectors?.[space]?.status==='ready') : [];
      return {state:space?'known':'unavailable',items:items.map(r=>({...r.nodeMemory.rule,依据:[r.nodeMemory.basis]}))};
    },
  };
}
