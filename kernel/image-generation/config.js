/** 生图配置：来源显式选择；不探测、不推理、不下载模型。 */
import { createHash } from 'node:crypto';
import { createStore } from '../store/persist.js';
import { storedJobValid } from './schema.js';
import { createTaskArchive } from '../store/task-archive.js';

export const failure = (code, message, hint, retryable = false) => ({ ok: false, error: { code: 'image.' + code, message, hint, retryable } });
const profile = () => ({ protocol: 'images', endpoint: '', model: '', apiKey: '', taskBase: '', managedModelId: '', timeoutMs: 600000, pollMs: 3000, downloadOrigins: [] });
export const defaultImageConfig = () => ({ version: 1, source: 'local', local: profile(), provider: profile() });
export const loopback = url => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
function endpoint(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol)
    || (url.protocol === 'http:' && !loopback(url))) throw Error('endpoint');
  return url;
}
export function validateImageConfig(raw) {
  try {
    if (!raw || raw.version !== 1 || !['local', 'provider'].includes(raw.source)) throw Error('shape');
    const out = defaultImageConfig(); out.source = raw.source;
    for (const source of ['local', 'provider']) {
      const p = raw[source]; if (!p || typeof p !== 'object' || Array.isArray(p)) throw Error('profile');
      const value = { ...profile(), ...Object.fromEntries(Object.keys(profile()).map(k => [k, p[k] ?? profile()[k]])) };
      if (!['images', 'async-image', 'async-multimodal-image'].includes(value.protocol)) throw Error('protocol');
      if (typeof value.managedModelId !== 'string' || (value.managedModelId && (!/^imi_[a-f0-9-]{36}$/.test(value.managedModelId) || source !== 'local' || value.protocol !== 'images'))) throw Error('managed');
      for (const key of ['endpoint', 'model', 'apiKey', 'taskBase']) {
        if (typeof value[key] !== 'string' || value[key].length > (key === 'apiKey' ? 8192 : 2048) || /[\r\n\0]/.test(value[key])) throw Error('text');
        if (key !== 'apiKey') value[key] = value[key].trim();
      }
      if (!Number.isSafeInteger(value.timeoutMs) || value.timeoutMs < 100 || value.timeoutMs > 1200000
        || !Number.isSafeInteger(value.pollMs) || value.pollMs < 1000 || value.pollMs > 30000) throw Error('time');
      if (Boolean(value.endpoint) !== Boolean(value.model) || value.model.length > 200) throw Error('selection');
      let base;
      if (value.endpoint) {
        base = endpoint(value.endpoint);
        if (source === 'local' && !loopback(base)) throw Error('local');
        value.endpoint = base.href;
        if (['async-image', 'async-multimodal-image'].includes(value.protocol)) {
          const tasks = endpoint(value.taskBase);
          if (tasks.origin !== base.origin) throw Error('tasks'); value.taskBase = tasks.href.replace(/\/$/, '');
        }
      }
      if (!Array.isArray(value.downloadOrigins) || value.downloadOrigins.length > 16) throw Error('downloads');
      value.downloadOrigins = [...new Set(value.downloadOrigins.map(origin => {
        if (typeof origin !== 'string' || origin.length > 2048) throw Error('download');
        const url = endpoint(origin);
        if (url.pathname !== '/' || (url.protocol !== 'https:' && url.origin !== base?.origin)) throw Error('download');
        return url.origin;
      }))];
      out[source] = value;
    }
    return { ok: true, value: out };
  } catch { return failure('config.invalid', '生图配置格式或范围无效', '分别配置本地/服务商；本地用回环地址，远程用HTTPS；异步查询与提交须同源，超时100–1200000毫秒'); }
}
export function publicImageConfig(cfg) {
  return { version: 1, source: cfg.source, ...Object.fromEntries(['local', 'provider'].map(source => {
    const { apiKey, ...rest } = cfg[source]; return [source, { ...rest, hasApiKey: Boolean(apiKey), configured: Boolean(rest.endpoint && rest.model) }];
  })) };
}
export const configIdentity = p => createHash('sha256').update(JSON.stringify([p.protocol, p.endpoint, p.model, p.apiKey, p.taskBase, ...(p.managedModelId ? [p.managedModelId] : [])])).digest('hex');
export function createImageRepository({ dir }) {
  const store = createStore({ dir });
  function config() {
    const out = store.readJsonChecked('config'); if (out.reason === 'missing') return defaultImageConfig();
    const checked = validateImageConfig(out.value);
    if (!out.ok || !checked.ok) throw Object.assign(Error('image-config-corrupt'), { code: 'image.config.corrupt' });
    return checked.value;
  }
  function jobs() {
    const out = store.readJsonChecked('jobs'); if (out.reason === 'missing') return [];
    if (!out.ok || out.value?.version !== 1 || !Array.isArray(out.value.items) || out.value.items.length > 200
      || out.value.items.some(j => !storedJobValid(j))
      || new Set(out.value.items.map(j => j.jobId)).size !== out.value.items.length
      || new Set(out.value.items.map(j => j.requestKey)).size !== out.value.items.length) throw Object.assign(Error('image-jobs-corrupt'), { code: 'image.jobs.corrupt' });
    return out.value.items;
  }
  const archive = createTaskArchive({ store, readJobs: jobs, writeJobs: items => store.writeJson('jobs', { version: 1, items }),
    validJob: storedJobValid, prefix: 'image' });
  return { store, config, jobs, archive, writeJobs(items) { store.writeJson('jobs', { version: 1, items }); },
    detachProfile(modelId) {
      const cfg = config();
      if (cfg.local.managedModelId !== modelId) return;
      cfg.local = profile();
      store.writeJson('config', cfg);
    },
    configure(patch) {
      const cfg = config();
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return failure('config.invalid', '配置应为对象', '提交本地/服务商配置');
      for (const source of ['local', 'provider']) if (patch[source] !== undefined) {
        const p = patch[source]; if (!p || typeof p !== 'object' || Array.isArray(p)) return failure('config.invalid', '模型配置应为对象', '检查所选来源的配置');
        const { clearApiKey, hasApiKey, configured, ...fields } = p;
        const apiKey = clearApiKey === true ? '' : fields.apiKey === '' || fields.apiKey === undefined ? cfg[source].apiKey : fields.apiKey;
        cfg[source] = { ...cfg[source], ...fields, apiKey };
        if (source === 'local' && fields.managedModelId === undefined && ['endpoint', 'model', 'protocol', 'apiKey', 'taskBase'].some(k => k in fields)) cfg.local.managedModelId = '';
      }
      if (patch.source !== undefined) cfg.source = patch.source;
      const checked = validateImageConfig(cfg); if (!checked.ok) return checked;
      store.writeJson('config', checked.value); return { ok: true, data: publicImageConfig(checked.value) };
    },
  };
}
