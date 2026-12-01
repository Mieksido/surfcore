/** 感官提问的本机凭据；查询不调用模型，和感官任务共用已有写锁。 */
import fs from 'node:fs';
import path from 'node:path';
import { createStore } from '../store/persist.js';
import { plainDirectory } from '../store/snapshot-files.js';
import { senseJobId, senseMediaId, digestSense } from './schema.js';
import { failSense } from './errors.js';

export const dialogueKey = value => typeof value === 'string' && /^sq_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export function normalizeDialogueRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return failSense('conversation.request', '提问需要有效的JSON对象', '重新选择任务并填写问题');
  const { jobIds, mediaIds, question, useText, brainSelection } = body;
  if (useText !== true) return failSense('conversation.confirm', '尚未确认使用识别文字', '确认所选文字会交给当前大脑模型后再提交');
  if (!Array.isArray(jobIds) || !jobIds.length || jobIds.length > 5 || jobIds.some(id => !senseJobId(id)) || new Set(jobIds).size !== jobIds.length
    || !Array.isArray(mediaIds) || !mediaIds.length || mediaIds.length > 20 || mediaIds.some(id => !senseMediaId(id)) || new Set(mediaIds).size !== mediaIds.length
    || typeof question !== 'string' || !question.trim() || question.length > 2000)
    return failSense('conversation.request', '请选择1至5个已完成任务，并填写2000字以内的问题', '重新选择材料并核对问题；不会重新识别');
  const validLabel = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && value.trim() === value && !/[\r\n\0]/.test(value);
  if (brainSelection?.source !== 'host' || !validLabel(brainSelection.provider) || !validLabel(brainSelection.model)
    || Object.hasOwn(brainSelection, 'endpoint') || Object.hasOwn(brainSelection, 'apiKey'))
    return failSense('conversation.model', '尚未确认本次使用的宿主大脑模型', '刷新大脑状态，核对模型后重新确认');
  return { ok: true, request: { jobIds: [...jobIds], mediaIds: [...mediaIds], question: question.trim(), useText: true,
    brainSelection: { source: 'host', model: brainSelection.model, provider: brainSelection.provider } } };
}
const boundedResponse = r => r && (r.ok === true ? r.data && ['answered', 'silent'].includes(r.data.state)
  && typeof r.data.text === 'string' && r.data.text.length <= 256000 && (r.data.state === 'answered' ? !!r.data.text.trim() : r.data.text === '')
  && r.data.perception?.state === 'ready' && (r.data.model === null || typeof r.data.model === 'string' && r.data.model.length <= 200)
  : r.ok === false && typeof r.error?.code === 'string' && !!r.error.code && typeof r.error.message === 'string' && !!r.error.message
    && typeof r.error.hint === 'string' && !!r.error.hint);
export function validDialogueReceipt(v) {
  if (!v || v.version !== 1 || !dialogueKey(v.requestKey) || !/^[a-f0-9]{64}$/.test(v.fingerprint)
    || !Number.isSafeInteger(v.createdAt) || !Number.isSafeInteger(v.updatedAt) || v.updatedAt < v.createdAt
    || !Array.isArray(v.jobIds) || !v.jobIds.length || v.jobIds.length > 5 || v.jobIds.some(id => !senseJobId(id)) || new Set(v.jobIds).size !== v.jobIds.length
    || !Array.isArray(v.mediaIds) || !v.mediaIds.length || v.mediaIds.length > 20 || v.mediaIds.some(id => !senseMediaId(id)) || new Set(v.mediaIds).size !== v.mediaIds.length
    || typeof v.question !== 'string' || !v.question.trim() || v.question.length > 2000
    || !['running', 'settled'].includes(v.state) || (v.state === 'running' ? v.response !== null : !boundedResponse(v.response))) return false;
  if (v.response?.ok && (v.response.data.requestKey !== v.requestKey || v.response.data.question !== v.question
    || JSON.stringify(v.response.data.jobIds) !== JSON.stringify(v.jobIds))) return false;
  const { checksum, ...value } = v;
  return checksum === digestSense(value);
}
export function readDialogueReceipt(dir, key) {
  if (!dialogueKey(key)) throw Error('invalid-key');
  plainDirectory(dir);
  const file = path.join(dir, 'conversation-' + key + '.json');
  try { const s = fs.lstatSync(file); if (!s.isFile() || s.isSymbolicLink() || s.size > 2 * 1024 ** 2) throw Error('invalid-file'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const read = createStore({ dir }).readJsonChecked('conversation-' + key);
  if (!read.ok || !validDialogueReceipt(read.value) || read.value.requestKey !== key) throw Error('corrupt-receipt');
  return read.value;
}
const unknown = () => ({ ...failSense('conversation.unknown', '本次回答没有完整的本机结果', '原请求不会重发；先核对服务商记录，再决定是否明确发起新的提问'), unknown: true });
const corrupt = () => failSense('conversation.receipt.corrupt', '提问凭据无法核对，原文件已保留', '检查磁盘、权限和完整备份；不要重复提交可能已经处理的请求');

export function createRecoverableSensesDialogue({ core, dir, getKernel, getResults, now = Date.now }) {
  if (!dir) return core; // 旧内部调用兼容；正式管理装配必须提供感官目录。
  const store = createStore({ dir }); let activeKey = null, activeWork = null, closing = false;
  const check = row => {
    const k = getKernel?.();
    if (!k || k.degraded) return failSense('kernel.stopped', '内核记忆尚未运行', '返回内核页勾选启动记忆，再启动内核后刷新', true);
    try { return getResults({ jobIds: [...row.jobIds], mediaIds: [...row.mediaIds], viewer: { kind: 'private', channelId: 'private:local-owner', isOwner: true } }); }
    catch { return failSense('conversation.unavailable', '暂时无法核对原提问材料', '保留原任务，核对配置与原件后刷新'); }
  };
  const view = row => row.state === 'settled' ? structuredClone(row.response)
    : row.requestKey === activeKey ? failSense('conversation.busy', '原提问仍在处理', '等待片刻后取回原回答；不要重复提问', true) : unknown();
  const write = row => {
    const signed = { ...row, checksum: digestSense(row) };
    if (!validDialogueReceipt(signed) || Buffer.byteLength(JSON.stringify(signed)) > 2 * 1024 ** 2) throw Error('invalid-receipt');
    store.writeJson('conversation-' + row.requestKey, signed);
  };
  return {
    async ask(body, options = {}) {
      if (closing) return failSense('conversation.busy', '提问正在停止', '等待内核停止完成后再操作', true);
      if (body?.requestKey === undefined) return core.ask(body, options); // 旧客户端维持原语义，不声称可恢复。
      if (!dialogueKey(body.requestKey)) return failSense('conversation.key', '提问编号无效', '刷新页面后明确重新提问');
      const normalized = normalizeDialogueRequest(body); if (!normalized.ok) return normalized;
      const request = normalized.request, fingerprint = digestSense(request), key = body.requestKey;
      const checked = check(request); if (!checked?.ok) return checked ?? corrupt();
      let row;
      try { row = readDialogueReceipt(dir, key); } catch { return corrupt(); }
      if (row) return row.fingerprint === fingerprint ? view(row) : failSense('conversation.conflict', '同一提问编号对应了不同内容', '先取回原回答；新问题必须明确发起新提问');
      if (options.signal?.aborted) return unknown();
      const lock = store.acquireLock();
      if (!lock.ok) return failSense('conversation.busy', '感官正在处理或备份，暂不能提交提问', '等待当前操作结束后再明确提交', true);
      let finish;
      activeWork = new Promise(resolve => { finish = resolve; });
      try {
        // 跨进程取锁后重读，不能仅靠先前检查来防重复调用。
        row = readDialogueReceipt(dir, key);
        if (row) return row.fingerprint === fingerprint ? view(row) : failSense('conversation.conflict', '提问编号内容冲突', '先核对原请求，不要重复提交');
        row = { version: 1, requestKey: key, fingerprint, jobIds: request.jobIds, mediaIds: request.mediaIds, question: request.question,
          createdAt: now(), updatedAt: now(), state: 'running', response: null };
        write(row); activeKey = key;
        let response;
        try { response = await core.ask(request, options); } catch { response = unknown(); }
        if (response.ok) response = { ...response, data: { ...response.data, requestKey: key, question: request.question } };
        write({ ...row, updatedAt: now(), state: 'settled', response });
        return response;
      } catch { return { ...failSense('conversation.receipt.save', '本机提问凭据未能完整保存', '检查磁盘和备份，先取回原回答；不会重新调用模型'), unknown: true }; }
      finally { activeKey = null; store.releaseLock(); activeWork = null; finish(); }
    },
    get(key) {
      if (!dialogueKey(key)) return failSense('conversation.key', '提问编号无效', '保留原编号，刷新后再取回');
      try {
        const row = readDialogueReceipt(dir, key);
        if (!row) return { ...failSense('conversation.missing', '尚未找到这个提问的本机记录', '没有记录不代表服务商未处理；不会自动重新提问'), unknown: true };
        const checked = check(row); if (!checked?.ok) return checked ?? corrupt();
        return view(row);
      } catch { return corrupt(); }
    },
    async close() { closing = true; try { await core.close(); await activeWork; } finally { closing = false; } },
  };
}
