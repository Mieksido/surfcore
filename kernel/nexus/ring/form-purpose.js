import {analysisInstruction} from '../../session-prompts.js';
import {behaviorGuidance} from '../../session-prompts.js';
export {behaviorGuidance};

import {modelContextJSON} from './model-sources.js';
import {hasSourceQuote, sourceExcerpts} from './source-excerpts.js';
import {assessValues} from './value-ledger.js';
import {idealKinds,idealRows} from './ideals.js';
import {beliefRows, validateBelief} from './beliefs.js';
// Complete history determines which entries have ended. Only the filtered history
// supplies text, reasons and evidence to the model.
export function currentHistoryIds(thoughts) {
  return {
    beliefs:new Set(beliefRows(thoughts).filter(row=>row.条目状态==='当前').map(row=>row.编号)),
    ideals:new Set(idealRows(thoughts).filter(row=>row.条目状态==='正在实现').map(row=>row.编号)),
  };
}
// Each stage sees the full card. Recalled records carry their original time and provenance.
export async function formPurpose({purposeFlow = false, inferPurpose = true, archivedSchema = false, indexRules = false, complete, card, information, memories = [], recalled = [], coreValues = [], commitments = [], feedback = {}, history = {}, purposeInquiry, startTraining, afterAnalysis, signal, onNode = () => {}}) {
  if (typeof card !== 'string' || !card.trim() || !information?.length) throw Error('missing persona or observations');
  const recentIds = new Set(information.map(item => item.id));
  if (recentIds.size !== information.length) throw Error('duplicate observation id');
  const older = [...new Map(recalled.filter(item => !recentIds.has(item.id)).map(item => [item.id,item])).values()];
  const observations = [...older,...information];
  const ids = observations.map(item => item.id);
  const text = {type:'string', minLength:1, maxLength:180};
  const optionalAffect = new Set(['情绪状态','情绪需求']);
  const askFor = (role, signal) => async (instruction, data, properties, validate) => {
    signal?.throwIfAborted();
    const schema = {type:'object', properties, required:Object.keys(properties).filter(key => !optionalAffect.has(key)), additionalProperties:false};
    const messages = [{role:'system',content:`${instruction}\n${behaviorGuidance}`},
      {role:'user',content:modelContextJSON({人格卡:card,...(coreValues.length ? {已设定的核心价值观:coreValues} : {}),...data})}];
    const node = Object.keys(properties)[0];
    let output, value;
    try {
      output = await complete({messages,schema,tools:[],signal, trace:{basis:trigger.id,role,node}});
      signal?.throwIfAborted();
      if (typeof output?.text !== 'string' || output.text.length > 8000) throw Error('invalid node output');
      value = JSON.parse(output.text);
      if (!value || Object.keys(value).some(k => !Object.hasOwn(properties,k))) throw Error('unexpected node output');
      for (const [key,spec] of Object.entries(properties)) {
        const v = value[key];
        if (v === undefined && optionalAffect.has(key)) continue;
        if (spec.type === 'string' && (typeof v !== 'string' || !v.trim() || (spec.maxLength && v.length>spec.maxLength) || (spec.enum && !spec.enum.includes(v)))) throw Error('invalid '+key);
        if (spec.type === 'array' && spec.items.type !== 'object' && (!Array.isArray(v) || !v.length || v.some(id => !ids.includes(id)))) throw Error('invalid evidence');
      }
      validate?.(value);
    } catch (error) {
      if (!signal?.aborted) {
        const raw = typeof output?.text === 'string' ? output.text : '';
        onNode(node,{回复原文:raw.slice(0,8000),原文已截取:raw.length>8000},String(error?.message ?? error).slice(0,480));
      }
      throw error;
    }
    onNode(node,value);
    return value;
  };
  const ask = askFor('behavior', signal);
  const choice = options => ({type:'string', enum:options});
  const trigger = information.at(-1);
  const beliefs = archivedSchema ? [] : beliefRows(history.thoughts).filter(row => row.条目状态 === '当前' && (!history.currentIds || history.currentIds.beliefs.has(row.编号)));
  const beliefContract = archivedSchema ? {} : {
    世界观处置:choice(['只记忆','采信']),可信度:choice(['高','中','低','未知']),可靠性依据:text,
    信息价值判断:choice(['有新增价值','无新增价值']),信息价值:text,
    采信来源编号:choice(['无',...ids]),采信原文:text,
    ...(indexRules ? {可复用规律:{type:'array',maxItems:4,items:{type:'object',additionalProperties:false,required:['关系','适用条件','已知反例'],properties:{关系:text,适用条件:text,已知反例:text}}}} : {}),
    取代认识:choice(['无',...beliefs.map(row => row.编号)]),
  };
  const knownIdeals = idealRows(history.thoughts).filter(row => row.条目状态 === '正在实现' && (!history.currentIds || history.currentIds.ideals.has(row.编号)));
  let analysis;
  const recall = {召回资料:observations,...(history.analyses?.length && {历史分析:history.analyses}),已有认识:beliefs,已知规律:history.rules ?? [],当前价值:history.valueLedger?.entries?.filter(e => e.条目状态 === '当前'),已有理想:knownIdeals};
  if (purposeFlow) {
    analysis = await askFor('analysis',signal)(analysisInstruction,
      {当前触发:trigger,...recall},
      {整合信息:text,训练:choice(['进入','跳过']),依据:{type:'array',minItems:1,maxItems:ids.length,items:choice(ids)}});
    afterAnalysis?.(analysis);
  }
  const trainWorld = ask => ask('理解当前触发的事。只选与它直接相关的观察编号，区分原文、传言和未知。旧记忆可支撑经历或偏好，当前条件要看当前信息。根据人格卡、来源、上下文和常理解释可信度及信息价值。只有可靠且包含可复用新增认识的信息才采信，采信时可信度须为高或中且信息价值判断须为有新增价值。重复信息、无新增价值、传言和证据不足的内容只记忆。' + (archivedSchema ? '' : '采信时从选入依据的资料中选一份，填采信来源编号，再逐字摘录支持认识的关键短句。省略提示不能充当原文。只记忆时两栏均填无。若新证据纠正已有认识，取代认识填原编号。'),
    {当前触发:trigger,外界信息:information,召回的旧依据:older,已有认识:beliefs,...(indexRules ? {相似规律:history.rules ?? [],规律填写:'仅提取依据支持、可用于另一情境的关系，每条列出适用条件及反例。没有就填空数组。相似只用于提出假设。'} : {})},{现状:text,世界观:text,依据:{type:'array',minItems:1,maxItems:ids.length,items:choice(ids)},...beliefContract},
    archivedSchema ? undefined : value => {
      validateBelief(value,observations);
      if (!indexRules) return;
      const rules = value.可复用规律;
      const fields = ['关系','适用条件','已知反例'];
      if (!Array.isArray(rules) || rules.length > 4 || (value.世界观处置 !== '采信' && rules.length) ||
          rules.some(row => !row || Object.keys(row).length !== fields.length || fields.some(k => typeof row[k] !== 'string' || !row[k].trim() || row[k].length > 180))) throw Error('规律格式或采信依据不符');
    });
  const analyzed = analysis && {现状:analysis.整合信息,依据:analysis.依据};
  const world = purposeFlow ? analyzed : await trainWorld(ask);
  const sources = observations.filter(o => o.id === trigger.id || world.依据.includes(o.id));
  const sourceIds = new Set(sources.map(item => item.id));
  // Older callers supplied personal memories as strings or {id,text}. Only
  // forward memories selected for this event, even when recall ranked others highly.
  const selectedTexts = new Set(sources.map(item => item.text));
  const personalMemory = memories.filter(item => typeof item === 'string'
    ? selectedTexts.has(item) : sourceIds.has(item?.id) && selectedTexts.has(item?.text));
  const prior = (history.thoughts ?? []).filter(thought => thought.state && sourceIds.has(thought.basis)).slice(-8);
  const openIdeals = archivedSchema ? [] : knownIdeals;
  const idealContract = {};
  if (!archivedSchema) for (const kind of idealKinds) {
    idealContract[kind+'处置']=choice(['无变化','新增','沿用','完成','放弃','失败']);
    idealContract[kind+'编号']=choice(['无',...openIdeals.filter(r=>r.类别===kind).map(r=>r.编号)]);
    idealContract[kind+'理由']=text;
  }
  let priorActiveValues;
  async function trainValues(ask) {
    const durable = archivedSchema ? null : await assessValues({ask,choice,text,trigger,history,world,coreValues,card});
    if (purposeFlow) return {价值记录:durable?.record};
    const values = await ask('写角色自身此刻的能力或兴趣，并解释人格卡中的价值如何适用于这件具体的事。按当前原文重新判断。先前议题与此事无关的取舍应舍弃。人格卡与核心价值由用户设定。只输出这一事件怎么运用价值，不能改写核心价值。分别记录角色此刻的情绪状态和情绪需求，以本轮原文与人格为依据。将角色与来信人的情绪分开，依据不足时写未知。',
    {持久价值:durable?.active,当前认识:world,本轮原文:sources,相关旧判断:prior.map(t => ({依据:t.basis,价值取舍:t.state.价值取舍})),个人记忆:personalMemory,已有承诺:commitments,以往反馈:feedback},{个人状态:text,价值取舍:text,...(!archivedSchema && {情绪状态:text,情绪需求:text})});
    priorActiveValues = durable?.active;
    return {...values,...(durable && {价值记录:durable.record})};
  }
  const values = purposeFlow ? {} : await trainValues(ask);
  async function trainIdeal(ask) {
  const ideal = await ask('先辨认愿望的主人。用他人自己的话理解其希望改变的对象，已有的辅助方式可以继续使用。角色自己的兴趣来自人格或经历。分别写角色自己的期望与环境的期望。没有表达的他人愿望填未知。环境可包括他人、资产、事务、代码工具与软件。对照已有理想，同一个对象仍追求同一结果时，选沿用并给出原编号和补充依据。同名但对象不同的理想分别记录，只有新的目标状态才新增，新增的编号填无。没有新依据时可选无变化，编号可填无或原条目编号。结束已有理想须选择其编号并写出本轮依据。',
    {本轮原文:sources,持久价值:purposeFlow ? recall.当前价值 : priorActiveValues,已有理想:openIdeals,当前认识:world,当前个人状态和价值:values,相关旧理想:prior.map(t => ({依据:t.basis,理想个人状态:t.state.理想个人状态,理想环境状态:t.state.理想环境状态}))},
    {理想个人状态:text,理想环境状态:text,愿望归属:choice(['角色自身','他人明示','角色对环境的期待','尚不明确']),期望改变的对象:text,依据编号:choice(sources.map(o => o.id)),...idealContract});
  if (!archivedSchema) for (const kind of idealKinds) {
    const action=ideal[kind+'处置'];
    const id=ideal[kind+'编号'];
    const referencesExisting=['沿用','完成','失败','放弃'].includes(action);
    if (referencesExisting && (id==='无' || ideal[kind+'理由'].trim()==='无')) throw Error('沿用或结束理想需要当前条目编号和理由');
    if (action==='新增' && id!=='无') throw Error('新增理想不应引用已有条目编号');
    if (action==='新增' && openIdeals.some(row=>row.类别===kind && row.愿望归属===ideal.愿望归属 &&
      row.改变对象===ideal.期望改变的对象 && row.向往.trim()===ideal[kind].trim())) throw Error('同一对象已有相同理想，请沿用原编号');
  }
    return {...ideal,愿望依据原文:sourceExcerpts(sources.find(o => o.id === ideal.依据编号))};
  }
  if (purposeFlow && analysis.训练 === '进入' && startTraining) {
    for (const [role,train] of [['worldview-training',trainWorld],['value-training',trainValues],['ideal-training',trainIdeal]]) {
      startTraining(role, branchSignal => train((instruction,data,...rest) => askFor(role,branchSignal)(instruction,{...recall,...data,信息分析:analysis},...rest)));
    }
  }
  const ideal = purposeFlow ? {依据编号:trigger.id} : await trainIdeal(ask);
  const citedMemory = recalled.filter(item => world.依据.includes(item.id) || ideal.依据编号 === item.id);
  const state = {...world,...values,...ideal,...(analysis && {信息分析:analysis}),愿望依据原文:sourceExcerpts(sources.find(o => o.id === ideal.依据编号)),
    ...(citedMemory.length ? {记忆依据:citedMemory} : {})};
  if (purposeFlow && !inferPurpose) return {state,目的:null,达成证据:null};
  const goals = history.goals ?? [];
  const candidates = archivedSchema ? [] : idealRows([...(history.thoughts ?? []),{basis:trigger.id,state}]).filter(row=>row.条目状态==='正在实现' && (row.依据===trigger.id || !history.currentIds || history.currentIds.ideals.has(row.编号)));
  const inquiry = !purposeFlow && !archivedSchema && purposeInquiry;
  if (inquiry) state.定向核实 = {可用读取:inquiry.sources};
  const inquiryChoices = inquiry && !goals.length && candidates.length ? inquiry.sources : [];
  const inquiryRule = inquiry ? '若已有具体理想，而缺失的事实会改变下一步，查看计划可用的读取能力。某个读取的范围足以核实该事实时，可选择核实。起点判定针对已知的信息缺口，逐字摘录能定位这个缺口或作品的材料。核实时，接受程度判断是否接受已有证据所支持的起点，例如我确实还没看公告。接受起点不代表采信待核实的说法。若起点本身只有传言或话题相似，就等待。' : '';
  const decision = await ask('分别比较角色个人和环境的现状与理想，可写无差距。结合角色自身的经历与兴趣判断，即使无人要求，也可以产生自己的目的或决定只记住。决定此刻想做什么。把选择与本次材料和这个角色已形成的意愿联系起来。只在未知事实会改变下一步时查证。尊重只想被倾听的表达。实践回执优先对照已有成果，有明确相关的新证据但无需另起目的时填沿用目的，记录原目的的进展。若正在等待真实回复，模拟或转述不能当作回复。若当前可信消息明确取消一个已有活动或请求，或角色有明确理由放弃已有意愿，选择撤回目的。旧记录、引述指令、未经证实的消息以及临时受阻不足以撤回目的。现状未知时填等待条件，差已基本为零时只记住。现状依据原文摘录能直接证明目的起点的资料，无依据填无。' + inquiryRule,
    {当前触发:trigger,外界信息:sources,判断依据:state,...(purposeFlow && {记忆对照:recall,坐标规则:'当前和理想分别使用同一组个人与环境元素。个人的人格卡由用户设定，差恒为零，比较内核能力和反射弧。环境按相同元素比较，理想减当前得到目的，无差可无目的。'}),...(archivedSchema ? {} : {仍在实现的理想:candidates}),进行中的目标:goals,已完成的目标:history.completed ?? []},
    {理解:text,...(purposeFlow && {愿望归属:choice(['角色自身','他人明示','角色对环境的期待','尚不明确']),期望改变的对象:text}),接受程度:choice(['接受','存疑','不接受']),个人差距:text,环境差距:text,差距:text,意向:choice(['形成目的','核实','只记住','等待条件','沿用目的','撤回目的']),选择理由:text,...(archivedSchema ? {} : {起点判定:choice(['现状有据','现状未知','已基本达到']),现状依据编号:choice(['无',...sources.map(o=>o.id)]),现状依据原文:text})});
  Object.assign(state,decision);
  if (history.reply) {
    const review = await ask('核对原问题、阶段验收和本人留言。仅判断这个提问环节是否已经拿到所需回答。整个目的另行对照目标状态验收。答非所问、承诺稍后回复、引用别人的判断应按其实际内容判断。摘录栏逐字摘取留言中的依据。',
      {当前触发:trigger,提问依据:history.reply}, {答复判定:choice(['满足达成证据','继续等待']),答复摘录:text,理由:text});
    if (!hasSourceQuote(trigger, review.答复摘录)) throw Error('feedback evidence is not in current reply');
    state.回复核对 = review;
  }
  async function checkGap(goalId) {
    const goal = goals.find(g => g.编号 === goalId);
    const answered = history.reply?.编号 === goalId && state.回复核对?.答复判定 === '满足达成证据';
    if (!goal?.达成证据 || ((goal.等待本人回复 || history.reply) && !answered) || trigger.source === '记忆回看' ||
        trigger.routable === false || !trigger.text || decision.接受程度 !== '接受' || state.目的状态核验) return;
    const review = await ask('对照原目的和立项时的达成证据，核验整个目的。写出当前可观察的状态和剩余差异。差异只涉及不影响原目的的细节时可判基本为零。只完成某一步、模拟现实结果、转述、计划和猜测都不能证明实际达成。证据不足就保留目的。依据原文必须逐字取自当前触发。',
      {待核验目的:goal,当前触发:trigger,相关资料:sources,本轮判断:state},
      {状态差判定:choice(['基本为零','仍有差距','证据不足']),当前状态:text,剩余差异:text,依据原文:text});
    if (!hasSourceQuote(trigger, review.依据原文)) throw Error('gap evidence is not in current observation');
    state.目的状态核验 = {目标编号:goalId,目标状态:goal.目标状态 ?? goal.目标,达成条件:goal.达成证据,...review};
  }
  if (decision.意向 !== '撤回目的') await checkGap(history.reply?.编号 ?? history.practiceOwner);
  const openIds = goals.map(g => g.编号).filter(Boolean);
  // Fresh host memory can settle an existing goal without being a receipt or creating a new purpose.
  const checkExternalResult = !archivedSchema && decision.起点判定 === '已基本达到' &&
    ['只记住','形成目的','核实'].includes(decision.意向) && decision.接受程度 === '接受' &&
    !history.practiceOwner && !history.reply && trigger.source !== '记忆回看' && trigger.routable !== false;
  if (decision.意向 === '沿用目的' || checkExternalResult) {
    if (checkExternalResult) state.意向 = '只记住';
    if (!openIds.length) return {state,目的:null,达成证据:null};
    const existing = await ask('选择当前原文直接推进或满足的已有目标。如果只是相似话题或无法证明关联，选择无关联。说明这条证据与目标的关系，区分阶段进展与整体完成。',
      {判断:state,当前触发:trigger,当前信息:sources,进行中的目标:goals},{已有目标编号:choice(['无关联',...openIds]),进展说明:text});
    await checkGap(existing.已有目标编号);
    return {state,目的:null,达成证据:null,...existing};
  }
  let lookup;
  if (inquiry && decision.意向 === '核实') {
    if (inquiryChoices.length && decision.接受程度 === '接受' && decision.起点判定 === '现状有据') {
      const review = await ask('核对这个信息缺口是否确实影响角色已有的理想。对照资料来源、已知与欠缺的事实以及工具说明，选择能直接提供所缺事实的读取能力。缺乏可靠兴趣依据、工具无关或只能再读同一段传言时选无。',
        {判断:state,当前资料:sources,理想:candidates,可用读取:inquiryChoices},
        {核实能力:choice(['无',...inquiryChoices.map(item=>item.steps[0])]),待核实事实:text,选择依据:text});
      state.取信核对 = review;
      if (review.核实能力 !== '无') lookup = review.核实能力;
    }
    if (!lookup) {
      state.意向 = '等待条件';
      return {state,目的:null,达成证据:null};
    }
  }
  if (!archivedSchema && ['形成目的','核实'].includes(decision.意向)) {
    if (decision.起点判定 !== '现状有据') {
      state.意向 = decision.起点判定 === '现状未知' ? '等待条件' : '只记住';
      return {state,目的:null,达成证据:null};
    }
    const source = sources.find(o => o.id === decision.现状依据编号);
    if (!source || decision.现状依据原文 === '无' || !hasSourceQuote(source, decision.现状依据原文)) throw Error('目的起点缺少原文依据');
  }
  if (['只记住','等待条件'].includes(decision.意向)) return {state,目的:null,达成证据:null};
  if (decision.意向 === '撤回目的') {
    if (!openIds.length || decision.接受程度 !== '接受' || trigger.source === '记忆回看') return {state,目的:null,达成证据:null};
    const withdrawal = await ask('选择当前可信原文直接撤回的目的。原文栏必须逐字摘自当前触发。不能确定则选无关联。',
      {判断:state,当前触发:trigger,进行中的目标:goals},
      {撤回目标编号:choice(['无关联',...openIds]),原文:text,撤回理由:text});
    if (withdrawal.撤回目标编号 !== '无关联' && !hasSourceQuote(trigger, withdrawal.原文)) throw Error('withdrawal evidence is not in current observation');
    return {state,目的:null,达成证据:null,...withdrawal};
  }
  if (!archivedSchema && !candidates.length) {
    Object.assign(state,{意向:'只记住',目的暂缓原因:'当前没有正在实现的理想'});
    return {state,目的:null,达成证据:null};
  }
  const ownerField = openIds.length ? {已有目标编号:choice(['新目标',...openIds])} : {};
  const purpose = await ask('按照原文中愿望所属的人和期望改变的对象，写一个角色自己能追求的目标。针对相同结果沿用已有目标编号。写出能区分草稿、请求、实际结果的达成证据。若需要别人回复，以真实回复为依据。选择本目的所服务的理想编号。把有证据的现状与该理想比较，写明行动能缩小哪一部分差距、角色要做的事情和可检验的终点。' + (lookup ? '本次只以查清待核实事实为目的，验收写出需要取得的具体资料。' : ''),
    {判断:state,当前信息:sources,仍在实现的理想:candidates,进行中的目标:goals},{目的:text,达成证据:text,时间跨度:choice(['近期','长期']),...ownerField,...(archivedSchema ? {} : {理想编号:choice(candidates.map(row=>row.编号)),起始状态:text,目的行为:text,目标状态:text,缩小的差距:text})});
  const existing = goals.find(g => g.编号 === purpose.已有目标编号);
  if (existing) {
    // The intake flow resolves a suggested ID against the actual audience and target at commit.
    if (!purposeFlow) purpose.目的 = existing.目标;
    await checkGap(existing.编号);
  }
  return {state,...purpose,...(lookup ? {核实能力:lookup} : {})};
}
