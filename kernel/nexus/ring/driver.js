import {isOwnerMemoryViewer} from '../../memory/identity.js';
import { createHash } from 'node:crypto';
import { combineSources, hostObservation, recallSources, sourceView, trackRecall } from './model-sources.js';
import { beliefRows } from './beliefs.js';
import { attachRecognition, contextObservation } from './source-excerpts.js';
import { recognizeInput, perceptionMedia } from './recognition.js';
import { preparePractice } from './practice-session.js';
import { planPurpose } from './plan-purpose.js';
import { ringNodes } from './ring-nodes.js';
import { scopedValueLedger, valueConfigId } from './value-ledger.js';
import { formPurpose, currentHistoryIds } from './form-purpose.js';
import { allowed } from '../memory/identity.js';
import { createNexus, goalIsOpen, goalAudience, goalInAudience } from './index.js';
import { deliberate } from './deliberate.js';

function operationPolicy(policy, defaults, label) {
  const config = {...defaults, ...policy};
  if (Object.entries(config).some(([key,value]) => !Number.isSafeInteger(value) || value < 1 || value > (key === 'attempts' ? 20 : 86_400_000))) {
    throw Error('invalid ' + label + ' policy');
  }
  return config;
}

async function within(cycle, timeoutMs, message, operation) {
  const deadline = new AbortController();
  const signal = AbortSignal.any([cycle.controller.signal, deadline.signal]);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = Error(message);
      reject(error);
      deadline.abort(error);
    }, timeoutMs);
  });
  try { return await Promise.race([operation(signal), cycle.stopped, timeout]); }
  finally { clearTimeout(timer); }
}

// The kernel heartbeat supplies time. The host supplies a registered adapter delivery port.
export function createNexusDriver(options, memory, admit) {
  const { profile, capabilities, scope, deliver, model, classify, allowModel = () => false } = options;
  if (!scope || typeof deliver !== 'function') throw Error('configure scoped Nexus delivery');
  const viewer = { ...options.viewer, channelId: scope, isAdmin: false };
  const nexus = createNexus({...options, permitsReflection(sources) {
    return modelView(nexus.snapshot()).permitsReflection(sources);
  }});
  let run = null;
  let lastRead = null;
  const judge = options.purposeJudge;
  const {currentChars, earlierChars} = options.contextLimits ?? {};
  const currentLimit = currentChars ?? 6000;
  const earlierLimit = earlierChars ?? 600;
  if (![currentLimit, earlierLimit].every(n => Number.isSafeInteger(n) && n >= 80 && n <= 25_000)) {
    throw Error('invalid Nexus context limits');
  }
  if (judge && (typeof judge.complete !== 'function' || typeof judge.card !== 'string')) {
    throw Error('configure purpose judge and persona card');
  }

  const practiceKey = id => createHash('sha256').update(JSON.stringify([viewer.adapter, viewer.kind, scope, id])).digest('hex');
  const practiceTagPrefix = 'nexus.practice.';
  const unverifiedTag = 'nexus.unverified';
  function inRoom(row) {
    if (isOwnerMemoryViewer(viewer)) return allowed(row,viewer);
    if (!viewer.adapter || row.from?.channel !== scope || row.from.kind !== viewer.kind) return false;
    if (row.from.adapter === viewer.adapter) return true;
    // The local UI addresses feedback and receipts to one exact platform room.
    const localReceipt = row.from.adapter === 'nexus-ui' && row.admissionId?.startsWith('nexus_feedback_') ||
      row.from.adapter === 'nexus' && row.admissionId?.startsWith('nexus_coding_');
    return localReceipt && row.to?.audiences?.some(a => a.adapter === viewer.adapter && a.channel === scope && a.kind === viewer.kind);
  }
  const recordRef = record => record.admissionId ?? record.id ?? createHash('sha256')
    .update(JSON.stringify([record.from, record.source, record.text, perceptionMedia(record.media)])).digest('hex');
  const modelView = state => sourceView({state,memory,viewer,scope,recordRef,practiceKey,practiceTagPrefix,allowModel,shared:options.shared});
  const trainingInFlight = new Set();
  const onAnalysis = new Map();
  function ingest(record, flow) {
    // Confirmed flow memories have an independent receipt. Only the original observation drives this chain.
    if (record.admissionId?.startsWith('flow_')) return;
    if (!run || record.silent || (!record.text && !perceptionMedia(record.media).length) || record.duplicate || !inRoom(record) || !allowed(record, viewer)) return;
    // This host admission mirrors an existing ring input. Replaying its notification
    // as a fresh message would detach it from the original practice and goal.
    if (record.from.adapter === 'nexus' && record.from.actor === 'nexus' &&
        record.admissionId && record.tags?.includes(practiceTagPrefix + record.admissionId)) return;

    const time = Number(record.from.at);
    const id = recordRef(record);
    const matches = memory.visible?.(viewer)?.filter(row => inRoom(row) && recordRef(row) === id) ?? [];
    const hostIndexed = matches.length > 0;
    // The admission notification can contain a shortened preview. Judge and archive the original host text.
    const sourceRecord = matches.length === 1 && allowed(matches[0],viewer) && matches[0].from.actor === record.from.actor &&
      matches[0].source === record.source && Number(matches[0].from.at) === time ? {...record,text:matches[0].text,media:matches[0].media} : record;
    const meaning = classify?.(sourceRecord) ?? {fact:'message.seen',tags:sourceRecord.tags};
    const observation = hostObservation(sourceRecord,id,scope);
    if (flow && (!judge || !allowModel(observation))) return;
    const {onAnalyzed,...metadata} = flow ?? {};
    if (flow) {
      const refs = (sourceRecord.media ?? []).filter(ref => ['image','audio','video'].includes(ref.kind) && /^m_[a-f0-9]{16}$/.test(ref.id));
      if (refs.length) metadata.originalMedia = refs.map(({id,kind}) => ({id,kind}));
    }
    const added = nexus.observe({ ...observation, ...(flow ? {purposeFlow:structuredClone(metadata)} : {}), ...(hostIndexed ? {hostIndexed:true} : {}), hostTags:record.tags ?? [],
      perceptionMedia:perceptionMedia(sourceRecord.media), fact: meaning.fact, tags: meaning.tags ?? [], present: meaning.present ?? true, scope, time,
      confidence: 1, actor:record.from.actor, source:record.source, text: sourceRecord.text });
    if (metadata.memoryKey && typeof onAnalyzed === 'function') {
      const analyzed = !added && nexus.snapshot().judgmentTraces.some(t => t.basis === id && t.nodes.some(n => n.node === '整合信息' && !n.error));
      if (analyzed) onAnalyzed(); else onAnalysis.set(id,onAnalyzed);
    }
    return added ? 'queued' : 'reused';
  }

  const now = options.now ?? Date.now;
  const {attempts, backoffMs, timeoutMs} = operationPolicy(options.judgmentPolicy,
    {attempts:3, backoffMs:60_000, timeoutMs:120_000}, 'judgment');
  const planning = operationPolicy(options.planningPolicy,
    {attempts:3, backoffMs:60_000, timeoutMs:120_000, invalidPlanReviewMs:1_800_000}, 'planning');
  const delivery = operationPolicy(options.deliveryPolicy, {timeoutMs:120_000, receiptMs:120_000}, 'delivery');
  async function rebuildWorldview(cycle) {
    if (!options.worldview?.rebuildMissing || !options.restore?.thoughts?.length) return;
    await Promise.race([options.memoryThroughNow?.(), cycle.stopped]);
    if (cycle !== run) return;
    const eligible = candidates => {
      const state = nexus.snapshot();
      const current = new Set(beliefRows(state.thoughts).filter(row => row.条目状态 === '当前').map(row => row.编号));
      const view = modelView(state);
      // Old thoughts without recorded source grants remain available for ordinary review.
      return new Set(view.visibleThoughts.filter(thought => thought.modelSources && current.has(thought.basis) &&
        candidates.has(thought.basis)).map(thought => thought.basis));
    };
    await within(cycle,timeoutMs,'worldview rebuild timed out',signal => options.worldview.rebuildMissing({eligible,signal}));
  }
  function revisit(state) {
    const at = now();
    const {enabled, intervalMs} = state.review.settings;
    if (!enabled || at - state.review.at < intervalMs || !memory.visible) return false;
    const records = memory.visible(viewer).filter(record => inRoom(record) &&
      record.text && !record.admissionId?.startsWith('flow_') && !record.silent && !record.tags?.includes('nexus.no-review') &&
      !(record.from.adapter === 'nexus' && record.tags?.includes(unverifiedTag)) && allowed(record, viewer));
    if (!records.length) return nexus.reviewObservation(null, 0, at);
    const index = state.review.cursor % records.length;
    const record = records[index];
    const view = modelView(state);
    if (!view.record(record)) return nexus.reviewObservation(null, index + 1, at);
    const original = view.origin(record);
    const observation = {id:`review/${at}/${index}`, source:'记忆回看', memoryId:recordRef(record),
      fact:'memory.revisited', present:true, time:at, scope, confidence:1,
      actor:record.from.actor, memoryAt:Number(record.from.at), originalSource:record.source,
      originalActor:record.from.actor, originalMemoryId:recordRef(record), text:record.text,
      ...(original?.parentGoalId ? {rootBasis:original.rootBasis, parentGoalId:original.parentGoalId} : {})};
    return nexus.reviewObservation(allowModel(observation) === true ? observation : null, index + 1, at);
  }

  // Only the trusted host converts an adapter's observation into this shape.
  // Keep control fields (goalId, rootBasis, routable) owned by the ring.
  function observePractice(stepId, observation) {
    if (!run || !observation || observation.scope !== scope) return false;
    const state = nexus.snapshot();
    if (judge && state.pending?.id === stepId && state.pending.goalId) {
      const view = modelView(state);
      if (!view.visibleGoals.some(goal => goal.id === state.pending.goalId)) return false;
    }
    const {id, fact, time, present, confidence, text} = observation;
    if (typeof id !== 'string' || !id.trim() || !Number.isSafeInteger(time) ||
        typeof present !== 'boolean' || !Number.isFinite(confidence) || confidence < 0 ||
        confidence > 1 || typeof text !== 'string') return false;
    return nexus.result(stepId, {id, scope, fact, time, present, confidence, text, source:'实践观察'},
      {canAdmitPractice:options.canResumePractice});
  }

  async function dispatch(step, cycle) {
    if (!step) return;
    const permitsSources = nexus.pendingSourceGuard(step.id);
    let enteredDelivery = false;
    try {
      const receipt = await within(cycle, delivery.timeoutMs, 'delivery timed out', async signal => {
        let permitsJudgment = () => true;
        if (options.practiceJudge) {
          const state = nexus.snapshot();
          const view = modelView(state);
          const goal = step.goalId && view.visibleGoals.find(item => item.id === step.goalId);
          if (step.goalId && !goal) throw Error('本次计划的资料授权已变更');
          const sources = goal ? view.goalSources(goal) : combineSources();
          permitsJudgment = () => view.recheck(sources) && options.canResumePractice?.(step.ability,step.level) === true;
          const verifyStep = () => {
            signal.throwIfAborted();
            if (cycle !== run || nexus.snapshot().pending?.id !== step.id || !permitsSources() || !permitsJudgment()) throw Error('本次实践授权已变更');
          };
          verifyStep();
          const port = {complete:request => options.practiceJudge.complete({...request,assertModelAccess() {
            verifyStep(); request.assertModelAccess();
          }})};
          const verdict = await preparePractice({step,goal,card:judge?.card ?? profile.card,
            complete:guarded(port,view,sources),signal});
          verifyStep();
          if (verdict.准备结果 !== '就绪') return {status:'not-executed',detail:verdict.依据};
        }
        const isAuthorized = () => cycle === run && !signal.aborted && permitsSources() && permitsJudgment();
        if (!isAuthorized()) return {decision:'denied',beforeDispatchAuthorizationDenied:true};
        enteredDelivery = true;
        return deliver(step, {signal,isAuthorized,observe:observation => isAuthorized() && observePractice(step.id,observation),
          onAuthorizationLost:() => { if (cycle === run) nexus.notePracticeAuthorizationLoss(step.id); }});
      });
      if (cycle !== run) return;
      nexus.receipt(step.id, receipt?.decision ?? receipt?.status ?? 'unknown', {receiptBy:now() + delivery.receiptMs,
        detail:receipt?.detail, beforeDispatchAuthorizationDenied:receipt?.beforeDispatchAuthorizationDenied === true});
    } catch (error) {
      if (cycle === run) nexus.receipt(step.id, enteredDelivery ? 'unknown' : 'not-executed', {detail:String(error?.message ?? error)});
      throw error;
    }
  }

  function planningAccess(snapshot, view = modelView(snapshot)) {
    const goalIds = new Set(view.visibleGoals.map(goal => goal.id));
    const skipped = new Set(snapshot.judgmentLog.filter(entry => entry.status === '未允许判断').map(entry => entry.basis));
    // A later grant permits fresh recall. The skipped input itself has no judgment to act on.
    return {goal:goal => goalIds.has(goal.id), observation:input => !skipped.has(input.id) && view.observation(input)};
  }

  async function recallHistory(state, view, event, before, cycle, included) {
    const indices = new Map(state.inputs.map((input, index) => [input.id, index]));
    const indexOfRecord = record => indices.get(view.origin(record)?.id);
    const positions = new Map((memory.visible?.(viewer) ?? []).map((row, index) => [recordRef(row), index]));
    const seedPosition = positions.get(event.memoryId ?? event.id);
    const eligible = record => {
      if (included && !included.has(recordRef(record))) return false;
      const index = indexOfRecord(record);
      if (index !== undefined) return index < before;
      if (seedPosition !== undefined) return positions.get(recordRef(record)) < seedPosition;
      return Number(record.from.at) < event.time;
    };
    const admissionKey = practiceKey(event.id);
    function isSeed(record) {
      if ((record.admissionId ?? record.id) === (event.memoryId ?? event.id)) return true;
      return record.from.adapter === 'nexus' && record.from.actor === 'nexus' &&
        record.admissionId === admissionKey && record.tags?.includes(practiceTagPrefix + admissionKey);
    }
    const max = options.recallPolicy?.max ?? 4;
    const tags = event.hostTags ?? event.tags ?? [];
    const query = {text:event.text ?? event.fact, viewer, tags, max, eligible, isSeed};
    const permitted = rows => run === cycle && view.recheck({inputs:[event.id], memories:rows.map(recordRef)});
    const ranked = memory.recallForEvent
      ? await within(cycle, timeoutMs, 'memory recall timed out', signal => memory.recallForEvent({...query, modelEligible:view.record, permitted, signal}))
      : memory.recall?.(query,view.record) ?? [];
    const matches = new Map();
    if (options.analysis && tags.length) {
      const byBasis = new Map();
      for (const row of memory.visible(viewer)) {
        const id = recordRef(row);
        if (eligible(row) && !isSeed(row)) byBasis.set(id,row);
      }
      const permit = basis => byBasis.has(basis) && view.thoughtSources.has(basis) && view.recheck(view.thoughtSources.get(basis));
      for (const hit of options.analysis.recall(tags,permit,max)) {
        matches.set(hit.basis,{record:byBasis.get(hit.basis),via:'识别标签匹配',analysis:hit.summary});
      }
    }
    for (const hit of ranked) if (!matches.has(recordRef(hit.record))) matches.set(recordRef(hit.record),hit);
    return [...matches.values()].filter(({record}) => eligible(record) && view.record(record)).slice(0,max).map(({record,score,via,analysis}) => {
        const original = state.inputs[indexOfRecord(record)];
        return trackRecall(contextObservation({
          id:original?.id ?? 'memory:' + recordRef(record),
          memoryId:recordRef(record),
          fact:original?.fact ?? 'memory.recalled',
          source:original?.source ?? record.source ?? '历史记忆',
          actor:original?.actor ?? record.from.actor,
          originalSource:record.source, originalActor:record.from.actor, originalMemoryId:recordRef(record),
          time:original?.time ?? Number(record.from.at),
          recalled:true,
          ...(analysis ? {当时分析:analysis} : {}),
          ...(Number.isFinite(score) ? {score} : {}),
          ...(via ? {via} : {}),
          text:record.text,
        }, earlierLimit), record);
      });
  }

  async function makePlan(owner, event, cycle, context, {initial = false, foundingRecall} = {}) {
    const state = nexus.snapshot();
    const view = modelView(state);
    const access = planningAccess(state,view);
    if (!access.goal(owner) || !access.observation(event)) return false;
    const information = context.filter(access.observation)
      .map(({from,to,hostTags,hostIndexed,...o}) => contextObservation({...o, text:o.text ?? o.fact}, o.id === event.id ? currentLimit : earlierLimit));
    const {inputs, coreValues} = state;
    const {modelSources, planSources, projectionProof, ...planOwner} = owner;
    const basisIndex = inputs.findIndex(input => input.id === event.id);
    const prefixCount = initial ? basisIndex + 1 : inputs.length;
    let invalidPlan = false;
    try {
      const recent = new Set(information.flatMap(item => [item.id, item.memoryId, item.originalMemoryId].filter(Boolean)));
      // A retried first plan can re-read the founding evidence. Later reviews may
      // recall fresh historical context for their current observation.
      const included = initial && modelSources ? new Set(modelSources.memories) : undefined;
      const recalled = options.archivedSchema ? [] : foundingRecall ?? await recallHistory(state, view, event, basisIndex, cycle, included);
      const history = [...new Map(recalled.filter(item => !recent.has(item.id) && !recent.has(item.memoryId))
        .map(item => [item.memoryId, item])).values()];
      const dependencies = combineSources(view.goalSources(owner), ...history.filter(item => item.当时分析).map(item => view.thoughtSources.get(item.memoryId)), {
        inputs:information.map(item => item.id), ...recallSources(history),
      });
      const plan = await within(cycle, planning.timeoutMs, 'execution planning timed out', signal => planPurpose({
        archivedSchema:options.archivedSchema, codingRequests:options.codingRequests === true,
        complete:guarded(options.executionPlanner, view, dependencies), card:judge.card, coreValues:coreValues.entries,
        purpose:planOwner, basis:event.id, information, history, opportunities:nexus.opportunities(initial ? prefixCount : undefined, owner.id, {permittedObservation:access.observation}),
        at:now(), signal, invalidPlanReviewMs:planning.invalidPlanReviewMs}));
      if (run !== cycle) return false;
      if (!view.recheck(dependencies)) throw Error('本次计划的来源授权已变更');
      if (plan.validationError) {
        invalidPlan = true;
        throw Error('invalid execution plan after correction: ' + plan.validationError);
      }
      return run === cycle && nexus.revisePlan(owner.id, plan, event.id, {initial, inputCount:prefixCount, sources:dependencies, permittedObservation:access.observation});
    } catch (error) {
      if (run === cycle) {
        const attempt = (owner.planFailure?.attempt ?? 0) + 1;
        const retryAt = attempt >= planning.attempts ? null : now() + (invalidPlan ? planning.invalidPlanReviewMs : planning.backoffMs * attempt);
        nexus.deferPlanning(owner.id, retryAt, String(error?.message ?? error), attempt);
      }
      throw error;
    }
  }

  function guarded(port, view, sources) {
    return async request => {
      const assertModelAccess = () => {
        request.signal?.throwIfAborted();
        let permitted = false;
        try { permitted = view.recheck(sources); } catch {}
        if (!permitted) throw Object.assign(Error('本轮资料的模型授权已变更，等待重新判断'), {code:'nexus.model.memory.revoked'});
      };
      assertModelAccess();
      const answer = await port.complete({...request,assertModelAccess});
      assertModelAccess();
      return answer;
    };
  }

  async function heartbeat() {
    const cycle = run;
    if (!cycle || cycle.busy) return;
    cycle.busy = true;
    try {
      if (options.canResumePractice) nexus.restorePracticeAuthorization(options.canResumePractice);
      let state = nexus.snapshot();
      for (const item of state.memoryQueue) {
        const key = practiceKey(item.id);
        const event = {text:item.text ?? `${item.ability} 的观察结果 ${item.fact} = ${item.present}`, media:[],
          from:{adapter:'nexus',channel:scope,kind:viewer.kind,actor:'nexus',at:item.time},to:{audiences:[{adapter:viewer.adapter, channel:scope, kind:viewer.kind}]},source:'system',tags:['nexus.practice',practiceTagPrefix+key,...(item.routable === false ? [unverifiedTag] : [])]};
        let receipt;
        try {
          receipt = await within(cycle, delivery.timeoutMs, 'memory admission timed out', async signal =>
            admit ? admit({key,event}, {signal}) : {ok:Boolean(await memory.ingest(event))});
        } catch (error) { receipt = {ok:false,error:{message:String(error?.message ?? error)}}; }
        if (cycle !== run) return;
        if (receipt?.ok !== true) {
          nexus.noteMemoryFailure(item.id,receipt?.error);
          return;
        }
        nexus.confirmMemory(item.id,receipt.reused,receipt.admissionId);
      }
      if (state.pending?.receiptBy != null && state.pending.receiptBy <= now()) {
        nexus.receipt(state.pending.id, 'unknown', {detail:'等待观察回执超时'});
        state = nexus.snapshot();
      }
      if (state.pending && !judge) return;
      if (nexus.reviewWaitingFeedback(now())) state = nexus.snapshot();
      if (judge && !state.pending && state.judgmentCursor === state.inputs.length && revisit(state)) state = nexus.snapshot();
      if (!state.recent.length) return await dispatch(nexus.nextInformation(now(), {
        legacyChoices:!judge, permittedCapability:options.canResumePractice,
      }), cycle);
      const nextInput = judge ? state.inputs[state.judgmentCursor] : null;
      const event = nextInput ?? state.recent.at(-1);
      // On a retry the sibling trainers may already have committed. Their output is history for subsequent inputs only.
      if (nextInput?.purposeFlow && state.thoughts.some(t => t.basis === event.id)) {
        state = {...state, thoughts:state.thoughts.filter(t => t.basis !== event.id)};
      }
      const view = modelView(state);
      if (judge) {
        if (nextInput && !view.observation(nextInput)) {
          nexus.recordJudgment(nextInput.id, '未允许判断');
          return;
        }
        if (nextInput) {
          const retry = state.judgmentRetry?.basis === event.id ? state.judgmentRetry : null;
          if (retry && (retry.retryAt === null || retry.retryAt > now())) return;
          const trace = nexus.beginJudgment(event.id);
          if (trace === null) return;
          let recognized, recalled, index;
          try {
            if (event.purposeFlow) {
              const flow = event.purposeFlow;
              recognized = {state:'recognized',facts:[flow.excerpt],tags:flow.elements,media:[]};
              nexus.recordJudgmentNode(trace,'模块识别',recognized);
            } else if (options.recognitionJudge) {
              const sources = {inputs:[event.id],memories:[]};
              recognized = await within(cycle,timeoutMs,'recognition timed out',signal => {
                const assertAccess = () => {
                  signal.throwIfAborted();
                  if (cycle !== run || !view.recheck(sources)) throw Error('识别资料授权已变更');
                };
                return recognizeInput({event,signal,assertAccess,complete:guarded(options.recognitionJudge,view,sources),
                  sense:(medium,signal,check) => options.recognizeMedia?.(event,medium,signal,check)});
              });
              if (run !== cycle) return;
              nexus.recordJudgmentNode(trace,'信息识别',recognized);
              if (recognized.state === 'unknown') throw Error('原件内容待识别，请核对感官配置和本次原件授权');
            }
            const query = recognized ? {...event,text:[event.text,...recognized.facts].filter(Boolean).join('\n'),
              hostTags:[...(event.hostTags ?? event.tags ?? []),...recognized.tags]} : event;
            if (options.memoryThroughNow) await Promise.race([options.memoryThroughNow(), cycle.stopped]);
            if (run !== cycle) return;
            recalled = await recallHistory(state, view, query, state.judgmentCursor, cycle);
            if (run !== cycle) return;
            const memories = recalled.map(item => item.text);
            const prefix = state.inputs.slice(Math.max(0,state.judgmentCursor-23),state.judgmentCursor+1);
            const information = prefix.filter(view.observation)
              .map(o => contextObservation({id:o.id, rootBasis:o.rootBasis, memoryId:o.memoryId, fact:o.fact, present:o.present, time:o.time, source:o.source, actor:o.actor, memoryAt:o.memoryAt, originalSource:o.originalSource, originalActor:o.originalActor, originalMemoryId:o.originalMemoryId, routable:o.routable, phaseVerdict:o.phaseVerdict, text:o.text ?? o.fact}, o.id === event.id ? currentLimit : earlierLimit));
            // A recent source can also be a tag hit. Keep its original identity and its dated analysis together.
            const recentById = new Map(information.map(item => [item.id,item]));
            for (const item of recalled) {
              const recent = recentById.get(item.id);
              if (recent && item.当时分析) recent.当时分析 = item.当时分析;
            }
            const goalRef = g => ({编号:g.id,目标:g.目的,目标状态:g.目标状态,理想编号:g.理想编号});
            const activeGoal = g => ({...goalRef(g),达成证据:g.达成证据,
              等待本人回复:g.plan?.phases?.slice(g.phaseIndex ?? 0).some(p => p.execution?.kind === '用户反馈') || g.status === '等待用户反馈',
              已有进展:g.observedProgress?.slice(-4).map(p => p.note)});
            const audience = goalAudience(event);
            const goals = view.visibleGoals.filter(g => goalInAudience(g,audience));
            const history = {judgedAt:now(),valuePolicy:state.valuePolicy.settings,thoughts:view.visibleThoughts,practiceReceipt:state.practice.find(row=>row.来源===event.id), practiceOwner:view.visibleGoals.find(g => g.id === event.parentGoalId && (g.progress?.some(p => p.observation === event.id) || (event.fact === 'goal.evidence' && event.source === '用户验收材料' && event.goalId === g.id)))?.id, goals:goals.filter(goalIsOpen).map(activeGoal),
              completed:goals.filter(g => g.status === '已观察到结果').map(goalRef)};
            if (!options.archivedSchema && view.visibleThoughts.length < state.thoughts.length) history.currentIds = currentHistoryIds(state.thoughts);
            if (!options.archivedSchema) history.valueLedger = scopedValueLedger(state.thoughts, view.visibleThoughts, valueConfigId(judge.card,state.coreValues.entries));
            const waiting = event.fact === 'feedback.submitted' && event.source === '定向留言' && view.visibleGoals.find(g =>
              g.id === event.goalId && g.status === '等待用户反馈' && g.phaseHistory?.at(-1)?.evidence === event.observationId);
            const question = waiting && state.inputs.find(o => o.id === event.observationId);
            if (question && view.observation(question)) history.reply = {编号:waiting.id,目标状态:waiting.目标状态,目标:waiting.目的,达成证据:waiting.达成证据,
              阶段验收:waiting.plan?.phases[waiting.phaseIndex]?.evidence,原问题:question.text};
            index = options.worldview;
            const currentBases = new Set(beliefRows(state.thoughts).filter(r => r.条目状态 === '当前').map(r => r.编号));
            const permitted = bases => cycle === run && bases.every(id => view.thoughtSources.has(id)) &&
              view.recheck(combineSources({inputs:[event.id]}, ...bases.map(id => view.thoughtSources.get(id))));
            history.rules = index ? await index.recall({text:query.text,currentBases,permit:permitted,signal:cycle.controller.signal}) : [];
            if (cycle !== run) return;
            const sharedRefs=[];
            if(options.shared) {
              const request={text:query.text || query.fact,tags:query.hostTags ?? query.tags,signal:cycle.controller.signal,
                queryAllowed:()=>cycle===run && view.recheck({inputs:[event.id],memories:[]}),
                permit:id=>cycle===run && view.recheck({inputs:[event.id],memories:[id]})};
              const [analyses,rules]=await Promise.all(['memory','worldview'].map(lane=>options.shared.recall(lane,request)));
              if (event.purposeFlow) history.analyses = analyses.map(({id,body}) => ({...body,编号:id}));
              else for (const item of analyses) memories.push(JSON.stringify(item.body));
              sharedRefs.push(...analyses.map(item => item.id));
              for(const item of rules) {history.rules.push({...item.body,bases:[],id:item.id});sharedRefs.push(item.id);}
            }
            const dependencies = combineSources({memories:sharedRefs},...recalled.map(row => view.thoughtSources.get(row.memoryId)),...history.rules.flatMap(row => row.bases.map(id => view.thoughtSources.get(id))),{inputs:information.map(o=>o.id), ...recallSources(recalled)},
              ...view.visibleThoughts.map(t=>view.thoughtSources.get(t.basis)), ...view.visibleGoals.map(view.goalSources),
              history.reply ? {inputs:[question.id]} : null);
            if (recognized) attachRecognition(information.at(-1),recognized);
            if (event.purposeFlow) {
              const flow = event.purposeFlow;
              // Older observations already archived image/audio IDs in perceptionMedia.
              const refs = flow.originalMedia ?? event.perceptionMedia ?? [];
              if (refs.length) information.at(-1).原样本引用 = refs.map(({kind,id}) => ({kind,id}));
              information.at(-1).事件流 = {...(flow.id && {编号:flow.id}), 来源:event.from.adapter, 场合:event.from.kind,
                识别会话:flow.session, ...(flow.ability && {能力意向:flow.ability}), 写入记忆确认:Boolean(flow.memoryKey), ...(flow.period && {起止时间:flow.period})};
            }
            const startTraining = (role, train) => {
              if (event.purposeFlow?.branches && !event.purposeFlow.branches.includes(role)) return;
              const key = JSON.stringify([event.id,role]);
              if (trainingInFlight.has(key) || nexus.snapshot().thoughts.find(t => t.basis === event.id)?.training?.[role]) return;
              trainingInFlight.add(key);
              void within(cycle, timeoutMs, role+' timed out', train).then(result => {
                if (run !== cycle || !view.recheck(dependencies)) return;
                nexus.acceptTraining(event.id,role,result,{modelSources:dependencies,projectionProof:view.portableProof(dependencies)});
              }).catch(error => {
                if (run === cycle) options.onIndexIssue?.(error);
              }).finally(() => trainingInFlight.delete(key));
            };
            const purpose = await within(cycle, timeoutMs, 'purpose judgment timed out', signal => formPurpose({
              purposeFlow:Boolean(event.purposeFlow), inferPurpose:event.purposeFlow?.branches?.includes('behavior') ?? true, startTraining, afterAnalysis:() => {
                if (run === cycle && view.recheck(dependencies)) onAnalysis.get(event.id)?.();
                onAnalysis.delete(event.id);
              }, archivedSchema:options.archivedSchema, indexRules:Boolean(index),
              complete:guarded(judge,view,dependencies), card:judge.card, memories, recalled, information, history,
              purposeInquiry:event.purposeFlow ? undefined : {sources:history.goals.length ? [] :
                nexus.opportunities(state.judgmentCursor + 1, null, {directReadsOnly:true, permittedObservation:view.observation})},
              coreValues:state.coreValues.entries, commitments:state.commitments, feedback:state.feedback, signal,
              onNode:(node,output,error) => nexus.recordJudgmentNode(trace,node,output,error)}));
            if (run !== cycle) return;
            if (!view.recheck(dependencies)) throw Error('本次目的的来源授权已变更');
            if (!nexus.acceptPurpose({...purpose,...(recognized && {recognition:{facts:recognized.facts,tags:recognized.tags}}),modelSources:dependencies, projectionProof:view.portableProof(dependencies)}, event.id, {ordered:true})) throw Error('purpose could not be committed');
          } catch (error) {
            const attempt = (retry?.attempt ?? 0) + 1;
            const exhausted = attempt >= attempts;
            if (run === cycle) nexus.recordJudgment(event.id, exhausted ? '判断待重试' : '判断失败',
              String(error?.message ?? error), {attempt,retryAt:exhausted ? null : now() + backoffMs * attempt});
            throw error;
          }
          const judged = nexus.snapshot();
          const accepted = judged.thoughts.find(t => t.basis === event.id);
          const prefix = state.inputs.slice(Math.max(0,state.judgmentCursor-23),state.judgmentCursor+1);
          const newGoal = !event.purposeFlow && options.executionPlanner && judged.goals.find(g => g.basis === event.id && !g.plan && !g.target);
          // Both branches use the same committed event. Projection retries never dispatch a second plan.
          const planningTask = newGoal ? makePlan(newGoal,event,cycle,prefix,{initial:true,foundingRecall:recalled}) : true;
          void (async () => {
              if (options.projectMemory) await options.projectMemory(accepted);
              else {
                options.shared?.record(accepted,accepted?.projectionProof);
                index?.record(accepted);
              }
              if (!index?.indexBasis || !accepted?.state?.可复用规律?.length || run !== cycle) return;
              const permit = () => cycle === run && Boolean(accepted.modelSources) && view.recheck(accepted.modelSources);
              // Keep the committed text searchable even if the selected embedding route is unavailable.
              void within(cycle,timeoutMs,'worldview indexing timed out',signal => index.indexBasis(accepted.basis,{permit,signal}))
                .catch(error => options.onIndexIssue?.(error));
            })().catch(error => options.onIndexIssue?.(error));
          // A recognized input ends at its memory projections. The ordinary heartbeat owns action selection.
          if (event.purposeFlow) return;
          const planned = await planningTask;
          if (run !== cycle || !planned) return;
          const afterPlanning = nexus.snapshot();
          if (afterPlanning.judgmentCursor < afterPlanning.inputs.length) return;
        }
      } else if (event.id !== lastRead) {
        const useModel = model && view.observation(event);
        const job = deliberate({ nexus, profile, capabilities, memory, viewer, event,
          model: useModel ? model : null, access:view, signal: cycle.controller.signal });
        await Promise.race([job, cycle.stopped]);
        if (cycle !== run) return;
        lastRead = event.id;
      }
      const planning = judge && options.executionPlanner;
      let access = planningAccess(nexus.snapshot());
      const first = planning && nexus.unplannedGoal(now(),access.goal);
      if (!first) {
        const ready = judge && nexus.nextForPurpose(now(),null,access.goal,access.observation);
        if (ready) return await dispatch(ready, cycle);
      }
      const owner = first ?? (planning && nexus.dueGoal(now(),access.goal));
      if (owner) {
        const current = nexus.snapshot();
        const origin = first && !first.initialPlan ? current.inputs.findIndex(input => input.id === first.basis) : -1;
        const context = origin >= 0 ? current.inputs.slice(Math.max(0, origin - 23), origin + 1)
          : current.inputs.filter(access.observation).slice(-24);
        const basis = context.at(-1);
        if (!basis || !await makePlan(owner, basis, cycle, context, {initial:origin >= 0})) return;
        // The host can change access while the planner is awaiting the cloud reply.
        access = planningAccess(nexus.snapshot());
      }
      const step = judge ? nexus.nextForPurpose(now(),null,access.goal,access.observation) : nexus.next();
      return await dispatch(step ?? nexus.nextInformation(now(), {
        legacyChoices:!judge, permittedCapability:options.canResumePractice,
        permittedObservation:judge ? access.observation : undefined,
      }), cycle);
    } finally { cycle.busy = false; }
  }

  function worldviewBases() {
      const state = nexus.snapshot();
      const current = new Set(beliefRows(state.thoughts).filter(row => row.条目状态 === '当前').map(row => row.编号));
      const eligible = modelView(state).visibleThoughts.filter(t => t.modelSources && current.has(t.basis));
      return new Set(eligible.map(t => t.basis));
  }
  return {
    nexus, ingest:record => ingest(record), ingestRecognized:(record,flow) => ingest(record,flow), heartbeat, observePractice, worldviewBases,
    nodeAccess() {
      const view=modelView(nexus.snapshot());
      const bases=new Set(view.visibleThoughts.filter(t=>t.modelSources).map(t=>t.basis));
      const goals=new Set(view.visibleGoals.map(g=>g.id));
      const configured = new Set(profile.coreValues ?? []);
      return item => item.configuredValue ? configured.has(item.configuredValue)
        : bases.has(item.basis) && (!item.goalId || goals.has(item.goalId));
    },
    indexedRules() {
      return options.worldview?.listIndexed?.(worldviewBases()) ?? {state:'unavailable',items:[]};
    },
    personalAffect() {
      const latest = modelView(nexus.snapshot()).visibleThoughts.at(-1);
      if (!latest?.state) return {state:'unrecorded'};
      const {情绪状态,情绪需求} = latest.state;
      return {state:情绪状态 || 情绪需求 ? 'recorded' : 'unrecorded',emotion:情绪状态,need:情绪需求,at:latest.recordedAt};
    },
    codingPlans() {
      if (!run || !options.codingRequests) return [];
      return modelView(nexus.snapshot()).visibleGoals.filter(goal => goalIsOpen(goal) && goal.plan?.编码申请 && goal.plan.target === null)
        .map(goal => ({goalId:goal.id, at:goal.plan.plannedAt, goal:goal.目的, spec:goal.plan.编码申请,
          prompt:goal.plan.实践提示词, stages:goal.plan.phases.map(({method,evidence}) => ({method,evidence}))}));
    },
    settings:() => { const {enabled, intervalMs} = nexus.snapshot().idle; return {enabled, intervalMs}; },
    configureIdle:settings => nexus.configureIdle(settings),
    ring() {
      const snapshot = nexus.snapshot();
      const nodes = ringNodes(snapshot, judge?.card ?? profile.card ?? '');
      const open = new Set(snapshot.goals.filter(goalIsOpen).map(goal => goal.id));
      if (!judge || !open.size) return nodes;
      const checkedAt = new Date(now()).toISOString();
      let usable;
      try {
        usable = new Set(modelView(snapshot).visibleGoals.map(goal => goal.id));
      } catch {
        // The inspector can still show the ledger if the host cannot report current access.
      }
      for (const row of nodes.目的) {
        if (!open.has(row.编号)) continue;
        row.规划依据可用性 = usable ? (usable.has(row.编号) ? '可用' : '暂不可用') : '未知';
        row.依据核对时间 = checkedAt;
      }
      return nodes;
    },
    start() {
      if (run) return;
      nexus.start();
      const gate = Promise.withResolvers();
      run = { controller: new AbortController(), stopped: gate.promise, finish: gate.resolve, busy: false };
      lastRead = null;
      void rebuildWorldview(run).catch(error => options.onIndexIssue?.(error));
    },
    stop() {
      onAnalysis.clear();
      if (!run) return;
      const cycle = run;
      run = null;
      cycle.controller.abort();
      cycle.finish();
      nexus.stop();
    },
  };
}
