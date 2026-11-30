function planTime(time) {
  return Number.isFinite(time) ? new Date(time).toJSON() ?? '时间未知' : '时间未知';
}
// Use a recorded terminal transition for older snapshots without a resolution receipt.
function goalEndTime(goal, history) {
  const withdrawn = goal.status === '已撤回';
  if (!withdrawn && goal.status !== '已观察到结果') return {};
  const receipt = withdrawn ? goal.withdrawal?.at : goal.resolution?.time ?? goal.confirmation?.at;
  const transition = history.findLast(entry => entry.fields?.status === goal.status);
  for (const time of [receipt, transition?.at]) {
    if (typeof time !== 'string' && typeof time !== 'number') continue;
    const iso = new Date(time).toJSON();
    if (iso) return {结束时间:iso};
  }
  return {结束时间:'时间未知'};
}
import {valueLedger} from './value-ledger.js';
import {idealRows} from './ideals.js';
import {beliefRows} from './beliefs.js';
const clock = minutes => String(Math.floor(minutes / 60)).padStart(2,'0') + ':' + String(minutes % 60).padStart(2,'0');
// A scoped decision history is the read model for the ring. Each row refers to an
// observation ID. Several interpretations can coexist across different rounds.
export function ringNodes(snapshot, card) {
  const nodes = Object.fromEntries(['信息','世界观','价值观','理想个人状态','理想环境状态','理解与差距','目的','思维与计划','实践','当前个人与环境'].map(key => [key, []]));
  const inputsById = new Map((snapshot.inputs ?? []).map(o => [o.id, o]));
  nodes.信息 = (snapshot.inputs ?? snapshot.recent ?? []).map(o => ({依据:o.id,来源:o.source ?? '观察',发布者:o.actor,原始来源:o.originalSource,原始发布者:o.originalActor,原记忆编号:o.originalMemoryId,原记忆:o.memoryId,原记忆时间:o.memoryAt,最初信息:o.rootBasis,来自目标:o.parentGoalId,关联提问:o.observationId,内容:o.text ?? o.fact,时间:o.time,...(o.routable === false ? {验证状态:o.phaseVerdict ?? '未通过阶段验收'} : {})}));
  const admissions = new Map();
  for (const item of snapshot.memoryAdmissions ?? []) {
    if (!admissions.has(item.id)) admissions.set(item.id,[]);
    admissions.get(item.id).push(item);
  }
  const queued = new Set((snapshot.memoryQueue ?? []).map(o => o.id));
  function memoryStatus(id) {
    const history = admissions.get(id);
    const latest = history?.at(-1);
    const status = queued.has(id) ? '等待收录' : latest?.status;
    if (!status) return {};
    return {记忆状态:status, ...(history ? {收录经过:history} : {}),
      ...(latest?.admissionId ? {宿主收录编号:latest.admissionId} : {})};
  }
  const recognition = new Map();
  for (const trace of snapshot.judgmentTraces ?? []) {
    const node = trace.nodes.find(stage => stage.node === '信息识别');
    if (node) recognition.set(trace.basis,node.output);
  }
  for (const row of nodes.信息) {
    Object.assign(row,memoryStatus(row.依据));
    const result = recognition.get(row.依据);
    if (result) Object.assign(row,{识别状态:result.state,关键事实:result.facts,记忆标签:result.tags});
  }
  nodes.当前个人与环境.push({人格卡:card,单条信息衍生目的上限:snapshot.feedbackGoalLimit});
  const configured = snapshot.coreValues?.entries ?? [];
  const latestConfig = snapshot.coreValues?.history?.at(-1);
  const configTime = JSON.stringify(latestConfig?.entries) === JSON.stringify(configured)
    ? latestConfig?.at : undefined;
  for (const value of configured) {
    nodes.价值观.push({核心价值观:value,来源:'人格配置',记录时间:configTime ?? '时间未知'});
  }
  for (const version of snapshot.coreValues?.history ?? []) nodes.价值观.push({记录时间:version.at,核心价值观配置:version.entries,来源:'人格配置变更'});
  if (snapshot.review?.settings) nodes.当前个人与环境.push({记忆回看:snapshot.review.settings,设置变更:snapshot.review.changes});
  if (snapshot.idle) nodes.当前个人与环境.push({空闲主动取信:{开启:snapshot.idle.enabled,间隔毫秒:snapshot.idle.intervalMs,上次尝试:snapshot.idle.lastAt},设置变更:snapshot.idle.changes});
  const traces = snapshot.judgmentTraces ?? [];
  const acceptedTraces = new Map(traces.filter(trace=>trace.status==='已采纳').map(trace=>[trace.basis,trace]));
  const stageNames = {
    人格价值条目:['价值观'], 价值判断:['价值观'], 现状:['世界观'], 个人状态:['价值观','当前个人与环境'], 理想个人状态:['理想个人状态','理想环境状态'],
    理解:['理解与差距'], 状态差判定:['理解与差距','目的'], 目的:['目的'], 答复判定:['理解与差距','目的'], 已有目标编号:['理解与差距'], 撤回目标编号:['理解与差距'],
  };
  const goalIds = new Set((snapshot.goals ?? []).map(goal => goal.id));
  const checksByGoal = new Map();
  for (const thought of snapshot.thoughts ?? []) {
    const s = thought.state;
    if (!s) continue;
    const accepted = acceptedTraces.get(thought.basis);
    const timeFor = key => accepted?.nodes.find(stage=>stageNames[stage.node]?.includes(key))?.at ?? thought.recordedAt;
    const add = (key, data) => nodes[key].push({依据:thought.basis,记录时间:timeFor(key),...data});
    if (s.世界观处置 !== '采信') add('世界观',{认识:s.世界观,处置:s.世界观处置,可信度:s.可信度,可靠性依据:s.可靠性依据,信息价值判断:s.信息价值判断,信息价值:s.信息价值,来源:s.依据,记忆依据:s.记忆依据});
    add('价值观',{本次应用:s.价值取舍,判断来源:s.依据});
    if (!s.理想个人状态处置) add('理想个人状态',{向往:s.理想个人状态,愿望归属:s.愿望归属,依据编号:s.依据编号,依据原文:s.愿望依据原文});
    if (!s.理想环境状态处置) add('理想环境状态',{向往:s.理想环境状态,改变对象:s.期望改变的对象,依据编号:s.依据编号,依据原文:s.愿望依据原文});
    add('当前个人与环境',{个人:s.个人状态,环境:s.现状});
    add('理解与差距',{理解:s.理解,采信:s.接受程度,差距:s.差距,意向:s.意向,个人差距:s.个人差距,环境差距:s.环境差距,理由:s.选择理由,起点判定:s.起点判定,现状依据编号:s.现状依据编号,现状依据原文:s.现状依据原文,目的暂缓原因:s.目的暂缓原因,沿用目标:thought.goalId,进展说明:thought.进展说明,撤回理由:thought.撤回理由,撤回依据原文:thought.原文});
    if (s.目的状态核验) {
      const row = {...s.目的状态核验,记录时间:s.目的状态核验.核验时间 ?? thought.recordedAt};
      add('理解与差距',row);
      if (row.目标编号 && row.状态差判定 && goalIds.has(row.目标编号)) {
        const checks = checksByGoal.get(row.目标编号) ?? [];
        checks.push({依据:thought.basis,...row});
        checksByGoal.set(row.目标编号, checks);
      } else {
        add('目的',row);
      }
    }
    if (s.回复核对) {
      const input = inputsById.get(thought.basis);
      const row = {回复核对:s.回复核对, 目标编号:input?.goalId, 关联提问:input?.observationId,
        记录时间:accepted?.nodes.find(stage => stage.node === '答复判定')?.at ?? thought.recordedAt};
      add('理解与差距', row);
      add('目的', row);
    }
    if (thought.suppression) add('目的',{拟议目的:thought.目的,状态:'回路上限',限制:thought.suppression});
    if (!snapshot.goals && thought.目的) add('目的',{希望:thought.目的,达成证据:thought.达成证据,状态:thought.status ?? '待实现'});
    if (!snapshot.goals && thought.target) add('思维与计划',{指向:thought.target,步骤:thought.route ?? []});
  }
  nodes.世界观.push(...beliefRows(snapshot.thoughts));
  for(const change of snapshot.valuePolicy?.history??[]) nodes.价值观.push({记录时间:change.at,证据门槛:{最少独立经历:change.minRoots,最短天数:change.minDays}});
  const values=valueLedger(snapshot.thoughts);
  nodes.价值观.push(...values.entries);
  for (const thought of snapshot.thoughts ?? []) {
    const change=thought.state?.价值记录;
    if (change?.retired) nodes.价值观.push({记录时间:thought.recordedAt,依据:thought.basis,来源:'人格配置重新核对',沿用条目:change.retained,归档条目:change.retired,新增条目:change.seeds});
  }
  for (const proposal of values.proposals) for (const event of proposal.history) {
    nodes.价值观.push({依据:event.basis,记录时间:event.at,新理念:proposal.text,接受理由:event.reason,实践验证:event.practice,验证原文:event.excerpt,验证说明:event.explanation,证据统计:event.assessment,最初信息:event.root,涉及条目:proposal.previous});
  }
  for (const row of idealRows(snapshot.thoughts)) nodes[row.类别].push(row);
  for (const trace of traces) {
    if (trace.status === '已采纳') continue;
    for (const stage of trace.nodes) {
      for (const key of stageNames[stage.node] ?? []) nodes[key].push({依据:trace.basis,记录时间:stage.at,判断序号:trace.number,
        状态:trace.status,...(stage.error ? {未采纳回复:stage.output,节点错误:stage.error} : {判断草稿:stage.output}),结束时间:trace.endedAt,说明:trace.detail});
    }
  }
  for (const event of snapshot.judgmentLog ?? []) {
    nodes.理解与差距.push({依据:event.basis,记录时间:event.at,状态:event.status,说明:event.detail,尝试次数:event.attempt,最早重试时间:event.retryAt});
  }
  for (const draft of snapshot.planDraftHistory ?? []) {
    nodes.思维与计划.push({目标编号:draft.goalId,立项信息:draft.basis,记录时间:draft.at,
      计划状态:'未采用',结束时间:draft.at,结束依据:draft.reason,计划:draft.plan});
  }
  const historyByGoal = Map.groupBy(snapshot.goalHistory ?? [], entry => entry.goalId);
  for (const g of snapshot.goals ?? []) {
    const p = g.plan;
    const versions = historyByGoal.get(g.id) ?? [];
    nodes.目的.push({编号:g.id,目标:g.目的,理想编号:g.理想编号,缩小的差距:g.缩小的差距,起始状态:g.起始状态,目的行为:g.目的行为,目标状态:g.目标状态,起点原文:g.state?.现状依据原文,记录时间:g.recordedAt ?? versions[0]?.at,立项信息:g.basis,记忆依据:g.state?.记忆依据,最初信息:g.rootBasis,来自目标:g.parentGoalId,变更记录:versions,...(checksByGoal.has(g.id) ? {历次状态差核验:checksByGoal.get(g.id)} : {}),达成证据:g.达成证据,时间跨度:g.时间跨度 ?? p?.horizon ?? '待判断',状态:g.status,撤回经过:g.withdrawal,...(g.resolution?.method ? {完成方式:g.resolution.method,达成依据原文:g.resolution.evidence} : {}),...goalEndTime(g,versions),...(g.confirmation?.method === '答复判断' ? {完成方式:'答复判断',达成依据原文:g.confirmation.excerpt,关联提问:g.confirmation.observationId} : g.confirmation ? {用户验收:g.confirmation.note} : {}),待回复复查:g.feedbackReview,回复凭据:g.confirmation?.replyId,外部进展:g.observedProgress,阶段记录:g.progress?.map(r => `${r.effect} · ${r.observation}`) ?? [],阶段回执编号:g.progress?.map(r=>r.observation).filter(Boolean) ?? []});
    for (const version of g.planRecords ?? []) {
      nodes.思维与计划.push({目标:g.目的,目标编号:g.id,计划版本:version.number,记录时间:version.at,
        计划状态:version.status,结束时间:version.endedAt,结束依据:version.evidence ?? version.reason,
        立项信息:version.basis,计划:version.plan});
    }
    if (g.initialPlanReview) nodes.思维与计划.push({目标:g.目的,目标编号:g.id,记录时间:g.initialPlanReview.at,首次计划:g.initialPlan,首份计划复查:g.initialPlanReview});
    if (g.planErrors?.length) nodes.思维与计划.push({目标:g.目的,目标编号:g.id,记录时间:g.planErrors.at(-1)?.time,当前状态:g.planFailure?.status,规划记录:g.planErrors});
    const actionReview = p?.phases?.[g.phaseIndex]?.actionReview ?? (g.phaseIndex == null || g.phaseIndex === 0 ? p?.actionReview : undefined);
    if (p) nodes.思维与计划.push({目标:g.目的,目标编号:g.id,记录时间:versions.findLast(entry=>entry.fields.plan)?.at,历次计划:versions.filter(entry => entry.fields.plan).map(entry => ({时间:entry.at,计划:entry.fields.plan})),做法:p.method,首次计划:g.initialPlan,当前阶段:p.phases?.[g.phaseIndex] ? g.phaseIndex + 1 : undefined,
      阶段回执:g.phaseHistory,阶段受阻记录:g.phaseBlocks,剩余阶段修订:g.tailReviews,等待复查记录:g.feedbackReview,
      当前阶段最早执行:g.phaseReadyAt == null ? undefined : planTime(g.phaseReadyAt),阶段安排:(p.phases ?? []).map((f,i)=>[String(i+1)+'. '+f.method,f.cadence,f.evidence && '验收 '+f.evidence].filter(Boolean).join(' · ')),周期:p.cadence,行动条件:p.condition,
      执行时段:p.weekly ? `每周${'一二三四五六日'[p.weekly.day-1]} ${clock(p.weekly.from)} 至 ${clock(p.weekly.until)}（${p.timeZone}）` : '按本次计划安排',
      ...(actionReview ? {行动审核:actionReview.reason,审核选用:actionReview.selected ?? '等待复查'} : {}),里程碑:p.milestone,行动窗口:planTime(p.readyAt),下次复查:planTime(p.reviewAt),步骤:g.route ?? p.route});
  }
  const dispatchByStep = Map.groupBy(snapshot.dispatchHistory ?? [], item=>item.step);
  nodes.实践 = (snapshot.practice ?? []).map(row => {
    const observation = inputsById.get(row.来源);
    const dispatch = dispatchByStep.get(row.步骤);
    return {...row,...memoryStatus(row.来源),...(dispatch ? {派发经过:dispatch} : {}),
      ...(observation ? {记录类别:observation.source,回执原文:observation.text,阶段验收:observation.phaseVerdict ?? (observation.routable===false?'未通过':observation.present===false?'未观察到预期效果':'见回执')} : {})};
  });
  const pending = snapshot.pending;
  if (pending) {
    const history=dispatchByStep.get(pending.id) ?? [];
    const activeStep={步骤:pending.id,目标编号:pending.goalId,能力:pending.ability,
      时间:history.at(-1)?.at ?? pending.unknownAt ?? pending.reservedAt,派发经过:history,
      派发状态:pending.status,执行情况:({awaiting:'已预留，等待适配器确认',delivered:'已投递，等待结果',unknown:'结果待核对'})[pending.status],预期效果:pending.effect};
    const existing=nodes.实践.find(row=>row.步骤===pending.id);
    if (existing) Object.assign(existing,activeStep);
    else nodes.实践.push(activeStep);
  }
  for (const goal of snapshot.goals ?? []) {
    const versions=goal.planRecords ?? [];
    for (const [n,version] of versions.entries()) {
      const phases=version.plan.phases ?? [];
      const isCurrent=version.status==='执行中' && n===versions.length-1;
      const canWaitForConditions = phases[0]?.execution != null ||
        (version.plan.target === null && !version.plan.validationError);
      // Old revisions recorded the first rewritten stage in the tail review.
      const revision=goal.tailReviews?.find(r=>r.applied && r.basis===version.basis && r.at===version.at);
      for (let index=version.fromPhase ?? revision?.fromPhase ?? 0;index<phases.length;index++) {
        const phase=phases[index];
        const conditional = phase.execution === null && canWaitForConditions;
        if (!phase.execution && !conditional) continue;
        const finished=goal.phaseHistory?.find(entry=>entry.index===index && (entry.planVersion!=null
          ? entry.planVersion===version.number : versions.length===1));
        const liveStep=isCurrent && pending?.goalId===goal.id && pending.phaseIndex===index ? pending : null;
        let status='历史状态待核对';
        if (finished) status='已完成';
        else if (liveStep) status=liveStep.status==='unknown' ? '执行结果待核对' : '已预留';
        else if (isCurrent && conditional) status='等待条件';
        else if (isCurrent && index===goal.phaseIndex && goal.status==='阶段受阻') status='阶段受阻';
        else if (isCurrent && index>=goal.phaseIndex) status=phase.execution.kind==='用户反馈' && goal.status==='等待用户反馈' && index===goal.phaseIndex ? '等待本人回复' : '待做';
        else if (!isCurrent && version.fromPhase!=null) status='随计划终止';
        nodes.实践.push({步骤:`${goal.id}/v${version.number}/${index+1}`,目标编号:goal.id,计划版本:version.number,
          实践状态:status,时间:version.at,结束时间:finished?.time ?? (!isCurrent ? version.endedAt : undefined),
          阶段:index+1,类别:phase.execution?.kind ?? '计划中的后续步骤',做法:phase.method,验收条件:phase.evidence,周期:phase.cadence,
          行动条件:conditional ? version.plan.condition : undefined,
          计划效果:phase.execution?.effect,计划工具路线:phase.route,派发编号:liveStep?.id,回执依据:finished?.evidence});
      }
    }
  }
  const timestamp = row => {
    const at = typeof row.记录时间 === 'number' ? row.记录时间 : Date.parse(row.记录时间);
    return Number.isFinite(at) ? at : -1e20;
  };
  for (const key of ['世界观','价值观','理想个人状态','理想环境状态','理解与差距','目的','思维与计划','当前个人与环境']) {
    // Configuration headers and old undated entries stay above the timeline.
    nodes[key].sort((a,b) => timestamp(a) - timestamp(b));
  }
  return structuredClone(nodes);
}
