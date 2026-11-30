/** 感官内部的请求与持久记录；不是大适配器协议。 */
import { createHash } from 'node:crypto';
import { failSense } from './errors.js';

export const senseKey = v => typeof v === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(v);
export const senseJobId = v => typeof v === 'string' && /^sn_[a-f0-9-]{36}$/.test(v);
export const senseMediaId = v => typeof v === 'string' && /^m_[a-f0-9]{16}$/.test(v);
export const digestSense = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
/** 管理面确认的是这一组模型信息；不含密钥，也不改变任务存储格式。 */
export function matchesSenseSelection(expected, selection) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) return false;
  const fields = ['source', 'protocol', 'endpoint', 'model', 'managedModelId'], p = selection?.[selection.source];
  return !!p && Object.keys(expected).length === fields.length
    && fields.every(key => Object.hasOwn(expected, key) && typeof expected[key] === 'string'
      && expected[key] === (key === 'source' ? selection.source : p[key] || ''));
}
export function senseInput(body) {
  if (body?.sourceVideoId !== undefined && (!senseMediaId(body.sourceVideoId) || body.kind !== 'vision' || !Array.isArray(body.frames)
    || body.frames.length !== body.mediaIds?.length || body.frames.some((t, i) => !Number.isSafeInteger(t) || t < 0 || t >= 120000 || i > 0 && t <= body.frames[i - 1])))
    return failSense('request.invalid', '视频来源或帧时间无效', '重新从原视频抽帧后提交');
  if (!body || !senseKey(body.requestKey) || !['vision', 'hearing'].includes(body.kind)
    || !Array.isArray(body.mediaIds) || body.mediaIds.length < 1 || body.mediaIds.length > (body.kind === 'vision' ? 4 : 1)
    || body.mediaIds.some(v => !senseMediaId(v)) || new Set(body.mediaIds).size !== body.mediaIds.length
    || typeof (body.prompt ?? '') !== 'string' || (body.prompt ?? '').length > 2000
    || (body.frames !== undefined && (!Array.isArray(body.frames) || body.frames.length !== 0 && body.frames.length !== body.mediaIds.length || body.frames.some(v => !Number.isFinite(v) || v < 0 || v > 86400000)))) {
    return failSense('request.invalid', '识别材料或请求编号无效', '视觉最多4张，听觉1段；描述最多2000字，帧时间以毫秒表示');
  }
  const input = { kind: body.kind, mediaIds: [...body.mediaIds], prompt: (body.prompt ?? '').trim(), frames: body.frames ?? [], allowUpload: body.allowUpload === true };
  if (body.sourceVideoId !== undefined) input.sourceVideoId = body.sourceVideoId;
  return { ok: true, input, fingerprint: digestSense(input) };
}
export function validResult(v) {
  return v && typeof v.text === 'string' && v.text.length > 0 && v.text.length <= 16000 && typeof v.model === 'string' && v.model.length <= 200
    && (v.durationMs === null || Number.isFinite(v.durationMs) && v.durationMs >= 0 && v.durationMs <= 120000);
}
export function validJob(j) {
  return j && senseJobId(j.jobId) && senseKey(j.requestKey) && ['vision', 'hearing'].includes(j.kind)
    && ['local', 'provider'].includes(j.source) && typeof j.model === 'string' && j.model.length <= 200
    && /^[a-f0-9]{64}$/.test(j.fingerprint) && senseInput({ ...j.input, requestKey: j.requestKey }).ok
    && j.kind === j.input.kind && j.fingerprint === digestSense(j.input)
    && ['queued', 'running', 'done', 'failed', 'unknown'].includes(j.state)
    && ['none', 'saving', 'saved', 'unknown'].includes(j.memoryState)
    && (j.memoryProtocol === undefined || j.memoryProtocol === 1)
    && Number.isFinite(j.createdAt) && Number.isFinite(j.updatedAt)
    && (j.result === null || validResult(j.result)) && (j.state !== 'done' || j.result !== null)
    && (j.error === null || typeof j.error?.code === 'string' && typeof j.error?.hint === 'string' && typeof j.error?.message === 'string');
}
