import {defaultValuePolicy,valuePolicy} from './value-ledger.js';
import {inNexusPlanWindow} from './schedule.js';
import {checkStages, stagedPlan} from './plan-stages.js';
import { randomUUID } from 'node:crypto';
import { catalogue, rank, plan } from './network.js';
const symbol = s => typeof s === 'string' && /^[a-z][a-z0-9_.-]{0,79}$/i.test(s);
const unit = n => Number.isFinite(n) && n>=0 && n<=1;
export const goalIsOpen = goal => !['已观察到结果','已撤回'].includes(goal.status);
// A new flow in the same audience may continue a purpose. A new audience cannot inherit it.
export function goalAudience(event) {
  if (!event.purposeFlow) return null;
  const from = event.from ?? {};
  return JSON.stringify([event.purposeFlow.account,from.adapter,from.channel,from.kind,from.actor]);
}
export function goalInAudience(goal, audience) {
  return (goal.audience ?? null) === audience;
}
export function goalConfirmationEvidence(goal) {
  if (!goalIsOpen(goal)) return [];
  if (!goal.plan || !stagedPlan(goal.plan)) return goal.progress;
  const lastPhase = goal.phaseHistory?.at(-1);
  const awaitingConditions = goal.status === '等待可行条件' && goal.phaseIndex > 0 &&
    goal.plan.phases[goal.phaseIndex]?.execution === null && lastPhase?.index === goal.phaseIndex - 1;
  if (!awaitingConditions && goal.status !== '等待用户反馈' &&
      !(goal.phaseIndex === goal.plan.phases.length && lastPhase?.index === goal.phaseIndex - 1)) return [];
  // A terminal reply is an input. The practice receipt belongs to the question immediately before it.
  const practicePhase = lastPhase?.kind === '用户反馈' ? goal.phaseHistory.at(-2) : lastPhase;
  if (lastPhase?.kind === '用户反馈' && practicePhase?.index !== lastPhase.index - 1) return [];
  return goal.progress.filter(step => step.observation === practicePhase?.evidence);
}
// One instance belongs to one visibility scope. Host calls save synchronously before dispatch.
export function createNexus({profile,capabilities,save=()=>{},restore=null,scope='private',id=randomUUID,verifyPhaseEvidence,permitsReflection,now=Date.now,reviewEveryMs=30*60_000,feedbackGoalLimit}) {
  if(typeof profile.growth!=='boolean'||!Object.values(profile.values).every(unit)) throw Error('configure growth and values');
  const configuredValues = profile.coreValues;
  if (configuredValues !== undefined && (!Array.isArray(configuredValues) || configuredValues.length > 16 ||
      configuredValues.some(value => typeof value !== 'string' || value !== value.trim() || value.length < 1 || value.length > 80) ||
      new Set(configuredValues).size !== configuredValues.length)) throw Error('invalid persona core values');
  const actions=catalogue(capabilities);
  const feedbackEffects = [...new Set(actions.filter(a => a.requestsFeedback === true).map(a => a.effect))]
    .filter(effect => actions.every(a => a.effect !== effect || a.requestsFeedback === true));
  let state=restore?structuredClone(restore):{schema:1,scope,observations:[],ideals:[],feedback:{},commitments:[],pending:null,blocked:[],seen:[],running:false};
  if(state.schema!==1||state.scope!==scope) throw Error('snapshot scope/version');
  state.running = false;
  state.valuePolicy ??= {settings:{...defaultValuePolicy},history:[]};
  state.coreValues ??= {entries:[], history:[]};
  state.recent ??= [...state.observations];
  state.purpose ??= null;
  state.inputs ??= [...state.recent];
  state.thoughts ??= state.purpose?.state ? [structuredClone(state.purpose)] : [];
  state.judgmentCursor ??= state.inputs.findIndex(item => item.id === state.purpose?.basis) + 1;
  state.judgmentLog ??= [];
  state.judgmentTraces ??= [];
  state.judgmentRetry ??= null;
  if (feedbackGoalLimit !== undefined && (!Number.isSafeInteger(feedbackGoalLimit) || feedbackGoalLimit < 1)) throw Error('invalid feedback goal limit');
  state.feedbackGoalLimit ??= 8;
  state.goals ??= state.thoughts.filter(t => t.目的).map(t => ({...t,id:t.basis,progress:[],reviewAt:0}));
  state.practice ??= [];
  // Older snapshots could replace the last verified fact with a failed phase check.
  if (state.observations.some(o => o.routable === false)) {
    const observations = new Map();
    for (const o of state.inputs) {
      if (o.routable !== false && (observations.get(o.fact)?.time ?? -Infinity) <= o.time) observations.set(o.fact, o);
    }
    state.observations = [...observations.values()];
  }
  state.memoryQueue ??= [];
  state.memoryAdmissions ??= [];
  state.lastReadText ??= {};
  if (!Number.isSafeInteger(reviewEveryMs) || reviewEveryMs < 0) throw Error('invalid memory review default');
  state.review ??= {at:0, cursor:0};
  state.review.settings ??= {enabled:reviewEveryMs > 0, intervalMs:reviewEveryMs || null};
  state.review.changes ??= [];
  state.idle ??= {enabled:null, intervalMs:null, lastAt:null, cursor:0};
  // Earlier journals recorded the automatic preset and a user-selected identical pair alike.
  const idle = state.idle;
  idle.changes ??= [];
  if (idle.userConfigured !== true && idle.enabled === true && idle.intervalMs === 1_800_000) {
    Object.assign(idle, {enabled:null, intervalMs:null});
  }
  // Store only fields that changed. In particular, later reviews must not overwrite an earlier plan.
  state.goalHistory ??= state.goals.map(goal => ({goalId:goal.id, at:null, origin:'旧存档', fields:structuredClone(goal)}));
  state.dispatchHistory ??= [];
  const change = fn => {
    const next = structuredClone(state);
    const result = fn(next);
    const pending = next.pending;
    if (pending && (pending.id !== state.pending?.id || pending.status !== state.pending?.status)) {
      next.dispatchHistory.push({at:now(),step:pending.id,status:pending.status,goalId:pending.goalId,phaseIndex:pending.phaseIndex});
    }
    const previous = new Map(state.goals.map(goal => [goal.id, goal]));
    for (const goal of next.goals) {
      const old = previous.get(goal.id) ?? {};
      const planRecord = goal.planRecords?.at(-1);
      if (planRecord?.status === '执行中' && !goalIsOpen(goal)) {
        Object.assign(planRecord, {status:'已终止', endedAt:now(), reason:'目的已结束', goalStatus:goal.status});
      }
      const fields = {};
      for (const key of new Set([...Object.keys(old), ...Object.keys(goal)])) {
        if (JSON.stringify(old[key]) !== JSON.stringify(goal[key])) fields[key] = goal[key] ?? null;
      }
      if (Object.keys(fields).length) next.goalHistory.push({goalId:goal.id, at:new Date(now()).toISOString(), fields:structuredClone(fields)});
    }
    save(structuredClone(next));
    state = next;
    return result;
  };
  function observe(s,o){
    if(!symbol(o.fact)||typeof o.present!=='boolean'||!unit(o.confidence)||typeof o.id!=='string'||!o.id||o.scope!==scope||!Number.isSafeInteger(o.time))throw Error('invalid observation');
    if(s.seen.includes(o.id))return false;
    s.seen.push(o.id);
    s.inputs.push(structuredClone(o));
    s.recent.push(structuredClone(o));
    if (s.recent.length > 24) s.recent.shift();
    if (o.routable === false) return true;
    const old=s.observations.find(v=>v.fact===o.fact);
    if(old && old.time>o.time)return true; // A distinct older observation still belongs to history and its step.
    s.observations=s.observations.filter(v=>v.fact!==o.fact);s.observations.push(structuredClone(o));return true;
  }
  let generation = 0;
  function considerAll(ideals, reflectionSources) {
    for (const ideal of ideals) {
      if (!ideal || !symbol(ideal.when) || !symbol(ideal.target) || !Object.hasOwn(profile.values, ideal.value) ||
          typeof ideal.reason !== 'string' || !ideal.reason.trim() || ideal.reason.length > 500) throw Error('invalid ideal');
    }
    if (!ideals.length) return;
    change(s => {
      for (const {when, target, value, reason} of ideals) {
        s.ideals = s.ideals.filter(i => i.when !== when || i.target !== target || i.value !== value);
        s.ideals.push({when, target, value, reason, ...(reflectionSources ? {reflectionSources:structuredClone(reflectionSources)} : permitsReflection ? {local:true} : {})});
      }
    });
  }
  function choices() {
    // Older model proposals have no source list. Their audit history stays in the journal.
    const ideals = state.ideals.filter(ideal => ideal.reflectionSources ? permitsReflection?.(ideal.reflectionSources) === true : !permitsReflection || ideal.local === true);
    return rank({...state,ideals,values:profile.values,capabilities:actions});
  }
  function completedOnce(goal) {
    const once = new Set();
    for (const receipt of goal?.progress ?? []) {
      const ability = receipt.ability ?? state.practice.find(row => row.步骤 === receipt.step)?.能力;
      const action = actions.find(action => action.id === ability);
      if (action && action.repeatable !== true) once.add(receipt.effect);
    }
    return once;
  }
  function latestPlanningInput(permittedObservation) {
    return permittedObservation ? state.inputs.findLast(permittedObservation) : state.recent.at(-1);
  }
  function routeTo(target, observations = state.observations, once = new Set(), candidates = actions) {
    const facts = new Set(observations.filter(o => o.present && o.routable !== false).map(o => o.fact));
    let available = candidates.filter(a => !state.blocked.includes(a.id) && !once.has(a.effect));
    if (facts.has(target) && available.some(a => a.effect === target && a.repeatable === true)) {
      facts.delete(target);
      available = available.filter(a => a.effect !== target || a.repeatable === true);
    }
    return plan(facts, target, available);
  }
  const phaseOf = goal => goal.plan?.phases?.[goal.phaseIndex]?.execution;
  function approvedRoute(goal) {
    const phase = goal.plan?.phases?.[goal.phaseIndex];
    if (Array.isArray(phase?.route)) return phase.route;
    if (goal.phaseIndex == null || goal.phaseIndex === 0) {
      if (Array.isArray(goal.plan?.route)) return goal.plan.route;
    }
    // Older audits saved the first route, but recorded only the effect for later phases.
    return (phase?.actionReview ?? goal.plan?.actionReview) ? [] : null;
  }
  function remainingApprovedRoute(target, routeIds, observations, once, catalogue) {
    const route = routeIds.map(id => catalogue.find(action => action.id === id));
    const final = route.at(-1);
    if (final?.effect !== target || route.some(action => !action)) return null;
    const facts = new Set(observations.filter(o => o.present && o.routable !== false).map(o => o.fact));
    if (facts.has(target)) {
      if (final.repeatable !== true) return [];
      facts.delete(target);
    }
    const required = new Set([target]);
    const remaining = [];
    // Walk back from the target so an observed intermediate result also skips
    // the steps that were only needed to produce it.
    for (const action of route.toReversed()) {
      if (!required.delete(action.effect)) continue;
      if (state.blocked.includes(action.id) || once.has(action.effect)) return null;
      for (const fact of action.needs) if (!facts.has(fact)) required.add(fact);
      remaining.push(action);
    }
    return required.size ? null : remaining.reverse();
  }
  function startPlanRecord(goal, plan, basis, fromPhase=0) {
    goal.planRecords ??= [];
    const previous = goal.planRecords.at(-1);
    const at = now();
    if (previous?.status === '执行中') {
      Object.assign(previous, {status:'已放弃', endedAt:at, reason:'已采用修订计划'});
    }
    goal.planRecords.push({number:goal.planRecords.length + 1, fromPhase, basis, at, status:'执行中', plan:structuredClone(plan)});
  }
  function finishPhase(goal, observation) {
    const phase = phaseOf(goal);
    goal.phaseHistory.push({planVersion:goal.planRecords?.at(-1)?.number,index:goal.phaseIndex, kind:phase.kind, evidence:observation.id, time:observation.time});
    goal.phaseIndex++;
    const next = phaseOf(goal);
    if (!next && goal.plan.phases[goal.phaseIndex]) {
      // Preserve the rest of the original plan until evidence arrives or its review is due.
      goal.target = null;
      goal.route = [];
      goal.phaseReadyAt = null;
      goal.status = '等待可行条件';
      goal.reviewAt = observation.time + goal.plan.reviewMinutes * 60_000;
      return true;
    }
    if (!next) {
      const record = goal.planRecords?.at(-1);
      if (record?.status === '执行中') Object.assign(record, {status:'已完成', endedAt:observation.time, evidence:observation.id});
      return false;
    }
    goal.target = next.effect;
    goal.route = approvedRoute(goal) ?? [];
    goal.phaseReadyAt = observation.time + next.afterMinutes * 60_000;
    goal.status = next.kind === '用户反馈' ? '等待用户反馈' : '待实现';
    if (next.kind === '用户反馈') {
      goal.reviewAt = goal.phaseReadyAt + (goal.plan.reviewMinutes ?? 0) * 60_000;
    }
    return true;
  }
  function dueForExecution(goal, at) {
    return goal.target && (goal.phaseReadyAt ?? goal.plan?.readyAt ?? 0) <= at && inNexusPlanWindow(at,goal.plan?.weekly,goal.plan?.timeZone);
  }
  function blockPhase(goal, reason, {ability = null, evidence = null, time = now(), retry, awaitRevision} = {}) {
    goal.phaseBlocks ??= [];
    goal.phaseBlocks.push({index:goal.phaseIndex, reason, ability, evidence, time, ...(retry && {retry}), ...(awaitRevision && {awaitRevision:true})});
    goal.status = '阶段受阻';
  }
  function assessPhase(goal, observation, step) {
    if (!verifyPhaseEvidence) return '验收器未配置';
    try {
      const outcome = verifyPhaseEvidence(structuredClone(goal), structuredClone(observation), structuredClone(step));
      if (outcome === true) return '通过';
      if (outcome === false) return '未通过';
      // The receipt transaction is synchronous. Consume any rejected async verdict.
      if (typeof outcome?.then === 'function') Promise.resolve(outcome).catch(() => {});
      return '验收器未返回同步判断';
    } catch {
      return '验收器调用失败';
    }
  }
  function markUnknown(s, detail) {
    const pending = s.pending;
    if (pending.status === 'unknown' && pending.unknownAt != null) return;
    const time = now();
    Object.assign(pending, {status:'unknown', unknownAt:time, receiptBy:null, detail});
    s.practice.push({时间:time,步骤:pending.id,能力:pending.ability,目标编号:pending.goalId,结果:'动作结果待核对',说明:detail});
  }
  function notePracticeAuthorizationLoss(stepId) {
    const pending = state.pending;
    if (!state.running || pending?.id !== stepId) return;
    if (pending.authorizationLostAt != null && pending.authorizationRestoredAt == null) return;
    const at = now();
    change(s => {
      if (s.pending.status === 'unknown') {
        s.practice.push({时间:at,步骤:pending.id,能力:pending.ability,目标编号:pending.goalId,结果:'工具授权待核对'});
      }
      s.pending.authorizationLostAt = at;
      delete s.pending.authorizationRestoredAt;
      markUnknown(s, '工具授权已撤回或待核对，恢复后需重新查证');
    });
  }
  function notePracticeAuthorizationRestored(pending) {
    if (pending.authorizationLostAt == null || pending.authorizationRestoredAt != null) return;
    const at = Math.max(now(),pending.authorizationLostAt);
    change(s => {
      s.pending.authorizationRestoredAt = at;
      s.practice.push({时间:at,步骤:pending.id,能力:pending.ability,目标编号:pending.goalId,结果:'授权已恢复，等待重新查证'});
    });
  }
  function closeUnexecuted(s, status, evidence, beforeDispatchAuthorizationDenied = false, source = '本地用户') {
    const {id:stepId, ability, goalId} = s.pending;
    if (!s.blocked.includes(ability)) s.blocked.push(ability);
    s.practice.push({时间:now(),步骤:stepId,能力:ability,目标编号:goalId,
      结果:status==='denied'?'门禁拒绝':'未执行',
      ...(status === 'denied' && beforeDispatchAuthorizationDenied && {派发前授权受阻:true,能力级别:s.pending.level}), ...(evidence ? {核对来源:source,核对依据:evidence} : {})});
    const goal = s.goals.find(g => g.id===goalId && goalIsOpen(g));
    if (goal && phaseOf(goal)) blockPhase(goal,'动作没有执行',{ability});
    s.pending = null;
    return true;
  }
  function reserve(ability, target, goalId, phaseIndex, reservedAt, reflectionSources) {
    const step = {id:id(), ability:ability.id, level:ability.level, effect:ability.effect, goal:target, scope, ...(goalId ? {goalId} : {}), ...(phaseIndex != null ? {phaseIndex,reservedAt} : {})};
    change(s => {
      s.pending = {...step, status:'awaiting', ...(reflectionSources && {reflectionSources})};
    });
    return step;
  }
  function closeJudgmentTrace(s, status, detail) {
    const trace = s.judgmentTraces.at(-1);
    if (trace?.status === '判断中') Object.assign(trace, {status, endedAt:now(), detail});
  }
  return {
    start() {
      if (state.running) return;
      change(s => {
        s.running = true;
        closeJudgmentTrace(s,'已中断','上次运行未结束此判断');
        if (s.pending) markUnknown(s, '恢复时仍缺原动作的回执');
        if (feedbackGoalLimit !== undefined) s.feedbackGoalLimit = feedbackGoalLimit;
        if (configuredValues && JSON.stringify(configuredValues) !== JSON.stringify(s.coreValues.entries)) {
          s.coreValues.entries = [...configuredValues];
          s.coreValues.history.push({at:now(),entries:[...configuredValues]});
        }
      });
      generation++;
    },
    stop() {
      generation++;
      change(s => {
        s.running = false;
        closeJudgmentTrace(s,'已中断','行为环停止');
      });
    },
    snapshot:()=>structuredClone(state),
    observe:o=>change(s=>observe(s,o)),
    consider: ideal => considerAll([ideal]),
    considerAll,
    get generation() { return generation; },
    commit(target){if(!symbol(target))throw Error('invalid target');change(s=>{if(!s.commitments.includes(target))s.commitments.push(target)})},
    feedback(target,strength){if(!symbol(target)||!Number.isFinite(strength)||Math.abs(strength)>1)throw Error('invalid feedback');change(s=>{if(profile.growth)s.feedback[target]=Math.max(-1,Math.min(1,(s.feedback[target]??0)+strength/2))})},
    beginJudgment(basis) {
      if (!state.running || state.inputs[state.judgmentCursor]?.id !== basis || state.judgmentTraces.at(-1)?.status === '判断中') return null;
      return change(s => {
        const number = s.judgmentTraces.length + 1;
        s.judgmentTraces.push({number,basis,at:now(),status:'判断中',nodes:[]});
        return number;
      });
    },
    recordJudgmentNode(number, node, output, error) {
      const trace = state.judgmentTraces.at(-1);
      if (!state.running || trace?.number !== number || trace.status !== '判断中' || state.inputs[state.judgmentCursor]?.id !== trace.basis) return false;
      return change(s => {
        s.judgmentTraces.at(-1).nodes.push({node,output:structuredClone(output),at:now(),...(error ? {error} : {})});
        return true;
      });
    },
    recordJudgment(basis, status, detail, retry = null) {
      if (!state.running || state.inputs[state.judgmentCursor]?.id !== basis) return false;
      return change(s => {
        closeJudgmentTrace(s,status,detail);
        s.judgmentLog.push({basis, at:now(), status, detail, ...retry});
        if (retry) s.judgmentRetry = {basis, ...retry};
        if (status === '未允许判断') {
          s.judgmentRetry = null;
          s.judgmentCursor++;
        }
        return true;
      });
    },
    retryJudgment(basis) {
      if (!state.running || state.judgmentRetry?.basis !== basis || state.judgmentRetry.retryAt !== null ||
          state.inputs[state.judgmentCursor]?.id !== basis) return false;
      return change(s => {
        s.judgmentRetry = null;
        s.judgmentLog.push({basis, at:now(), status:'已请求重试'});
        return true;
      });
    },
    // Each training role commits its own result against the same analyzed observation.
    acceptTraining(basis, role, result, sources) {
      if (!state.running || !state.inputs.some(o => o.id === basis && o.purposeFlow) ||
          !['worldview-training','value-training','ideal-training'].includes(role)) return false;
      if (state.thoughts.find(t => t.basis === basis)?.training?.[role]) return true;
      return change(s => {
        let thought = s.thoughts.find(t => t.basis === basis);
        if (!thought) {
          thought = {basis,recordedAt:new Date(now()).toISOString(),state:{},...structuredClone(sources)};
          s.thoughts.push(thought);
        }
        thought.training ??= {};
        thought.training[role] = structuredClone(result);
        // Historical consumers read worldview rules and value entries from the thought state.
        if (role !== 'ideal-training') Object.assign(thought.state,structuredClone(result));
        return true;
      });
    },
    acceptPurpose(purpose, basis, {ordered = false} = {}) {
      const expected = ordered ? state.inputs[state.judgmentCursor] : state.recent.at(-1);
      if (!state.running || expected?.id !== basis) return false;
      const audience = goalAudience(expected);
      const eligible = goal => goalIsOpen(goal) && goalInAudience(goal, audience);
      const sameTarget = goal => !audience || ['愿望归属','期望改变的对象'].every(k => !purpose.state?.[k] || !goal.state?.[k] || purpose.state[k] === goal.state[k]);
      const withdrawing = purpose.state?.意向 === '撤回目的' && purpose.撤回目标编号 && purpose.撤回目标编号 !== '无关联';
      if (withdrawing && (!state.goals.some(g => g.id === purpose.撤回目标编号 && eligible(g)) ||
          purpose.state.接受程度 !== '接受' || expected.source === '记忆回看' || typeof purpose.原文 !== 'string' || !purpose.原文.trim() || !expected.text?.includes(purpose.原文))) return false;
      return change(s => {
        closeJudgmentTrace(s,'已采纳');
        s.purpose = {...structuredClone(purpose), ...(audience && {audience}), basis, recordedAt:new Date(now()).toISOString()};
        if (withdrawing) {
          const goal = s.goals.find(g => g.id === purpose.撤回目标编号);
          goal.withdrawal = {observation:basis, excerpt:purpose.原文, reason:purpose.撤回理由, at:now()};
          goal.status = '已撤回';
          s.purpose.goalId = goal.id;
        }
        s.judgmentCursor = ordered ? s.judgmentCursor + 1 : s.inputs.length;
        if (s.judgmentRetry?.basis === basis) {
          s.judgmentRetry = null;
          s.judgmentLog.push({basis, at:now(), status:'重试成功'});
        }
        if (purpose.目的) {
          // New judgments choose an existing ID explicitly. A shared title can describe
          // different starting points, beneficiaries and target states.
          const existing = s.goals.find(g => eligible(g) && sameTarget(g) && (g.id === purpose.已有目标编号 ||
            ((!purpose.理想编号 || audience) && g.目的 === purpose.目的 && (!audience || g.目标状态 === purpose.目标状态))));
          if (audience && existing) {
            s.purpose.目的 = existing.目的;
            s.purpose.已有目标编号 = existing.id;
          } else if (audience && purpose.已有目标编号) {
            s.purpose.已有目标编号 = '新目标';
          }
          const rootBasis = expected.rootBasis ?? basis;
          const feedbackCount = expected.parentGoalId ? s.goals.filter(g => g.rootBasis === rootBasis && g.parentGoalId).length : 0;
          if (!existing && expected.parentGoalId && feedbackCount >= s.feedbackGoalLimit) {
            s.purpose.suppression = {rootBasis, parentGoalId:expected.parentGoalId, limit:s.feedbackGoalLimit, reason:'同一信息引发的新目的已达到回路上限'};
          } else {
            const goal = existing ?? {id:id(),progress:[]};
            if (!existing) {
              Object.assign(goal,s.purpose,{rootBasis,parentGoalId:expected.parentGoalId,status:purpose.target ? '待实现' : purpose.plan ? '等待可行条件' : '待制定计划',reviewAt:purpose.plan?.reviewAt ?? null});
              s.goals.push(goal);
            }
            s.purpose.goalId = goal.id;
          }
        }
        if (purpose.state?.意向 === '沿用目的') {
          const existing = s.goals.find(goal => goal.id === purpose.已有目标编号 && eligible(goal) && sameTarget(goal));
          if (existing) {
            existing.observedProgress ??= [];
            existing.observedProgress.push({observation:basis,note:purpose.进展说明,at:now()});
            s.purpose.goalId = existing.id;
          }
        }
        const review = purpose.state?.回复核对;
        const owner = review && s.goals.find(g => g.id === expected.goalId);
        if (owner && expected.source === '定向留言' && expected.fact === 'feedback.submitted' &&
            owner.status === '等待用户反馈' && phaseOf(owner)?.kind === '用户反馈' &&
            expected.observationId === owner.phaseHistory.at(-1)?.evidence && expected.time >= owner.phaseReadyAt &&
            review.答复判定 === '满足达成证据' && typeof review.答复摘录 === 'string' && review.答复摘录.trim() && expected.text.includes(review.答复摘录)) {
          finishPhase(owner,expected);
          owner.status = '等待下次复查';
          owner.reviewAt = now() + reviewEveryMs;
        }
        const gap = purpose.state?.目的状态核验;
        const checked = gap && s.goals.find(g => g.id === gap.目标编号 && eligible(g) && sameTarget(g));
        if (checked) {
          const linked = expected.parentGoalId ? expected.parentGoalId === checked.id : purpose.已有目标编号 === checked.id;
          const submittedEvidence = expected.source === '用户验收材料' && expected.fact === 'goal.evidence' &&
            expected.goalId === checked.id && expected.parentGoalId === checked.id &&
            goalConfirmationEvidence(checked).some(step => step.observation === expected.observationId);
          // Equal observation times are possible for separate submissions. Break ties by admission order.
          const basisIndex = ordered ? state.judgmentCursor : s.inputs.findIndex(input => input.id === basis);
          const newer = s.inputs.find((input, index) => input.fact === expected.fact &&
            input.parentGoalId === expected.parentGoalId && input.routable !== false &&
            (input.time > expected.time || (input.time === expected.time && index > basisIndex)));
          const evidenced = linked && !newer && purpose.state.接受程度 === '接受' &&
            gap.目标状态 === (checked.目标状态 ?? checked.目的) && gap.达成条件 === checked.达成证据 &&
            typeof gap.依据原文 === 'string' && gap.依据原文.trim() && expected.text?.includes(gap.依据原文) &&
            expected.source !== '记忆回看' && expected.routable !== false;
          const passed = evidenced && !newer && gap.状态差判定 === '基本为零' &&
            checked.status !== '等待用户反馈' && !checked.plan?.phases?.slice(checked.phaseIndex ?? 0).some(p => p.execution?.kind === '用户反馈');
          const at = now();
          s.purpose.state.目的状态核验 = {...gap,核验时间:at,观测时间:expected.time,依据:basis,结果:passed ? '达成' : '保持进行中'};
          if (linked && newer) {
            Object.assign(s.purpose.state.目的状态核验, {待核对信息:newer.id, 后续处理:'已有新材料，保留本次核验并等待核对'});
          }
          if (passed) {
            checked.status = '已观察到结果';
            checked.resolution = {method:'状态差核验',observationId:basis,evidence:gap.依据原文,time:at};
          } else if (evidenced && gap.状态差判定 === '仍有差距' && checked.status === '等待用户验收' &&
                     (submittedEvidence || (!expected.parentGoalId && expected.source !== '实践观察')) &&
                     expected.time >= (checked.progress.at(-1)?.time ?? 0)) {
            checked.status = '等待下次复查';
            checked.reviewAt = at;
            s.purpose.state.目的状态核验.后续处理 = '新信息指出剩余差距，重新评估计划';
          }
        }
        const prior = audience && s.thoughts.find(t => t.basis === basis);
        if (prior?.training) {
          Object.assign(prior,structuredClone(s.purpose),{state:{...s.purpose.state,...prior.training['worldview-training'],...prior.training['value-training']}});
        } else s.thoughts.push(structuredClone(s.purpose));
        return true;
      });
    },
    unplannedGoal(at, permitted = () => true) {
      return structuredClone(state.goals.find(g => permitted(g) && !g.plan && !g.target && g.planFailure?.retryAt !== null && (g.planRetryAt ?? 0) <= at && goalIsOpen(g)) ?? null);
    },
    deferPlanning(goalId, at, error, attempt) {
      return change(s => {
        const goal = s.goals.find(g => g.id === goalId && goalIsOpen(g));
        if (!goal) return;
        goal.planErrors ??= [];
        goal.planFailure = {time:now(), detail:error, attempt, retryAt:at, status:at == null ? '规划待重试' : '规划失败'};
        goal.planErrors.push(goal.planFailure);
        if (goal.plan) goal.reviewAt = at;
        else goal.planRetryAt = at;
      });
    },
    retryPlanning(goalId) {
      const goal = state.goals.find(g => g.id === goalId && goalIsOpen(g));
      if (!state.running || goal?.planFailure?.retryAt !== null) return false;
      return change(s => {
        const owner = s.goals.find(g => g.id === goalId);
        owner.planErrors.push({time:now(), status:'已请求重试'});
        delete owner.planFailure;
        if (owner.plan) owner.reviewAt = now();
        else owner.planRetryAt = now();
        return true;
      });
    },
    dueGoal(at, permitted = () => true) {
      const due = state.goals.filter(g => permitted(g) && g.id !== state.pending?.goalId && goalIsOpen(g) && g.planFailure?.retryAt !== null && g.reviewAt != null && g.reviewAt <= at &&
        (!phaseOf(g) || (g.status === '阶段受阻' && g.phaseBlocks?.at(-1)?.reason !== '动作没有执行')));
      return structuredClone(due.sort((a,b) => a.reviewAt-b.reviewAt)[0] ?? null);
    },
    revisePlan(goalId, plan, basis, {initial = false, inputCount = state.inputs.length, sources, permittedObservation} = {}) {
      if (!state.running || state.pending?.goalId === goalId) return false;
      const existing = state.goals.find(g => g.id === goalId);
      if (!existing || !goalIsOpen(existing)) return false;
      if (initial) {
        if (existing.plan || existing.basis !== basis) return false;
      } else if (inputCount !== state.inputs.length) {
        return change(s => {
          s.planDraftHistory ??= [];
          s.planDraftHistory.push({goalId,basis,at:now(),plan:structuredClone(plan),reason:'复查期间收到新信息，先判断新信息'});
          return false;
        });
      } else if (basis !== latestPlanningInput(permittedObservation)?.id) return false;
      const updatingTail = Boolean(phaseOf(existing));
      if (updatingTail && existing.status !== '阶段受阻') return false;
      const effects = actions.map(action => action.effect);
      checkStages(plan, effects, feedbackEffects, true);
      if (updatingTail && !initial && state.judgmentCursor !== state.inputs.length) return false;
      if (updatingTail && stagedPlan(plan)) {
        // Earlier phases have real receipts. Check the combined order before preserving them.
        const phases = [...existing.plan.phases.slice(0,existing.phaseIndex), ...plan.phases];
        if (phases.length > 8) throw Error('too many phases after revision');
        checkStages({...plan,target:phases[0].execution.effect,phases},effects,feedbackEffects,true);
      }
      return change(s => {
        const goal = s.goals.find(g => g.id === goalId && goalIsOpen(g));
        if (!goal) return false;
        delete goal.planRetryAt;
        if (goal.planFailure || goal.planErrors?.at(-1)?.status === '已请求重试') {
          goal.planErrors.push({time:now(), status:'已收到规划结果'});
          delete goal.planFailure;
        }
        if (sources) goal.planSources = structuredClone(sources);
        goal.initialPlan ??= structuredClone(goal.plan ?? plan);
        if (initial && inputCount !== s.inputs.length) {
          goal.initialPlanReview = {basis, at:now(), status:'收到新信息，派发前需复查'};
          return false;
        }
        if (updatingTail) {
          goal.tailReviews ??= [];
          const applied = stagedPlan(plan);
          goal.tailReviews.push({basis,at:now(),fromPhase:goal.phaseIndex,applied,proposal:structuredClone(plan)});
          goal.reviewAt = plan.reviewAt;
          if (!applied) return false;
          const phases = [...goal.plan.phases.slice(0,goal.phaseIndex), ...plan.phases];
          goal.plan = {...plan, target:phases[0].execution.effect, route:goal.phaseIndex ? goal.plan.route : plan.route, phases};
          startPlanRecord(goal, goal.plan, basis, goal.phaseIndex);
          Object.assign(goal,{target:plan.target,route:plan.route,planBasis:basis,phaseReadyAt:plan.readyAt,status:'待实现'});
          return true;
        }
        if (s.purpose?.goalId === goal.id) Object.assign(s.purpose,{plan,target:plan.target,route:plan.route});
        Object.assign(goal,{plan,target:plan.target,route:plan.route,reviewAt:plan.reviewAt,planBasis:basis,status:plan.target ? '待实现' : '等待可行条件'});
        startPlanRecord(goal, plan, basis);
        goal.phaseIndex = stagedPlan(plan) ? 0 : null;
        goal.phaseReadyAt = stagedPlan(plan) ? plan.readyAt : null;
        if (stagedPlan(plan)) goal.phaseHistory ??= [];
        return true;
      });
    },
    receiveReply(goalId, observationId, note, at, submissionId) {
      if (submissionId !== undefined) {
        if (typeof submissionId !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(submissionId)) return false;
        const saved = state.inputs.find(o => o.fact === 'feedback.submitted' && o.submissionId === submissionId);
        if (saved) return saved.goalId === goalId && saved.observationId === observationId && saved.text === note;
      }
      const goal = state.goals.find(item => item.id === goalId);
      if (!state.running || goal?.status !== '等待用户反馈' || phaseOf(goal)?.kind !== '用户反馈' ||
          goal.phaseHistory.at(-1)?.evidence !== observationId || !Number.isSafeInteger(at) || at < goal.phaseReadyAt ||
          typeof note !== 'string' || !note.trim() || note.length > 480) return false;
      return change(s => {
        const event = {id:id(),fact:'feedback.submitted',source:'定向留言',actor:'本地用户',scope,time:at,
          present:true,confidence:1,text:note,goalId,observationId,...(submissionId ? {submissionId} : {}),parentGoalId:goalId,rootBasis:goal.rootBasis ?? goal.basis};
        observe(s,event);
        s.memoryQueue.push({...event,ability:'feedback.submission'});
        return true;
      });
    },
    confirmGoal(goalId, observationId, note, at, submissionId) {
      if (!state.running || !Number.isSafeInteger(at) || typeof note !== 'string' || !note.trim() || note.length > 480) return false;
      if (submissionId !== undefined) {
        if (typeof submissionId !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(submissionId)) return false;
        const saved = state.inputs.find(o => o.fact === 'goal.evidence' && o.submissionId === submissionId);
        if (saved) return saved.goalId === goalId && saved.observationId === observationId && saved.text === note.trim();
      }
      const goal = state.goals.find(item => item.id === goalId && goalIsOpen(item));
      if (!goal || phaseOf(goal) || !goalConfirmationEvidence(goal).some(step => step.observation === observationId)) return false;
      return change(s => {
        const event = {id:id(),fact:'goal.evidence',present:true,time:at,confidence:1,scope,
          source:'用户验收材料',text:note.trim(),goalId,observationId,...(submissionId ? {submissionId} : {}),
          rootBasis:goal.rootBasis ?? goal.basis,parentGoalId:goal.id};
        observe(s,event);
        s.memoryQueue.push({...event,ability:'goal.confirmation'});
        return true;
      });
    },
    noteMemoryFailure(id,error) {
      const reason = {code:error?.code ?? 'memory.admission.unknown',message:error?.message ?? '记忆保存尚未确认',
        hint:error?.hint ?? '检查宿主记忆存储，恢复后按原编号重试',retryable:error?.retryable ?? true};
      const previous = state.memoryAdmissions.at(-1);
      if (previous?.id === id && JSON.stringify(previous.error) === JSON.stringify(reason)) return;
      return change(s => s.memoryAdmissions.push({id,at:now(),status:'等待收录',error:reason}));
    },
    confirmMemory(id,reused=false,admissionId) {
      return change(s => {
        if (!s.memoryQueue.some(o => o.id === id)) return;
        s.memoryAdmissions.push({id,at:now(),status:'已收录',reused,...(admissionId ? {admissionId} : {})});
        s.memoryQueue = s.memoryQueue.filter(o => o.id !== id);
      });
    },
    configureValuePolicy(input) {
      const settings=valuePolicy(input);
      return change(s=>{
        s.valuePolicy.settings=settings;
        s.valuePolicy.history.push({at:now(),...settings});
        return {...settings};
      });
    },
    configureReview({enabled, intervalMs} = {}) {
      const validInterval = Number.isSafeInteger(intervalMs) && intervalMs > 0;
      if (typeof enabled !== 'boolean' || !(validInterval || (!enabled && intervalMs === null))) throw Error('invalid memory review settings');
      return change(s => {
        s.review.settings = {enabled, intervalMs};
        s.review.changes.push({at:now(), enabled, intervalMs});
        return {...s.review.settings};
      });
    },
    reviewObservation(o, cursor, at) {
      return change(s => {
        Object.assign(s.review, {at, cursor});
        return o ? observe(s, o) : false;
      });
    },
    configureIdle({enabled = state.idle.enabled, intervalMs = state.idle.intervalMs} = {}) {
      const hasInterval = Number.isSafeInteger(intervalMs) && intervalMs > 0;
      if (typeof enabled !== 'boolean' || !(hasInterval || (!enabled && intervalMs === null))) {
        throw Error('invalid idle information settings');
      }
      return change(s => {
        Object.assign(s.idle, {enabled, intervalMs, userConfigured:true});
        s.idle.changes.push({at:now(), enabled, intervalMs});
        return {...s.idle};
      });
    },
    nextInformation(at, {legacyChoices = true, permittedCapability = () => true, permittedObservation = () => true} = {}) {
      const idle = state.idle;
      if (!state.running || !idle.enabled || state.pending || !Number.isSafeInteger(at)) return null;
      if (!legacyChoices && state.judgmentCursor < state.inputs.length) return null;
      if (idle.lastAt !== null && at - idle.lastAt < idle.intervalMs) return null;
      if (state.goals.some(goalIsOpen)) return null;
      if (legacyChoices && choices().some(c => c.score > 0 && c.route?.length)) return null;
      const facts = new Set(state.observations.filter(o => o.present && o.routable !== false && permittedObservation(o)).map(o => o.fact));
      const sources = actions.filter(a => a.idleRead === true && !state.blocked.includes(a.id) &&
        a.needs.every(fact => facts.has(fact)) && permittedCapability(a.id, a.level) === true);
      if (!sources.length) return null;
      const source = sources[idle.cursor % sources.length];
      const step = {id:id(), ability:source.id, level:source.level, effect:source.effect, goal:'information.seek', scope, reservedAt:at};
      return change(s => {
        s.idle.lastAt = at;
        s.idle.cursor++;
        s.pending = {...step, status:'awaiting'};
        return step;
      });
    },
    opportunities(through = state.inputs.length, goalId = null, {idleOnly = false, directReadsOnly = idleOnly, permittedObservation} = {}) {
      if (idleOnly && !state.idle.enabled) return [];
      let observations = state.observations;
      if (through < state.inputs.length) {
        const facts = new Map();
        for (const observation of state.inputs.slice(0,through)) {
          if (observation.routable !== false && (facts.get(observation.fact)?.time ?? -Infinity) <= observation.time) facts.set(observation.fact, observation);
        }
        observations = [...facts.values()];
      }
      if (permittedObservation) observations = observations.filter(permittedObservation);
      const owner = state.goals.find(goal => goal.id === goalId);
      const lookupAbility = owner?.核实能力;
      const once = completedOnce(owner);
      const catalogue = lookupAbility || directReadsOnly
        ? actions.filter(a => a.idleRead === true && (!lookupAbility || a.id === lookupAbility)) : actions;
      // Direct reads with the same effect can answer different questions. Keep each
      // eligible ability visible to the judge, even when a cheaper route shares its effect.
      if (directReadsOnly || lookupAbility) {
        return catalogue.flatMap(action => {
          const route = routeTo(action.effect, observations, once, [action]);
          return route?.length === 1 ? [describe(route)] : [];
        });
      }
      return [...new Set(catalogue.map(a => a.effect))].flatMap(effect => {
        const route = routeTo(effect, observations, once, catalogue);
        return route?.length ? [describe(route)] : [];
      });
      function describe(route) {
        const last = route.at(-1);
        return {effect:last.effect, description:last.description ?? last.meanings?.map(m => m.description).join(' / ') ?? last.effect,
          prerequisites:[...last.needs], steps:route.map(a => a.id),
          ...(feedbackEffects.includes(last.effect) ? {requestsFeedback:true} : {})};
      }
    },
    reviewWaitingFeedback(at) {
      if (!state.running || !state.goals.some(g => g.status === '等待用户反馈' && g.reviewAt != null && g.reviewAt <= at)) return false;
      return change(s => {
        for (const goal of s.goals) {
          if (goal.status !== '等待用户反馈' || goal.reviewAt == null || goal.reviewAt > at) continue;
          goal.feedbackReview = {at, status:'未收到回复'};
          goal.reviewAt = null;
        }
        return true;
      });
    },
    nextForPurpose(at = now(), goalId = null, permitted = () => true, permittedObservation) {
      if (!state.running || state.pending || state.judgmentCursor < state.inputs.length) return null;
      const latest = latestPlanningInput(permittedObservation);
      if (permittedObservation) {
        if (!latest || (state.purpose?.basis !== latest.id && !state.thoughts.some(thought => thought.basis === latest.id))) return null;
      } else if (state.purpose?.basis !== latest?.id) return null;
      const observations = permittedObservation ? state.observations.filter(permittedObservation) : state.observations;
      for (const goal of state.goals) {
        if (!permitted(goal) || (goalId && goal.id !== goalId) || !['待实现','阶段受阻'].includes(goal.status) || !dueForExecution(goal, at)) continue;
        const catalogue = goal.核实能力 ? actions.filter(a => a.idleRead === true && a.id === goal.核实能力) : actions;
        const block = goal.status === '阶段受阻' && goal.phaseBlocks?.at(-1);
        if (block?.awaitRevision || (block?.ability && state.blocked.includes(block.ability))) continue;
        if (block?.retry && !state.practice.slice(block.retry.after).some(row =>
          row.效果 === block.retry.effect && row.观察到 === true && !['回执未满足阶段验收','阶段验收待核对'].includes(row.结果))) continue;
        const reviewed = approvedRoute(goal);
        const once = completedOnce(goal);
        const route = reviewed === null ? routeTo(goal.target,observations,once,catalogue)
          : remainingApprovedRoute(goal.target,reviewed,observations,once,catalogue);
        if (!route?.length || (goal.核实能力 && route.length !== 1)) {
          if (!block && (phaseOf(goal) || reviewed !== null)) {
            const reason = reviewed === null ? '阶段当前没有可用路径'
              : reviewed.length ? '已审核工具路线当前不可用' : '需补审当前阶段的工具路线';
            change(s => {
              const owner = s.goals.find(g => g.id === goal.id);
              if (reviewed !== null) owner.route = reviewed;
              blockPhase(owner, reason, {time:at});
            });
          }
          continue;
        }
        if (block) change(s => { s.goals.find(g => g.id===goal.id).status = '待实现'; });
        return reserve(route[0], goal.target, goal.id, goal.phaseIndex, at);
      }
      return null;
    },
    choices,
    pendingSourceGuard(id) {
      const pending = state.pending;
      if (pending?.id !== id) return () => false;
      const sources = pending.reflectionSources;
      return sources ? () => permitsReflection?.(sources) === true : () => true;
    },
    next() {
      if (!state.running || state.pending) return null;
      const goal = choices().find(c => c.score > 0 && c.route?.length);
      if (!goal) return null;
      const ideal = state.ideals.find(item => item.when === state.observations.find(o => o.id === goal.basis)?.fact && item.target === goal.target && item.value === goal.value);
      return reserve(actions.find(a => a.id === goal.route[0]),goal.target,undefined,undefined,undefined,ideal?.reflectionSources);
    },
    verifyNonExecution(stepId, evidence) {
      if (!state.running || state.pending?.id !== stepId || state.pending?.status !== 'unknown' ||
          typeof evidence !== 'string' || !evidence.trim() || evidence.length > 480) return false;
      return change(s => closeUnexecuted(s, 'not-executed', evidence.trim()));
    },
    receipt(stepId,status,{receiptBy = null, beforeDispatchAuthorizationDenied = false, detail = '适配器未确认动作结果'} = {}) {
      if (state.pending?.id !== stepId) return false;
      return change(s => {
        if (status !== 'denied' && status !== 'not-executed') {
          if (status === 'delivered') {
            if (s.pending.status !== 'unknown') Object.assign(s.pending,{status,receiptBy});
          } else markUnknown(s, detail);
          return true;
        }
        return closeUnexecuted(s,status,status === 'not-executed' ? detail : null,beforeDispatchAuthorizationDenied,'宿主实践回执');
      });
    },
    notePracticeAuthorizationLoss,
    result(stepId, o, {practiceArtifact, canAdmitPractice} = {}) {
      const pending = state.pending;
      if (!pending || pending.id !== stepId || !o || o.fact !== pending.effect ||
          (pending.reservedAt != null && o.time < pending.reservedAt) ||
          typeof o.id !== 'string' || !o.id || state.seen.includes(o.id)) return false;
      if (o.scope !== scope) throw Error('invalid observation scope');
      const emptyRead = pending.goal === 'information.seek' && o.present === true;
      if (typeof o.text !== 'string' || (!emptyRead && !o.text.trim())) return false;
      const authorized = () => {
        if (!canAdmitPractice) return true;
        const before = state;
        const allowed = canAdmitPractice(pending.ability,pending.level) === true;
        if (state !== before) return false;
        if (!allowed) notePracticeAuthorizationLoss(stepId);
        return allowed;
      };
      if (!authorized()) return false;
      if (canAdmitPractice) {
        notePracticeAuthorizationRestored(pending);
        // A queued observation from before the restored grant is not a fresh check.
        const restoredAt = state.pending.authorizationRestoredAt;
        if (restoredAt != null && (o.time <= restoredAt || o.time > now())) return false;
      }
      // Host verification may synchronously revoke authorization or stop this ring.
      const beforeVerification = state;
      const goal = state.goals.find(g => g.id === pending.goalId);
      const activePhase = goal && goalIsOpen(goal) && phaseOf(goal);
      const verdict = activePhase && o.present && pending.goal === o.fact
        ? assessPhase(goal, o, state.pending) : null;
      if (state !== beforeVerification || (verdict !== null && !authorized())) return false;
      return change(s => {
        if (s.pending.goal === 'information.seek' && typeof o.text === 'string' && o.present === true) {
          const text = o.text.trim();
          const unchanged = s.lastReadText[s.pending.ability] === text;
          s.lastReadText[s.pending.ability] = text;
          if (!text || unchanged) {
            s.seen.push(o.id);
            s.practice.push({时间:o.time,步骤:stepId, 能力:s.pending.ability, 来源:o.id, 结果:text ? '内容未变' : '暂无信息',回执原文:o.text});
            s.pending = null;
            return true;
          }
        }
        if (s.seen.includes(o.id)) return false;
        const goal = s.goals.find(g => g.id === s.pending.goalId);
        const owner = goal && goalIsOpen(goal) ? goal : null;
        const unverified = verdict !== null && verdict !== '通过';
        const unknownVerdict = unverified && verdict !== '未通过';
        const receiptResult = unknownVerdict ? '阶段验收待核对' : '回执未满足阶段验收';
        const failedPhase = activePhase && (!o.present || unverified);
        const recorded = {...o, ...(verdict && {phaseVerdict:verdict}), ...(failedPhase ? {routable:false} : {}),
          ...(goal ? {rootBasis:goal.rootBasis ?? goal.basis,parentGoalId:goal.id} : {})};
        observe(s,recorded);
        const retryEffect = !o.present && activePhase && actions.find(a => a.id === s.pending.ability)?.retryOnEffect;
        if (!o.present && !retryEffect) s.blocked.push(s.pending.ability);
        s.practice.push({时间:o.time,步骤:stepId,能力:s.pending.ability,目标编号:s.pending.goalId,效果:o.fact,观察到:o.present,来源:o.id,
          ...(practiceArtifact ? {产物:structuredClone(practiceArtifact)} : {}),
          ...(unverified ? {结果:receiptResult} : {})});
        s.memoryQueue.push({...structuredClone(recorded), ability:s.pending.ability});
        if (failedPhase) {
          blockPhase(owner,o.present ? receiptResult : '未观察到所需效果',
            {ability:s.pending.ability,evidence:o.id,time:o.time,awaitRevision:unverified,
              retry:retryEffect && {effect:retryEffect,after:s.practice.length}});
          s.pending = null;
          return true;
        }
        if (owner && o.present) {
          owner.progress.push({step:stepId, observation:o.id, effect:o.fact, time:o.time, ability:s.pending.ability});
          if (s.pending.goal === o.fact) {
            const phase = phaseOf(owner);
            if (phase && s.pending.phaseIndex !== owner.phaseIndex) throw Error('phase receipt does not match reservation');
            const advanced = phase && finishPhase(owner, o);
            if (advanced) {
              s.pending = null;
              return true;
            }
            const planRecord=owner.planRecords?.at(-1);
            if (!phase && planRecord?.status==='执行中') Object.assign(planRecord,{status:'已完成',endedAt:o.time,evidence:o.id});
            // The receipt settles a plan step. acceptPurpose checks the whole goal against evidence.
            if (phase && owner.plan.outcome === '达成目标') {
              owner.status = '等待用户验收';
              owner.reviewAt = null;
            } else {
              owner.status = '等待下次复查';
            }
          }
        }
        s.pending = null;
        return true;
      });
    },
    restorePracticeAuthorization(canResume) {
      if (!state.running) return;
      const pending = state.pending;
      if (pending) {
        if (canResume(pending.ability,pending.level) === true) notePracticeAuthorizationRestored(pending);
        else notePracticeAuthorizationLoss(pending.id);
        return;
      }
      for (const ability of new Set(state.blocked)) {
        const last = state.practice.findLast(row => row.能力 === ability);
        if (last?.结果 !== '门禁拒绝' || last.派发前授权受阻 !== true || canResume(ability,last.能力级别) !== true) continue;
        change(s => {
          s.blocked = s.blocked.filter(id => id !== ability);
          s.practice.push({时间:now(),步骤:last.步骤,目标编号:last.目标编号,能力:ability,结果:'授权恢复，可重试'});
        });
      }
    },
    reconsider(ability){change(s=>{s.blocked=s.blocked.filter(a=>a!==ability)})}
  };
}
