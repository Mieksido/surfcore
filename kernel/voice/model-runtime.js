/**
 * 语音模型运行时（内核 voice）
 * ============================================================================
 * 模型记录只保存：id/kind/voiceId/label、artifactDir、runtime(端点/传输/中性命令)。
 * 不保存扩展包布局、不认扩展代码；本地运行时按中性 runtime 描述装载。
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { createHttpVoiceTransport } from './tts-http.js';
import { inspectModelArtifact } from './model-store.js';
import { writeVoiceConfig, voiceConfigFailure } from './config-file.js';
import { pendingModelImport } from './import-transaction.js';
import { pendingProviderConfig, recoverProviderConfig } from './provider-transaction.js';

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const normalizeModelId = (id) => String(id ?? '').trim().toLowerCase().replace(/^voice[-_]/, '');
const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function ensureRuntimeConfig(root) {
  const config = path.join(root, 'config.toml');
  const example = path.join(root, 'config.example.toml');
  if (!fs.existsSync(config) && fs.existsSync(example)) {
    try { fs.copyFileSync(example, config); } catch { /* 启动失败由端口判断 */ }
  }
}

export function normalizeModelRecord(raw = {}) {
  const id = clean(raw.id ?? raw.modelId, 64);
  if (!id) return { ok: false, code: 'voice-model.no-id', error: '模型缺少 id' };
  const kind = raw.kind === 'cloud' ? 'cloud' : 'local';
  const rt = raw.runtime && typeof raw.runtime === 'object' ? raw.runtime : {};
  return {
    ok: true,
    value: {
      id,
      kind,
      voiceId: clean(raw.voiceId, 80),
      label: clean(raw.label ?? id, 80),
      artifactDir: clean(raw.artifactDir, 500),
      runtime: {
        endpoint: clean(rt.endpoint ?? raw.endpoint, 300).replace(/\/+$/, ''),
        transport: 'http',
        path: clean(rt.path, 300) || '/tts',
        bodyTemplate: rt.bodyTemplate && typeof rt.bodyTemplate === 'object' && !Array.isArray(rt.bodyTemplate)
          ? Object.fromEntries(Object.entries(rt.bodyTemplate).slice(0, 40).map(([k, v]) => [clean(k, 40), typeof v === 'number' || typeof v === 'boolean' ? v : clean(v, 200)]))
          : {},
        command: clean(rt.command, 300),
        entry: clean(rt.entry, 300),
        args: Array.isArray(rt.args) ? rt.args.map((a) => clean(a, 300)).filter(Boolean).slice(0, 32) : [],
        cwd: clean(rt.cwd, 500),
        shell: rt.shell === true,
        inferred: rt.inferred === true,
        stopCommand: clean(rt.stopCommand, 300),
        commandSha256: clean(rt.commandSha256, 64),
        preStart: rt.preStart && typeof rt.preStart === 'object' ? {
          command: clean(rt.preStart.command, 300),
          args: Array.isArray(rt.preStart.args) ? rt.preStart.args.map((a) => clean(a, 300)).filter(Boolean).slice(0, 32) : [],
          cwd: clean(rt.preStart.cwd, 500),
          endpoint: clean(rt.preStart.endpoint, 300).replace(/\/+$/, ''),
          env: rt.preStart.env && typeof rt.preStart.env === 'object'
            ? Object.fromEntries(Object.entries(rt.preStart.env).map(([k, v]) => [clean(k, 80), String(v ?? '')]))
            : {},
          commandSha256: clean(rt.preStart.commandSha256, 64),
        } : null,
      },
    },
  };
}

export function readModelConfig(file, { importToken } = {}) {
  const importing = pendingModelImport(file, importToken); if (importing) return importing;
  try {
    const raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8').replace(/^\uFEFF/, ''));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.models || typeof raw.models !== 'object'
      || Array.isArray(raw.models) || (raw.version !== undefined && raw.version !== 1)
      || (raw.active !== undefined && typeof raw.active !== 'string')) return voiceConfigFailure('voice-model');
    const models = {};
    for (const [id, item] of Object.entries(raw?.models ?? {})) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || (item.id !== undefined && item.id !== id)) return voiceConfigFailure('voice-model');
      const n = normalizeModelRecord({ ...item, id });
      if (!n.ok || n.value.id !== id) return voiceConfigFailure('voice-model');
      models[n.value.id] = n.value;
    }
    return { ok: true, active: String(raw?.active ?? ''), models };
  } catch (error) {
    if (error?.code === 'ENOENT') return { ok: true, active: '', models: {}, missing: true };
    return voiceConfigFailure('voice-model');
  }
}

export function writeModelConfig({ file, config, importToken } = {}) {
  const target = path.resolve(file);
  const existing = readModelConfig(file, { importToken }); if (!existing.ok) return existing;
  try { writeVoiceConfig(target, `${JSON.stringify({ version: 1, active: config.active ?? '', models: config.models ?? {} }, null, 2)}\n`); }
  catch { return voiceConfigFailure('voice-model', 'write'); }
  return { ok: true, file: target };
}

export function upsertModelRecord({ file, model, importToken } = {}) {
  const n = normalizeModelRecord(model ?? {});
  if (!n.ok) return n;
  const cfg = readModelConfig(file, { importToken });
  if (!cfg.ok) return cfg;
  cfg.models[n.value.id] = n.value;
  const saved = writeModelConfig({ file, config: cfg, importToken }); if (!saved.ok) return saved;
  return { ok: true, model: n.value };
}

export function selectModel({ file, modelId } = {}) {
  const cfg = readModelConfig(file);
  if (!cfg.ok) return cfg;
  const id = String(modelId ?? '');
  if (!cfg.models[id]) return { ok: false, code: 'voice-model.unknown', error: `没有这个模型：${id}` };
  cfg.active = id;
  const saved = writeModelConfig({ file, config: cfg }); if (!saved.ok) return saved;
  return { ok: true, active: id };
}

export function relinkModel({ file, modelId, dir } = {}) {
  const cfg = readModelConfig(file);
  if (!cfg.ok) return cfg;
  const id = String(modelId ?? '');
  const model = cfg.models[id];
  if (!model) return { ok: false, code: 'voice-model.unknown', error: `没有这个模型：${id}` };
  const blocked = pendingProviderConfig(model.artifactDir); if (blocked) return blocked;
  const inspected = inspectModelArtifact(String(dir ?? ''), { requireRuntime: false });
  if (!inspected.ok) return inspected;
  if (inspected.manifest.model && normalizeModelId(inspected.manifest.model) !== normalizeModelId(id)) {
    return { ok: false, code: 'voice-model.relink-mismatch', error: `目录里的模型是 ${inspected.manifest.model}，不是 ${id}` };
  }
  model.artifactDir = path.resolve(String(dir));
  if (inspected.manifest.runtime) model.runtime = inspected.manifest.runtime;
  const saved = writeModelConfig({ file, config: cfg }); if (!saved.ok) return saved;
  return { ok: true, modelId: id, artifactDir: model.artifactDir };
}

export function endpointPort(endpoint) {
  try {
    const u = new URL(String(endpoint ?? ''));
    return Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  } catch { return 0; }
}

export function probeEndpoint(endpoint, { host, timeoutMs = 400 } = {}) {
  const port = endpointPort(endpoint);
  if (!port) return Promise.resolve(false);
  host ??= new URL(endpoint).hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => { try { socket.destroy(); } catch {} resolve(ok); };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export function modelState(model, { loaded = false } = {}) {
  if (loaded) return 'loaded';
  try {
    if (model.artifactDir && fs.statSync(model.artifactDir).isDirectory()) return 'idle';
  } catch { /* 不存在 */ }
  return 'missing';
}

export function createModelRuntime({
  file,
  spawnImpl = nodeSpawn,
  probeImpl = probeEndpoint,
  now = () => Date.now(),
  startupMs = 60000,
  // 辅助模型先加载权重，冷启动可能超过一分钟；主服务仍使用较短等待。
  preloadMs = 180000,
  stopMs = 15000,
  pollMs = 100,
} = {}) {
  if (!file) throw new Error('模型运行时需要 config file');
  const children = new Map();
  const auxChildren = new Map();
  const operations = new Map();
  let revision = 0;
  const failure = (code, error) => ({ ok: false, code, error, hint: '检查模型目录及配置后重试启动；停止失败时请重试停止', retryable: true });
  function track(map, id, child) {
    const record = { child, exited: false, error: null };
    map.set(id, record);
    child.once('error', () => { revision++; record.error = '语音模型进程无法启动'; if (!child.pid) record.exited = true; });
    child.once('exit', () => { revision++; record.exited = true; });
    return record;
  }
  async function stopOwned(id) {
    const records = [children.get(id), auxChildren.get(id)].filter(Boolean);
    for (const r of records) if (!r.exited) { try { r.child.kill(); } catch { /* 确认退出前保留所有权 */ } }
    const deadline = now() + stopMs;
    while (records.some((r) => !r.exited) && now() < deadline) await new Promise((r) => setTimeout(r, pollMs));
    for (const map of [children, auxChildren]) if (map.get(id)?.exited) map.delete(id);
    return records.some((r) => !r.exited) ? failure('voice-model.unload-timeout', '模型进程尚未退出') : { ok: true, modelId: id, state: 'idle' };
  }
  function run(id, kind, action) {
    id = String(id ?? '');
    const pending = operations.get(id);
    if (pending) return pending.kind === kind ? pending.promise : Promise.resolve(failure('voice-model.busy', '模型正在启停，请稍后重试'));
    revision++;
    const promise = Promise.resolve().then(action).finally(() => { operations.delete(id); revision++; });
    operations.set(id, { kind, promise });
    return promise;
  }

  async function status() {
    const stamp = revision;
    const cfg = readModelConfig(file);
    if (!cfg.ok) return cfg;
    const models = [];
    for (const model of Object.values(cfg.models)) {
      const loaded = model.runtime.endpoint ? await probeImpl(model.runtime.endpoint) : false;
      const configError = pendingProviderConfig(model.artifactDir);
      models.push({
        modelId: model.id,
        kind: model.kind,
        voiceId: model.voiceId,
        label: model.label,
        state: operations.get(model.id)?.kind === 'load' ? 'starting' : operations.get(model.id)?.kind === 'unload' ? 'stopping' : configError ? 'failed' : modelState(model, { loaded }),
        available: loaded && !operations.has(model.id) && !configError,
        ...(configError ? { configError } : {}),
      });
    }
    const current = readModelConfig(file);
    if (!current.ok) return current;
    if (stamp !== revision || JSON.stringify(current) !== JSON.stringify(cfg)) return {
      ok: false, code: 'voice-model.state-changed', error: '查询期间语音模型或配置发生变化，当前状态待重新确认',
      hint: '等待启停或配置保存完成后刷新状态', retryable: true,
    };
    return { ok: true, active: cfg.active, models };
  }

  async function waitUp(endpoint, want, timeoutMs = startupMs, records = []) {
    const deadline = now() + timeoutMs;
    while (now() < deadline) {
      if (records.some((r) => r?.error || r?.exited)) return false;
      if ((await probeImpl(endpoint)) === want) return true;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    return false;
  }

  async function loadImpl(modelId) {
    const cfg = readModelConfig(file);
    if (!cfg.ok) return cfg;
    const model = cfg.models[String(modelId ?? '')];
    if (!model) return { ok: false, code: 'voice-model.unknown', error: `没有这个模型：${modelId}` };
    const alreadyUp = model.runtime.endpoint && await probeImpl(model.runtime.endpoint);
    if (pendingProviderConfig(model.artifactDir)) {
      if (alreadyUp) return failure('voice-provider.stop-required', '模型配置需要恢复，请先停止该语音模型再启动');
      const recovered = recoverProviderConfig(model.artifactDir); if (!recovered.ok) return recovered;
    }
    if (alreadyUp) return { ok: true, modelId: model.id, state: 'loaded' };
    const cleaned = await stopOwned(model.id);
    if (!cleaned.ok) return cleaned;
    if (model.runtime.endpoint && !model.runtime.command) return { ok: false, code: 'voice-model.service-down', error: '模型服务没有在运行', hint: `先启动 ${model.runtime.endpoint}` };
    if (!model.runtime.command) return { ok: false, code: 'voice-model.no-runtime', error: '模型没有可启动的运行时', hint: '配置中性 runtime 或手动启动服务' };
    if (model.runtime.shell) return failure('voice-model.shell-unsupported', '模型配置使用了间接启动脚本，请改为直接启动模型进程');
    const base = path.resolve(model.artifactDir || process.cwd());
    const interpreter = /^(node|node\.exe|python|python\.exe|python3|py)$/i.test(model.runtime.command);
    const executable = interpreter ? model.runtime.command : path.resolve(base, model.runtime.command);
    if (!interpreter && !executable.startsWith(`${base}${path.sep}`)) return { ok: false, code: 'voice-model.bad-command', error: 'runtime.command 越出模型工件目录' };
    if (interpreter) {
      const entry = path.resolve(base, model.runtime.entry || '');
      if (!model.runtime.entry || !entry.startsWith(`${base}${path.sep}`)) return { ok: false, code: 'voice-model.bad-entry', error: 'runtime.entry 越出模型工件目录' };
    }
    const hashTarget = interpreter ? path.resolve(base, model.runtime.entry || '') : executable;
    if (model.runtime.commandSha256) {
      try {
        if (sha256File(hashTarget) !== model.runtime.commandSha256) return { ok: false, code: 'voice-model.command-changed', error: 'runtime 启动文件发生变化，拒绝启动' };
      } catch {
        return { ok: false, code: 'voice-model.command-missing', error: 'runtime 启动文件不存在' };
      }
    }
    const args = [...model.runtime.args];
    if (interpreter && model.runtime.entry && !args.includes(model.runtime.entry)) args.unshift(model.runtime.entry);
    ensureRuntimeConfig(base);
    const pre = model.runtime.preStart;
    if (pre?.command && pre.endpoint && !(await probeImpl(pre.endpoint))) {
      const preBase = path.resolve(base, pre.cwd || '.');
      const preExe = path.resolve(base, pre.command);
      if (!preExe.startsWith(`${base}${path.sep}`)) return { ok: false, code: 'voice-model.bad-command', error: 'runtime.preStart 越出模型工件目录' };
      if (pre.commandSha256) {
        try { if (sha256File(preExe) !== pre.commandSha256) return { ok: false, code: 'voice-model.command-changed', error: 'runtime.preStart 文件发生变化，拒绝启动' }; }
        catch { return { ok: false, code: 'voice-model.command-missing', error: 'runtime.preStart 文件不存在' }; }
      }
      try {
        const aux = spawnImpl(preExe, pre.args ?? [], {
          cwd: preBase, shell: false, detached: false, stdio: 'ignore', windowsHide: true,
          env: { ...process.env, ...(pre.env ?? {}) },
        });
        track(auxChildren, model.id, aux);
      } catch (error) {
        return { ok: false, code: 'voice-model.preload-failed', error: `辅助运行时启动失败：${error?.message ?? error}` };
      }
      const preUp = await waitUp(pre.endpoint, true, preloadMs, [auxChildren.get(model.id)]);
      if (auxChildren.get(model.id)?.error || auxChildren.get(model.id)?.exited) return failure('voice-model.preload-failed', '辅助模型进程启动失败或提前退出');
      if (!preUp) return { ok: false, code: 'voice-model.preload-timeout', error: `辅助运行时未就绪：${pre.endpoint}` };
    }
    const configBlocked = pendingProviderConfig(model.artifactDir); if (configBlocked) return configBlocked;
    try {
      const child = spawnImpl(executable, args, {
        cwd: path.resolve(base, model.runtime.cwd || '.'),
        shell: model.runtime.shell === true, detached: false, stdio: 'ignore', windowsHide: true,
      });
      track(children, model.id, child);
    } catch (error) {
      return { ok: false, code: 'voice-model.spawn-failed', error: String(error?.message ?? error) };
    }
    const up = await waitUp(model.runtime.endpoint, true, startupMs, [children.get(model.id), auxChildren.get(model.id)]);
    const afterStart = pendingProviderConfig(model.artifactDir); if (afterStart) return afterStart;
    if ([children.get(model.id), auxChildren.get(model.id)].some((r) => r?.error || r?.exited)) return failure('voice-model.spawn-failed', '模型进程启动失败或提前退出');
    return up
      ? { ok: true, modelId: model.id, state: 'loaded' }
      : { ok: false, code: 'voice-model.load-timeout', error: `模型装载超时：${model.runtime.endpoint}` };
  }

  async function unloadImpl(modelId) {
    const cfg = readModelConfig(file);
    if (!cfg.ok) return cfg;
    const model = cfg.models[String(modelId ?? '')];
    if (!model) return { ok: false, code: 'voice-model.unknown', error: `没有这个模型：${modelId}` };
    if (children.has(model.id) || auxChildren.has(model.id)) return stopOwned(model.id);
    if (model.runtime.endpoint && await probeImpl(model.runtime.endpoint)) return failure('voice-model.not-owned', '服务由其他进程启动，请在原启动位置停止');
    return { ok: true, modelId: model.id, state: 'idle' };
  }

  async function synthesize({ modelId, text = '', voiceId = '', noCache = false, signal } = {}) {
    const cfg = readModelConfig(file);
    if (!cfg.ok) return cfg;
    const model = cfg.models[String(modelId ?? '')];
    if (!model) return { ok: false, code: 'voice-model.unknown', error: `没有这个模型：${modelId}` };
    const blocked = pendingProviderConfig(model.artifactDir); if (blocked) return blocked;
    if (!model.runtime.endpoint) return { ok: false, code: 'voice-model.no-endpoint', error: '模型没有端点' };
    const bodyTemplate = model.runtime.bodyTemplate;
    return createHttpVoiceTransport({
      endpoint: model.runtime.endpoint,
      path: model.runtime.path,
      bodyTemplate,
    }).synthesize({ text, voiceId: voiceId || model.voiceId, noCache, signal });
  }

  const load = (id) => run(id, 'load', async () => {
    let out;
    try { out = await loadImpl(id); }
    catch { out = failure('voice-model.spawn-failed', '模型进程启动失败'); }
    if (!out.ok) {
      if (out.code === 'voice-provider.stop-required') return out;
      const cleaned = await stopOwned(String(id));
      if (!cleaned.ok) return cleaned;
      return { ...out, hint: out.hint || '检查模型目录和启动配置后重试启动', retryable: true };
    }
    return out;
  });
  const unload = (id) => run(id, 'unload', () => unloadImpl(id));
  async function close() {
    revision++;
    try {
      await Promise.allSettled([...operations.values()].map((r) => r.promise));
      const results = await Promise.all([...new Set([...children.keys(), ...auxChildren.keys()])].map(stopOwned));
      return results.find((r) => !r.ok) ?? { ok: true };
    } finally { revision++; }
  }
  function detach(id) {
    const cfg = readModelConfig(file);
    if (!cfg.ok) return cfg;
    if (!Object.hasOwn(cfg.models, id)) return { ok: false, code: 'voice-model.unknown', error: '找不到这条模型登记' };
    if (operations.has(id) || [children.get(id), auxChildren.get(id)].some(record => record && !record.exited)) {
      return { ok: false, code: 'voice-model.busy', error: '模型正在使用中', hint: '先停止模型再解除关联', retryable: true };
    }
    const blocked = pendingProviderConfig(cfg.models[id].artifactDir);
    if (blocked) return blocked;
    delete cfg.models[id];
    if (cfg.active === id) cfg.active = '';
    const saved = writeModelConfig({ file, config: cfg });
    if (!saved.ok) return saved;
    revision++;
    return { ok: true, modelId: id };
  }
  return { status, load, unload, close, synthesize, detach, read: () => readModelConfig(file) };
}
