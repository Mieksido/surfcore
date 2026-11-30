/** 词库API映射；请求生命周期与错误信封由共享请求函数负责。 */
export function createLexiconApi(request) {
  const call = (path, options = {}) => request(path, { ...options, base: '/surfcore-api/lexicon', domain: 'lexicon', label: '词库' });
  const unknown = () => ({ ok: false, error: { code: 'lexicon.response', message: '词库状态未能确认', hint: '刷新核对当前状态，不依据不完整结果审核词语', retryable: true, unknown: true } });
  const validRevision = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const validCounts = (value) => value && ['confirmed', 'candidates'].every((key) => Number.isSafeInteger(value[key]) && value[key] >= 0);
  const mutate = async (action, body, signal) => {
    const out = await call('/' + action, { method: 'POST', body, signal });
    if (out && out.ok && (!out.data || out.data.word !== body.word || out.data.action !== action || !validRevision(out.data.revision) || !validCounts(out.data.counts))) return unknown();
    return out;
  };
  return {
    async list(query, signal) {
      const search = Object.entries(query || {}).filter(([, value]) => value !== null && value !== undefined && value !== '')
        .map(([key, value]) => encodeURIComponent(key) + '=' + encodeURIComponent(value)).join('&');
      const out = await call(search ? '?' + search : '', { signal });
      const data = out && out.data;
      if (out && out.ok && (!data || !Array.isArray(data.items) || data.items.length > 50 || !validRevision(data.revision)
        || typeof data.writable !== 'boolean' || !Number.isSafeInteger(data.total) || data.total < 0 || !validCounts(data.counts)
        || data.items.some((item) => !item || typeof item.word !== 'string' || (item.context != null && typeof item.context !== 'string') || (item.meaning != null && typeof item.meaning !== 'string')))) {
        return unknown();
      }
      return out;
    },
    confirm(body, signal) { return mutate('confirm', body, signal); },
    reject(body, signal) { return mutate('reject', body, signal); },
  };
}
