/** 图储管理API；图片原件仅通过同源ID接口读取。 */
export function createPicturesApi(request) {
  const call = (suffix, options = {}) => request(suffix, { ...options, base: '/surfcore-api/pictures', domain: 'pictures', label: '图储' });
  const bad = () => ({ ok: false, error: { code: 'pictures.response', message: '图储状态未能确认', hint: '刷新核对收藏，不重复上传', retryable: true, unknown: true } });
  const revision = (r) => typeof r === 'string' && /^[a-f0-9]{64}$/.test(r);
  const mutate = async (action, body, signal) => {
    const out = await call('/' + action, { method: 'POST', body, signal, timeoutMs: 60000 });
    return out?.ok && (!out.data || !revision(out.data.revision) || typeof out.data.id !== 'string' || !out.data.id || out.data.id.length > 160) ? bad() : out;
  };
  return {
    async list(query, signal) {
      const search = Object.entries(query || {}).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
      const out = await call(search ? '?' + search : '', { signal });
      const d = out?.data;
      if (out?.ok && (!d || !Array.isArray(d.items) || d.items.length > 24 || !revision(d.revision) || !Number.isSafeInteger(d.total) || d.total < 0 || typeof d.writable !== 'boolean'
        || !(d.nextOffset === null || (Number.isSafeInteger(d.nextOffset) && d.nextOffset >= 0))
        || d.items.some((it) => !it || typeof it.id !== 'string' || !it.id || it.id.length > 160 || typeof it.title !== 'string' || !Array.isArray(it.tags) || !['public', 'private'].includes(it.visibility) || typeof it.available !== 'boolean'))) return bad();
      return out;
    },
    add(body, signal) { return mutate('add', body, signal); },
    update(body, signal) { return mutate('update', body, signal); },
    imageUrl(id) { return '/surfcore-api/pictures/image?id=' + encodeURIComponent(id); },
  };
}
