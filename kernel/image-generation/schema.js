/** 生图用例数据；不含服务商字段或外部平台约定。 */
import { createHash } from 'node:crypto';

/** 只核对管理页面展示的模型选择；不含密钥，不改变持久任务格式。 */
export function matchesImageSelection(expected, config, source) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected) || source !== config.source) return false;
  const fields = ['source', 'protocol', 'endpoint', 'model', 'taskBase', 'managedModelId'], profile = config[source];
  return !!profile && Object.keys(expected).length === fields.length
    && fields.every(key => Object.hasOwn(expected, key) && typeof expected[key] === 'string'
      && expected[key] === (key === 'source' ? source : profile[key] || ''));
}

export const jobIdValid = id => typeof id === 'string' && /^img_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
export const requestKeyValid = key => typeof key === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(key);
export function imageRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { prompt, title = typeof prompt === 'string' ? prompt.trim().replace(/\s+/g, ' ').slice(0, 80) : '', tags = [], usage = 'image', size = '1024x1024', seed = null } = input;
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000 || /\0/.test(prompt)
    || typeof title !== 'string' || title.length > 80 || /[\r\n\0]/.test(title)
    || !Array.isArray(tags) || tags.length > 8 || tags.some(t => typeof t !== 'string' || !t.trim() || t.length > 24 || /[\r\n\0]/.test(t))
    || !['image', 'sticker'].includes(usage) || !['512x512', '768x768', '1024x1024', '1280x1280', '1024x1536', '1536x1024'].includes(size)
    || (seed !== null && (!Number.isSafeInteger(seed) || seed < 0 || seed > 2147483647))) return null;
  return { prompt: prompt.trim(), title: title.trim(), tags: [...new Set(tags.map(t => t.trim()))], usage, size, seed };
}
// 新图文异步协议先提供已核对的单图兼容档，不把旧默认尺寸发给新服务。
export const imageProtocolSizeValid = (protocol, size) => protocol !== 'async-multimodal-image' || size === '1280x1280';
export const requestDigest = (source, request) => createHash('sha256').update(JSON.stringify([source, request])).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function storedJobValid(j) {
  const request = imageRequest(j?.request);
  return Boolean(j && jobIdValid(j.jobId) && requestKeyValid(j.requestKey) && ['local', 'provider'].includes(j.source)
    && hash(j.identity) && request && j.requestHash === requestDigest(j.source, request)
    && JSON.stringify(request) === JSON.stringify(j.request) && typeof j.model === 'string' && j.model.length <= 200
    && typeof j.dispatched === 'boolean' && ['queued', 'submitting', 'polling', 'downloading', 'saving', 'done', 'failed', 'unknown', 'paused', 'awaiting_save'].includes(j.state)
    && Number.isFinite(j.createdAt) && Number.isFinite(j.updatedAt)
    && (j.taskId == null || (typeof j.taskId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(j.taskId)))
    && (j.resultUrl == null || (typeof j.resultUrl === 'string' && j.resultUrl.length <= 8192 && /^https?:\/\//.test(j.resultUrl)))
    && (j.actualModel == null || (typeof j.actualModel === 'string' && j.actualModel.length <= 200))
    && (j.result == null || (hash(j.result.sha256) && Number.isSafeInteger(j.result.bytes) && j.result.bytes > 0 && j.result.bytes <= 4 * 1024 ** 2))
    && (j.output == null || (typeof j.output.pictureId === 'string' && j.output.pictureId.length <= 160 && /^m_[a-f0-9]{16}$/.test(j.output.mediaId)))
    && (j.state !== 'done' || (j.result && j.output)));
}
