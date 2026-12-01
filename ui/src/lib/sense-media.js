/** 任务材料只按任务持有关系读取；收藏复用媒体编号。 */
const taskMediaId = value => typeof value === 'string' && /^m_[a-f0-9]{16}$/.test(value);
const senseMaterialJob = value => typeof value === 'string' && /^sn_[a-f0-9-]{36}$/.test(value);
const senseMaterialFailure = (message, hint, unknown = true) => ({ ok: false, error: { code: 'senses.material.response', message, hint, retryable: true, unknown } });
export function createSenseMediaApi(request, fetcher = (...args) => fetch(...args)) {
  const url = (row, download = false) => {
    if (!senseMaterialJob(row.jobId) || !taskMediaId(row.inputId) || !taskMediaId(row.mediaId)) throw Error('材料编号无效');
    return '/surfcore-api/senses/material?' + new URLSearchParams({ jobId: row.jobId, inputId: row.inputId, mediaId: row.mediaId, ...(download ? { download: '1' } : {}) });
  };
  return {
    url,
    async list({ jobId, offset = 0, limit = 8 }, signal) {
      const out = await request('/materials?' + new URLSearchParams({ jobId, offset, limit }), { base: '/surfcore-api/senses', domain: 'senses', label: '任务材料', signal });
      const d = out?.data, seen = new Set();
      if (out?.ok && (!d || d.jobId !== jobId || !['vision', 'hearing'].includes(d.kind) || d.offset !== offset || d.limit !== limit
        || !Number.isSafeInteger(d.total) || d.total < 0 || !Array.isArray(d.items) || d.items.length !== Math.min(limit, Math.max(0, d.total - offset))
        || d.nextOffset !== (offset + limit < d.total ? offset + limit : null)
        || d.items.some(row => {
          const key = row?.inputId + ':' + row?.mediaId;
          if (!row || seen.has(key)) return true; seen.add(key);
          return !taskMediaId(row.mediaId) || !taskMediaId(row.inputId) || !['input', 'original', 'video'].includes(row.role)
            || row.role === 'video' && d.kind !== 'vision'
            || row.atMs !== undefined && (d.kind !== 'vision' || row.role !== 'input' || !Number.isFinite(row.atMs) || row.atMs < 0 || row.atMs > 86400000)
            || !Number.isSafeInteger(row.position) || row.position < 1 || row.position > 4 || typeof row.available !== 'boolean'
            || (row.role === 'input') !== (row.mediaId === row.inputId)
            || !(row.bytes === null || Number.isSafeInteger(row.bytes) && row.bytes > 0)
            || (row.available ? !row.bytes || !(row.role === 'video' ? ['video/mp4', 'video/webm'] : d.kind === 'vision' ? ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] : row.role === 'original' ? ['audio/wav', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/flac'] : ['audio/wav', 'audio/ogg']).includes(row.mime)
              : row.mime !== null || !row.error?.code || !row.error?.hint);
        }))) return senseMaterialFailure('材料列表未能确认', '刷新此任务材料，不重新识别');
      return out;
    },
    async read(row, signal) {
      const controller = new AbortController(), abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
      const timer = setTimeout(abort, 20000);
      try {
        const response = await fetcher(url(row), { signal: controller.signal, cache: 'no-store', credentials: 'same-origin' });
        if (!response.ok) {
          const out = await response.json();
          return out?.ok === false && out.error?.code && out.error?.hint ? out : senseMaterialFailure('材料读取失败', '刷新任务材料后重试');
        }
        const mime = response.headers.get('content-type')?.split(';')[0];
        if (mime !== row.mime || Number(response.headers.get('content-length')) !== row.bytes)
          return senseMaterialFailure('材料内容与列表不一致', '刷新材料列表后重试');
        const blob = await response.blob();
        if (signal?.aborted) return { ok: false, aborted: true };
        if (blob.size !== row.bytes) return senseMaterialFailure('材料下载不完整', '检查连接后重新读取');
        return { ok: true, data: { blob } };
      } catch {
        return signal?.aborted ? { ok: false, aborted: true } : senseMaterialFailure('材料读取中断或超时', '刷新材料后重试；不会调用模型');
      } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
    },
  };
}
export async function collectSensePicture(api, row, title, signal) {
  if (signal?.aborted) return { ok: false, aborted: true };
  const current = await api.list({ limit: 1 }, signal);
  if (!current?.ok || signal?.aborted) return signal?.aborted ? { ok: false, aborted: true } : current;
  if (!current.data.writable) return senseMaterialFailure('图储暂不可写', '返回内核页启动记忆，处理写保护后刷新', false);
  return api.add({ mediaId: row.mediaId, title, tags: [], usage: 'image', visibility: 'private', revision: current.data.revision }, signal);
}
/** 回执丢失后只读核对，逐页保持同一目录版本，绝不补发收藏请求。 */
export async function findSensePicture(api, mediaId, signal) {
  let offset = 0, revision;
  for (let page = 0; page < 1000; page++) {
    if (signal?.aborted) return { ok: false, aborted: true };
    const out = await api.list({ offset, limit: 24, revision }, signal);
    if (!out?.ok) return out;
    if (signal?.aborted) return { ok: false, aborted: true };
    if (revision && out.data.revision !== revision) return senseMaterialFailure('图储在核对期间发生变化', '重新核对收藏');
    revision = out.data.revision;
    const found = out.data.items.find(item => item.mediaId === mediaId);
    if (found) return { ok: true, data: { id: found.id, duplicate: true } };
    if (out.data.nextOffset === null) return { ok: true, data: { absent: true } };
    if (out.data.nextOffset <= offset) break;
    offset = out.data.nextOffset;
  }
  return senseMaterialFailure('收藏核对尚未完成', '请到图储核对，材料原件仍在独立媒体目录');
}
