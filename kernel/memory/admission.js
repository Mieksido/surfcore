/** 记忆内部收录事务。档案追加、内核状态和持久凭据可在中断后继续；不调用模型。 */
import { createHash } from 'node:crypto';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stateDigest = value => digest(Object.fromEntries(Object.keys(value).filter(k => k !== '_checkpointId').sort().map(k => [k, value[k]])));
const keyValid = key => typeof key === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(key);
const fail = (code, message, hint) => ({ ok: false, error: { code: 'memory.admission.' + code, message, hint, retryable: true } });
export function validMemoryReceipts(rows) {
  return Array.isArray(rows) && rows.length <= 10000 && new Set(rows.map(r => r?.key)).size === rows.length
    && rows.every(r => keyValid(r?.key) && /^[a-f0-9]{64}$/.test(r.fingerprint) && Number.isFinite(r.at));
}
/** 备份维护与正常恢复共用同一份凭据校验；不修复坏凭据。 */
export function validAdmissionJournal(j) {
  return Boolean(j && j.version === 1 && ['pending', 'done'].includes(j.state)
    && keyValid(j.key) && /^[a-f0-9]{64}$/.test(j.fingerprint) && j.record?.admissionId === j.key
    && typeof j.record.text === 'string' && Number.isFinite(j.record.from?.at) && j.record.to && Number.isFinite(j.at)
    && Array.isArray(j.record.media) && j.record.media.every(ref => /^m_[a-f0-9]{16}$/.test(ref?.id)) && Array.isArray(j.mediaIds)
    && digest(j.mediaIds) === digest([...new Set(j.record.media.map(ref => ref.id))])
    && new Set(j.mediaIds).size === j.mediaIds.length && j.vector && typeof j.vector.enabled === 'boolean'
    && typeof j.vector.modelSpace === 'string' && j.checksum === digest(Object.fromEntries(Object.entries(j).filter(([k]) => k !== 'checksum'))));
}
export function createMemoryAdmission({ store, memory, media, persist, receipts, setReceipts, now, onCommitted = () => {} }) {
  let revision = null;
  const disk = () => {
    const out = store.readJsonChecked('kernel-state');
    if (out.reason === 'missing') return { value: null, revision: null };
    if (!out.ok || !validMemoryReceipts(out.value.memoryReceipts ?? [])) throw Error('state');
    return { value: out.value, revision: stateDigest(out.value) };
  };
  function journal() {
    const out = store.readJsonChecked('memory-admission'); if (out.reason === 'missing') return null;
    const j = out.value; if (!out.ok || !validAdmissionJournal(j)) throw Error('journal');
    return j;
  }
  const write = value => store.writeJson('memory-admission', { ...value, checksum: digest(value) });
  const api = {
    observe(value) { if (store) revision = stateDigest(value); },
    assertIdle() {
      if (!store) return;
      const j = journal(); if (j?.state === 'pending') throw Object.assign(Error('memory admission pending'), { code: 'memory.admission.pending' });
    },
    remember({ key, event }) {
      if (!store || !keyValid(key) || !event || !Array.isArray(event.media)) return fail('request', '收录请求缺少稳定编号或持久存储', '使用已完成任务的保存入口');
      const lock = store.acquireLock(); if (!lock.ok) return fail('busy', '记忆正在由另一个写入者保存', '稍后继续保存；不要删除活跃写锁');
      let before = null, applied = false, j = null;
      try {
        const current = disk(), fingerprint = digest(event);
        if (revision !== current.revision) return fail('stale', '内核状态已由另一实例改变', '重新加载内核后继续保存，避免覆盖另一实例的进度');
        j = journal();
        const receipt = (current.value?.memoryReceipts ?? []).find(r => r.key === key);
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) return fail('conflict', '同一收录编号的内容发生变化', '保留任务和记忆凭据，核对原始结果');
          if (j?.key === key && j.state === 'pending') { const { checksum, ...rest } = j; write({ ...rest, state: 'done' }); onCommitted(j.record); }
          return { ok: true, reused: true };
        }
        if (j?.state === 'pending' && (j.key !== key || j.fingerprint !== fingerprint)) return fail('pending', '另一份记忆收录尚未完成', '先回到那条感官任务继续保存，再处理新任务');
        if (receipts().length >= 10000) return fail('full', '保存凭据已达保护上限', '保留现有凭据，等待安全归档；不自动删除去重记录');
        if (!j || j.state !== 'pending') {
          const mediaIds = [...new Set(event.media.map(ref => ref.id))];
          if (mediaIds.some(id => !media.get(id) || !media.readBytes(id, { maxBytes: 8 * 1024 * 1024 }))) return fail('media', '记忆原件缺失或校验失败', '恢复原件后继续保存；不会另找网络文件');
          const record = memory.prepareAdmission(event, key), vector = memory.vectorConfig();
          j = { version: 1, state: 'pending', key, fingerprint, record, mediaIds,
            vector: { enabled: vector.enabled, modelSpace: vector.modelSpace }, archive: memory.fullCard.prepareAdmission(record), at: now() };
          write(j);
        }
        for (const id of j.mediaIds) if (!media.get(id) || !media.readBytes(id, { maxBytes: 8 * 1024 * 1024 })) return fail('media', '记忆原件缺失或校验失败', '从完整备份恢复原件，再继续保存');
        memory.fullCard.commitAdmission(j.record, j.archive);
        before = { records: structuredClone(memory.snapshot()), vector: structuredClone(memory.vector()), decay: memory.decayState(), media: media.snapshot(), receipts: structuredClone(receipts()) };
        applied = true;
        memory.applyAdmission(j.record, j.vector);
        for (const id of j.mediaIds) media.retain(id, { permanent: true });
        setReceipts([...receipts(), { key, fingerprint, at: j.at }]);
        const saved = persist(); if (!saved || saved.ok === false) throw Error('save');
        const { checksum, ...rest } = j; write({ ...rest, state: 'done' });
        onCommitted(j.record);
        return { ok: true, reused: false };
      } catch (error) {
        // 磁盘若已有凭据，保留已提交内存；否则回退内存，档案与日志保留用于继续。
        if (applied && before) {
          let committed = false;
          try { const state = disk(); committed = state.value?.memoryReceipts?.some(r => r.key === key && r.fingerprint === j.fingerprint); if (committed) revision = state.revision; } catch {}
          if (!committed) { memory.restore(before.records, before.decay); memory.restoreVector(before.vector); media.restore(before.media); setReceipts(before.receipts); }
        }
        return fail(error?.code === 'memory.admission.archive-conflict' ? 'archive-conflict' : 'unknown', '记忆保存尚未确认，材料与凭据已保留', '恢复时会核对档案和原件，只补缺项；如提示内容冲突，请保留现场核对备份');
      } finally { store.releaseLock(); }
    },
  };
  return api;
}
