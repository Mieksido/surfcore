/** 记忆模型公共面。厂商、工件和进程细节只留在本目录内。 */
import { createMemoryModelConfig, memoryModelError, validateMemoryModel } from './model-config.js';
import { inspectMemoryArtifact, memoryLaunchSpec } from './model-store.js';
import { createMemoryModelRuntime } from './model-runtime.js';
import { createEmbedder, createHttpEmbeddingTransport } from './embed.js';
import { prepareNativeMemoryLaunch } from './native-launch.js';
import { createHash } from 'node:crypto';
import { importMemoryArchive } from './archive-import.js';

export function createMemoryModels({ dir, fetchImpl = globalThis.fetch, runtimeOptions = {} } = {}) {
  const config = createMemoryModelConfig({ dir });
  const embedders = new Map();
  const observations = new Map();
  const busy = new Map();
  let closing = false;
  let catalogOpen = true;
  let closeFlight = null;
  const idleWaiters = new Set();
  const enter = (id) => busy.set(id, (busy.get(id) ?? 0) + 1);
  const leave = (id) => { const count = (busy.get(id) ?? 1) - 1; if (count) busy.set(id, count); else busy.delete(id);
    if (!busy.size) { for (const resolve of idleWaiters) resolve(); idleWaiters.clear(); } };
  const stopped = () => memoryModelError('memory.models.stopping', '记忆模型正在停止', '重新启动内核后再操作');
  function all() { return Object.values(config.read().models); }
  function bySpace(space) { return all().find((m) => m.modelSpace === space); }
  function pub(m) {
    const last = observations.get(m.id);
    const observation = last && Date.now() - last.at < 30000 ? last : null;
    return { id: m.id, name: m.name, kind: m.kind, model: m.model, modelSpace: m.modelSpace,
      endpoint: m.runtime?.kind === 'native-embedding' ? '' : m.endpoint, dim: m.dimensions, version: m.version, sizeBytes: m.sizeBytes ?? 0,
      configured: true, hasKey: Boolean(m.apiKey), keyMasked: m.apiKey ? '********' : '',
      status: runtime.state(m.id) ?? (m.runtime?.kind === 'native-embedding' ? 'installed' : observation?.ok === true ? (m.kind === 'local' ? 'running' : 'ready') : observation?.ok === false ? 'error' : m.kind === 'local' ? 'installed' : 'unknown'),
      owned: runtime.owns(m.id), checkedAt: observation?.at ?? null, error: observation?.error ?? null, managed: Boolean(m.runtime?.command || m.runtime?.kind === 'native-embedding'),
      legacyModelSpace: m.legacyModelSpace ?? null };
  }
  function client(m) {
    const fingerprint = JSON.stringify([m.endpoint, m.model, m.apiKey, m.dimensions]);
    if (!embedders.has(fingerprint)) embedders.set(fingerprint, createEmbedder({
      transport: createHttpEmbeddingTransport({ endpoint: m.endpoint, apiKey: m.apiKey, fetchImpl, timeoutMs: 15000 }),
      model: m.model, dimensions: m.dimensions,
    }));
    return embedders.get(fingerprint);
  }
  async function testModel(m) {
    const start = Date.now();
    const result = await client(m).embed(['模型连通性检查']);
    observations.set(m.id, { ok: result.ok, error: result.error, at: Date.now() });
    if (!result.ok) return result;
    if (!m.dimensions) {
      const saved = config.change((cfg) => {
        const current = cfg.models[m.id];
        if (!current || current.model !== m.model || current.endpoint !== m.endpoint || current.modelSpace !== m.modelSpace) return memoryModelError('memory.model.changed', '测试期间配置已变化', '用当前配置重新测试');
        current.dimensions = result.dim;
        if (cfg.spaces?.[current.modelSpace]) cfg.spaces[current.modelSpace].dimensions = result.dim;
        return { ok: true };
      });
      if (!saved.ok) return saved;
    }
    return { ok: true, model: m.model, modelSpace: m.modelSpace, dim: result.dim, latencyMs: Date.now() - start };
  }
  const runtime = createMemoryModelRuntime({ ...runtimeOptions, probe: testModel,
    prepare: (model) => model.runtime?.kind === 'native-embedding'
      ? prepareNativeMemoryLaunch(model, config.read().runtimeAsset) : memoryLaunchSpec(model) });
  function effective(model) {
    if (model.runtime?.kind !== 'native-embedding') return model;
    const connection = runtime.connection(model.id);
    return connection ? { ...model, ...connection } : null;
  }
  function upsert(model) {
    if (!catalogOpen) return stopped();
    if (busy.has(model.id) || runtime.isBusy(model.id) || runtime.owns(model.id)) return memoryModelError('memory.model.busy', '模型正在使用中', '等待当前任务结束，并停止该模型后再修改');
    return config.change((cfg) => {
      const collision = Object.values(cfg.models).find((m) => m.modelSpace === model.modelSpace && m.id !== model.id);
      const previous = cfg.models[model.id];
      if (!model.dimensions && previous && previous.model === model.model && previous.endpoint === model.endpoint
        && previous.modelSpace === model.modelSpace && previous.artifactHash === model.artifactHash) model.dimensions = previous.dimensions;
      cfg.spaces ??= {};
      const bound = cfg.spaces[model.modelSpace];
      if (model.kind === 'local' && !model.dimensions && bound?.artifactHash && bound.artifactHash === model.artifactHash) model.dimensions = bound.dimensions;
      const identity = { model: model.model, endpoint: model.endpoint, dimensions: model.dimensions, kind: model.kind, artifactHash: model.artifactHash ?? '' };
      if (bound && JSON.stringify(bound) !== JSON.stringify(identity)) return memoryModelError('memory.model.space-conflict', '该索引曾绑定不同模型', '使用新的索引标识，历史索引绑定不能覆盖');
      if (collision || (previous && previous.modelSpace === model.modelSpace
        && (previous.model !== model.model || previous.endpoint !== model.endpoint || previous.dimensions !== model.dimensions || previous.kind !== model.kind))) {
        return memoryModelError('memory.model.space-conflict', '这个索引标识已经绑定其他模型或维度', '换模型、地址或维度时填写新的 modelSpace；旧索引会保留');
      }
      if (previous && previous.modelSpace !== model.modelSpace && cfg.pendingLocalSpace === previous.modelSpace) delete cfg.pendingLocalSpace;
      if (cfg.indexEpochs?.[model.modelSpace]) model.indexEpoch = cfg.indexEpochs[model.modelSpace];
      cfg.models[model.id] = model;
      cfg.spaces[model.modelSpace] = identity;
      observations.delete(model.id);
      embedders.clear();
      return { ok: true, provider: pub(model), configured: true };
    });
  }
  return {
    indexIdentity(space) {
      const model = bySpace(space);
      if (!model) return '';
      const asset = model.runtime?.kind === 'native-embedding' ? config.read().runtimeAsset : null;
      return createHash('sha256').update(JSON.stringify([model.kind, model.model, model.modelSpace, model.endpoint, model.version,
        model.artifactHash ?? '', model.runtime, asset?.artifactHash ?? asset?.version ?? '', ...(model.indexEpoch ? [model.indexEpoch] : [])])).digest('hex');
    },
    pendingSelection() { return config.read().pendingLocalSpace ?? null; },
    selectOffline(space) {
      if (!catalogOpen) return stopped();
      return config.change(cfg => {
        if (!Object.values(cfg.models).some(m => m.kind === 'local' && m.modelSpace === space)) {
          return memoryModelError('memory.model.unknown', '找不到已导入的本地模型', '刷新清单后选用已导入的模型');
        }
        cfg.pendingLocalSpace = space;
        return { ok: true };
      });
    },
    consumeSelection(apply) {
      return config.change(cfg => {
        const result = apply(cfg.pendingLocalSpace);
        if (result.ok) delete cfg.pendingLocalSpace;
        return result;
      });
    },
    list(space = '') {
      const models = all();
      const selected = models.find((m) => m.modelSpace === space);
      const asset = config.read().runtimeAsset;
      const local = models.filter((m) => m.kind === 'local').map(pub);
      const providers = models.filter((m) => m.kind !== 'local').map(pub);
      return { local, providers, runtimeRegistered: Boolean(asset), runtime: selected?.kind === 'local'
        ? { ...pub(selected), owned: runtime.owns(selected.id), version: asset?.version || selected.version,
          status: selected.runtime?.kind === 'native-embedding' && !asset ? 'not-installed' : pub(selected).status }
        : { status: asset ? 'installed' : 'not-installed', version: asset?.version ?? '', owned: false, selected: false },
        models: models.map(pub), importFormats: ['directory', 'zip-path'], runtimeImport: true, manifestFormats: ['embedding-model.json', 'pack.json'] };
    },
    detach({ kind, id, indexPolicy = 'keep', modelSpace } = {}, clearIndex) {
      if (!['keep', 'delete'].includes(indexPolicy) || (indexPolicy === 'delete' && (kind !== 'local-model' || !modelSpace || !clearIndex))) {
        return memoryModelError('memory.index.policy', '索引处理选项无效', '刷新后重新选择模型和解除方式');
      }
      let cleared = null;
      if (!catalogOpen) return stopped();
      const result = config.change((cfg) => {
        const inUse = (model) => busy.has(model.id) || runtime.isBusy(model.id) || runtime.owns(model.id);
        const busyError = () => memoryModelError('memory.model.busy', '模型正在使用中', '等待任务完成并停止本地模型后再解除关联', true);
        if (kind === 'runtime') {
          if (!cfg.runtimeAsset) return memoryModelError('memory.runtime.missing', '共享运行时尚未登记', '刷新模型清单');
          if (Object.values(cfg.models).some(m => m.runtime?.kind === 'native-embedding' && inUse(m))) return busyError();
          if (Object.values(cfg.models).some(m => m.runtime?.kind === 'native-embedding')) cfg.boundRuntimeHash = cfg.runtimeAsset.artifactHash;
          delete cfg.runtimeAsset;
        } else if (kind === 'local-model' && Object.hasOwn(cfg.models, id) && cfg.models[id].kind === 'local') {
          if (modelSpace !== undefined && modelSpace !== cfg.models[id].modelSpace) return memoryModelError('memory.model.changed', '模型登记已经变化', '刷新后重新确认');
          if (inUse(cfg.models[id])) return busyError();
          if (indexPolicy === 'delete') {
            cleared = clearIndex(modelSpace);
            if (!cleared.ok) return cleared;
            cfg.indexEpochs ??= {};
            cfg.indexEpochs[modelSpace] = (cfg.indexEpochs[modelSpace] ?? 0) + 1;
          }
          if (cfg.models[id].runtime?.kind === 'native-embedding' && cfg.runtimeAsset) cfg.boundRuntimeHash = cfg.runtimeAsset.artifactHash;
          if (cfg.pendingLocalSpace === cfg.models[id].modelSpace) delete cfg.pendingLocalSpace;
          delete cfg.models[id];
        } else return memoryModelError('memory.model.unknown', '找不到这条本地模型登记', '刷新模型清单');
        return { ok: true };
      });
      if (result.ok && kind === 'local-model') { observations.delete(id); embedders.clear(); }
      if (cleared?.ok && !result.ok) return memoryModelError('memory.model.detach-incomplete', '索引已清理，解除登记尚未确认', '刷新清单，模型仍在时可重新解除', true);
      return result.ok && kind === 'local-model' ? { ...result, indexPolicy } : result;
    },
    has(space) { return Boolean(bySpace(space)); },
    /** 任务临时租用模型；不修改当前选择，只释放本任务启动的进程。 */
    async withRuntime(space, work, { signal, stage = () => {} } = {}) {
      if (closing) return stopped();
      const model = bySpace(space);
      if (!model) return memoryModelError('memory.model.unknown', '没有找到任务所需模型', '重新配置模型后重试');
      if (runtime.isBusy(model.id) || busy.has(model.id)) return memoryModelError('memory.model.busy', '模型正在执行其他操作', '等待当前操作完成后重试', true);
      const priorState = runtime.state(model.id);
      const wasRunning = priorState === 'running';
      const ownedBefore = runtime.owns(model.id);
      let releaseOwned = false;
      let result;
      enter(model.id);
      try {
        if (signal?.aborted) return memoryModelError('memory.index.cancelled', '索引任务已停止', '重新启动后继续处理', true);
        stage('preparing', pub(model));
        if (model.kind === 'local' && !wasRunning) {
          const started = await runtime.enable(model, true);
          releaseOwned = (!ownedBefore || priorState === 'failed') && runtime.owns(model.id);
          if (!started.ok) result = started;
        }
        if (!result) {
          stage('encoding', pub(model));
          result = signal?.aborted ? memoryModelError('memory.index.cancelled', '索引任务已停止', '重新启动后继续处理', true) : await work();
        }
      } finally {
        if (releaseOwned) {
          stage('releasing', pub(model));
          // 并发只读查询也可能正在用这个临时进程，等它完成再释放。
          while ((busy.get(model.id) ?? 1) > 1) await new Promise((resolve) => setTimeout(resolve, 20));
          const released = await runtime.enable(model, false);
          if (!released.ok) result = released;
          observations.delete(model.id);
          embedders.clear();
        }
        leave(model.id);
      }
      return result;
    },
    async importModel({ sourceDir, sourceZip, kind } = {}, { signal, progress } = {}) {
      if (!catalogOpen) return stopped();
      if (kind !== undefined && !['runtime', 'local-model'].includes(kind)) return memoryModelError('memory.model.kind', '未知目录类型', '选择本地模型或运行时');
      if (sourceDir && sourceZip) return memoryModelError('memory.import.source', '只能选择目录或ZIP其中一种', '重新选择一个模型来源');
      const register = (inspected) => {
        if (!catalogOpen) return stopped();
        if (inspected.runtimeAsset) {
          if (busy.size || all().some((m) => runtime.owns(m.id) || runtime.isBusy(m.id))) return memoryModelError('memory.model.busy', '模型正在使用中', '停止本地模型后再更换运行时');
          return config.change((cfg) => {
            // 运行引擎变化也可能改变向量；已有模型不能悄悄复用旧索引。
            if ((cfg.boundRuntimeHash && cfg.boundRuntimeHash !== inspected.runtimeAsset.artifactHash)
              || (cfg.runtimeAsset && cfg.runtimeAsset.artifactHash !== inspected.runtimeAsset.artifactHash
              && Object.values(cfg.models).some((m) => m.runtime?.kind === 'native-embedding'))) return memoryModelError('memory.runtime.identity',
              '新运行时与现有模型使用的版本不同', '保留当前运行时；升级需要独立索引迁移，不能覆盖现有绑定');
            cfg.runtimeAsset = inspected.runtimeAsset;
            return { ok: true, kind: 'runtime', version: inspected.runtimeAsset.version };
          });
        }
        return upsert(inspected.model);
      };
      if (sourceZip !== undefined) return importMemoryArchive({ sourceZip, dir, signal, progress, register,
        inspect: (root, options) => inspectMemoryArtifact(root, { ...options, kind }) });
      const inspected = await inspectMemoryArtifact(sourceDir, { kind, signal, progress });
      if (signal?.aborted) return memoryModelError('memory.import.cancelled', '模型导入已停止', '源目录和原配置保留，需要时重新导入', true);
      return inspected.ok ? register(inspected) : inspected;
    },
    saveProvider(id, input = {}) {
      if (closing) return stopped();
      try {
      const previous = config.read().models[id];
      if (previous?.kind === 'local') return memoryModelError('memory.model.kind', '本地模型编号不能作为服务商编号', '使用另一个服务商编号');
      const normalized = validateMemoryModel({ ...previous, ...input, id, kind: 'provider', runtime: null, artifactDir: '',
        dimensions: input.dimensions ?? input.dim ?? ((input.model !== undefined && input.model !== previous?.model) || (input.endpoint !== undefined && input.endpoint !== previous?.endpoint) ? 0 : previous?.dimensions ?? 0),
        modelSpace: input.modelSpace || previous?.modelSpace || `${id}:default`,
        apiKey: input.apiKey === undefined ? previous?.apiKey ?? '' : input.apiKey,
      });
      return normalized.ok ? upsert(normalized.value) : normalized;
      } catch { return memoryModelError('memory.models.corrupt', '模型配置无法读取', '检查模型配置与备份；不会覆盖原文件'); }
    },
    async testProvider(id) {
      if (closing) return stopped();
      const model = config.read().models[id];
      if (!model) return memoryModelError('memory.model.unknown', '还没有保存这个模型', '先保存配置再测试');
      if (busy.has(id)) return memoryModelError('memory.model.busy', '模型有正在执行的请求', '等待当前操作完成', true);
      enter(id);
      try {
        const current = effective(model);
        return current ? await testModel(current) : memoryModelError('memory.runtime.stopped', '本地模型尚未启动', '选中这个模型并启用运行时后再测试');
      } finally { leave(id); }
    },
    async embed(texts, { modelSpace, signal } = {}) {
      const cancelled = () => memoryModelError('embed.cancelled', '嵌入请求已取消', '需要时重新发起查询', true);
      if (signal?.aborted) return cancelled();
      if (closing) return stopped();
      const selected = bySpace(modelSpace);
      if (!selected) return memoryModelError('memory.model.unknown', '当前索引没有对应的模型', '挂载本地模型或保存服务商配置，再选择对应索引');
      const model = effective(selected);
      if (!model) return memoryModelError('memory.runtime.stopped', '本地模型尚未启动', '选择这个模型并启用运行时，再编码记忆');
      if (runtime.isBusy(model.id)) return memoryModelError('memory.runtime.busy', '本地模型正在启停', '等待状态确认后重试', true);
      enter(model.id);
      try {
        const result = await client(model).embed(texts, { signal });
        if (signal?.aborted || result.error?.code === 'embed.cancelled') return cancelled();
        observations.set(model.id, { ok: result.ok, error: result.error, at: Date.now() });
        if (result.ok && !model.dimensions) {
          const saved = config.change((cfg) => {
            cfg.models[model.id].dimensions = result.dim;
            if (cfg.spaces?.[model.modelSpace]) cfg.spaces[model.modelSpace].dimensions = result.dim;
            return { ok: true };
          });
          if (!saved.ok) return saved;
        }
        return result;
      } finally { leave(model.id); }
    },
    async enableRuntime(space, enabled) {
      if (closing) return stopped();
      const model = bySpace(space);
      if (!model || model.kind !== 'local') return memoryModelError('memory.runtime.no-local', '当前没有选中的本地模型', '挂载并选择本地模型后再启动');
      if (busy.has(model.id)) return memoryModelError('memory.model.busy', '模型有正在执行的请求', '等待任务结束再启停', true);
      const result = await runtime.enable(model, enabled);
      if (result.ok && !enabled) observations.delete(model.id);
      return result;
    },
    async open({ catalogOnly = false } = {}) {
      if (closeFlight) { const out = await closeFlight; if (!out.ok) return out; }
      catalogOpen = true;
      closing = catalogOnly;
      return { ok: true };
    },
    close() {
      if (closeFlight) return closeFlight;
      catalogOpen = false;
      closing = true;
      closeFlight = (async () => {
        if (busy.size) await new Promise((resolve) => idleWaiters.add(resolve));
        return runtime.close();
      })().finally(() => { closeFlight = null; });
      return closeFlight;
    },
  };
}
