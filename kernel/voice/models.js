/**
 * 语音模型入口（内核 voice 的公共面）
 * ============================================================================
 * 对外只暴露模型语义：modelId / kind(local|cloud) / voiceId / label / state。
 * 不暴露目录、启动脚本、端口、spawn；这些是模型运行时的内部实现。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createModelRuntime, readModelConfig, upsertModelRecord, selectModel, relinkModel } from './model-runtime.js';
import { importModelArtifact } from './model-store.js';
import {
  listVoiceProviders, upsertVoiceProvider, removeVoiceProvider, resolveVoiceProvider, applyCloudProviderConfig,
} from './provider-config.js';
import { createHttpVoiceTransport, DEFAULT_TTS_HTTP } from './tts-http.js';
import { voiceConfigFailure } from './config-file.js';
import { pendingProviderConfig } from './provider-transaction.js';
import { createVoiceImportJobs } from './import-jobs.js';

const DEFAULT_FILE = path.join('state', 'voice-models.json');
const DEFAULT_PROVIDERS = path.join('state', 'voice-providers.json');

function publicModel(model, state) {
  return {
    modelId: model.id,
    kind: model.kind,
    voiceId: model.voiceId,
    label: model.label,
    state,
    available: state === 'loaded',
  };
}

function deleteImportedZip(sourceDir) {
  const source = path.resolve(String(sourceDir ?? ''));
  if (!/\.zip$/i.test(source)) return { sourceDeleted: false, sourceDeleteError: '只删除 .zip 源文件' };
  try {
    const st = fs.statSync(source);
    if (!st.isFile()) return { sourceDeleted: false, sourceDeleteError: '源路径不是文件' };
    fs.unlinkSync(source);
    return { sourceDeleted: true };
  } catch (error) {
    return { sourceDeleted: false, sourceDeleteError: `删除源 zip 失败：${error?.message ?? error}` };
  }
}

// Old provider records store /tts and an empty template even when the form
// only saved vendor credentials. A local bridge declares its own wire format.
function inheritsBridgeTransport(provider, runtime) {
  if ((provider.path || DEFAULT_TTS_HTTP.path) !== DEFAULT_TTS_HTTP.path || Object.keys(provider.bodyTemplate || {}).length) return false;
  if (runtime.path === DEFAULT_TTS_HTTP.path && !Object.keys(runtime.bodyTemplate).length) return false;
  try {
    const endpoint = new URL(provider.endpoint);
    return ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
      && endpoint.href.replace(/\/+$/, '') === new URL(runtime.endpoint).href.replace(/\/+$/, '');
  } catch { return false; }
}

export function createVoiceModels({ configFile = DEFAULT_FILE, providersFile = DEFAULT_PROVIDERS, runtime = null, importArtifact = importModelArtifact } = {}) {
  const file = configFile;
  const providers = providersFile;
  const rt = runtime ?? createModelRuntime({ file });
  const pending = new Set();
  let closeFlight = null;
  let importing = false;
  const importBusy = () => ({ ok: false, code: 'voice-model.import-busy', error: '模型正在导入', hint: '等待导入完成后再启停、合成或修改配置', retryable: true });
  const importJobs = createVoiceImportJobs({ configFile: file, providersFile: providers,
    preflight: async () => pending.size || importing || closeFlight ? importBusy() : rt.status() });
  const stopping = () => ({ ok: false, code: 'voice-model.stopping', error: '语音模型正在停止', hint: '等待停止完成后重试', retryable: true });
  async function synthesize({ modelId, text = '', voiceId = '', signal }, noCache = false) {
    const cfg = readModelConfig(file);
    if (!cfg.ok) return cfg;
    const model = cfg.models[String(modelId ?? '')];
    if (!model) return { ok: false, code: 'voice-model.unknown', error: `没有这个模型：${modelId}` };
    const blocked = pendingProviderConfig(model.artifactDir);
    if (blocked) return blocked;
    const provider = model.kind === 'cloud' ? resolveVoiceProvider({ file: providers, id: model.id }) : null;
    const request = { text, voiceId: voiceId || provider?.voiceId || model.voiceId, noCache, signal };
    if (!provider?.endpoint || inheritsBridgeTransport(provider, model.runtime)) {
      return rt.synthesize({ modelId, ...request });
    }
    return createHttpVoiceTransport({
      endpoint: provider.endpoint,
      apiKey: provider.accessKey ?? provider.apiKey ?? provider.key ?? '',
      path: provider.path,
      bodyTemplate: provider.bodyTemplate,
    }).synthesize(request);
  }

  const api = {
    async status() {
      const st = await rt.status();
      let providersList;
      try { providersList = listVoiceProviders({ file: providers }); } catch { return voiceConfigFailure('voice-provider'); }
      return { ...st, active: st.active ?? '', models: st.ok ? st.models : [], providers: providersList };
    },

    selected() {
      const cfg = readModelConfig(file);
      const model = cfg.ok && cfg.models[cfg.active];
      return model ? { modelId: model.id, kind: model.kind } : null;
    },

    list() {
      const cfg = readModelConfig(file);
      if (!cfg.ok) return cfg;
      return { ok: true, models: Object.values(cfg.models).map((m) => publicModel(m, 'idle')) };
    },

    async load(modelId) {
      return rt.load(modelId);
    },

    async unload(modelId) {
      return rt.unload(modelId);
    },

    select(modelId) {
      if (importing || importJobs.busy) return importBusy();
      return selectModel({ file, modelId });
    },

    detach(modelId) {
      if (closeFlight) return stopping();
      if (importing || importJobs.busy) return importBusy();
      if (pending.size) return { ok: false, code: 'voice-model.busy', error: '语音操作正在进行', hint: '操作结束后再解除关联', retryable: true };
      return rt.detach(modelId);
    },

    relink(modelId, dir) {
      if (importing || importJobs.busy) return importBusy();
      return relinkModel({ file, modelId, dir });
    },

    probe(modelId, text = '你好。', { signal } = {}) {
      // A preview must reflect the current voice and credentials.
      return synthesize({ modelId, text, signal }, true);
    },

    async importModel({ sourceDir, targetDir, force = false, deleteSource = false, model = {} } = {}) {
      if (!sourceDir || !targetDir) return { ok: false, code: 'voice-model.import-args', error: '需要 sourceDir 和 targetDir', hint: '选择完整源包和独立安装目录' };
      if (importing || pending.size > 1) return importBusy();
      importing = true;
      try {
        const cfg = readModelConfig(file); if (!cfg.ok) return cfg;
        const st = await rt.status(); if (!st.ok) return st;
        const target = path.resolve(targetDir);
        const affected = Object.values(cfg.models).filter((m) => path.resolve(m.artifactDir || '.') === target || m.id === model.id);
        const pendingConfig = affected.map((m) => pendingProviderConfig(m.artifactDir)).find(Boolean);
        if (pendingConfig) return pendingConfig;
        if (affected.some((m) => st.models.some((s) => s.modelId === m.id && (s.available || ['loaded', 'starting', 'stopping'].includes(s.state))))) {
          return { ok: false, code: 'voice-model.in-use', error: '目标模型仍在运行或启停', hint: '先停止该语音模型，再导入替换；不会自动停止服务' };
        }
        const imported = await importArtifact({ dir: sourceDir, target, force, registrationFile: file,
          commit: (asset, importToken) => pendingProviderConfig(cfg.models[model.id ?? asset.model]?.artifactDir) || (st.models.some((s) => s.modelId === (model.id ?? asset.model) && (s.available || ['loaded', 'starting', 'stopping'].includes(s.state)))
            ? { ok: false, code: 'voice-model.in-use', error: '同编号模型仍在运行', hint: '先停止该模型后再导入替换' }
            : upsertModelRecord({ file, importToken, model: {
            id: model.id ?? asset.model, kind: model.kind, voiceId: model.voiceId ?? asset.voiceId,
            label: model.label, artifactDir: asset.dir, runtime: asset.runtime ?? { endpoint: model.endpoint ?? '' },
          } })) });
        if (!imported.ok) return imported;
        const out = { ok: true, model: publicModel(imported.registration.model, 'idle'), recoveryDir: imported.recoveryDir };
        if (imported.warning) out.warning = imported.warning;
        if (deleteSource === true && !imported.warning) {
          const deleted = deleteImportedZip(sourceDir); out.sourceDeleted = deleted.sourceDeleted;
          if (!deleted.sourceDeleted) out.sourceDeleteError = deleted.sourceDeleteError;
        }
        return out;
      } finally { importing = false; }
    },

    listProviders() {
      try { return { ok: true, providers: listVoiceProviders({ file: providers }) }; }
      catch { return voiceConfigFailure('voice-provider'); }
    },

    setProvider(provider) {
      if (importing || importJobs.busy) return importBusy();
      if (pending.size || closeFlight) return { ok: false, code: 'voice-provider.operation-busy', error: '语音操作尚未结束，配置暂未保存', hint: '等待当前启动、停止或合成结束后，再保存服务商配置', retryable: true };
      const cfg = readModelConfig(file);
      if (!cfg.ok) return cfg;
      const out = upsertVoiceProvider({ file: providers, provider });
      if (!out.ok) return out;
      const { raw, ...pub } = out;
      if (raw?.kind === 'cloud' && cfg.ok) {
        const norm = (s) => String(s ?? '').toLowerCase().replace(/^voice[-_]/, '');
        const model = Object.values(cfg.models).find((m) => norm(m.id) === norm(raw.id) || norm(m.id) === norm(raw.voiceId));
        if (!model?.artifactDir) {
          return { ...pub, applied: false, applyError: '还没导入云端模型；配置已保存，导入/重新定位后再应用' };
        }
        const applied = applyCloudProviderConfig({ artifactDir: model.artifactDir, provider: raw, voiceId: model.voiceId || raw.voiceId });
        if (!applied.ok) return { ...pub, applied: false, applyError: applied.error, applyCode: applied.code, applyHint: applied.hint };
        return { ...pub, applied: true, configToml: applied.configFile, voiceJson: applied.voiceFile };
      }
      return pub;
    },

    removeProvider(id) {
      if (importing || importJobs.busy) return importBusy();
      return removeVoiceProvider({ file: providers, id });
    },

    synthesize(request = {}) {
      return synthesize(request);
    },
  };
  // 同一个公共面供内核与管理页使用：停止等待已接受的合成/装载，不放进新请求。
  for (const name of ['load', 'unload', 'probe', 'synthesize', 'importModel']) {
    const action = api[name];
    api[name] = (...args) => {
      if (closeFlight) return Promise.resolve(stopping());
      if (importing || importJobs.busy) return Promise.resolve(importBusy());
      const flight = Promise.resolve().then(() => action(...args)).catch((error) => {
        if (error?.code === 'voice-provider.bad-config') return voiceConfigFailure('voice-provider');
        return { ok: false, code: 'voice-model.operation-failed', error: '语音模型操作未完成', hint: '检查模型目录、配置和磁盘空间后重试；原文件请保留', retryable: true };
      }).finally(() => pending.delete(flight));
      pending.add(flight);
      return flight;
    };
  }
  api.close = () => {
    if (closeFlight) return closeFlight;
    closeFlight = (async () => {
      await importJobs.drain();
      await Promise.allSettled([...pending]);
      return rt.close ? rt.close() : { ok: true };
    })().finally(() => { closeFlight = null; });
    return closeFlight;
  };
  api.submitImport = (payload, requestId) => closeFlight || pending.size || importing ? importBusy() : importJobs.submit(payload, requestId);
  api.importJobs = () => importJobs.list();
  api.importJob = (id) => importJobs.get(id);
  api.cancelImport = (id) => importJobs.cancel(id);
  api.waitImports = () => importJobs.wait();
  return api;
}
