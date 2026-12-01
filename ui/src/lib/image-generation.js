/** 生图管理契约；保持未知，只有用户动作才提交生成。 */
export function imageSelection(config) {
  const profile = config?.[config.source];
  if (!profile) return null;
  return { source: config.source, protocol: profile.protocol, endpoint: profile.endpoint, model: profile.model,
    taskBase: profile.taskBase, managedModelId: profile.managedModelId || '' };
}
export const IMAGE_JOB_STATES = ['queued', 'submitting', 'polling', 'downloading', 'saving', 'awaiting_save', 'paused', 'unknown', 'failed', 'done'];
export const IMAGE_JOB_LABELS = { queued: '等待开始', submitting: '正在提交', polling: '正在生成', downloading: '正在取回图片', saving: '正在保存', awaiting_save: '图片已保留，等待保存', paused: '已暂停本机等待', unknown: '结果未知', failed: '生成未完成', done: '已存入图储' };
export function imageJobLabel(job) {
  return job?.state === 'done' && job.output?.duplicate === false ? '已存入私密图储' : IMAGE_JOB_LABELS[job?.state] || '状态未知';
}
export function imageUiError(code, message, hint, unknown = true) { return { code, message, hint, retryable: true, unknown }; }
export function imageJobValid(j) {
  return Boolean(j && typeof j.jobId === 'string' && /^img_[a-f0-9-]{36}$/.test(j.jobId)
    && typeof j.requestKey === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(j.requestKey)
    && ['local', 'provider'].includes(j.source) && typeof j.model === 'string' && j.model.length <= 200
    && (j.actualModel === null || typeof j.actualModel === 'string') && typeof j.title === 'string' && j.title.length <= 80
    && IMAGE_JOB_STATES.includes(j.state) && typeof j.active === 'boolean' && typeof j.canResume === 'boolean'
    && Number.isFinite(j.createdAt) && Number.isFinite(j.updatedAt)
    && (j.state !== 'done' || (j.output && typeof j.output.pictureId === 'string' && j.output.pictureId.length > 0 && j.output.pictureId.length <= 160
      && /^m_[a-f0-9]{16}$/.test(j.output.mediaId) && typeof j.output.duplicate === 'boolean')));
}
function imageConfigValid(c) {
  return Boolean(c && ['local', 'provider'].includes(c.source) && ['local', 'provider'].every(source => {
    const p = c[source]; return p && ['images', 'async-image', 'async-multimodal-image'].includes(p.protocol) && typeof p.endpoint === 'string'
      && typeof p.model === 'string' && typeof p.taskBase === 'string' && typeof p.configured === 'boolean' && typeof p.hasApiKey === 'boolean'
      && !('apiKey' in p) && Number.isFinite(p.timeoutMs) && Number.isFinite(p.pollMs)
      && Array.isArray(p.downloadOrigins) && p.downloadOrigins.every(v => typeof v === 'string');
  }));
}
export function createImageApi(request) {
  const bad = () => ({ ok: false, error: imageUiError('image.ui.response', '生图响应无法确认', '刷新任务核对，勿重复生成') });
  async function call(path, options = {}) {
    try {
      const out = await request(path, { ...options, base: '/surfcore-api/image-generation', domain: 'image', label: '生图' });
      if (!out || typeof out.ok !== 'boolean') return bad();
      const definite = /^image\.(kernel.stopped|config.corrupt|jobs.corrupt)$/.test(out.error?.code || '');
      if (!out.ok && options.method === 'POST' && !definite && (out.aborted || out.error?.unknown || out.status >= 500 || /^ui\.|^host\.request/.test(out.error?.code || ''))) {
        return { ...out, error: { ...(out.error || bad().error), unknown: true,
          hint: '请求可能已到达后端；先刷新任务核对，不要重新生成。' + (out.error?.hint ? ' ' + out.error.hint : '') } };
      }
      if (!out.ok && out.error?.notWired && ![404, 501].includes(out.status)) return { ...out, error: { ...out.error, notWired: false, unknown: true } };
      return out;
    } catch { return bad(); }
  }
  const action = async (path, body, signal) => {
    const out = await call(path, { method: 'POST', body, signal, timeoutMs: 20000 });
    return out.ok && !imageJobValid(out.data) ? bad() : out;
  };
  const archivePageValid = out => out.ok && Array.isArray(out.data?.items) && Number.isSafeInteger(out.data.limit) && out.data.items.length <= out.data.limit
    && Number.isSafeInteger(out.data.offset) && out.data.offset >= 0 && Number.isSafeInteger(out.data.limit) && out.data.limit > 0 && out.data.limit <= 100
    && Number.isSafeInteger(out.data.total) && out.data.total >= 0 && typeof out.data.hasMore === 'boolean'
    && out.data.items.every(job => imageJobValid(job) && Number.isFinite(job.archivedAt));
  return {
    async status(signal) {
      const out = await call('/status', { signal });
      return out.ok && (!imageConfigValid(out.data?.config) || typeof out.data?.writable !== 'boolean'
        || !(out.data.activeJobId === null || typeof out.data.activeJobId === 'string')) ? bad() : out;
    },
    async jobs(signal) {
      const out = await call('/jobs', { signal });
      return out.ok && (!Array.isArray(out.data?.items) || out.data.items.length > 200 || out.data.items.some(j => !imageJobValid(j))
        || new Set(out.data.items.map(j => j.jobId)).size !== out.data.items.length || out.data.archivedCount !== undefined && (!Number.isSafeInteger(out.data.archivedCount) || out.data.archivedCount < 0)) ? bad() : out;
    },
    async archivedJobs({ offset = 0, limit = 20 } = {}, signal) {
      const query = new URLSearchParams({ offset: String(offset), limit: String(limit) });
      const out = await call('/jobs/archive?' + query.toString(), { signal }); return out.ok && !archivePageValid(out) ? bad() : out;
    },
    async save(body, signal) {
      const out = await call('/config', { method: 'POST', body, signal });
      return out.ok && !imageConfigValid(out.data) ? bad() : out;
    },
    submit(body, signal) { return action('/jobs', body, signal); },
    resume(jobId, signal) { return action('/jobs/resume', { jobId }, signal); },
    stopWaiting(jobId, signal) { return action('/jobs/stop-waiting', { jobId }, signal); },
    imageUrl(id) { return '/surfcore-api/pictures/image?id=' + encodeURIComponent(id); },
  };
}
