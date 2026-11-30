import {hasSourceQuote} from './source-excerpts.js';
import {createHash} from 'node:crypto';
// Each change is attached to an accepted thought. The same ledger is exposed to
// subsequent judgments and to the inspector, including the original evidence.
export const defaultValuePolicy = Object.freeze({minRoots:3, minDays:30});
export function valuePolicy({minRoots, minDays} = {}) {
  if (!Number.isSafeInteger(minRoots) || minRoots < 2 || !Number.isSafeInteger(minDays) || minDays < 1 || !Number.isSafeInteger(minDays * 86400000)) throw Error('invalid value evidence policy');
  return {minRoots, minDays};
}

// Use each independent experience once, on the first occasion it was accepted.
// Older events without an audited origin remain visible in the proposal history.
function measure(events, policy) {
  const first = new Map();
  for (const e of events) {
    if (e.firsthand && Number.isFinite(e.acceptedAt) && !first.has(e.root)) first.set(e.root,e.acceptedAt);
  }
  const times = [...first.values()];
  const spanMs = times.length ? Math.max(...times) - Math.min(...times) : 0;
  return {roots:first.size,spanMs,practice:events.some(e=>e.firsthand && e.practice && e.excerpt),policy};
}
export function valueConfigId(card,coreValues) {
  return createHash('sha256').update(JSON.stringify([card,[...new Set(coreValues)].sort()])).digest('hex');
}
export function valueLedger(thoughts = []) {
  const entries = new Map(), proposals = new Map();
  let configId;
  for (const thought of thoughts) {
    const {basis,recordedAt,state}=thought;
    const change=state?.价值记录;
    if (!change) continue;
    const retirementReason=configId ? '用户人格配置换版' : '首次核对旧档人格配置';
    if (change.configId) configId=change.configId;
    for (const id of change.retired ?? []) {
      const entry=entries.get(id);
      if (entry?.条目状态==='当前') Object.assign(entry,{条目状态:'已过期',结束时间:recordedAt,取代依据:basis,结束原因:retirementReason});
    }
    for (const [i,seed] of (change.seeds ?? []).entries()) {
      const id=`${basis}/v${i+1}`;
      entries.set(id,{编号:id,核心价值观:seed.text,人格依据:seed.quote,记录时间:recordedAt,依据:basis,条目状态:'当前'});
    }
    if (!change.acceptance) continue;
    const event=change.acceptance;
    const proposal=proposals.get(event.id) ?? {id:event.id,previous:event.previous,text:event.text,history:[]};
    proposal.history.push({...event,at:recordedAt,basis});proposals.set(event.id,proposal);
    if (change.adopted && entries.get(proposal.previous)?.条目状态==='当前') {
      Object.assign(entries.get(proposal.previous),{条目状态:'已过期',结束时间:recordedAt,取代依据:basis});
      const id=`${basis}/change`;
      entries.set(id,{编号:id,核心价值观:proposal.text,依据:basis,记录时间:recordedAt,条目状态:'当前',演变依据:structuredClone(proposal.history)});
    }
  }
  return {configId,entries:[...entries.values()],proposals:[...proposals.values()]};
}
// Initial card-only judgments receive the persona configuration alone. Later revisions
// and practice-based adoptions also read history and require its authorization.
export function scopedValueLedger(allThoughts, visibleThoughts, configId) {
  if (allThoughts.length === visibleThoughts.length) return valueLedger(visibleThoughts);
  const visible = new Set(visibleThoughts.map(t => t.basis));
  const aliases = new Map();
  const projected = [];
  for (const thought of allThoughts) {
    if (visible.has(thought.basis)) {
      projected.push(thought);
      continue;
    }
    const change = thought.state?.价值记录;
    if (change?.configId !== configId || !change.seeds?.length || change.retired || change.retained || change.acceptance) continue;
    projected.push({basis:thought.basis, state:{价值记录:{configId, seeds:change.seeds}}});
    for (const [index] of change.seeds.entries()) {
      aliases.set(`${thought.basis}/v${index+1}`, `人格配置偏好/${aliases.size+1}`);
    }
  }
  const truth = valueLedger(allThoughts);
  const current = new Set(truth.entries.filter(e => e.条目状态 === '当前').map(e => e.编号));
  const ledger = valueLedger(projected);
  ledger.entries = ledger.entries.filter(e => current.has(e.编号) && e.条目状态 === '当前');
  ledger.aliases = aliases;
  ledger.configId = truth.configId;
  ledger.partial = ledger.entries.length < current.size;
  return ledger;
}
export async function assessValues({ask,choice,text,trigger,history,world,coreValues,card}) {
  const ledger=history.valueLedger ?? valueLedger(history.thoughts);
  const active=ledger.entries.filter(e=>e.条目状态==='当前');
  const record={};
  const configId=valueConfigId(card,coreValues);
  const alias = id => ledger.aliases?.get(id) ?? id;
  const entryId = id => active.find(e => alias(e.编号) === id)?.编号;
  const showEvent = event => ({...event, previous:alias(event.previous)});
  const showEntry = entry => {
    if (ledger.aliases?.has(entry.编号)) return {编号:alias(entry.编号), 核心价值观:entry.核心价值观, 人格依据:entry.人格依据, 条目状态:entry.条目状态};
    if (entry.演变依据) return {...entry, 演变依据:entry.演变依据.map(showEvent)};
    return entry;
  };
  // Defer reconciliation with unavailable entries. Leave the audit ledger intact.
  if (ledger.partial && (!active.length || configId !== ledger.configId)) return {record,active:configId === ledger.configId ? active.map(e=>e.核心价值观) : coreValues};
  if (!active.length || configId!==ledger.configId) {
    const revision=active.length>0;
    const instruction=revision
      ? '用户配置需要重新核对。逐项比较这次完整人格卡、用户指定的核心价值与当前持久条目。仍相容且继续适用的旧条目（包括实践形成的价值）逐行列在沿用编号。其余旧条目归入历史。新增或改写的偏好列在人格价值条目；保留的内容不重复新增。两栏均可填无。'
      : '按人格卡指定价值及体现性格的原句，拆成具体的持久偏好。';
    const field={type:'string',minLength:1,maxLength:4000};
    const seeds=await ask(instruction+' 人格价值条目每行用一个制表符分隔「逐字原句」与「具体偏好」，引用人格卡或核心配置，优先尊重用户明确指定的价值。',
      revision ? {换版前条目:active.map(showEntry)} : {},{人格价值条目:field,...(revision?{沿用编号:field}:{})});
    const keep=revision && seeds.沿用编号!=='无' ? seeds.沿用编号.trim().split(/\r?\n/).map(id=>entryId(id.trim())) : [];
    const known=new Set(active.map(e=>e.编号));
    if (keep.some(id=>!known.has(id)) || new Set(keep).size!==keep.length) throw Error('沿用编号须对应当前价值条目');
    record.seeds=revision && seeds.人格价值条目.trim()==='无' ? [] : seeds.人格价值条目.trim().split(/\r?\n/).map(line=>{
      const [quote,item,...extra]=line.split('\t').map(s=>s.trim());
      if (!quote || !item || extra.length || !(card.includes(quote)||coreValues.some(v=>v.includes(quote)))) throw Error('人格价值需引用角色原文');
      return {quote,text:item};
    });
    const values=[...active.filter(e=>keep.includes(e.编号)).map(e=>e.核心价值观),...record.seeds.map(s=>s.text)];
    if (!values.length || new Set(values).size!==values.length) throw Error('请给出当前价值，避免重复条目');
    record.configId=configId;
    if (revision) {
      record.retired=active.filter(e=>!keep.includes(e.编号)).map(e=>e.编号);
      record.retained=keep;
    }
    return {record,active:values};
  }
  const open=ledger.proposals.filter(p=>active.some(v=>v.编号===p.previous));
  const answer=await ask('判断本次是应用现有价值，还是角色本人经过理解后接受了与某一现有价值冲突的理念。听到、照做、复述均不足以表示接受。同一新理念沿用已有提案编号。长期形成的判断需结合历次接受的时间、来源、人格和实践验证。实践验证只引用确实检验该理念的成功回执，摘录直接显示该效果的原句，并说明结果为何支持新理念。其他情况填无。',
    {当前信息:trigger,认识:world,持有价值:active.map(showEntry),接受经过:open.map(p=>({...p,previous:alias(p.previous),history:p.history.map(showEvent)})),证据门槛:history.valuePolicy??defaultValuePolicy,本次实践:history.practiceReceipt??null},
    {价值判断:choice(['维持','理解并接受冲突理念']),涉及价值:choice(['无',...active.map(v=>alias(v.编号))]),延续提案:choice(['新提案',...open.map(p=>p.id)]),新理念:text,接受理由:text,实践验证:choice(['无','本次实践验证了新理念']),实践原文:text,验证说明:text,形成判断:choice(['尚在观察','经长期理解后采纳'])});
  if (answer.价值判断==='维持') return {record,active:active.map(e=>e.核心价值观)};
  const previous=active.find(e=>alias(e.编号)===answer.涉及价值);
  const prior=open.find(p=>p.id===answer.延续提案);
  if (!previous || (prior && prior.previous!==previous.编号)) throw Error('价值变化缺少对应的现有条目');
  const acceptance={id:prior?.id??trigger.id,previous:previous.编号,text:prior?.text??answer.新理念,reason:answer.接受理由,
    firsthand:trigger.fact!=='memory.revisited' && trigger.source!=='记忆回看' && trigger.routable!==false,acceptedAt:history.judgedAt,root:trigger.rootBasis??trigger.memoryId??trigger.id,atSource:trigger.memoryAt??trigger.time,review:answer.形成判断};
  if (answer.实践验证!=='无') {
    if (!history.practiceReceipt || history.practiceReceipt.来源!==trigger.id || history.practiceReceipt.观察到!==true || trigger.routable===false) throw Error('价值验证缺少成功实践回执');
    if (!acceptance.firsthand || answer.实践原文==='无' || !hasSourceQuote(trigger, answer.实践原文) || answer.验证说明==='无') throw Error('价值验证需引用实践结果原文并解释关联');
    Object.assign(acceptance,{practice:trigger.id,excerpt:answer.实践原文,explanation:answer.验证说明});
  }
  const evidence=[...(prior?.history??[]),acceptance];
  const policy=valuePolicy(history.valuePolicy??defaultValuePolicy);
  const stats=measure(evidence,policy);
  const adopted=answer.形成判断==='经长期理解后采纳' && stats.roots>=policy.minRoots && stats.spanMs>=policy.minDays*86400000 && Boolean(stats.practice);
  acceptance.assessment={...stats,adopted};
  record.acceptance=acceptance;record.adopted=adopted;
  return {record,active:active.map(e=>adopted&&e.编号===previous.编号?acceptance.text:e.核心价值观)};
}
