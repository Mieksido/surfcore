import {createHash} from 'node:crypto';
import {beliefRows} from '../ring/beliefs.js';
import {idealRows} from '../ring/ideals.js';
import {valueLedger} from '../ring/value-ledger.js';
import {goalIsOpen} from '../ring/index.js';
import {isOwnerMemoryViewer,makeRecord} from '../../memory/identity.js';
import {withExpiry} from '../../memory/vector/node-tags.js';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const time = v => typeof v === 'number' ? v : Date.parse(v) || 0;

// Project only committed node entries. Keep the historical rule evidence ID so previously
// recorded judgments can still validate their source after the host switches stores.
export function nodeRecords(snapshot, {origin, persona, scope, viewer}) {
  const {thoughts = [], goals = []} = snapshot;
  const byBasis = new Map(thoughts.map(t => [t.basis,t]));
  const sources = new Map((snapshot.inputs ?? []).map(input => [input.id,input.from]));
  const rows = [];
  function add(node, key, basis, text, expired, detail = {}) {
    if (typeof text !== 'string' || !text.trim()) return;
    const thought = byBasis.get(basis);
    const proof = detail.rule && thought?.projectionProof?.length ? thought.projectionProof : null;
    const id = proof ? 'derived/v1/worldview/'+hash([origin,basis,detail.rule,proof]) : 'node/v1/'+hash([origin,node,key,text]);
    const at = time(detail.at ?? thought?.recordedAt);
    const tags = [node,'scope:source-only','nexus.no-review'];
    if (detail.category) tags.push(detail.category);
    if (detail.configuredValue) tags.push('人格配置');
    const from = isOwnerMemoryViewer(viewer) && sources.get(basis) || {adapter:viewer.adapter, channel:scope, kind:viewer.kind};
    const row = makeRecord({text, silent:true, source:'system', tags, from:{...from, at}});
    if (!at) row.from.at = null;
    rows.push({...row,id,tags:withExpiry(row.tags,expired),nodeMemory:{origin,persona,basis,expired,proof,...detail}});
  }
  for (const belief of beliefRows(thoughts)) {
    const basis = belief.编号, state = byBasis.get(basis).state, expired = belief.条目状态 !== '当前';
    const rules = state.可复用规律 || [];
    if (!rules.length) add('世界观',basis,basis,belief.认识,expired);
    for (const rule of rules) add('世界观',[basis,rule],basis,[rule.关系,rule.适用条件,rule.已知反例].filter(Boolean).join('\n'),expired,{rule});
  }
  // Values explicitly supplied by the owner exist before the first judgment.
  const config = snapshot.coreValues;
  for (const value of config?.entries ?? []) {
    const version = config.history?.findLast(entry => entry.entries.includes(value));
    add('价值观', ['profile', value], null, value, false, {configuredValue:value, at:version?.at});
  }
  for (const item of valueLedger(thoughts).entries) add('价值观',item.编号,item.依据,item.核心价值观,item.条目状态 !== '当前');
  for (const item of idealRows(thoughts)) {
    const category = item.类别 === '理想个人状态' ? '个人状态' : '环境状态';
    add('理想',item.编号,item.依据,item.类别+'：'+item.向往,item.条目状态 !== '正在实现',{category});
  }
  const inventory = snapshot.inventory;
  const enabled = value => value === true ? '启用' : value === false ? '禁用' : '状态未知';
  for (const item of inventory?.personal?.abilities?.items ?? []) {
    add('当前状态',['内核能力',item.id],null,`内核能力：${item.name || item.id}（${enabled(item.enabled)}）`,false,{category:'个人状态',inventoryKind:'abilities'});
  }
  for (const group of inventory?.personal?.reflex?.modules ?? []) {
    const arcs = group.items ?? (group.enabled ?? []).map(id => ({id,enabled:true}));
    for (const arc of arcs) {
      add('当前状态',['反射弧',group.packId,arc.id],null,`反射弧：${group.packId} · ${arc.id}（${enabled(arc.enabled)}）`,false,{category:'个人状态',inventoryKind:'reflex',packId:group.packId});
    }
  }
  for (const module of inventory?.environment?.modules ?? []) {
    for (const tool of module.tools?.items ?? []) {
      add('当前状态',['外界工具',module.packId,tool.id],null,`外界模块工具：${module.packId} · ${tool.title || tool.id}（${enabled(tool.enabled)}，${tool.level ?? '级别未知'} 级）`,false,{category:'环境状态',inventoryKind:'tools',packId:module.packId});
    }
  }
  for (const goal of goals) {
    const ended = !goalIsOpen(goal);
    add('目的',goal.id,goal.basis,goal.目的,ended,{goalId:goal.id});
    const plans = goal.planRecords?.length ? goal.planRecords : goal.plan ? [{number:1,plan:goal.plan,status:'执行中'}] : [];
    for (const p of plans) {
      const phases = p.plan?.phases?.map((phase,i)=>`${i+1}. ${[phase.kind,phase.evidence].filter(Boolean).join(' · ')}`) || [];
      // Keep the complete accepted plan in the text even when an older plan has no phases.
      const text = [goal.目的, ...phases, JSON.stringify(p.plan)].filter(Boolean).join('\n');
      add('计划',[goal.id,p.number],p.basis ?? goal.basis,text,ended || p.status !== '执行中',{goalId:goal.id,at:p.at});
    }
  }
  return rows;
}
