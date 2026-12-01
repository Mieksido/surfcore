/** 感官管理API：只把经过验证的后端状态交给界面。 */
export const senseLabels = { queued: '等待识别', running: '正在识别', done: '识别完成', failed: '识别失败', unknown: '结果未知' };
export function senseUiJob(j) {
  return !!(j && /^sn_[a-f0-9-]{36}$/.test(j.jobId) && typeof j.requestKey === 'string' && ['vision', 'hearing'].includes(j.kind)
    && ['local', 'provider'].includes(j.source) && typeof j.model === 'string' && Object.hasOwn(senseLabels, j.state)
    && typeof j.active === 'boolean' && ['none', 'saved', 'unknown'].includes(j.memoryState)
    && Number.isFinite(j.createdAt) && Number.isFinite(j.updatedAt) && Array.isArray(j.mediaIds)
    && (j.result === null || typeof j.result?.text === 'string' && typeof j.result?.model === 'string') && (j.state !== 'done' || j.result));
}
function senseUiConfig(c) {
  return c && ['vision', 'hearing'].every(kind => ['local', 'provider'].includes(c[kind]?.source) && ['local', 'provider'].every(source => {
    const p = c[kind][source]; return p && typeof p.model === 'string' && typeof p.endpoint === 'string' && typeof p.configured === 'boolean'
      && typeof p.hasApiKey === 'boolean' && !('apiKey' in p) && Number.isFinite(p.timeoutMs) && (kind === 'vision' ? ['chat'] : ['transcriptions', 'tools-asr']).includes(p.protocol);
  }));
}
export function createSensesApi(request) {
  const bad = () => ({ ok: false, error: { code: 'senses.ui.unknown', message: '感官状态暂未确认', hint: '刷新任务核对；不要重复识别或收录记忆', retryable: true, unknown: true } });
  async function call(path, options = {}) {
    try {
      const out = await request(path, { ...options, base: '/surfcore-api/senses', domain: 'senses', label: '感官', timeoutMs: 30000 });
      if (!out || typeof out.ok !== 'boolean') return bad();
      if (!out.ok && (out.aborted || out.error?.unknown || out.status >= 500 && !/kernel.stopped|config.corrupt|jobs.corrupt/.test(out.error?.code || '') || /memory\.(admission\.)?unknown/.test(out.error?.code || ''))) return { ...out, error: { ...out.error, unknown: true } };
      return out;
    } catch { return bad(); }
  }
  const action = async (path, body, signal) => { const out = await call(path, { method: 'POST', body, signal }); return out.ok && !senseUiJob(out.data) ? bad() : out; };
  const pageValid = out => out.ok && Array.isArray(out.data?.items) && Number.isSafeInteger(out.data.limit) && out.data.items.length <= out.data.limit
    && Number.isSafeInteger(out.data.offset) && out.data.offset >= 0 && Number.isSafeInteger(out.data.limit) && out.data.limit > 0 && out.data.limit <= 100
    && Number.isSafeInteger(out.data.total) && out.data.total >= 0 && typeof out.data.hasMore === 'boolean'
    && out.data.items.every(j => senseUiJob(j) && Number.isFinite(j.archivedAt));
  const query = values => '?' + Object.entries(values).filter(([, value]) => value !== undefined).map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(String(value))).join('&');
  return {
    async status(signal) { const out = await call('/status', { signal }); return out.ok && (!senseUiConfig(out.data?.config) || typeof out.data?.writable !== 'boolean') ? bad() : out; },
    async jobs(signal) { const out = await call('/jobs', { signal }); return out.ok && (!Array.isArray(out.data?.items) || out.data.items.length > 100 || out.data.items.some(j => !senseUiJob(j)) || new Set(out.data.items.map(j => j.jobId)).size !== out.data.items.length || out.data.archivedCount !== undefined && (!Number.isSafeInteger(out.data.archivedCount) || out.data.archivedCount < 0)) ? bad() : out; },
    async archivedJobs({ kind, offset = 0, limit = 20 } = {}, signal) {
      const out = await call('/jobs/archive' + query({ kind, offset, limit }), { signal }); return out.ok && !pageValid(out) ? bad() : out;
    },
    async save(body, signal) { const out = await call('/config', { method: 'POST', body, signal }); return out.ok && !senseUiConfig(out.data) ? bad() : out; },
    async media(body, signal) {
      const out = await call('/media', { method: 'POST', body, signal });
      if (!out.ok) return out;
      const d = out.data, validId = v => typeof v === 'string' && /^m_[a-f0-9]{16}$/.test(v);
      if (body?.videoBase64 !== undefined) return d && validId(d.sourceVideoId) && Array.isArray(d.mediaIds) && d.mediaIds.length > 0 && d.mediaIds.length <= 4
        && d.mediaIds.every(validId) && new Set(d.mediaIds).size === d.mediaIds.length && Array.isArray(d.frames) && d.frames.length === d.mediaIds.length
        && Number.isFinite(d.durationMs) && d.durationMs > 0 && d.durationMs <= 120000
        && d.frames.every((t, i) => Number.isSafeInteger(t) && t >= 0 && t < d.durationMs && (!i || t > d.frames[i - 1])) ? out : bad();
      return validId(d?.mediaId) ? out : bad();
    },
    submit: (body, signal) => action('/jobs', body, signal),
    stopWaiting: (jobId, signal) => action('/jobs/stop-waiting', { jobId }, signal),
    recoverResult: (jobId, signal) => action('/jobs/recover-result', { jobId }, signal),
    recoverMemory: (jobId, signal) => action('/jobs/recover-memory', { jobId }, signal),
    storeResult: (jobId, signal) => action('/jobs/store', { jobId }, signal),
  };
}
