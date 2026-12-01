/** 记忆管理用例。拥有模型/任务策略，不认识 HTTP、界面或外部渠道。 */
import { clearModelIndex } from './vector/catalog-index.js';
import { createMemoryJobs } from './vector/jobs.js';
import { memoryModelError } from './vector/model-config.js';
import { cosineSimilarity } from './vector/embed.js';
import { createMemoryLibraryPages } from './vector/library-pages.js';
import { createMemorySpaceProjection } from './vector/space.js';
import { createAutomaticIndexing } from './vector/auto-index.js';

import { validNodeFilter, matchesNode, memoryKey, withExpiry } from './vector/node-tags.js';

export function createMemoryControl({ getKernel, models, readSavedModelSpace = () => null, savedIndexes, residentKernel = getKernel, transitioning = () => false, automaticOptions = {} } = {}) {
  const jobs = createMemoryJobs();
  const automatic = createAutomaticIndexing({ ...automaticOptions, getKernel, models, jobs,
    submit: (modelSpaces) => api.encode('maintain', { modelSpaces }, { automatic: true }) });
  const ok = (data) => ({ ok: true, data });
  const missing = () => memoryModelError('memory.kernel.stopped', '内核记忆未启动', '先启动内核记忆再重试');
  function writable() {
    const kernel = getKernel();
    if (!kernel) return missing();
    if (kernel.degraded) return memoryModelError('memory.store.degraded', '记忆状态处于写保护', '检查原状态及备份，恢复后重新启动；不会覆盖损坏数据');
    if (jobs.busy || !jobs.accepting) return memoryModelError('memory.job.busy', '正在执行记忆任务或停止内核', '等待任务完成后重试', true);
    return null;
  }
  function persist(kernel, options) {
    try {
      const saved = kernel.save(options);
      if (!saved || saved.ok === false || kernel.degraded) return memoryModelError('memory.save.failed', '记忆状态没有保存', '检查状态目录、写入锁和磁盘空间；修复后重试', true);
      return { ok: true };
    } catch { return memoryModelError('memory.save.failed', '记忆状态没有保存', '检查目录权限和磁盘空间后重试', true); }
  }
  let preparing = 0;
  let enabledMemory = null;
  let savedSpace;
  function offlineSpace() {
    const pending = models.pendingSelection?.();
    if (pending) return pending;
    if (savedSpace === undefined) savedSpace = readSavedModelSpace();
    return savedSpace;
  }
  function saveVector(kernel, input) {
    const previous = kernel.memory.vectorConfig();
    const config = kernel.configureVector(input);
    const saved = persist(kernel);
    if (!saved.ok) { kernel.configureVector(previous); return saved; }
    return ok({ config });
  }
  function record(row, kind) {
    return { id: String(row.id ?? `${row.from?.at ?? row.at ?? 0}:${row.text}`), kind,
      ...(kind === 'vector' && { tags: [...(row.tags || [])], memoryKey: memoryKey(row) }),
      text: String(row.text ?? ''), actor: String(row.from?.actor ?? row.actor ?? ''), from: String(row.from?.actor ?? row.actor ?? ''),
      channel: String(row.from?.channel ?? row.channel ?? ''), at: Number(row.from?.at ?? row.at) || 0,
      importance: Number(row.importance) || 0, initial: row.initial === true, pinned: row.pinned === true,
      source: String(row.source ?? 'user'), scene: row.from?.scene ?? row.scene ?? 'unknown' };
  }
  function page(rows, query, kind) {
    const offset = Math.max(0, Math.floor(Number(query.cursor) || 0));
    const limit = Math.max(1, Math.min(100, Math.floor(Number(query.limit) || 50)));
    return { items: rows.slice(offset, offset + limit).map((r) => record(r, kind)), nextCursor: rows.length > offset + limit ? String(offset + limit) : null };
  }
  const visibleInLibrary = (r) => r.sensitive !== true && r.to?.sensitive !== true && (!r.nodeMemory || getKernel()?.memory.nodeStore?.visible(r));
  const libraryPages = createMemoryLibraryPages({ project: (r) => record(r, 'vector'), visible: visibleInLibrary });
  const spaceProjection = createMemorySpaceProjection();
  const invalidFilter = () => memoryModelError('memory.node.filter', '节点或过期筛选无效', '重新打开节点后重试');
  const cancelledQuery = () => memoryModelError('memory.query.cancelled', '记忆查询已取消', '需要时重新搜索', true);
  function capabilities() {
    const kernel = getKernel();
    const ready = Boolean(kernel && !kernel.degraded);
    return { mode: ready, settingsWrite: false, vectorConfig: ready, maintain: ready, rebuild: ready,
      modelsSelectNext: true, modelIndexRemoval: true, modelsSelect: !preparing && jobs.accepting && !kernel?.degraded, backgroundIndexing: true, jobsList: true, modelsImport: jobs.accepting, modelsDetach: jobs.accepting, runtime: Boolean(kernel) && jobs.accepting, providerConfig: true, providerTest: true, library: Boolean(kernel), projection: Boolean(kernel) };
  }
  async function prepareMemory(enabled) {
    savedSpace = undefined;
    // 停机期间接收的导入先完成，再按真实登记启动选用模型。
    if (enabled && jobs.busy && !automatic.status().enabled) await jobs.wait();
    // 重复总启动不能在后台任务使用模型时再发起同一模型的启停。
    if (enabled && jobs.busy && jobs.accepting) { automatic.start(); return { ok: true }; }
    automatic.stop();
    if (!enabled) {
      enabledMemory = null;
      await jobs.drain();
      const closed = await models.close();
      if (!closed.ok) return closed;
    }
    const opened = await models.open();
    if (!opened.ok) return opened;
    jobs.open();
    const m = getKernel()?.memory;
    if (!enabled || !m) return { ok: true };
    if (enabledMemory !== m && models.pendingSelection?.()) {
      const blocked = writable(); if (blocked) return blocked;
      const applied = models.consumeSelection(space => saveVector(getKernel(), { modelSpace: space }));
      if (!applied.ok) return applied;
    }
    if (!m.vectorConfig().enabled) return memoryModelError('memory.vector.disabled','向量存储已关闭','在记忆配置启用向量存储，再重试启动');
    const space = m.vectorConfig().modelSpace;
    const model = models.list(space).models.find((item) => item.modelSpace === space);
    if (!model) { automatic.start(); return memoryModelError('memory.model.unknown', '当前向量索引没有对应模型', '挂载本地模型或配置服务商，选择后重试启动'); }
    // 云端只检查配置，不在总启动中发收费的编码请求。
    const result = model.kind === 'local' ? await models.enableRuntime(space, true) : { ok: true };
    if (result.ok) enabledMemory = m;
    automatic.start();
    return result;
  }
  const api = {
    jobs, models, automatic,
    async openCatalog() {
      savedSpace = undefined;
      const opened = await models.open({ catalogOnly: true });
      if (opened.ok) jobs.open();
      return opened;
    },
    async start({ enabled = true } = {}) {
      preparing++;
      try { return await prepareMemory(enabled); }
      finally { preparing--; }
    },
    overview() {
      const kernel = getKernel();
      const m = kernel?.memory;
      const counts = m?.stats();
      const fullCount = m?.fullCard.stats();
      const config = m?.vectorConfig() ?? { enabled: false, modelSpace: offlineSpace(), batchSize: 8, maxChars: 1200 };
      return ok({ mode: m?.mode ?? 'vector', controlAvailable: Boolean(kernel), kernelStarted: Boolean(kernel),
        capabilities: capabilities(), config, stats: m ? { decay: counts.narrative, full: fullCount.rows, fullCountExact: fullCount.countExact, vector: counts.vector } : { decay: 0, full: 0, fullCountExact: true, vector: 0 },
        vector: m?.vectorStatus() ?? { records: 0, indexed: 0, pending: 0, failed: 0, modelSpace: '', spaces: {} },
        indexProtection: m?.indexProtection() ?? null, automaticIndexing: automatic.status(), degraded: kernel?.degraded ?? null, updatedAt: Date.now() });
    },
    listModels({catalogOnly=false}={}) {
      const memory = getKernel()?.memory;
      const activeSpace = memory?.vectorConfig().modelSpace ?? null;
      const selectedSpace = models.pendingSelection?.() ?? activeSpace ?? offlineSpace();
      const listing = { ...models.list(activeSpace ?? selectedSpace), selectedSpace, activeSpace };
      if (catalogOnly) return ok(listing);
      const resident = residentKernel();
      const counts = resident ? null : savedIndexes?.counts();
      const attachIndex = (model) => {
        if (!resident || resident.degraded) {
          const indexed = counts ? counts.get(model.modelSpace) ?? 0 : null;
          return { ...model, indexReady: indexed === null ? null : indexed > 0, indexed, indexStatus: null };
        }
        const status = resident.memory.vectorStatus(model.modelSpace);
        return { ...model, indexReady: status.indexed > 0, indexed: status.indexed,
          indexStatus: { records: status.records, indexed: status.indexed, pending: status.pending, failed: status.failed } };
      };
      return ok({ ...listing, local: listing.local.map(attachIndex), providers: listing.providers.map(attachIndex), models: listing.models.map(attachIndex) });
    },
    status() { return getKernel() ? ok(getKernel().memory.vectorStatus()) : missing(); },
    async space(query = {}, { signal } = {}) {
      const kernel = getKernel();
      if (!kernel?.memory) return missing();
      if (!jobs.accepting) return memoryModelError('memory.space.stale', '内核记忆正在停止', '重新启动后查看空间', true);
      if (!validNodeFilter(query)) return invalidFilter();
      const space = query.node ? kernel.memory.vectorConfig().modelSpace : query.modelSpace;
      return spaceProjection.read(kernel.memory, { ...query, modelSpace: space }, { signal,
        current: () => getKernel() === kernel && jobs.accepting && (!query.node || kernel.memory.vectorConfig().modelSpace === space) });
    },
    narrative(query = {}) {
      const m = getKernel()?.memory;
      if (!m) return missing();
      const full = query.tab === 'full';
      if (full) {
        const result = m.fullCard.page({ query: query.q, cursor: query.cursor, limit: query.limit ?? 50 });
        if (!result.ok) return result;
        return ok({ items: result.items.map((r) => record(r, 'full')), nextCursor: result.nextCursor, skipped: result.skipped });
      }
      const rows = m.snapshot().slice().reverse().filter((r) => !query.q || String(r.text).includes(query.q));
      return ok(page(rows, query, 'decay'));
    },
    async library(query = {}, { signal } = {}) {
      if (signal?.aborted) return cancelledQuery();
      const kernel = getKernel();
      const m = kernel?.memory;
      if (!m) return missing();
      if (!jobs.accepting) return memoryModelError('memory.query.stale', '内核记忆正在停止', '重新启动后刷新列表', true);
      const limit = Number(query.limit ?? 50);
      const text = String(query.q ?? '').trim();
      if (text.length > 1000 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return memoryModelError('memory.library.query', '检索参数无效', '每页使用1–100条，查询文字不超过1000字');
      }
      const modelSpace = m.vectorConfig().modelSpace;
      if (!validNodeFilter(query)) return invalidFilter();
      const eligible = row => visibleInLibrary(row) && matchesNode(row, query);
      const context = { kernel, q: text, modelSpace, node: query.node, expiry: query.expiry || 'all', category: query.category || 'all' };
      if (query.cursor && query.cursor !== '0') return libraryPages.next(query.cursor, context, limit, m.vector());
      let rows = m.vector().filter(eligible);
      let retrieval = 'recent';
      if (text) {
        let result;
        try { result = await models.embed([text], { modelSpace, signal }); }
        catch { result = memoryModelError('embed.exception', '查询文字编码失败', '检查所选模型服务后重试', true); }
        if (signal?.aborted) return cancelledQuery();
        if (getKernel() !== kernel || !jobs.accepting || m.vectorConfig().modelSpace !== modelSpace) {
          return memoryModelError('memory.query.stale', '检索期间内核或所选模型已变化', '刷新当前状态后重新搜索', true);
        }
        if (result?.ok === false) return result;
        const vector = result?.vectors?.[0];
        if (result?.ok !== true || result?.vectors?.length !== 1 || !(cosineSimilarity(vector, vector) > 0)) {
          return memoryModelError('embed.invalid', '查询模型没有返回有效向量', '检查模型输出格式、数量和维度后重试');
        }
        // 先取全量评分再过滤、分页，隐藏记录不能挤掉可见记录的位置。
        const scored = m.searchVector({ text, vector, modelSpace, limit: m.vector().length }).filter((r) => eligible(r.entry));
        if (scored.some((r) => r.status === 'ready' && r.retrieval !== 'semantic')) {
          return memoryModelError('memory.index.incompatible', '当前索引与查询向量不兼容或已损坏', '确认所选模型与索引对应；模型更换维度请使用新索引，损坏索引可重新编码');
        }
        const modes = new Set(scored.map((r) => r.retrieval));
        retrieval = modes.size > 1 ? 'mixed' : modes.values().next().value ?? 'keyword';
        rows = scored.filter((r) => r.sim > 0).map((r) => r.entry);
      } else rows = rows.slice().reverse();
      return libraryPages.first(rows, context, retrieval, limit);
    },
    setExpiry({ node, key, expired } = {}) {
      const blocked = writable(); if (blocked) return blocked;
      if (!node || !validNodeFilter({ node }) || typeof expired !== 'boolean' || !/^[a-f0-9]{64}$/.test(key)) return invalidFilter();
      const kernel = getKernel();
      const rows = kernel.memory.vector().filter(row => visibleInLibrary(row) && matchesNode(row, { node }) && memoryKey(row) === key);
      if (rows.length !== 1) return memoryModelError('memory.entry.changed', '无法唯一定位这条记忆', '刷新节点后重试');
      const row = rows[0], previous = row.tags;
      if (previous.includes('过期') !== expired) {
        row.tags = withExpiry(previous, expired);
        const result = persist(kernel);
        if (!result.ok) { row.tags = previous; return result; }
        libraryPages.clear(); spaceProjection.clear();
      }
      return ok({ key, expired });
    },
    setMode(mode) {
      const blocked = writable(); if (blocked) return blocked;
      if (mode !== 'vector') return memoryModelError('memory.mode.invalid', '未知记忆方式', '当前人格使用向量记忆');
      const kernel = getKernel(); const previous = kernel.memory.mode;
      kernel.setMemoryMode(mode);
      const saved = persist(kernel);
      if (!saved.ok) { kernel.setMemoryMode(previous); return saved; }
      return ok({ mode });
    },
    configure(input = {}) {
      if (preparing) return memoryModelError('memory.job.busy', '记忆正在启动', '启动完成后重新选用模型', true);
      const nextEnable = input.applyOn === 'next-enable' && Object.keys(input).length === 2 && Object.hasOwn(input, 'modelSpace');
      if (nextEnable || (!getKernel() && Object.keys(input).length === 1 && Object.hasOwn(input, 'modelSpace'))) {
        if (transitioning() || getKernel()?.degraded) return memoryModelError('memory.selection.unavailable', '记忆选用暂未开放', '查看记忆状态后重试', true);
        if (jobs.busy || !jobs.accepting) return memoryModelError('memory.job.busy', '记忆任务正在执行或内核正在停止', '等待任务完成后重试', true);
        const saved = models.selectOffline(input.modelSpace);
        return saved.ok ? ok({ config: api.overview().data.config }) : saved;
      }
      const blocked = writable(); if (blocked) return blocked;
      if (Object.keys(input).some((key) => !['enabled', 'modelSpace', 'batchSize', 'maxChars'].includes(key))
        || (input.enabled !== undefined && typeof input.enabled !== 'boolean')
        || (input.batchSize !== undefined && (!Number.isInteger(input.batchSize) || input.batchSize < 1 || input.batchSize > 256))
        || (input.maxChars !== undefined && (!Number.isInteger(input.maxChars) || input.maxChars < 1 || input.maxChars > 1000000))) {
        return memoryModelError('memory.config.invalid', '向量配置包含未知字段或无效数值', '批量使用 1–256 的整数，字数使用 1–1000000 的整数');
      }
      if (input.modelSpace !== undefined && input.modelSpace !== getKernel().memory.vectorConfig().modelSpace && !models.has(input.modelSpace)) return memoryModelError('memory.model.unknown', '索引没有已配置的模型', '先挂载模型或保存服务商，再选择其索引标识');
      const kernel = getKernel();
      if (input.modelSpace !== undefined && models.pendingSelection?.()) return models.consumeSelection(() => saveVector(kernel, input));
      return saveVector(kernel, input);
    },
    encode(kind, input = {}, { automatic: isAutomatic = false } = {}) {
      const blocked = writable(); if (blocked) return blocked;
      const kernel = getKernel(); const m = kernel.memory;
      if (!m.vectorConfig().enabled) return memoryModelError('memory.vector.disabled', '向量存储已经关闭', '先启用向量存储再编码');
      if (input.modelSpaces !== undefined && !Array.isArray(input.modelSpaces)) return memoryModelError('memory.spaces.invalid', '索引列表必须是数组', '传入 modelSpaces 数组，或单个 modelSpace');
      const spaces = [...new Set(input.modelSpaces ?? [input.modelSpace || m.vectorConfig().modelSpace])];
      if (!spaces.length || spaces.length > 32 || spaces.some((space) => !models.has(space))) return memoryModelError('memory.model.unknown', '部分索引没有对应模型', '先配置所选模型；不会清除现有索引');
      const limit = input.limit ?? m.vectorConfig().batchSize;
      if (!Number.isInteger(limit) || limit < 1 || limit > 256) return memoryModelError('memory.batch.invalid', '编码批量无效', '选择 1–256 条');
      if (!['maintain', 'rebuild'].includes(kind)) return memoryModelError('memory.job.kind', '未知索引任务', '使用补齐或重新建立索引');
      const previous = m.vectorConfig();
      const tracked = [...new Set([...(previous.autoIndexSpaces ?? []), ...spaces])];
      if (tracked.length > 32) return memoryModelError('memory.spaces.limit', '自动维护的模型数量超过上限', '最多维护32个模型索引');
      return jobs.submit(isAutomatic ? 'auto-index' : kind, async (report, { signal }) => {
        let done = 0; let total = 0;
        const progress = (value, count) => { done = value; total = count; report(done, total); };
        const withModel = async (space, work) => {
          let name = space;
          const out = await models.withRuntime(space, work, { signal,
            stage: (stage, model) => { name = model.name || model.model; report(done, total, { stage, modelSpace: space, modelName: name }); } });
          return out?.ok || !out?.error ? out : { ...out, error: { ...out.error, message: name + '：' + out.error.message } };
        };
        const save = (options) => {
          const prior = m.vectorConfig();
          m.configureVector({ autoIndexSpaces: tracked });
          // 少量新记忆仍逐批保存并保留上一版；完整快照沿用存储层30分钟周期。
          // 手动任务和大批自动补齐完成时额外留里程碑，避免每条新记忆复制整库。
          const snapshotOptions = isAutomatic && done < 128 && options?.backupLabel === 'index-complete' ? undefined : options;
          const saved = persist(kernel, snapshotOptions);
          if (!saved.ok) m.configureVector(prior);
          return saved;
        };
        const options = { modelSpaces: spaces, limit, progress, withModel, signal, continueOnError: isAutomatic,
          embed: (texts, options) => models.embed(texts, options), modelIdentity: (space) => models.indexIdentity?.(space) ?? space, save };
        const out = await (kind === 'rebuild' ? m.rebuildVectorIndexes(options) : m.completeVectorIndexes(options));
        if (signal.aborted) return memoryModelError('memory.index.cancelled', '内核停止，索引任务已暂停', '已保存的补齐批次和旧索引保留；启动内核后会继续补齐', true);
        // 空库也记住用户选择：之后的新记忆自动准备这些模型的索引。
        if (out.ok && JSON.stringify(m.vectorConfig().autoIndexSpaces) !== JSON.stringify(tracked)) {
          const saved = save(); if (!saved.ok) return saved;
        }
        return out;
      });
    },
    importModel(input) {
      return jobs.submit('import', async (progress, { signal }) => {
        progress(0, 0, { stage: 'checking' });
        const out = await models.importModel(input, { signal, progress });
        if (out.ok) progress(1, 1, { stage: 'done' }); return out;
      });
    },
    detachModel(input) {
      if (jobs.busy || !jobs.accepting) return memoryModelError('memory.job.busy', '记忆任务正在运行', '任务结束后再解除关联', true);
      if (preparing || transitioning()) return memoryModelError('memory.job.busy', '记忆正在切换状态', '稍后重试', true);
      if (input?.requireUnindexed === true) {
        const resident = residentKernel();
        const counts = resident ? null : savedIndexes?.counts();
        const indexed = resident && !resident.degraded ? resident.memory.vectorStatus(input.modelSpace).indexed : counts ? counts.get(input.modelSpace) ?? 0 : null;
        if (indexed !== 0) return memoryModelError('memory.index.changed', '索引状态已变化', '刷新模型卡后选择保留或删除索引', true);
      }
      const clear = space => {
        const instance = residentKernel();
        if (instance?.degraded) return memoryModelError('memory.store.degraded', '记忆状态正在写保护', '恢复后重试');
        if (instance) return clearModelIndex(instance.memory.vector(), space, () => persist(instance));
        return savedIndexes?.clear(space) ?? missing();
      };
      const result = models.detach(input, clear);
      return result.ok ? ok(result) : result;
    },
    saveProvider(id, input) {
      if (jobs.busy || !jobs.accepting) return memoryModelError('memory.job.busy', '记忆任务正在运行', '任务结束后再保存模型配置', true);
      const result = models.saveProvider(id, input);
      return result.ok ? ok(result) : result;
    },
    async testProvider(id) { const r = await models.testProvider(id); return r.ok ? ok(r) : r; },
    enableRuntime(enabled) {
      if (typeof enabled !== 'boolean') return memoryModelError('memory.runtime.enabled', '启动开关必须为布尔值', '使用 true 或 false');
      const kernel = getKernel();
      if (!kernel) return missing();
      const space = kernel.memory.vectorConfig().modelSpace;
      return jobs.submit('runtime', () => models.enableRuntime(space, enabled));
    },
    async close() { enabledMemory = null; automatic.stop(); libraryPages.clear(); spaceProjection.clear(); await jobs.drain(); return models.close(); },
  };
  return api;
}
