/** 既有宿主装配的事实接收：落盘确认与记忆收录分开，不调模型、不触发动作。 */
import { flowBranches } from '../kernel/information-flows/library.js';
import fs from 'node:fs';
import {recognizedRecord, recognitionOf} from './extension-recognized-fact.mjs';
import path from 'node:path';
import { createStore } from '../kernel/store/persist.js';
import { plainDirectory } from '../kernel/store/snapshot-files.js';
import { butlerCanonical, butlerDigest } from '../kernel/butler/manifest.js';

const schema = 'surfcore.extension-fact/1';
const hex = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const text = s => typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= 512;
const copy = value => JSON.parse(butlerCanonical(value));
const yes = value => { if (value && typeof value.then === 'function') void Promise.resolve(value).catch(() => {}); return value === true; };
const failure = (code, message) => ({ ok: false, status: 'unconfirmed', error: {
  code: 'extension.events.' + code, message,
  hint: '保留原事件编号和待发记录；核对接线、范围及保存目录后重传同一事实，不重做平台动作', retryable: true,
} });

/**
 * source / accepts / isCurrent / getKernel 均由可信宿主闭包提供，不能来自包事件或管理HTTP。
 * accepts 负责模块具体账号/频道及事实类型校验；这里只保存有限JSON与已持久化的媒体引用。
 * selectMemory 是显式收录策略；没有策略就只收件，不擅自把所有事件写进人格记忆。
 */
export function createExtensionEventReceiver({ dir, source, accepts, isCurrent, getKernel,
  selectMemory, allowIngressReceipt, ingestRecognized, resolveFlow, validateMedia = () => false, store = createStore({ dir }), now = () => Date.now(), maxRecords = 10000 }) {
  source = copy(source);
  if (!text(source.packId) || !text(source.accountId) || !text(source.stamp) || !hex(source.digest)
    || typeof accepts !== 'function' || typeof isCurrent !== 'function'
    || !Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > 100000) throw Error('trusted event binding required');
  const keyOf = e => butlerDigest([source.packId, source.accountId, e.type, e.externalId]);
  const fingerprint = e => { const { silent, ...fact } = e; return butlerDigest(fact); };
  const nameOf = key => 'fact-' + key;
  function available() { try { return yes(isCurrent()); } catch { return false; } }
  function mediaValid(event, checkBytes = true) {
    return Array.isArray(event.media) && event.media.length <= 4 && event.media.every(ref =>
      typeof ref?.id === 'string' && /^m_[a-f0-9]{16}$/.test(ref.id) && !Object.hasOwn(ref, 'bytes')
      && !Object.hasOwn(ref, 'url') && !Object.hasOwn(ref, 'path') && (!checkBytes || yes(validateMedia(copy(ref)))));
  }
  function checkEvent(value, checkBytes = true) {
    const event = copy(value);
    if (!text(event.type) || !text(event.externalId) || typeof event.text !== 'string'
      || event.type === 'surfcore.gate.request' || event.type === 'decision.requested'
      || event.from?.adapter !== source.stamp || !text(event.from.channel) || !['private','group'].includes(event.from.kind)
      || !Number.isFinite(event.from.at) || event.from.at <= 0
      || (event.silent !== undefined && typeof event.silent !== 'boolean')
      || (event.mediaDropped !== undefined && (!Array.isArray(event.mediaDropped) || event.mediaDropped.length))
      || Buffer.byteLength(butlerCanonical(event)) > 40 * 1024
      || !mediaValid(event, checkBytes) || !yes(accepts(copy(event)))) throw Error('event');
    return event;
  }
  function fileSafe(name) {
    plainDirectory(dir);
    const file = path.join(dir, name + '.json');
    try { const st = fs.lstatSync(file); if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > 512 * 1024) throw Error('file'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  function read(key) {
    const name = nameOf(key); fileSafe(name);
    const result = store.readJsonChecked(name);
    if (result.reason === 'missing') return null;
    const row = result.value;
    if (!result.ok || !row) throw Error('corrupt');
    const { checksum, ...body } = row;
    if (checksum !== butlerDigest(body) || row.schema !== schema || row.key !== key
      || row.source?.packId !== source.packId || row.source?.accountId !== source.accountId
      || !hex(row.source?.digest) || row.source?.stamp !== source.stamp
      || !['received', 'memory-pending', 'remembered'].includes(row.state)
      || !Number.isFinite(row.receivedAt) || row.fingerprint !== fingerprint(row.event)
      || keyOf(row.event) !== key || (row.state !== 'received' && !row.memoryEvent)
      || row.memoryEvent && butlerDigest(row.memoryEvent) !== butlerDigest(row.event)) throw Error('corrupt');
    return body;
  }
  function write(row) {
    const name = nameOf(row.key); fileSafe(name);
    const result = store.writeJson(name, { ...row, checksum: butlerDigest(row) });
    if (!result || result.ok === false) throw Error('write');
    const saved = read(row.key);
    if (butlerDigest(saved) !== butlerDigest(row)) throw Error('unconfirmed');
  }
  function receipt(row, reused) {
    return { ok: true, status: 'delivered', receipt: { schema, key: row.key, fingerprint: row.fingerprint,
      receivedAt: row.receivedAt, state: row.state, reused, durable: true, memoryPersisted: row.state === 'remembered' } };
  }
  function locked(work) {
    if (!available()) return failure('closed', '扩展接线已关闭或账号已改变，未接收新请求');
    let owned = false;
    try {
      plainDirectory(dir);
      const lock = store.acquireLock(); if (!lock?.ok) return failure('busy', '事件保存目录有另一个写入者');
      owned = true;
      return work();
    } catch { return failure('storage', '事件持久状态尚未确认，原记录保留'); }
    finally { if (owned) store.releaseLock(); }
  }
  function selectedFlow(event) {
    const id = event.recognition?.informationFlowId;
    const definition = resolveFlow?.(id);
    if (definition?.entry !== 'recognition' || (id !== undefined && (definition.id !== id || event.recognition.route === 'reflex'))) throw Error('invalid flow selection');
    return {informationFlowId:definition.id,branches:flowBranches(definition)};
  }
  function accept(value, commit) {
    let event;
    try { event = checkEvent(value, commit); } catch { return failure('invalid', '事件缺少稳定身份、范围不符，或媒体尚未持久导入'); }
    if (event.recognition?.informationFlowId !== undefined || (event.recognition && event.recognition.route !== 'reflex' && !event.silent && recognitionOf(event,source))) {
      try { selectedFlow(event); } catch { return failure('flow', '请求的信息流不可用，请重新读取目录。'); }
    }
    return locked(() => {
      const key = keyOf(event), existing = read(key);
      if (existing) {
        if (existing.fingerprint !== fingerprint(event)) return failure('conflict', '同一事实编号的内容或可见范围发生变化');
        // 重传的 silent 可以收紧；已收到的事实绝不重新唤醒，也不重复提交记忆。
        return commit ? receipt(existing, true) : { ok: true, checked: true };
      }
      if (fs.readdirSync(dir).filter(n => /^fact-[a-f0-9]{64}\.json$/.test(n)).length >= maxRecords)
        return failure('capacity', '事件保存达到保护上限，请先核对归档；不会删除旧凭据');
      if (!commit) return { ok: true, checked: true };
      const row = { schema, key, source, fingerprint: fingerprint(event), event, state: 'received', receivedAt: now() };
      write(row); return receipt(row, false);
    });
  }
  // A module replays its own durable fact. Only an exact owner selection can add memory references.
  function selected(row) {
    const {event} = row;
    return row.source.digest === source.digest && available() && !event.to?.sensitive &&
      yes(allowIngressReceipt?.({key:row.key,fingerprint:row.fingerprint,channel:event.from.channel,kind:event.from.kind,silent:event.silent === true}));
  }
  function attachReferences(row, result, active) {
    const basis = recognitionOf(row.event,source)?.memoryKey ?? 'ext_' + row.key;
    const {channel,kind} = row.event.from;
    const viewer = {channelId:channel,adapter:source.stamp,kind,isAdmin:false};
    const rows = active?.kernel?.memory?.visible(viewer).filter(r => r.admissionId === basis &&
      r.from?.adapter === source.stamp && r.from.channel === channel && r.from.kind === kind && !r.to?.sensitive && (r.silent === true) === (row.event.silent === true));
    if (rows?.length !== 1 || !mediaValid(row.event) || !selected(row)) return result;
    const refs = row.event.media.filter(ref => ['image','audio'].includes(ref.kind) &&
      rows[0].media?.some(item => item.id === ref.id && item.kind === ref.kind));
    if (refs.length) result.receipt.admittedMedia = {basis,media:refs.map(({id,kind})=>({id,kind}))};
    return result;
  }
  function remember(key, ownerSelected = false, replaySilent = false, analyzed = false) {
    if (!hex(key)) return failure('key', '事件收据编号无效');
    return locked(() => {
      const row = read(key); if (!row) return failure('missing', '未找到已持久接收的事件');
      if (ownerSelected && ((row.event.silent === true) !== replaySilent || !selected(row))) return receipt(row, true);
      const active = getKernel?.();
      if (row.state === 'remembered') {
        const result = receipt(row, true);
        return ownerSelected && active?.running ? attachReferences(row,result,active) : result;
      }
      if (active?.running !== true || typeof active.kernel?.rememberOnce !== 'function')
        return failure('kernel-stopped', '内核记忆未启动，事件仍保存在接收目录');
      const flow = recognitionOf(row.event,source);
      if (flow && flow.route !== 'reflex') {
        let selection;
        try { selection = selectedFlow(row.event); }
        catch { return failure('flow','所选信息流不可用，请重新读取目录。'); }
        if (!selection.branches.includes('confirmed-memory')) return failure('flow-memory','此流程没有原文收录连线');
      }
      if (row.event.recognition && !flow?.memoryKey) return failure('not-confirmed','等待模块提交有起止时间的收尾确认');
      if (flow?.memoryKey && !row.event.silent && flow.route !== 'reflex' && !row.analyzed && !analyzed) return receipt(row,true);
      if (analyzed && !row.analyzed) { row.analyzed = true; write(row); }
      if (!row.memoryEvent) {
        if (!ownerSelected && (typeof selectMemory !== 'function' || !yes(selectMemory(copy(row.event)))))
          return failure('not-selected', '此事件未被明确选择收录，仍保留接收事实');
        // 复用原范围与材料；禁止以收录为名重新解释 private / sensitive / owner。
        row.memoryEvent = copy(row.event); row.state = 'memory-pending'; write(row);
      }
      if (!mediaValid(row.memoryEvent)) return failure('media', '原媒体尚未恢复，记忆保存未确认');
      if (ownerSelected && !selected(row)) return receipt(row, true);
      const saved = active.kernel.rememberOnce(flow?.memoryKey
        ? {key:flow.memoryKey, event:recognizedRecord(row.memoryEvent,flow)}
        : {key:'ext_' + key, event:copy(row.memoryEvent)});
      if (saved?.ok !== true) return { ...failure('memory', '事件已收到，但记忆保存尚未确认'),
        ...(saved?.error ? { causeCode: saved.error.code } : {}) };
      row.state = 'remembered'; write(row);
      const result = receipt(row, saved.reused === true);
      return ownerSelected ? attachReferences(row,result,active) : result;
    });
  }
  function pending() {
    return locked(() => ({ ok: true, items: fs.readdirSync(dir).filter(n => /^fact-[a-f0-9]{64}\.json$/.test(n))
      .map(n => read(n.slice(5, -5))).filter(row => row.state !== 'remembered')
      .map(row => ({ key: row.key, state: row.state, receivedAt: row.receivedAt })) }));
  }
  function receive(value) {
    const result = accept(value,true);
    if (!result.ok || value.to?.sensitive || typeof allowIngressReceipt !== 'function') return result;
    const {key,fingerprint} = result.receipt;
    const flow = recognitionOf(value,source);
    if (value.recognition && !flow || !flow && !value.media?.length) return result;
    try {
      if (!yes(allowIngressReceipt({key,fingerprint,channel:value.from.channel,kind:value.from.kind,silent:value.silent === true}))) return result;
      if (flow) {
        const row = read(key);
        if (!available() || row.source.digest !== source.digest || (row.event.silent === true) !== (value.silent === true)) return result;
        if (!row.event.silent && flow.route !== 'reflex' && ingestRecognized) {
          try {
            Object.assign(flow,selectedFlow(row.event));
            if (flow.memoryKey && flow.branches.includes('confirmed-memory')) flow.onAnalyzed = () => remember(key,true,false,true);
            const record = recognizedRecord(row.event,flow);
            const outcome = ingestRecognized({...record,admissionId:'ext_'+key}, flow);
            result.receipt.purposeInput = ['queued','reused'].includes(outcome) ? outcome : 'pending';
          } catch { result.receipt.purposeInput = 'pending'; }
        }
        if (!flow.memoryKey || !row.event.silent && flow.route !== 'reflex') return {...result,receipt:{...result.receipt,...receipt(read(key),result.receipt.reused).receipt}};
      }
      const admission = remember(key,true,value.silent === true);
      if (admission.ok) return {...admission,receipt:{...result.receipt,...admission.receipt,reused:result.receipt.reused}};
      return {...result,admissionError:admission.error};
    } catch { return result; }
  }
  return { receive, preflight: value => accept(value, false), remember, pending };
}
