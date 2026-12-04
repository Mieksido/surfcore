/** 向量索引提供对话、标签召回和主题聚类。旧存档及衰减计数继续兼容。 */
import { createNodeStore } from './vector/node-store.js';
import { makeRecord, allowed } from './identity.js';
import { createDecayCard } from './narrative/decay-card.js';
import { createFullCard } from './narrative/full-card.js';
import { createVectorStore } from './vector/store.js';
import { createRebuildJournal, indexFingerprint } from './vector/rebuild-journal.js';
import { SNAPSHOT_POLICY } from '../store/snapshots.js';
import { redactText } from './redact.js';
import { findDuplicate, DEFAULT_DEDUPE } from './dedupe.js';
import { scoreMemory } from './scoring.js';
import { planEviction, capacityLevel, DEFAULT_CAPACITY } from './capacity.js';
import { shouldMarkInitial, markFirstMeet, DEFAULT_INITIAL } from './initial.js';
import { relatedTo, cluster } from './associate.js';

/** 当前支持的读取方式。将来加方式只在这里加一个名字，不改别处。 */
export const READER_MODES = Object.freeze(['vector']);

/** 2-gram：中文按双字切，英文按词切（复习匹配用；不做学术，够用就好） */
function bigrams(text) {
  const s = String(text ?? '').toLowerCase();
  const out = new Set();
  for (const w of s.match(/[a-z0-9]{2,}/g) ?? []) out.add(w);
  const cn = s.replace(/[^\u4e00-\u9fa5]/g, '');
  for (let i = 0; i < cn.length - 1; i++) out.add(cn.slice(i, i + 2));
  return out;
}

/**
 * 两条记录是不是同一条。
 * 只看对象引用不够：ingest() 返回的是刚构造的对象，而 visibleVector() 从存储里取回的是
 * 另一批对象（vectorStore.put 又包了一层），`r !== exclude` 会静默失效。
 * 普通对话走 ingest()，根本没有 admissionId；所以三层判定：
 *   ① 同一对象 → 是
 *   ② 有 admissionId 且相同 → 是（日记导入/持久收录）
 *   ③ 来源+时间+发言人+文本全同 → 是（普通对话）
 */
function sameRecord(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const id = a.admissionId;
  if (typeof id === 'string' && id.length > 0) return id === b.admissionId;
  const af = a.from ?? {}, bf = b.from ?? {};
  return Number(af.at) === Number(bf.at) && Number(af.at) > 0
    && String(af.channel ?? '') === String(bf.channel ?? '')
    && String(af.actor ?? '') === String(bf.actor ?? '')
    && String(a.text ?? '') === String(b.text ?? '');
}

/** 从候选里排掉指定的那一条（当前这句话自己） */
function withoutSelf(list, exclude) {
  if (!exclude) return list;
  return list.filter((r) => !sameRecord(r, exclude));
}

/**
 * @param {object} options
 *   { mode, now, fullCardStore（可选：全量卡落盘到 jsonl）, readerOverride? }
 */
export function createMemoryKernel({ mode = 'vector', now = () => Date.now(), fullCardStore = null, beforeIngest = () => {}, onIngested = () => {}, capacity = {}, limits = {}, vector = {} } = {}) {
  /** 叙事线：两张同级的卡 */
  const decayCard = createDecayCard({ now });
  const fullCard = createFullCard({ store: fullCardStore, now });

  /** 向量线：自己的存储；每个 modelSpace 一套索引 */
  const vectorStore = createVectorStore({
    now,
    enabled: vector.enabled !== false,
    modelSpace: vector.modelSpace ?? 'default',
  });
  const nodeStore = createNodeStore(vectorStore);
  const vectorCfg = {
    enabled: vector.enabled !== false,
    modelSpace: vector.modelSpace ?? 'default',
    batchSize: Number(vector.batchSize) > 0 ? Number(vector.batchSize) : 8,
    maxChars: Number(vector.maxChars) > 0 ? Number(vector.maxChars) : 1200,
    autoIndexSpaces: [...new Set(Array.isArray(vector.autoIndexSpaces) ? vector.autoIndexSpaces : [])],
  };

  const indexedRecord = new WeakMap();
  let encoding = false;
  const activeMode = 'vector';

  const capacityCfg = {
    ...DEFAULT_CAPACITY,
    ...capacity,
    // limits.maxRecords 是"设置页那一份"，优先级最高（旧写法只认 capacity，两套配置会打架）
    ...(Number(limits.maxRecords) > 0 ? { maxRecords: Number(limits.maxRecords) } : {}),
  };
  /** 可调阈值（设置页改的就是这几个；configure() 改，别处只读） */
  const limitsCfg = {
    dedupeWindowMs: DEFAULT_DEDUPE.windowMs,
    initialWindowDays: DEFAULT_INITIAL.windowDays,
    ...limits,
  };
  let duplicates = 0;          // 被判重挡下的条数（诊断用）
  let firstOwnerAt = null;     // 她与主人第一次的时间（「最初」判定用）
  /** 最近"试图入库"的观察（含被判重挡下的），鱼群统计要用：判重≠没看见 */
  const attempts = [];

  /** 她与主人最早的一条是什么时候 */
  function earliestOwnerAt() {
    if (firstOwnerAt !== null) return firstOwnerAt;
    const times = decayCard.records().filter((r) => r.to?.owner === true).map((r) => Number(r.from?.at) || 0).filter(Boolean);
    firstOwnerAt = times.length ? Math.min(...times) : null;
    return firstOwnerAt;
  }

  /** 两条线各自的"可读记录"（都已按可见性过滤） */
  function visibleNarrative(viewer) {
    return decayCard.records().filter((r) => allowed(r, viewer));
  }
  function visibleVector(viewer) {
    return vectorStore.entries().filter((r) => !r.nodeMemory && allowed(r, viewer));
  }

  // 普通补编码与重建候选索引复用同一套输入/输出校验。
  async function encodeBatch(store, { embed, limit, space }) {
    let items = store.pending({ space, limit });
    if (!items.length) return { ok: true, encoded: 0, failed: 0, status: store.status({ space }) };
    if (typeof embed !== 'function') {
      return { ok: false, encoded: 0, failed: items.length, error: { code: 'embed.no-port', message: '没有可用的 embedding 端口', hint: '先配置并启动记忆模型，再重试编码', retryable: true }, status: store.status({ space }) };
    }
    const empty = items.filter((x) => !x.text.trim());
    const emptyError = { code: 'embed.empty-input', message: '存在空文字记忆，已标记失败', hint: '核对空文字记录；其余待编码记录可继续处理，原文保留', retryable: false };
    for (const item of empty) store.markFailed(item.index, emptyError, { space });
    items = items.filter((x) => x.text.trim());
    if (!items.length) return { ok: false, encoded: 0, failed: empty.length, error: emptyError, status: store.status({ space }) };
    let res;
    try { res = await embed(items.map((x) => x.text)); }
    catch (error) { res = { ok: false, error: { code: 'embed.exception', message: String(error?.message ?? error) } }; }

    if (!res?.ok || !Array.isArray(res.vectors) || res.vectors.length !== items.length) {
      const cause = res?.error;
      const error = {
        code: String(cause?.code || 'embed.shape'),
        message: String(cause?.message || '嵌入返回数量与待编码数量不一致'),
        hint: String(cause?.hint || '检查模型服务及返回数据后重试；原始记忆仍保留'),
        retryable: cause?.retryable !== false,
      };
      for (const item of items) store.markFailed(item.index, error, { space });
      return { ok: false, encoded: 0, failed: items.length + empty.length, error, status: store.status({ space }) };
    }

    let encoded = 0;
    for (let i = 0; i < items.length; i += 1) {
      if (store.applyVector(items[i].index, res.vectors[i], { space })) encoded += 1;
      else store.markFailed(items[i].index, { code: 'embed.invalid', message: '向量为空/非数字/维度不合法', hint: '检查维度和模型输出', retryable: false }, { space });
    }
    return { ok: encoded === items.length && empty.length === 0, encoded, failed: items.length - encoded + empty.length,
      ...(empty.length ? { error: emptyError } : encoded !== items.length ? { error: { code: 'embed.invalid', message: '索引拒绝了不合法向量', hint: '检查维度和模型输出', retryable: false } } : {}), status: store.status({ space }) };
  }

  function decorateRecord(record, event, ctx, mutateExisting = true) {
    // ⑤ 脱敏：先藏再落盘（落盘就收不回）
    const red = redactText(record.text);
    if (red.hits.length) {
      record.text = red.text;
      record.redacted = red.hits;
    }

    // ① 评分：内核信号 + 包给的渠道加分
    const ownerFirstEver = decayCard.records().every((r) => r.to?.owner !== true) && record.to?.owner === true;
    record.importance = scoreMemory(record, {
      direct: ctx.direct === true || event.mentioned === true,
      channelHint: Number(event.importance),
      isFirstOwnerEver: ownerFirstEver,
    });
    // 明确的"记住这个"：她说了算，不许被算低（只能往上取）
    if (Number.isFinite(Number(ctx.explicitImportance))) {
      record.importance = Math.max(record.importance, Math.min(100, Number(ctx.explicitImportance)));
    }

    // ④「最初」与初遇
    if (record.to?.owner === true) {
      const at = Number(record.from?.at) || now();
      if (mutateExisting && (firstOwnerAt === null || at < firstOwnerAt)) firstOwnerAt = at;
    }
    if (shouldMarkInitial(record, { now: now(), firstOwnerAt, cfg: { windowDays: limitsCfg.initialWindowDays } })) record.initial = true;
    if (record.to?.owner === true) markFirstMeet((mutateExisting ? decayCard.records() : structuredClone(decayCard.records())).concat(record));

    return record;
  }
  return {
    /**
     * 入库流水线（**唯一写入口**）：
     *   判重 → 脱敏 → 评分 → 标记「最初」/初遇 → 三处存储 → 容量淘汰
     * 每一步都是独立模块的策略，这里只负责"按顺序调用"。
     * @param {object} event
     * @param {object} [ctx] { direct?:boolean（是不是直接对她说） }
     */
    ingest(event = {}, ctx = {}) {
      const release = beforeIngest();
      try {
      const record = makeRecord(event);
      if (!record.text && !record.media.length) return record;   // 空事件不占空间

      // 观察记录：**判重之前**就记（她确实"看见"了，只是不重复存）
      attempts.push({ actor: String(record.from?.actor ?? ''), text: String(record.text ?? ''), at: Number(record.from?.at) || now() });
      while (attempts.length > 500) attempts.shift();

      // ② 判重：同一条信息别记两遍（窗口内同人同文本 / 同平台编号）
      const dup = findDuplicate(record, decayCard.records(), { windowMs: limitsCfg.dedupeWindowMs, now });
      if (dup) {
        record.duplicate = true;
        duplicates += 1;
        return record;
      }

      decorateRecord(record, event, ctx);

      // 三处存储：全量卡（只追加）+ 衰减卡（会忘）+ 向量库
      fullCard.append(record);
      decayCard.add(record);
      const indexed = vectorStore.put(record, {
        vector: ctx.vector,
        modelSpace: vectorCfg.modelSpace,
        enabled: vectorCfg.enabled,
      });

      if (indexed) indexedRecord.set(record, indexed);

      // ③ 容量：超限就把最不重要的从衰减卡挪走（全量卡里仍在）
      const { evict } = planEviction(decayCard.records(), { maxRecords: capacityCfg.maxRecords });
      if (evict.length) decayCard.removeAll(evict);

      onIngested(record);
      return record;
      } finally { release?.(); }
    },

    /** 持久收录内部口：先准备脱敏后的稳定记录，档案由事务凭据提交。 */
    prepareAdmission(event, admissionId) {
      return { ...decorateRecord(makeRecord(event), event, {}, false), admissionId };
    },
    applyAdmission(record, vectorSettings) {
      const existing = decayCard.records().find(r => r.admissionId === record.admissionId);
      if (!existing) decayCard.add(structuredClone(record));
      if (record.to.owner) markFirstMeet(decayCard.records());
      if (!vectorStore.entries().some(r => r.admissionId === record.admissionId)) vectorStore.put(structuredClone(record), vectorSettings);
      if (record.to.owner && (firstOwnerAt === null || record.from.at < firstOwnerAt)) firstOwnerAt = record.from.at;
      const { evict } = planEviction(decayCard.records(), { maxRecords: capacityCfg.maxRecords });
      if (evict.length) decayCard.removeAll(evict);
    },

    /** 旧调用仍可传入模式名，当前内核始终返回向量模式。 */
    setMode() {
      return activeMode;
    },

    get mode() { return activeMode; },

    /**
     * 读取：只在她**做出行为前**调用（决策 A）。
     * query.exclude：当前这条消息自己，必须排除——否则自己跟自己 sim 恒为 1，白占名额。
     * @returns {{text:string, refs:object[], mode:string}}
     */
    read(viewer = {}, query = {}) {
      // 把 ingest() 返回的对象解到它真正落进向量的那份 entry，再按同一性排除
      const self = query.exclude ? (indexedRecord.get(query.exclude) ?? query.exclude) : null;
      const pool = withoutSelf(visibleVector(viewer).filter(row => !row.silent), self);
      const out = vectorStore.read(viewer, query, pool);

      return {
        text: String(out?.text ?? ''),
        refs: Array.isArray(out?.refs) ? out.refs : [],
        mode: activeMode,
      };
    },

    /** 按可见性过滤后的记录（目的机制取素材用，与拼提示词同一套可见性） */
    visible(viewer = {}) {
      return visibleVector(viewer);
    },

    /** 衰减：只作用于**衰减卡**；全量卡不动 */
    decay(cfg) {
      return decayCard.decay(cfg);
    },

    /**
     * 谁在说话（鱼群保护用）：只统计"她能看到的、窗口内的"消息。
     * 鱼 = 窗口里说过 3 句以上、每句都很短（<12 字）又没有问句的人。
     * @returns {{totalSenders:number, fishAccounts:number, windowMs:number}}
     */
    actorStats({ windowMs = 10 * 60 * 1000, nowFn = null } = {}) {
      const since = Number((nowFn ?? now)()) - Number(windowMs);
      const byActor = new Map();
      // 用"试图入库"的观察（含被判重挡下的）——否则刷屏号发同一句只会剩 1 条，永远判不出鱼群
      for (const a of attempts) {
        if (a.at < since) continue;
        if (!a.actor) continue;
        const list = byActor.get(a.actor) ?? [];
        list.push(a.text);
        byActor.set(a.actor, list);
      }
      let fish = 0;
      for (const list of byActor.values()) {
        if (list.length < 3) continue;
        if (list.every((t) => t.length < 12 && !/[?？]/.test(t))) fish += 1;
      }
      return { totalSenders: byActor.size, fishAccounts: fish, windowMs: Number(windowMs) };
    },

    /**
     * 复习：按关键词命中**旧记录**，最多摸 max 条（旧代码是 2-gram 匹配、每次最多 5 条）。
     * 关键：**排除刚进来的这一条**——它不该因为"自己提到自己"而涨 recallCount。
     * @returns {number} 被复习的条数
     */
    review({ text = '', viewer = {}, exclude = null, max = 5 } = {}) {
      const probe = bigrams(text);
      if (!probe.size) return 0;
      const self = exclude ? (indexedRecord.get(exclude) ?? exclude) : null;
      const pool = withoutSelf(visibleNarrative(viewer), self);
      const scored = pool
        .map((r) => ({ r, hit: [...bigrams(r.text)].filter((g) => probe.has(g)).length }))
        .filter((x) => x.hit > 0)
        .sort((a, b) => b.hit - a.hit)
        .slice(0, Math.max(0, Number(max) || 0));
      for (const x of scored) decayCard.touch(x.r);
      return scored.length;
    },

    /** 需要做日衰减吗（只问衰减卡） */
    needsDecay(cfg) { return decayCard.needsDecay(cfg); },

    /** 被提到 = 复习（只作用于衰减卡） */
    touch(record) { return decayCard.touch(record); },

    /** 全量卡（只读视图 + 召回） */
    fullCard,

    /** 向量线快照（落盘用） */
    nodeStore,
    vector() { return vectorStore.snapshot(); },

    /** 向量线恢复（落盘用；与叙事各恢复各的） */
    restoreVector(list = []) { return vectorStore.restore(list); },

    /** 向量配置（设置页/组装层改；不碰叙事） */
    configureVector(next = {}) {
      if (next.enabled !== undefined) vectorCfg.enabled = next.enabled !== false;
      if (next.modelSpace !== undefined) vectorCfg.modelSpace = String(next.modelSpace || 'default');
      if (Number(next.batchSize) > 0) vectorCfg.batchSize = Number(next.batchSize);
      if (Number(next.maxChars) > 0) vectorCfg.maxChars = Number(next.maxChars);
      if (Array.isArray(next.autoIndexSpaces)) vectorCfg.autoIndexSpaces = [...new Set(next.autoIndexSpaces)].slice(0, 32);
      vectorStore.configure({ enabled: vectorCfg.enabled, modelSpace: vectorCfg.modelSpace });
      return { ...vectorCfg };
    },

    indexProtection() { return { durableRebuild: Boolean(fullCardStore?.dir), checkpointBatchSize: vectorCfg.batchSize,
      backupPeriodic: SNAPSHOT_POLICY.periodic, backupMilestones: SNAPSHOT_POLICY.milestone, backupIntervalMinutes: SNAPSHOT_POLICY.intervalMs / 60000 }; },

    /** 当前配置（只读） */
    vectorConfig() { return { ...vectorCfg, autoIndexSpaces: [...vectorCfg.autoIndexSpaces] }; },

    /** 向量索引状态：总记录/已索引/待编码/失败 + 每个模型一套 */
    vectorStatus(space = vectorCfg.modelSpace) {
      return vectorStore.status({ space: space || vectorCfg.modelSpace });
    },

    /** 待编码（给 UI/CLI 看，不触发网络） */
    vectorPending(limit = vectorCfg.batchSize) {
      return vectorStore.pending({ space: vectorCfg.modelSpace, limit }).map((x) => ({ ...x, entry: undefined }));
    },

    /**
     * 编码一批 pending。
     * @param {Function} embed (texts)=>Promise<{ok,vectors,error}>（由内核/组装层注入）
     */
    async encodePending({ embed, limit = vectorCfg.batchSize, modelSpace = vectorCfg.modelSpace } = {}) {
      if (encoding) return { ok: false, encoded: 0, failed: 0, error: { code: 'memory.encoding.busy', message: '已有一批编码正在执行', hint: '等待当前编码完成后重试', retryable: true } };
      encoding = true;
      try {
        if (!vectorCfg.enabled) return { ok: true, encoded: 0, failed: 0, reason: 'disabled', status: vectorStore.status({ space: modelSpace }) };
        const space = modelSpace || vectorCfg.modelSpace;
        return await encodeBatch(vectorStore, { embed, limit, space });
      } finally { encoding = false; }
    },

    /** 一次补齐所选模型；批次仅控制吞吐，整个任务持有同一编码锁。 */
    async completeVectorIndexes({ modelSpaces, embed, limit = vectorCfg.batchSize, progress = () => {}, save,
      withModel = async (_space, work) => work(), signal, continueOnError = false } = {}) {
      if (!Array.isArray(modelSpaces) || !modelSpaces.length || modelSpaces.length > 32 || modelSpaces.some((s) => typeof s !== 'string' || !/^[a-z0-9][a-z0-9._:@/-]{0,79}$/i.test(s))
        || !Number.isInteger(limit) || limit < 1 || limit > 256 || typeof save !== 'function' || typeof embed !== 'function') {
        return { ok: false, error: { code: 'memory.index.invalid', message: '索引任务参数不完整', hint: '选择已配置模型并使用有效批次大小', retryable: false } };
      }
      if (encoding) return { ok: false, error: { code: 'memory.encoding.busy', message: '已有编码正在执行', hint: '等待当前任务结束后重试', retryable: true } };
      if (!vectorCfg.enabled) return { ok: false, error: { code: 'memory.vector.disabled', message: '向量存储已经关闭', hint: '启用向量存储后重试', retryable: true } };
      encoding = true;
      try {
        const errors = [];
        const commit = (options) => {
          try { return save(options); } catch { return { ok: false, error: { code: 'memory.save.failed', message: '索引未能保存', hint: '检查状态目录和写入锁后重试；未保存批次已回退', retryable: true } }; }
        };
        let done = 0;
        let total = modelSpaces.reduce((sum, space) => { const s = vectorStore.status({ space }); return sum + s.pending + s.failed; }, 0);
        progress(0, total);
        for (const space of modelSpaces) {
          if (!vectorStore.pending({ space, limit: 1 }).length) continue;
          const result = await withModel(space, async () => {
            while (vectorStore.pending({ space, limit: 1 }).length) {
              if (signal?.aborted) return { ok: false, error: { code: 'memory.index.cancelled', message: '索引任务已停止', hint: '已保存的批次保留，重新启动后自动补齐剩余记忆', retryable: true } };
              const previous = vectorStore.pending({ space, limit }).map(({ entry }) => ({ entry,
                slot: entry.vectors?.[space], hasSlot: Object.hasOwn(entry.vectors ?? {}, space),
                vector: entry.vector, hasVector: Object.hasOwn(entry, 'vector') }));
              const out = await encodeBatch(vectorStore, { space, limit, embed: (batch) => embed(batch, { modelSpace: space, signal }) });
              const saved = commit({ incremental: true });
              if (!saved?.ok) {
                for (const old of previous) {
                  if (old.hasSlot) old.entry.vectors[space] = old.slot; else delete old.entry.vectors[space];
                  if (old.hasVector) old.entry.vector = old.vector; else delete old.entry.vector;
                }
                return saved;
              }
              done += (out.encoded || 0) + (out.failed || 0);
              const remaining = vectorStore.status({ space });
              total = Math.max(total, done + remaining.pending);
              progress(done, total);
              if (!out.ok) return out;
              if (!out.encoded) break;
              await new Promise((resolve) => setImmediate(resolve));
            }
            return { ok: true };
          });
          if (!result?.ok) {
            if (!continueOnError || signal?.aborted || result?.error?.code === 'memory.save.failed') return result;
            errors.push(result.error);
          }
        }
        const saved = commit(errors.length ? {} : { backupLabel: 'index-complete' });
        if (!saved?.ok) return saved;
        if (errors.length) return { ok: false, error: { code: 'memory.index.partial', message: '部分模型索引未完成：' + errors.map((e) => e.message).join('；'), hint: errors[0].hint + '；其他可用模型已继续处理，后台会稍后重试失败项', retryable: true } };
        progress(done, done);
        return { ok: true, encoded: done, status: vectorStore.status() };
      } finally { encoding = false; }
    },

    /** 管理重建：候选索引不参与读取/周期保存；全部成功后同步提交并保存。 */
    async rebuildVectorIndexes({ modelSpaces, embed, limit = vectorCfg.batchSize, progress = () => {}, save,
      withModel = async (_space, work) => work(), signal, modelIdentity = (space) => space } = {}) {
      const fail = (code, message, hint, retryable = true) => ({ ok: false, error: { code, message, hint, retryable } });
      if (encoding) return fail('memory.encoding.busy', '已有编码正在执行', '等待编码完成后重建');
      if (!vectorCfg.enabled) return fail('memory.vector.disabled', '向量存储已经关闭', '先启用向量存储');
      if (!Array.isArray(modelSpaces) || !modelSpaces.length || modelSpaces.length > 32
        || modelSpaces.some((s) => typeof s !== 'string' || !/^[a-z0-9][a-z0-9._:@/-]{0,79}$/i.test(s))
        || !Number.isInteger(limit) || limit < 1 || limit > 256 || typeof save !== 'function') {
        return fail('memory.rebuild.invalid', '重建参数不完整', '指定有效模型空间、批量和同步保存入口', false);
      }
      encoding = true;
      let recovery = null;
      try {
        recovery = createRebuildJournal(fullCardStore?.dir);
        const spaces = [...new Set(modelSpaces)];
        const originals = vectorStore.snapshot().filter(row => !row.nodeMemory);
        const texts = originals.map((r) => String(r.text ?? ''));
        const sourceKeys = originals.map((r) => indexFingerprint([r.id ?? null, r.text, r.from, r.to]));
        const originalSlots = originals.map((r) => spaces.map((s) => r.vectors?.[s]));
        const staged = createVectorStore({ now });
        // 只复制编码所需文字，不复制旧向量、来源、叙事或模型配置。
        staged.restore(texts.map((text) => ({ text })));
        const total = originals.length * spaces.length;
        let done = 0;
        progress(0, total);
        let resumed = 0;
        for (const space of spaces) {
          if (!originals.length) break;
          const journal = recovery?.open(space, modelIdentity(space));
          const keys = originals.map((r, i) => indexFingerprint([sourceKeys[i], r.vectors?.[space] ?? null]));
          if (journal) for (let i = 0; i < keys.length; i++) {
            const cached = journal.get(keys[i]);
            if (cached) {
              if (!staged.applyVector(i, cached.values, { space })) throw Object.assign(Error('checkpoint-vector'), { code: 'memory.checkpoint.corrupt' });
              done++; resumed++;
            }
          }
          progress(done, total);
          if (!staged.pending({ space, limit: 1 }).length) continue;
          const prepared = await withModel(space, async () => {
          while (staged.status({ space }).pending > 0) {
            if (signal?.aborted) return fail('memory.index.cancelled', '索引重建已停止', '旧索引保留，需要时重新提交重建');
            const pending = staged.pending({ space, limit });
            const result = await encodeBatch(staged, { space, limit, embed: (batch) => embed(batch, { modelSpace: space, signal }) });
            journal?.append(pending.map(({ index }) => ({ key: keys[index], index: staged.entries()[index].vectors?.[space] })).filter((row) => row.index?.status === 'ready'));
            done += result.encoded || 0;
            progress(done, total);
            if (!result.ok) return result;
          }
          return { ok: true };
          });
          if (!prepared?.ok) return prepared;
        }
        if (signal?.aborted) return fail('memory.index.cancelled', '索引重建已停止', '旧索引保留，需要时重新提交重建');
        const current = vectorStore.entries().filter(row => !row.nodeMemory);
        // 允许末尾追加新记忆，但拒绝重排、替换原记录或改写目标空间。
        if (originals.some((r, i) => current[i] !== r || String(r.text ?? '') !== texts[i]
          || spaces.some((s, j) => r.vectors?.[s] !== originalSlots[i][j]))) {
          return fail('memory.rebuild.conflict', '重建期间原记录或目标索引已变化', '当前索引保持原样，请刷新后重新重建');
        }
        const candidates = staged.entries();
        for (const space of spaces) {
          const dim = candidates[0]?.vectors?.[space]?.dim;
          if (dim && vectorStore.entries().some((r) => r.vectors?.[space]?.status === 'ready'
            && r.vectors[space].values?.length && r.vectors[space].values.length !== dim)) {
            return fail('embed.invalid', '同一模型空间的向量维度发生变化', '核对模型；不同模型使用新的索引空间，旧索引已保留', false);
          }
        }
        const previous = originals.map((r) => ({ vectors: r.vectors, vector: r.vector,
          hasVectors: Object.hasOwn(r, 'vectors'), hasVector: Object.hasOwn(r, 'vector') }));
        const rollback = () => originals.forEach((r, i) => {
          const old = previous[i];
          if (old.hasVectors) r.vectors = old.vectors; else delete r.vectors;
          if (old.hasVector) r.vector = old.vector; else delete r.vector;
        });
        // 从此处到保存/回退结束不得 await，避免其他读者见到未提交索引。
        originals.forEach((r, i) => {
          r.vectors = { ...(r.vectors ?? {}) };
          for (const space of spaces) r.vectors[space] = candidates[i].vectors[space];
          if (spaces.includes(vectorCfg.modelSpace)) {
            const idx = r.vectors[vectorCfg.modelSpace];
            r.vector = { values: idx.values, dim: idx.dim, at: idx.at };
          }
        });
        try {
          const saved = save({ backupLabel: 'index-rebuild' });
          if (!saved?.ok) { rollback(); return saved?.error ? saved : fail('memory.save.failed', '重建结果未保存', '检查磁盘和写锁后重试；旧索引已保留'); }
        } catch {
          rollback();
          return fail('memory.save.failed', '重建结果未保存', '检查磁盘和写锁后重试；旧索引已保留');
        }
        let warning = null;
        try { recovery?.finish(); } catch { warning = { code: 'memory.checkpoint.finalize', message: '正式索引已保存，但检查点完成标记未写入', hint: '保留检查点文件并检查磁盘空间；不需要重新计算已保存索引', retryable: true }; }
        return { ok: true, encoded: done, resumed, warning, status: vectorStore.status({ space: vectorCfg.modelSpace }) };
      } catch (error) {
        return fail(error?.code || 'memory.checkpoint.save-failed', '重建检查点未能安全读取或保存',
          '已保存批次和旧索引保留；检查磁盘空间、检查点校验和写入锁后重试，不要删除检查点');
      } finally { recovery?.close(); encoding = false; }
    },

    /** 内部重置原语；管理面的完整重建必须使用 rebuildVectorIndexes。 */
    rebuildVectors({ modelSpace = vectorCfg.modelSpace } = {}) {
      if (encoding) return { ok: false, error: { code: 'memory.encoding.busy', message: '已有编码正在执行', hint: '等待编码完成后重建', retryable: true } };
      const space = modelSpace || vectorCfg.modelSpace;
      const count = vectorStore.rebuild({ space });
      return { ok: true, modelSpace: space, rebuilt: count, status: vectorStore.status({ space }) };
    },

    /** 记忆库：最近记录/语义搜索（只读） */
    searchVector({ text = '', vector = null, limit = 10, modelSpace = vectorCfg.modelSpace } = {}) {
      return vectorStore.search({ text, vector, limit, space: modelSpace || vectorCfg.modelSpace });
    },

    /** 只读快照（测试与调试用）：叙事线为主 */
    snapshot() { return decayCard.records().slice(); },
    /** 内核存档用：与记录同次保存，不能按记录是否变化决定要不要保存日期。 */
    decayState() { return { lastDecayDay: decayCard.lastDecayDay }; },

    /**
     * 联想：这件事让她想起别的什么事（同一套可见性；不看来源平台）。
     * @returns {Array<{record:object, score:number, via:string}>}
     */
    recall({ text = '', tags = [], viewer = {}, exclude = null, max = 3 } = {}) {
      const self = exclude ? (indexedRecord.get(exclude) ?? exclude) : null;
      return relatedTo({ text, tags }, withoutSelf(visibleVector(viewer).filter(row => !row.silent), self), { exclude: self, max });
    },

    /** 主题簇（按标签聚；给"她最近老想起这件事"用） */
    clusters(viewer = {}, opts = {}) {
      return cluster(visibleVector(viewer).filter(row => !row.silent), opts);
    },

    /**
     * 改可调阈值（设置页改的就是这里）。**只改阈值，不改算法**。
     * @param {object} next { maxRecords?, dedupeWindowMs?, initialWindowDays? }
     */
    configure(next = {}) {
      if (Number(next.maxRecords) > 0) capacityCfg.maxRecords = Number(next.maxRecords);
      if (Number(next.dedupeWindowMs) > 0) limitsCfg.dedupeWindowMs = Number(next.dedupeWindowMs);
      if (Number(next.initialWindowDays) > 0) limitsCfg.initialWindowDays = Number(next.initialWindowDays);
      return { maxRecords: capacityCfg.maxRecords, ...limitsCfg };
    },

    /** 两条线的规模（诊断用） */
    stats() {
      return {
        narrative: decayCard.records().length,
        full: fullCard.size(),
        vector: vectorStore.size(),
        duplicates,
        capacity: capacityLevel(decayCard.records().length, capacityCfg.maxRecords),
      };
    },

    /**
     * 从落盘内容恢复（单写者的另一半）。
     * **只恢复衰减卡与向量**：全量卡有自己的 jsonl，**绝不在恢复时再写一遍**
     * （否则每次启动/看状态都会让它翻倍——顾问审阅抓到的真 bug）。
     */
    restore(list = [], decayState = null) {
      const arr = Array.isArray(list) ? list : [];
      decayCard.restore(arr, decayState);
      vectorStore.restore(arr);
      return decayCard.records().length;
    },
  };
}
