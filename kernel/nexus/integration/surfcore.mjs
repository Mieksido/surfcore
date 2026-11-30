import {isOwnerMemoryViewer} from '../../memory/identity.js';
import {cosineSimilarity} from '../../memory/vector/embed.js';
import {sourceStamp} from '../../memory/persona-projections.js';
import {createNexusDriver} from '../ring/driver.js';

function storedVector(record, space) {
  const slot = record?.vectors?.[space];
  if (!space || slot?.status !== 'ready' || !Array.isArray(slot.values) || !slot.values.length ||
      (slot.dim != null && slot.dim !== slot.values.length)) return null;
  return slot.values.every(Number.isFinite) && slot.values.some(x => x !== 0) ? slot.values : null;
}

// Host supplies its existing kernel, scope, registered delivery port and heartbeat.
export function surfCoreRecallPort(memory, scope, identity, recallOptions = {}) {
  if (!scope || (!isOwnerMemoryViewer(identity) && !['group','private'].includes(identity?.kind)) || !memory?.visible) {
    throw Error('configure SurfCore kernel memory, scope and viewer');
  }
  const viewer = {...identity, channelId:scope, isAdmin:false};
  const recallDefaultMax = recallOptions.max ?? 4;
  const recallMinSimilarity = recallOptions.minSimilarity ?? 0;
  if (!Number.isSafeInteger(recallDefaultMax) || recallDefaultMax < 1 || recallDefaultMax > 128) throw Error('invalid SurfCore recall maximum');
  if (!Number.isFinite(recallMinSimilarity) || recallMinSimilarity < 0 || recallMinSimilarity > 1) throw Error('invalid SurfCore recall similarity threshold');
  const inScope = row => !row.to?.sensitive && row.from?.channel;
  const reviewable = row => !row.silent && !row.tags?.includes('nexus.no-review') &&
    !(row.from.adapter === 'nexus' && row.tags?.includes('nexus.unverified'));
  function visible() { return memory.visible(viewer).filter(inScope); }
  function ranked({text, max=recallDefaultMax, eligible=()=>true, isSeed, minSimilarity=recallMinSimilarity} = {}) {
    if (!Number.isSafeInteger(max) || max < 1 || max > 128) return [];
    if (!Number.isFinite(minSimilarity) || minSimilarity < 0 || minSimilarity > 1) return [];
    if (memory.mode !== 'vector') throw Error('SurfCore vector memory required');
    // Older vector readers omit source identity. Use their short reference only if it is unique.
    const legacyKey = r => JSON.stringify([r.channel,r.at,r.source,r.scene]);
    const refKey = r => JSON.stringify([r.adapter,r.kind,r.admissionId,legacyKey(r)]);
    const records = new Map(), legacy = new Map();
    const rows = visible();
    const space = memory.vectorConfig?.()?.modelSpace;
    const seeds = space && isSeed ? rows.filter(row => reviewable(row) && isSeed(row)) : [];
    const seed = seeds.length === 1 ? seeds[0] : null;
    const vector = storedVector(seed, space);
    for (const row of rows) {
      const ref = {...row.from, admissionId:row.admissionId, source:row.source, scene:row.from.scene ?? 'public'};
      const key = refKey(ref), oldKey = legacyKey(ref);
      records.set(key,records.has(key) ? null : row);
      legacy.set(oldKey,legacy.has(oldKey) ? null : row);
    }
    if (!vector && (typeof text !== 'string' || !text.trim())) return [];
    const query = vector ? {vector,modelSpace:space} : {text};
    const refs = memory.read(viewer,{...query,maxChars:Number.MAX_SAFE_INTEGER,minScore:minSimilarity}).refs;
    return refs.flatMap(ref => {
      const record = ref.adapter == null ? legacy.get(legacyKey(ref)) : records.get(refKey(ref));
      if (!record || record === seed || isSeed?.(record) || !reviewable(record) || !eligible(record)) return [];
      if (vector && storedVector(record,space)?.length !== vector.length) return [];
      const via = vector ? '已有向量余弦匹配' : '内核关键词匹配';
      return [{record,score:ref.score,via}];
    });
  }
  function recall(query = {}, forContext = () => true) {
    const maximum = query.max ?? recallDefaultMax;
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 128) return [];
    const tagSet = new Set((Array.isArray(query.tags) ? query.tags : []).filter(tag =>
      typeof tag === 'string' && tag.length <= 100 && !/^(nexus\.|platform:|scene:|scope:)/.test(tag)));
    const results = ranked(query);
    if (!tagSet.size) return results.filter(hit => forContext(hit.record)).slice(0,maximum);
    const key = row => row.admissionId ?? row.id ?? JSON.stringify([row.from,row.source,row.text]);
    const tags = new Map();
    for (const row of visible()) {
      if (!reviewable(row) || query.isSeed?.(row) || (query.eligible && !query.eligible(row))) continue;
      const hits = [...new Set(row.tags ?? [])].filter(tag => tagSet.has(tag));
      if (hits.length) tags.set(key(row),{record:row,via:'记忆标签匹配',hits:hits.length});
    }
    const byKey = new Map(results.map((result,order) => [key(result.record),{...result,order,hits:0}]));
    for (const [id,tagged] of tags) {
      const prior = byKey.get(id);
      byKey.set(id,prior ? {...prior,hits:tagged.hits,via:(prior.via ?? '内核检索')+'与标签匹配'} : {...tagged,order:results.length});
    }
    return [...byKey.values()].sort((a,b) => b.hits-a.hits || a.order-b.order || Number(b.record.from.at)-Number(a.record.from.at))
      .filter(hit => forContext(hit.record)).slice(0,maximum);
  }
  async function recallForEvent(query) {
    const {signal, permitted, text, max} = query;
    const forContext = query.modelEligible ?? (() => true);
    const route = recallOptions.rawEmbedding;
    const space = route?.space();
    if (signal.aborted || !permitted([])) return [];
    function fallback() {
      if (signal.aborted || !permitted([])) return [];
      const hits = recall(query, forContext);
      return permitted(hits.map(hit => hit.record)) ? hits : [];
    }
    if (!space || memory.mode !== 'vector' || !text?.trim()) return fallback();
    const candidates = visible().filter(row => reviewable(row) && !query.isSeed(row) && query.eligible(row) && forContext(row));
    if (!candidates.length) return [];
    const rows = candidates.map(record => ({record, vector:storedVector(record, space)}));
    // Hash only content used by this query. Include identity so a lookalike cannot stand in for a revoked source.
    const identity = record => record.admissionId ?? record.id ?? record;
    for (const row of rows) row.stamp = sourceStamp(row.record);
    // Admission is ordered independently of platform clocks. Fill the newest pending records first.
    const missing = rows.filter(row => !row.vector && row.record.text?.trim()).slice(-Math.max(1, Math.min(32, memory.vectorConfig().batchSize || 8)));
    function current(entries) {
      if (signal.aborted || route.space() !== space || !permitted(entries.map(row => row.record))) return false;
      if (!entries.length) return true;
      const wanted = new Set(entries.map(row => identity(row.record)));
      const live = new Map();
      for (const record of visible()) {
        const key = identity(record);
        if (wanted.has(key)) live.set(key, live.has(key) ? null : record);
      }
      return entries.every(({record,stamp}) => {
        const now = live.get(identity(record));
        return now && reviewable(now) && !query.isSeed(now) && query.eligible(now) && forContext(now) && sourceStamp(now) === stamp;
      });
    }
    const beforeSend = () => current(missing);
    if (!beforeSend()) return [];
    let output;
    try {
      output = await route.embed([text, ...missing.map(row => row.record.text)], {modelSpace:space, signal, beforeSend});
    } catch { return fallback(); }
    if (!beforeSend()) return [];
    if (!output?.ok || output.vectors?.length !== missing.length + 1) return fallback();
    const [question, ...newVectors] = output.vectors;
    for (const [index, row] of missing.entries()) row.vector = newVectors[index];
    const hits = rows.filter(row => row.vector).map(row => ({...row, score:cosineSimilarity(question, row.vector)}))
      .filter(row => row.score > 0 && row.score >= recallMinSimilarity).sort((a,b) => b.score-a.score);
    const selected = hits.slice(0, max);
    if (!current(selected)) return [];
    const seen = new Set(selected.map(row => row.stamp));
    const semantic = selected.map(({record,score}) => ({record,score,via:'本轮向量余弦匹配'}));
    return [...semantic, ...fallback().filter(hit => !seen.has(sourceStamp(hit.record)))].slice(0,max);
  }
  return {visible,recall,recallForEvent};
}

export function surfCoreMemoryPort(kernel, scope, identity, recallOptions = {}) {
  if (typeof kernel?.rememberOnce !== 'function') throw Error('configure SurfCore kernel memory admission');
  const reader = surfCoreRecallPort(kernel.memory,scope,identity,recallOptions);
  const kind = identity.kind;
  function admit({key,event}) {
    if (event.from?.channel !== scope || event.to?.sensitive || event.from.kind !== kind) throw Error('memory admission scope mismatch');
    return kernel.rememberOnce({key,event});
  }
  return {...reader,admit};
}

export function createSurfCoreNexus(kernel,options) {
  const port = surfCoreMemoryPort(kernel,options.scope,options.viewer,{...options.recallPolicy,rawEmbedding:options.rawRecallEmbedding});
  return createNexusDriver(options,port,async request => {
    const receipt = await port.admit(request);
    return receipt?.ok === true ? {...receipt, admissionId:request.key} : receipt;
  });
}
