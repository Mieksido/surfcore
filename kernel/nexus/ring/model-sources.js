import {isOwnerMemoryViewer} from '../../memory/identity.js';
// Cloud access is checked against the observation and the host record that supplied it.
// This view filters model context. It never edits the persisted node history.
import {perceptionMedia} from './recognition.js';
import {sourceStamp} from '../../memory/persona-projections.js';
import {allowed} from '../memory/identity.js';

// Keep source fingerprints with local ledger dependencies, outside model-facing excerpts.
const recalledStamps = new WeakMap();
export function trackRecall(excerpt, row) {
  recalledStamps.set(excerpt, sourceStamp(row));
  return excerpt;
}
export function recallSources(excerpts) {
  return {memories:excerpts.map(item => item.memoryId),
    memoryVersions:excerpts.map(item => [item.memoryId, recalledStamps.get(item)])};
}

export function hostObservation(record, id, scope, fact = 'memory.recalled') {
  return {id, scope, fact, time:Number(record.from.at), actor:record.from.actor,
    source:record.source, tags:record.tags ?? [], from:record.from, to:record.to, text:record.text};
}

export function sourceView({state, memory, viewer, scope, recordRef, practiceKey, practiceTagPrefix, allowModel, shared}) {
  const inputs = new Map(state.inputs.map(input => [input.id,input]));
  let byMemory, byPractice;
  function host(id) {
    if (!byMemory) {
      byMemory = new Map();
      for (const row of memory.visible?.(viewer) ?? []) {
        if (!allowed(row,viewer)) continue;
        const key = recordRef(row);
        byMemory.set(key, byMemory.has(key) ? null : row);
      }
    }
    return byMemory.get(id);
  }
  function origin(row) {
    const tag = row.from.adapter === 'nexus' && row.tags?.find(tag => typeof tag === 'string' && tag.startsWith(practiceTagPrefix));
    if (!tag) return inputs.get(recordRef(row));
    byPractice ??= new Map(state.inputs.map(input => [practiceTagPrefix + practiceKey(input.id), input]));
    return byPractice.get(tag) ?? null;
  }
  function checkRecord(row, visiting) {
    if (!row || !allowed(row,viewer) || row.silent || row.tags?.includes('nexus.no-review') ||
        (row.from.adapter === 'nexus' && row.tags?.includes('nexus.unverified'))) return false;
    if (host(recordRef(row)) === null) return false; // Ambiguous host identity.
    const original = origin(row);
    return original !== null && (!original || (original.routable !== false && checkObservation(original,visiting))) &&
      allowModel(hostObservation(row,recordRef(row),scope)) === true;
  }
  const record = row => checkRecord(row,new Set());
  const goals = new Map(state.goals.map(goal => [goal.id,goal]));
  function checkObservation(item, visiting) {
    if (!item || allowModel(item) !== true) return false;
    if (visiting.has(item.id)) return true; // This input was already checked along this path.
    if (item.from && (!allowed(item,viewer) || (!isOwnerMemoryViewer(viewer) && item.from.channel !== scope) ||
        (item.hostTags && allowModel({...item, tags:item.hostTags}) !== true))) return false;
    if (item.from) {
      const live = host(item.id);
      if (live === null || (item.hostIndexed && !live)) return false;
      if (live && (live.text !== item.text || (item.perceptionMedia && JSON.stringify(item.perceptionMedia) !== JSON.stringify(perceptionMedia(live.media))) || live.from.actor !== item.actor || live.source !== item.source || Number(live.from.at) !== item.time ||
          !allowed(live,viewer) || live.silent || live.tags?.includes('nexus.no-review') ||
          allowModel(hostObservation(live,item.id,scope,item.fact)) !== true)) return false;
    }
    if (item.parentGoalId || item.observationId) {
      const owner = goals.get(item.parentGoalId);
      if (item.parentGoalId && !owner) return false;
      const context = combineSources(owner?.modelSources ?? thoughtSources.get(owner?.basis), owner?.planSources,
        {inputs:[owner?.basis, item.observationId].filter(Boolean)});
      const branch = new Set(visiting).add(item.id);
      if (!versionsMatch(context) || !context.inputs.every(id=>checkObservation(inputs.get(id),branch)) || !context.memories.every(id=>id.startsWith('derived/v1/') ? evidence(id) : checkRecord(host(id),branch))) return false;
    }
    if (item.fact === 'memory.revisited' && item.source === '记忆回看') {
      const original = host(item.originalMemoryId ?? item.memoryId);
      return checkRecord(original,new Set(visiting).add(item.id)) && original.text === item.text;
    }
    return true;
  }
  const observation = item => checkObservation(item,new Set());
  function evidence(id) {
    const proof=shared?.evidence(id);
    return Boolean(proof?.length && proof.every(([ref,stamp])=>{ const row=host(ref);return row && row.from.adapter!=='nexus' && record(row) && sourceStamp(row)===stamp; }));
  }
  function memoryAllowed(id) {return id.startsWith('derived/v1/') ? evidence(id) : record(host(id));}
  function reflectionSources(events, records) {
    return {inputs:[...new Set(events.map(item => item.id))],
      memories:records.map(row => [recordRef(row),sourceStamp(row)])};
  }
  function permitsReflection(sources) {
    byMemory = undefined;
    if (!sources || !Array.isArray(sources.inputs) || !sources.inputs.length || !Array.isArray(sources.memories)) return false;
    return sources.inputs.every(id => observation(inputs.get(id))) && sources.memories.every(pair => {
      if (!Array.isArray(pair) || pair.length !== 2) return false;
      const [id,stamp] = pair;
      const row = host(id);
      return record(row) && sourceStamp(row) === stamp;
    });
  }
  function portableProof(deps) {
    if(!deps || !recheck(deps)) return null;
    const refs=new Map();
    function add(id) {
      if(id.startsWith('derived/v1/')) {const proof=shared?.evidence(id);if(!evidence(id))return false;for(const [ref,stamp] of proof)refs.set(ref,stamp);return true;}
      const row=host(id);if(!row || row.from.adapter==='nexus' || !row.admissionId || !record(row))return false;
      refs.set(id,sourceStamp(row));return true;
    }
    for(const ref of deps.memories) if(!add(ref))return null;
    for(const id of deps.inputs) {
      const event=inputs.get(id);if(!event || event.parentGoalId || event.observationId)return null;
      const ref=event.hostIndexed ? id : event.fact==='memory.revisited' ? event.originalMemoryId : null;
      if(!ref || !add(ref))return null;
    }
    return [...refs].sort(([a],[b])=>a.localeCompare(b));
  }
  function versionsMatch(deps) {
    return (deps.memoryVersions ?? []).every(([id,stamp]) => {
      const row = host(id);
      return Boolean(row && sourceStamp(row) === stamp);
    });
  }
  const admitted = deps => versionsMatch(deps) && deps.inputs.every(id => observation(inputs.get(id))) && deps.memories.every(memoryAllowed);
  function recheck(deps) {
    byMemory = undefined; // The host can revoke or remove a memory between node calls.
    return admitted(deps);
  }
  const thoughtSources = new Map();
  const visibleThoughts = [];
  const prior = {inputs:new Set(), memories:new Set()};
  let cursor = 0;
  for (const thought of state.thoughts) {
    let deps = thought.modelSources;
    if (!deps) {
      // Older ledgers did not record the full request. Their chronological prefix
      // and the traceable recalled sources are the conservative available bound.
      while (cursor < state.inputs.length) {
        const item = state.inputs[cursor++];
        prior.inputs.add(item.id);
        if (item.id === thought.basis) break;
      }
      for (const item of thought.state?.记忆依据 ?? []) prior.memories.add(item.originalMemoryId ?? item.memoryId);
      deps = {inputs:[...prior.inputs], memories:[...prior.memories]};
    }
    thoughtSources.set(thought.basis,deps);
    if (admitted(deps)) visibleThoughts.push(thought);
  }
  function goalSources(goal) {
    const refs = [goal.basis, goal.rootBasis, goal.resolution?.observationId, goal.withdrawal?.observation,
      ...(goal.observedProgress ?? []).map(p=>p.observation), ...(goal.progress ?? []).map(p=>p.observation),
      ...(goal.planRecords ?? []).map(p=>p.basis), ...(goal.tailReviews ?? []).map(p=>p.basis)].filter(Boolean);
    return combineSources({inputs:refs}, goal.modelSources, goal.planSources, ...refs.map(id=>thoughtSources.get(id)));
  }
  const visibleGoals = state.goals.filter(goal=>admitted(goalSources(goal)));
  return {record, observation, origin, reflectionSources, permitsReflection, portableProof, recheck, visibleThoughts, visibleGoals, thoughtSources, goalSources};
}

export function combineSources(...sets) {
  const inputs = new Set(), memories = new Set(), versions = new Map();
  for (const set of sets) {
    for (const id of set?.inputs ?? []) inputs.add(id);
    for (const id of set?.memories ?? []) memories.add(id);
    for (const pair of set?.memoryVersions ?? []) versions.set(JSON.stringify(pair), pair);
  }
  return {inputs:[...inputs], memories:[...memories], ...(versions.size && {memoryVersions:[...versions.values()]})};
}

// Value-change rows contain persistent ledger IDs. Model-facing value judgments
// already receive the authorized, projected preferences and proposal history.
export function modelContextJSON(data) {
  return JSON.stringify(data, (key,value) => key === '价值记录' || key === 'projectionProof' || key === 'memoryVersions' ? undefined : value);
}
