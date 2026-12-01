/** 大脑 HTTP 映射；复用共享请求信封，不把配置存在前端当成后端事实。 */
export function createBrainApi(request) {
  const call = async (path, options = {}) => {
    const out = await request(path, { ...options, base: '/surfcore-api/brain', domain: 'brain', label: '大脑' });
    if (out?.error?.notWired && ![404, 501].includes(out.status)) out.error = { ...out.error, notWired: false, unknown: true };
    if (out?.error && (/^model\.(timeout|cancelled|incomplete|network)$/.test(out.error.code) || /^brain\.status\./.test(out.error.code))) out.error = { ...out.error, unknown: true };
    return out?.ok ? { ...out, data: out.data ?? out.raw } : out;
  };
  return {
    async status(signal, role) {
      const out = await call(role ? '/status?role='+encodeURIComponent(role) : '/status', { signal });
      const data = out?.data;
      if (out?.ok && (!data?.config || !['host', 'legacy'].includes(data.config.source) || !['disabled', 'stopped', 'ready', 'unavailable'].includes(data.state))) {
        return { ok: false, error: { code: 'brain.response.invalid', message: '大脑状态无法确认', hint: '刷新核对实际状态', retryable: true, unknown: true } };
      }
      return out;
    },
    async sessions(signal) {
      const out = await call('/sessions', { signal });
      const rows = out.data?.sessions;
      const strings = value => Array.isArray(value) && value.every(line => typeof line === 'string');
      if (out.ok && (!Array.isArray(rows) || !rows.every(row => row && typeof row.id === 'string' &&
        typeof row.name === 'string' && typeof row.purpose === 'string' && typeof row.state === 'string' &&
        typeof row.prompt === 'string' && typeof row.variableTemplate === 'string' && Number.isSafeInteger(row.revision) &&
        strings(row.fixed) && strings(row.variable)))) return {ok:false,error:{code:'brain.sessions.invalid',message:'会话清单无法确认',hint:'刷新后重试',unknown:true,retryable:true}};
      return out;
    },
    async models(signal) {
      const out = await call('/models', { signal });
      if (out.ok && (!Array.isArray(out.data?.models) || !out.data.models.every(m => typeof m?.provider === 'string' && typeof m?.model === 'string'))) {
        return {ok:false,error:{code:'model.catalog.invalid',message:'模型清单无法确认',hint:'请刷新清单',unknown:true,retryable:true}};
      }
      return out;
    },
    save(body, signal) { return call('/config', { method: 'POST', body, signal }); },
    test(signal, timeoutMs) { return call('/test', { method: 'POST', body: {}, signal, timeoutMs }); },
  };
}
