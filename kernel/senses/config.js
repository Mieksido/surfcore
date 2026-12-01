/** 感官私有配置与任务存储；两种能力各自选择来源，不隐式切换。 */
import { createStore } from '../store/persist.js';
import { validJob } from './schema.js';
import { failSense } from './errors.js';
import { createTaskArchive } from '../store/task-archive.js';

const profile = kind => ({ protocol: kind === 'vision' ? 'chat' : 'transcriptions', endpoint: '', model: '', apiKey: '', timeoutMs: 120000, managedModelId: '' });
export const defaultSenses = () => ({ version: 1, ...Object.fromEntries(['vision', 'hearing'].map(kind => [kind, { source: 'local', local: profile(kind), provider: profile(kind) }])) });
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
export function validateSenses(raw) {
  try {
    if (!plain(raw) || raw.version !== 1) throw Error('shape');
    const next = defaultSenses();
    for (const kind of ['vision', 'hearing']) {
      const selection = raw[kind];
      if (!plain(selection) || !['local', 'provider'].includes(selection.source)) throw Error('source');
      next[kind].source = selection.source;
      for (const source of ['local', 'provider']) {
        const p = selection[source]; if (!plain(p)) throw Error('profile');
        const out = Object.fromEntries(Object.keys(profile(kind)).map(key => [key, key === 'managedModelId' ? p[key] ?? '' : p[key]]));
        if (typeof out.managedModelId !== 'string' || (out.managedModelId && (source !== 'local' || !new RegExp('^' + (kind === 'vision' ? 'svi_' : 'shi_') + '[a-f0-9-]{36}$').test(out.managedModelId)))) throw Error('managed-model');
        if (!(kind === 'vision' ? ['chat'] : ['transcriptions', 'tools-asr']).includes(out.protocol)) throw Error('protocol');
        for (const key of ['endpoint', 'model', 'apiKey']) if (typeof out[key] !== 'string' || out[key].length > (key === 'apiKey' ? 8192 : key === 'model' ? 200 : 2048) || /[\r\n\0]/.test(out[key])) throw Error('text');
        if (!Number.isSafeInteger(out.timeoutMs) || out.timeoutMs < 100 || out.timeoutMs > 600000) throw Error('timeout');
        out.endpoint = out.endpoint.trim(); out.model = out.model.trim();
        if (Boolean(out.endpoint) !== Boolean(out.model)) throw Error('selection');
        if (out.endpoint) {
          const url = new URL(out.endpoint), loop = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
          if (!['http:', 'https:'].includes(url.protocol) || (!loop && (source === 'local' || url.protocol !== 'https:'))
            || url.username || url.password || url.hash || url.search) throw Error('endpoint');
          out.endpoint = url.href;
        }
        next[kind][source] = out;
      }
    }
    return { ok: true, value: next };
  } catch { return failSense('config.invalid', '感官模型配置无效', '视觉使用chat协议；听觉使用transcriptions或tools-asr；填写完整地址和模型名，本地仅回环、远程须HTTPS，超时100–600000毫秒'); }
}
export function publicSenses(cfg) {
  return { version: 1, ...Object.fromEntries(['vision', 'hearing'].map(kind => [kind, {
    source: cfg[kind].source, ...Object.fromEntries(['local', 'provider'].map(source => {
      const { apiKey, ...rest } = cfg[kind][source]; return [source, { ...rest, hasApiKey: !!apiKey, configured: !!rest.endpoint }];
    })),
  }])) };
}
export function createSensesRepository({ dir }) {
  const store = createStore({ dir });
  const corrupt = code => { throw Object.assign(Error(code), { code: 'senses.' + code }); };
  const config = () => {
    const data = store.readJsonChecked('config'); if (data.reason === 'missing') return defaultSenses();
    const checked = validateSenses(data.value); if (!data.ok || !checked.ok) return corrupt('config.corrupt');
    return checked.value;
  };
  const jobs = () => {
    const data = store.readJsonChecked('jobs'); if (data.reason === 'missing') return [];
    const items = data.value?.items;
    if (!data.ok || data.value?.version !== 1 || !Array.isArray(items) || items.length > 100 || items.some(j => !validJob(j))
      || new Set(items.map(j => j.jobId)).size !== items.length || new Set(items.map(j => j.requestKey)).size !== items.length) return corrupt('jobs.corrupt');
    return items;
  };
  const archive = createTaskArchive({ store, readJobs: jobs, writeJobs: items => store.writeJson('jobs', { version: 1, items }),
    validJob, prefix: 'senses' });
  function locked(run, keep = () => false) {
    const lock = store.acquireLock(); if (!lock.ok) return failSense('busy', '感官记录正被其他操作写入', '等待当前操作完成后刷新', true);
    try { archive.recover(); return run(); } finally { if (!keep()) store.releaseLock(); }
  }
  return { store, config, jobs, archive, locked, writeJobs(items) { store.writeJson('jobs', { version: 1, items }); },
    detachProfile(kind, modelId) {
      const cfg = config();
      if (cfg[kind].local.managedModelId !== modelId) return;
      cfg[kind].local = profile(kind);
      store.writeJson('config', cfg);
    },
    configure(patch, { managed = false } = {}) {
      return locked(() => {
        if (!plain(patch) || !['vision', 'hearing'].includes(patch.kind) || !['local', 'provider'].includes(patch.source) || !plain(patch.profile)) return failSense('config.invalid', '需要指定感官、来源和配置', '选择视觉或听觉，再保存对应来源配置');
        const cfg = config(), old = cfg[patch.kind][patch.source], { clearApiKey, ...fields } = patch.profile;
        if (!managed && fields.managedModelId) return failSense('model.selection', '托管模型请从模型列表选用', '先启动并确认就绪，再点击选用此模型');
        if (!managed && (clearApiKey || ['endpoint', 'model', 'apiKey', 'protocol'].some(key => Object.hasOwn(fields, key)))) fields.managedModelId = '';
        cfg[patch.kind] = { ...cfg[patch.kind], source: patch.source, [patch.source]: { ...old, ...fields,
          apiKey: clearApiKey === true ? '' : fields.apiKey || old.apiKey } };
        const checked = validateSenses(cfg); if (!checked.ok) return checked;
        store.writeJson('config', checked.value); return { ok: true, data: publicSenses(checked.value) };
      });
    },
  };
}
