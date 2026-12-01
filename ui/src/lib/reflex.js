/** 条件反射管理API；模式和可写性只采用后台确认值。 */
import { validateReflexConfig } from '../../../kernel/settings/reflex.js';
export function createReflexApi(request) {
  const call = (suffix, options) => request(suffix, { ...options, base: '/surfcore-api/reflex', domain: 'reflex', label: '条件反射' });
  const bad = () => ({ ok: false, error: { code: 'reflex.response', message: '条件反射状态未能确认', hint: '刷新核对，不重复保存', unknown: true, retryable: true } });
  const validate = out => {
    if (out?.ok === false && !out.aborted && (out.error?.code === 'reflex.api-not-json'
      || out.status >= 500 && !/^reflex\.(kernel.stopped|readonly|save.failed|api-not-mounted)$/.test(out.error?.code ?? ''))) {
      return { ...out, error: { ...out.error, unknown: true, notWired: false, hint: '结果未确认，请刷新核对，不重复保存' } };
    }
    const d = out?.data;
    if (out?.ok && (out.status >= 400 || !d || d.mode !== 'reflex' || !['running', 'stopped', 'blocked'].includes(d.state) || typeof d.writable !== 'boolean' || d.consciousnessAvailable !== false
      || d.state === 'running' && (!d.writable || !d.config || !/^[a-f0-9]{64}$/.test(d.revision))
      || d.writable && d.state !== 'running'
      || d.state === 'running' && (d.error !== null || !Number.isSafeInteger(d.purpose?.countToday) || d.purpose.countToday < 0)
      || d.state === 'stopped' && (d.config !== null || d.revision !== null || d.purpose !== null)
      || d.state === 'blocked' && !(d.error?.code && d.error?.message && d.error?.hint)
      || d.config && (!validateReflexConfig(d.config).ok || !/^[a-f0-9]{64}$/.test(d.revision)))) return bad();
    return out;
  };
  return {
    async status(signal) { return validate(await call('', { signal })); },
    async configure(config, revision, signal) { return validate(await call('/config', { method: 'POST', body: { config, revision }, signal })); },
  };
}
