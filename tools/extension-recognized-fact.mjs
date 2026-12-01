import {butlerDigest} from '../kernel/butler/manifest.js';
import {makeRecord} from '../kernel/memory/identity.js';

const reserved = /^(?:【(?:来源模块|场合|事件流ID|事件流起始结束时间戳|写入记忆确认|世界观|价值观|理想|目的|当前状态|理想状态|过期)】|(?:平台|世界观|价值观|理想|目的|计划|当前状态|理想状态|个人状态|环境状态|人格配置|过期)$|platform:|scene:|scope:|nexus[.])/u;
const text = (v, n) => typeof v === 'string' && v.trim().length > 0 && v.length <= n;

// Only run after the host receiver validated the installed package, account and channel.
export function recognitionOf(event, source) {
  const r = event.recognition, f = event.from;
  if (!r || r.platform !== source.stamp || r.account !== source.accountId || r.channel !== f.channel ||
      r.kind !== f.kind || r.actor !== f.actor || r.inputType !== event.type || !text(r.session,128) ||
      (r.flow !== undefined && !text(r.flow,256)) || !text(r.excerpt,1024) || !Array.isArray(r.elements) || r.elements.length > 64 ||
      r.elements.some(e => !text(e,256)) || typeof r.memoryConfirmed !== 'boolean') return null;
  if (r.route !== undefined && !['purpose','reflex'].includes(r.route)) return null;
  const {start,end} = r.period ?? {};
  const closed = r.flow !== undefined && r.memoryConfirmed && event.source === 'system' && event.type === 'world.digest' &&
    Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(end) && end >= start && end === f.at;
  const flow = {...(r.flow !== undefined && {id:r.flow}), account:source.accountId, session:r.session, excerpt:r.excerpt, elements:r.elements.slice(0,16),
    ...(r.route && {route:r.route}), ...(text(r.request?.ability,128) && {ability:r.request.ability})};
  if (closed) Object.assign(flow,{period:{start,end}, memoryKey:'flow_' + butlerDigest([
    source.packId,source.digest,source.accountId,f.channel,f.kind,r.flow])});
  return flow;
}

export function recognizedRecord(event, flow) {
  const custom = (Array.isArray(event.tags) ? event.tags : []).filter(t => typeof t === 'string' &&
    !reserved.test(t));
  const tags = [...custom, '【来源模块】'+event.from.adapter, '【场合】'+event.from.kind,...(flow.id ? ['【事件流ID】'+flow.id] : []),'scope:source-only'];
  if (flow.period) tags.push('【事件流起始结束时间戳】'+flow.period.start+'/'+flow.period.end,'【写入记忆确认】');
  return makeRecord({...event,tags});
}
