import { createMemoryAdmission, validMemoryReceipts } from './memory/admission.js';
/**
 * 内核总装：把记忆 / 目的 / 注意力 / 表达 / 预算 / 审计 / 身份接成一条线
 * ============================================================================
 * 一次反应（决策 A：**只在她做出行为前读记忆**）：
 *
 *   ① 入库（永远发生）
 *   ② 判断要不要行动（注意力层）
 *   ③ 读记忆（用当前激活的读取器）
 *   ④ 表达层：拼提示词 → 模型 → 变成意图（含"她选择不说"）
 *   ⑤ 顺手看看目的机制要不要说话
 *
 * 铁律：本文件不认识任何渠道（法则 11）；不联网、不做 IO（store 是注入的）。
 */
import { createMemoryKernel } from './memory/index.js';
import { openVectorDb } from './memory/vector/sqlite-store.js';
import { createMediaStore } from './memory/media.js';
import { createPurpose } from './purpose/index.js';
import { decideWake, isSpamCommand, tierOf, fishDensity } from './attention/index.js';
import { createTurnGuard } from './attention/turn-guard.js';
import { createConversationWindow } from './conversation/index.js';
import { DEFAULT_SUMMARY, buildSummaryPrompt, normalizeSummary } from './conversation/summary.js';
import { createClosure } from './closure/index.js';
import { createLexicon } from './lexicon/index.js';
import { createStickerBook } from './sticker/index.js';
import { createPeople } from './support/people.js';
import { createVoiceLibrary } from './voice/library.js';
import { createAudit, createBudget, createIdentity } from './support/index.js';
import { createTokenLedger } from './support/ledger.js';
import { ledgerPrice, resolvePriceTable } from './expression/prices.js';
import { buildSelfBrief } from './support/self-card.js';
import { createExpression } from './expression/index.js';
import { mediaBriefOf } from './expression/media-brief.js';
import { resolveConversation, conversationBrief, cancelledConversation } from './senses/conversation.js';
import { fallbackFor } from './expression/fallback.js';
import { createStore } from './store/persist.js';
import { collectMaterials } from './purpose/materials.js';
import { gateVoice } from './voice/index.js';
import { buildSettingsModel, exportSettings, importSettings } from './settings/index.js';
import { KERNEL_IDENTITY, KERNEL_SETTINGS, limitsFromSettings } from './settings/limits.js';
import { REFLEX_DEFAULTS, validateReflexConfig, reflexFailure } from './settings/reflex.js';
import path from 'node:path';

export { REASON_PRIORITY, isSpamCommand, tierOf, fishDensity } from './attention/index.js';
export { PURPOSE_NEEDS } from './purpose/index.js';
export { createExpression } from './expression/index.js';

import { allowed as memoryVisibleTo, isOwnerMemoryViewer, ownerMemoryViewer } from './memory/identity.js';

export const STATE_VERSION = 1;

// Channel IDs are platform-local. Legacy unqualified histories stay in the archive.
const roomKey = from => JSON.stringify(['room/v2', from?.adapter, from?.kind, from?.channel]);

// 可以重试的临时故障（与 expression/fallback.js 的 TRANSIENT 保持一致）
const TRANSIENT_CODES = new Set(['model.timeout', 'model.network', 'model.empty']);
// 首次尝试在此时间内失败才值得重试（毫秒）
const RETRY_WINDOW_MS = 15000;

/**
 * @param {object} opts
 *   { mode, mediaDir, purposeConfig, budgetLimits, persona, admin, adminName,
 *     now, model（模型端口）, senses?（已完成感官任务的只读conversation端口）,
 *     stateDir（给了就落盘）, store（也可直接注入） }
 */
export function createKernel(opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  if (opts.embedder && typeof opts.embedder.embed !== 'function') {
    throw new Error('embedder 必须实现 embed(texts)（不许把半成品塞进内核）');
  }
  const media = createMediaStore({
    dir: opts.mediaDir ?? (opts.stateDir ? path.join(opts.stateDir, 'media') : null), now,
  });
  const store = opts.store ?? (opts.stateDir ? createStore({ dir: opts.stateDir, now,
    filesFor: value => media.backupFiles(value.mediaCatalog),
  }) : null);
  // 向量线独立落盘（SQLite）。打开失败时 vectorDb 为 null，退回旧的 JSON 内嵌方式。
  const vectorDb = store?.dir ? openVectorDb({ dir: store.dir }) : null;
  let vectorDbPendingFrom = null;   // 上次成功写入的条数，用于增量

  const memoryListeners = new Set();
  function announceMemory(record) {
    for (const entry of memoryListeners) {
      if ((!isOwnerMemoryViewer(entry.viewer) && record.from?.channel !== entry.viewer.channelId) || !memoryVisibleTo(record, entry.viewer)) continue;
      const saved = structuredClone(record);
      queueMicrotask(() => {
        if (!memoryListeners.has(entry)) return;
        try { entry.receive(saved); } catch (error) { try { entry.onError(error); } catch {} }
      });
    }
  }
  let memoryReceipts = [], admission;
  const memory = createMemoryKernel({
    onIngested: announceMemory,
    beforeIngest: () => {
      if (!store) return;
      const lock = store.acquireLock();
      if (!lock.ok) throw Object.assign(Error('memory writer busy'), { code: 'memory.admission.busy' });
      try { admission?.assertIdle(); return () => store.releaseLock(); }
      catch (error) { store.releaseLock(); throw error; }
    },
    mode: 'vector',
    now,
    fullCardStore: store,          // 全量卡（叙事记忆里的另一张卡）落盘到 state/
    vector: {
      enabled: opts.vector?.enabled !== false,
      modelSpace: opts.vector?.modelSpace ?? opts.vectorSpace ?? 'default',
      batchSize: opts.vector?.batchSize,
      maxChars: opts.vector?.maxChars,
    },
  });
  admission = createMemoryAdmission({ store, memory, media, now, onCommitted: announceMemory, receipts: () => memoryReceipts, setReceipts: value => { memoryReceipts = value; },
    persist: () => persistState({ incremental: true }) });
  const purpose = createPurpose({ config: opts.purposeConfig ?? {}, now });
  const audit = createAudit({ now });
  const budget = createBudget({ limits: opts.budgetLimits ?? {}, now });
  /* 账本：token 是事实，钱是"事实 × 价目表"。价目表由组装层给，账本不认识任何模型 */
  const pricing = resolvePriceTable(opts.pricing);
  const ledger = createTokenLedger({ now, price: ledgerPrice(pricing) });
  let usageTurn = 0;                    // 表达层每 respond 一次算一"回合"，账本按它幂等
  let summaryTurn = 0;                  // 摘要调用也进账本（不能白花钱）
  const summaryCfg = { ...DEFAULT_SUMMARY, ...(opts.summary ?? {}) };   // 摘要策略（可关/可调）
  const identity = createIdentity({ persona: opts.persona ?? {}, admin: opts.admin ?? null, adminName: opts.adminName });
  const expression = opts.model ? createExpression({
    model: opts.model,
    identity,
    maxTokens: opts.maxTokens,
    reserveForOutput: opts.reserveForOutput,
    allowImages: false,
    extraTools: opts.extraTools ?? [],
    onUsage: ({ usage, model, step, turn }) => ledger.ingest({
      sessionId: opts.sessionId ?? 'kernel',
      turn,
      step,
      model: model ?? opts.modelName ?? 'unknown',
      at: now(),
      usage,
    }),
    execute: opts.toolExecutor && typeof opts.toolExecutor.run === 'function'
      ? (name, args, ctx) => opts.toolExecutor.run(name, args, ctx)
      : null,
  }) : null;
  const turnGuard = createTurnGuard({ ...(opts.turnGuard ?? {}), now });
  const conversation = createConversationWindow({ ...(opts.conversation ?? {}), now });
  const closure = createClosure({ ...(opts.closure ?? {}), now });
  const lexicon = createLexicon({ ...(opts.lexicon ?? {}), now });
  const stickers = createStickerBook({ ...(opts.stickers ?? {}), now });
  const people = createPeople({ ...(opts.people ?? {}), now });
  const voices = createVoiceLibrary({ ...(opts.voices ?? {}), now });

  /* ── AI 标识：**事实由内核给，形式归平台包** ─────────────────────────
   * 内核只说"这是 AI 生成的"，具体怎么呈现（前缀/角标/提示音/元数据）由包决定。
   * 默认开：标识是合规义务，不是可选项；要关必须显式 enabled:false 并留审计。
   */
  const aiCfg = { enabled: true, label: 'AI 生成', ...(opts.aiLabeling ?? {}) };
  if (aiCfg.enabled === false) audit.record({ kind: 'compliance.ai-label-disabled', reason: opts.aiLabeling?.reason ?? '显式关闭' });

  /* ── 语音：决策归内核（这次用不用 / 闸门），传输归平台包 ─────────── */
  const voiceCfg = {
    enabled: false, available: false, maxChars: 120, perHour: 10,
    ...(opts.voice ?? {}),
  };
  const voiceUsage = [];   // 最近一小时用过的时刻（频率闸门）
  const voiceEngine = opts.voiceEngine ?? null;   // 引擎由组装层注入；没有就只走文字
  let lastPurposeGoalId = null;                   // 她最近主动说过的目的（等主人回应来闭环）
  let lastCapacity = 'ok';                        // 上次的容量档位（只在变化时告警）
  let lastEmbeddingError = null;                  // 嵌入失败去重（同一种错只记一次审计）
  function voiceGate(intent) {
    const recent = voiceUsage.filter((t) => now() - t < 3600000).length;
    const g = gateVoice({
      enabled: voiceCfg.enabled,
      chars: String(intent.text ?? '').length,
      maxChars: voiceCfg.maxChars,
      recentCount: recent,
      perHour: voiceCfg.perHour,
    });
    if (g.ok) { voiceUsage.push(now()); return { ok: true }; }
    return g;
  }

  /* ── 设置：只接收"声明"（不透明数据），内核不认平台名 ───────────── */
  const packDeclarations = Array.isArray(opts.packs) ? opts.packs : [];
  const settingsValues = { ...(opts.settingsValues ?? {}) };

  /* ── 内核自己的可调阈值（设置页改的就是这几个） ──────────────────── */
  const KERNEL_SETTINGS_ID = `${KERNEL_IDENTITY.publisher}/${KERNEL_IDENTITY.name}`;
  const KERNEL_DEFAULTS = Object.fromEntries(KERNEL_SETTINGS.map((f) => [f.key, f.defaultValue]));
  let reflexError = null, activeResponses = 0;
  let reflexConfig = structuredClone(REFLEX_DEFAULTS);
  for (const key of Object.keys(reflexConfig.purpose)) reflexConfig.purpose[key] = purpose.config()[key];
  reflexConfig.turnGuard = turnGuard.config(); reflexConfig.closure = closure.config();
  function applyReflexConfig(input) {
    const checked = validateReflexConfig(input);
    if (!checked.ok) { reflexError = checked.error; return checked; }
    reflexConfig = checked.config; reflexError = null;
    purpose.configure(reflexConfig.purpose); turnGuard.configure(reflexConfig.turnGuard); closure.configure(reflexConfig.closure);
    return { ok: true };
  }
  function applyKernelSettings() {
    const explicit = settingsValues[KERNEL_SETTINGS_ID] ?? {};
    if (Object.hasOwn(explicit, 'reflex')) applyReflexConfig(explicit.reflex);
    const merged = { ...KERNEL_DEFAULTS, ...explicit };
    const limits = memory.configure(limitsFromSettings(merged));
    // 没显式设置 mode 时，尊重 createKernel({mode})；否则设置页/状态文件优先
    const mode = explicit['memory.mode'] ?? memory.mode;
    memory.setMode(mode);
    memory.configureVector({
      enabled: explicit['memory.vector.enabled'] !== undefined ? explicit['memory.vector.enabled'] !== false : memory.vectorConfig().enabled,
      modelSpace: explicit['memory.vector.modelSpace'] || memory.vectorConfig().modelSpace || 'default',
      batchSize: explicit['memory.vector.batchSize'] ?? memory.vectorConfig().batchSize,
      maxChars: explicit['memory.vector.maxChars'] ?? memory.vectorConfig().maxChars,
    });
    return { ...limits, mode: memory.mode, vector: memory.vectorConfig() };
  }
  applyKernelSettings();

  /* 「我是谁」锚点：只在她自己配了账号/名字时才注入 */
  const selfBrief = buildSelfBrief({ personaName: opts.persona?.name ?? identity.name ?? '', accounts: opts.selfAccounts ?? {} });

  /* ── ①～③ 事件处理 ─────────────────────────────────────────────── */
  function handle(event = {}, viewer = {}, ingestCtx = {}) {
    const text = String(event.text ?? '');
    const from = event.from ?? {};
    viewer = {...viewer, adapter:viewer.adapter ?? (viewer.channelId === from.channel ? from.adapter : undefined)};

    // 群刷屏短指令（#xxx）：不是找她的，**不入库也不叫醒**（旧 command-spam 的语义）
    if (isSpamCommand(text) && viewer.isOwner !== true && event.mentioned !== true) {
      audit.record({ kind: 'attention.spam-command', channel: from.channel, text: text.slice(0, 24) });
      return { wake: false, reason: 'spam-command', memoryBlock: null, intents: [], record: null };
    }

    // 媒体：包下好的字节先收进媒体库，事件里只留"编号 + 说明"（内核之外只认编号）
    const mediaRefs = (Array.isArray(event.media) ? event.media : []).map((m) => {
      if (!m?.bytes) return m;
      const item = media.put({ kind: m.kind ?? 'file', bytes: m.bytes, caption: m.caption ?? '', transcript: m.transcript ?? '', frames: m.frames });
      return { id: item.id, kind: item.kind, caption: item.caption, transcript: item.transcript, frames: item.frames };
    });

    const record = memory.ingest({
      text,
      media: mediaRefs,
      source: event.source ?? 'user',
      silent: event.silent === true,
      tags: event.tags ?? [],
      importance: event.importance ?? 8,
      from: { adapter: from.adapter, channel: from.channel, kind: from.kind, actor: from.actor, at: from.at },
      to: event.to ?? {},
    }, { vector: ingestCtx.vector });
    audit.record({ kind: 'event.ingested', channel: from.channel, actor: from.actor, text: text.slice(0, 60) });
    // 通用“静默”事件：只入记忆，不唤醒、不推进收尾/轮次。
    // 这是事件内容字段（silent），不是某个渠道/某种消息种类。
    if (event.silent === true) {
      return { wake: false, reason: 'silent', memoryBlock: null, intents: [], record };
    }
    if (reflexError) return { wake: false, reason: 'reflex.config.invalid', memoryBlock: null, intents: [], record, errors: [reflexError] };
    // 收尾状态按"每条消息"推进（之前一次都没调过，turns 永远 0）
    closure.touch(roomKey(from), from.at);

    // 鱼群保护：一小群号在刷屏时她闭嘴（先于普通判定：它更强，理由要单独可见）
    const swarm = fishDensity(memory.actorStats({ windowMs: 10 * 60 * 1000, now: from.at }));
    if (swarm.blocked && viewer.isOwner !== true && event.mentioned !== true) {
      audit.record({ kind: 'attention.swarm', density: swarm.density, fish: swarm.fishAccounts, channel: from.channel });
      return { wake: false, reason: 'swarm', memoryBlock: null, intents: [], record, swarm };
    }

    const decision = decideWake({
      kind: from.kind === 'private' ? 'private' : 'group',
      text,
      isOwner: viewer.isOwner === true,
      mentioned: event.mentioned === true,
      calledName: reflexConfig.attention.names && event.calledName === true,
      question: reflexConfig.attention.questions && /[?？]/.test(text),
      keyword: reflexConfig.attention.keywords && event.keyword === true,
      activeMode: reflexConfig.attention.ambient && viewer.activeMode === true,
      // 群有多大由包在事件里给（内核不数人）；没给就按小群算
      tier: tierOf({ memberCount: Number(event.to?.memberCount) || 0, largeThreshold: reflexConfig.attention.largeThreshold }),
    });
    if (!decision.wake) return { wake: false, reason: decision.reason, memoryBlock: null, intents: [], record };

    // 目的闭环：主人说话了 → 上一条"她主动说的"算有回应（置信度上调）
    if (viewer.isOwner === true && lastPurposeGoalId) {
      const closed = purpose.applyOutcome({ goalId: lastPurposeGoalId, replied: true });
      if (closed) audit.record({ kind: 'purpose.confirmed', goalId: lastPurposeGoalId, confidence: closed.confidence });
      lastPurposeGoalId = null;
    }

    // 轮次守卫：同一个频道里的同一个人刷得太密，这轮不接（入库已经发生，不会丢）
    const guardKey = JSON.stringify([roomKey(from), from.actor]);
    const turn = turnGuard.check({ actor: guardKey, now: from.at });
    if (!turn.allow) {
      audit.record({ kind: 'turn.suppressed', reason: turn.reason, channel: from.channel, actor: from.actor, count: turn.count });
      return { wake: false, reason: turn.reason, memoryBlock: null, intents: [], record };
    }

    const block = memory.read(viewer, {
      maxChars: viewer.maxMemoryChars ?? 1200,
      text,
      exclude: record,   // 当前这句话自己不能召回自己（sim 恒为 1，白占名额）
      ...(Array.isArray(ingestCtx.vector) ? { vector: ingestCtx.vector } : {}),
    });
    // 复习：按关键词命中**旧记录**（最多 5 条），刚进来的这条不算
    const reviewed = memory.review({ text, viewer, exclude: record, max: 5 });
    if (reviewed) audit.record({ kind: 'memory.reviewed', count: reviewed });

    // 联想：想起别的什么事（同一套可见性；不看来源平台）
    const related = memory.recall({ text, tags: record.tags ?? [], viewer, exclude: record, max: 3 });
    let memoryBlock = block;
    if (related.length) {
      audit.record({ kind: 'memory.recalled', count: related.length, via: related[0].via });
      memoryBlock = {
        ...block,
        text: [block.text ?? '', '\n【联想到】', ...related.map((x) => `- ${String(x.record.text ?? '').slice(0, 60)}`)].join('\n').trim(),
      };
    }
    audit.record({ kind: 'memory.read', mode: block.mode, refs: block.refs.length });

    return { wake: true, reason: decision.reason, memoryBlock, intents: [], record, priority: decision.priority, related: related.length };
  }

  /* ── 对话摘要：窗口挤出去的旧轮次，攒够一批压成一段 ─────────────── */
  async function summarizeChannel(channel = '', signal, expectedSelection) {
    if (signal?.aborted) return null;
    if (!summaryCfg.enabled || !opts.model || typeof opts.model.complete !== 'function') return null;
    const plan = conversation.compaction(channel, summaryCfg);
    if (!plan.should) return null;

    const prompt = buildSummaryPrompt({
      previous: conversation.summaryOf(channel),
      turns: plan.turns,
      maxChars: summaryCfg.maxChars,
    });
    let out;
    try {
      out = await opts.model.complete({
        brainRole: 'conversation',
        ...(signal ? { signal } : {}),
        ...(expectedSelection ? { expectedSelection } : {}),
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
      });
    } catch (error) {
      audit.record({ kind: 'summary.failed', code: 'summary.exception', message: String(error?.message ?? error).slice(0, 120) });
      return null;
    }
    if (out?.usage) {
      ledger.ingest({
        sessionId: `${opts.sessionId ?? 'kernel'}:summary`,
        turn: ++summaryTurn,
        step: 1,
        model: out.model ?? opts.modelName ?? 'unknown',
        at: now(),
        usage: out.usage,
      });
    }
    if (signal?.aborted) return null;
    if (out?.error) {
      audit.record({ kind: 'summary.failed', code: out.error.code ?? 'summary.model', message: String(out.error.message ?? '').slice(0, 120) });
      return null;
    }
    const text = normalizeSummary(out?.text, { maxChars: summaryCfg.maxChars });
    if (!text) {
      audit.record({ kind: 'summary.failed', code: 'summary.empty', message: '模型没有产出可用摘要；原文保留' });
      return null;
    }

    conversation.applySummary(channel, { text, count: plan.count, maxChars: summaryCfg.maxChars });
    audit.record({ kind: 'summary.updated', turns: plan.count, chars: text.length });
    return text;
  }

  /* ── ④ 表达 + ⑤ 目的 ───────────────────────────────────────────── */
  async function flushVectors({ limit, modelSpace } = {}) {
    if (!opts.embedder) {
      return { ok: false, encoded: 0, failed: 0, error: { code: 'embed.no-port', message: '没有注入 embedder' } };
    }
    return memory.encodePending({
      embed: (texts) => opts.embedder.embed(texts, { modelSpace: modelSpace || memory.vectorConfig().modelSpace }),
      limit: Number(limit) > 0 ? Number(limit) : memory.vectorConfig().batchSize,
      modelSpace,
    });
  }

  // 第三参仅供可信装配：{senseJobIds?,signal?,replyOnly?,expectedSelection?}。
  let admissionTail = Promise.resolve();
  async function respond(event = {}, viewer = {}, request = {}) {
    activeResponses++;
    const prior = admissionTail;
    let release;
    const admitted = new Promise(resolve => { release = resolve; });
    admissionTail = prior.then(() => admitted);
    try {
      const captured = structuredClone(event), audience = structuredClone(viewer);
      await prior;
      return await respondWork(captured, audience, request, release);
    } finally { release(); activeResponses--; }
  }
  async function respondWork(event = {}, viewer = {}, request = {}, admitted) {
    const { signal } = request;
    const replyOnly = request.replyOnly === true;
    const expectedSelection = request.expectedSelection ? { ...request.expectedSelection } : undefined;
    const senseJobIds = Array.isArray(request.senseJobIds) ? [...request.senseJobIds] : request.senseJobIds;
    // 一次对话固定它的来源与可见范围，不能在await期间被调用方改成另一种场合。
    viewer = { ...viewer, adapter:viewer.adapter ?? (viewer.channelId === event.from?.channel ? event.from?.adapter : undefined) };
    event = { ...event, from: { ...event.from }, to: { ...event.to } };
    if (signal?.aborted) return { wake: false, reason: 'senses.conversation.cancelled', intents: [], errors: [cancelledConversation().error] };
    /* 真实嵌入：在入库/读记忆之前算一次，入库与检索用同一个向量。
     * 嵌入失败不挡对话：继续走关键词近似，但审计里必须看得见。 */
    let ingestCtx = {};
    const embeddingSpace = memory.vectorConfig().modelSpace;
    const text = String(event?.text ?? '').trim();
    if (opts.embedder && text && memory.vectorConfig().enabled) {
      try {
        const emb = await opts.embedder.embed([text], { modelSpace: embeddingSpace });
        if (emb?.ok && Array.isArray(emb.vectors?.[0]) && emb.vectors[0].length) {
          ingestCtx = { vector: emb.vectors[0] };
          lastEmbeddingError = null;
        } else {
          const code = emb?.error?.code ?? 'embed.unknown';
          if (code !== lastEmbeddingError) audit.record({ kind: 'embedding.failed', code, hint: emb?.error?.hint ?? null });
          lastEmbeddingError = code;
        }
      } catch (error) {
        const code = 'embed.exception';
        if (code !== lastEmbeddingError) audit.record({ kind: 'embedding.failed', code, hint: String(error?.message ?? error) });
        lastEmbeddingError = code;
      }
    }

    // 向量模式：先把积压的旧记忆补编码一批，再读；失败不挡这一轮
    if (memory.mode === 'vector' && opts.embedder && (memory.vectorStatus().pending > 0 || memory.vectorStatus().failed > 0)) {
      try {
        const flushed = await flushVectors();
        if (!flushed.ok && flushed.error?.code !== lastEmbeddingError) {
          audit.record({ kind: 'embedding.failed', code: flushed.error?.code ?? 'embed.batch-failed', hint: flushed.error?.hint ?? null });
          lastEmbeddingError = flushed.error?.code ?? 'embed.batch-failed';
        }
      } catch (error) {
        audit.record({ kind: 'embedding.failed', code: 'embed.flush-exception', hint: String(error?.message ?? error) });
      }
    }

    if (ingestCtx.vector && memory.vectorConfig().modelSpace !== embeddingSpace) {
      ingestCtx = {};
      audit.record({ kind: 'embedding.space-changed', hint: '模型切换期间取得的旧向量未写入新索引，记录保持待编码' });
    }
    if (signal?.aborted) return { wake: false, reason: 'senses.conversation.cancelled', intents: [], errors: [cancelledConversation().error] };
    const base = handle(event, viewer, ingestCtx);
    admitted();
    if (!base.wake) return base;

    const hasSelection = senseJobIds !== undefined;
    const selected = hasSelection ? await resolveConversation({ port: opts.senses, jobIds: senseJobIds,
      media: base.record?.media, viewer: event?.from?.kind === 'private' && event?.from?.channel === viewer.channelId
        && !base.record?.to?.sensitive ? viewer : {}, signal }) : { ok: true, data: { items: [] } };
    if (!selected.ok || signal?.aborted) {
      const error = signal?.aborted ? cancelledConversation().error : selected.error;
      audit.record({ kind: 'senses.conversation-blocked', code: error.code });
      return { ...base, wake: false, reason: error.code, intents: [], errors: [error] };
    }
    const resolvedMedia = new Set(selected.data.items.flatMap(item => item.mediaIds));
    const unresolvedMediaIds = (base.record?.media ?? []).filter(item => ['image', 'audio'].includes(item?.kind) && !resolvedMedia.has(item.id))
      .map(item => item.id ?? null);
    base.perception = { state: selected.data.items.length ? (unresolvedMediaIds.length ? 'partial' : 'ready') : (unresolvedMediaIds.length ? 'unrecognized' : 'none'),
      jobIds: selected.data.items.map(item => item.jobId), unresolvedMediaIds };

    const intents = [];

    // ④ 表达层（有模型才说话；没有模型时只回记忆块，便于单独测试内核）
    if (expression) {
      const channel = roomKey(event.from);
      const senseBrief = conversationBrief(selected.data.items, base.record?.media ?? []);
      // 把"这一条"记进对话窗口，再把"刚才的几轮"交给表达层
      conversation.append({ channel, role: 'user', actor: event?.from?.actor ?? null,
        text: [event?.text ?? '', senseBrief].filter(Boolean).join('\n\n'), at: event?.from?.at });
      // 窗口挤出去的旧轮次攒够一批 → 摘要；失败保留原文，不挡这一轮说话
      await summarizeChannel(channel, signal, expectedSelection);
      const history = conversation.render(channel);
      // 黑话：只把她"学会并且被确认过"的词放进提示词
      const glossary = lexicon.render();
      if (signal?.aborted) return { ...base, wake: false, reason: 'senses.conversation.cancelled', intents: [], errors: [cancelledConversation().error] };
      // 大脑只接收核对后的感官文字，不再走原图直送或工具取图的隐式上传。

      const turnNo = ++usageTurn;
      const askBrain = () => expression.respond({
        event, viewer, memoryBlock: base.memoryBlock, history, glossary, selfBrief,
        mediaBrief: [mediaBriefOf({ media: base.record?.media ?? [] }), senseBrief].filter(Boolean).join('\n\n'),
        signal,
        replyOnly,
        brainRole: request.senseJobIds?.length ? 'senses' : 'expression',
        expectedSelection,
        turn: turnNo,
      });

      // 记账：按已发生的用量记（之前一次都没调过，额度永远 0）
      const bookUsage = (out) => {
        if (!out?.usage?.tokens) return;
        const spent = budget.commit('model', out.usage.tokens);
        const left = budget.canSpend('total', 0);
        if (!left.ok) audit.record({ kind: 'budget.exceeded', scope: left.scope, spent: left.spent, limit: left.limit });
        if (out.usage.trimmed && (out.usage.trimmed.memory || out.usage.trimmed.user)) {
          audit.record({ kind: 'context.trimmed', tokens: spent.spent, trimmed: out.usage.trimmed });
        }
      };

      const attemptStart = Date.now();
      let out = await askBrain();
      bookUsage(out);
      // 临时故障先重试一次：只重试"快速失败"（网络抖动/空回复），
      // 已经耗满超时的不再重试——否则用户要等两分钟，比直接说一句更糟。
      if (out?.modelError && TRANSIENT_CODES.has(out.modelError.code) && !signal?.aborted
        && (Date.now() - attemptStart) < RETRY_WINDOW_MS) {
        audit.record({ kind: 'model.retry', code: out.modelError.code });
        const retry = await askBrain();
        bookUsage(retry);
        if (retry && !retry.modelError) out = retry;
      }

      if (signal?.aborted) return { ...base, wake: false, reason: 'senses.conversation.cancelled', intents: [], errors: [cancelledConversation().error] };
      if (replyOnly) base.replyModel = typeof out.model === 'string' ? out.model : null;
      // 模型失败：临时故障说一句人话，永久故障不说话（都不假装成功）
      if (out.modelError) {
        const fb = fallbackFor(out.modelError, opts.fallback ?? {});
        if (fb.kind === 'say') {
          out.intents = [{ kind: 'say', text: fb.text, fallback: true }];
        } else if (replyOnly) {
          return { ...base, wake: false, reason: out.modelError.code, intents: [], errors: out.errors ?? [out.modelError] };
        } else {
          out.intents = [{ kind: 'stay_silent', reason: fb.reason }];
        }
        audit.record({ kind: 'model.fallback', code: out.modelError.code, reason: fb.reason });
      } else if (replyOnly && out.errors?.length) {
        return { ...base, wake: false, reason: out.errors[0].code, intents: [], errors: out.errors };
      }

      // 先留文本，等待所有异步输出准备完成；取消的迟到回答不冒充已说过。
      const saidTexts = out.intents.filter(intent => intent.kind === 'say' && intent.text).map(intent => intent.text);

      // 收尾：判到该收了，就补一条 close 意图（用现有意图，不新增类型）
      const turn = closure.shouldClose({ channel, text: event?.text ?? '', at: event?.from?.at });
      if (!replyOnly && turn.close && !out.intents.some((i) => i.kind === 'close')) {
        out.intents.push({ kind: 'close', reason: turn.reason, summary: '', nextOpening: '' });
        closure.closed(channel, event?.from?.at);
        audit.record({ kind: 'closure.proposed', reason: turn.reason, hint: turn.hint });
      }

      for (const intent of out.intents) {
        if (replyOnly && !['say', 'stay_silent'].includes(intent.kind)) continue;
        // 「收藏这张表情」：只认媒体库里的编号，收下就进表情库（不复制图片）
        if (signal?.aborted) return { ...base, wake: false, reason: 'senses.conversation.cancelled', intents: [], errors: [cancelledConversation().error] };
        if (intent.kind === 'collect_sticker' || intent.kind === 'collect_image') {
          const ref = intent.mediaId ? media.refFor(intent.mediaId) : null;
          if (!ref || ref.kind !== 'image' || (intent.kind === 'collect_image' && !(base.record?.media || []).some((m) => m.id === ref.id))) {
            audit.record({ kind: 'sticker.collect-failed', mediaId: intent.mediaId ?? null });
            continue;
          }
          const existed = stickers.get(ref.id);
          const saved = stickers.add({ id: ref.id, mediaId: ref.id, emotion: intent.emotion, tags: intent.tags, note: intent.note || ref.caption || '',
            title: intent.title, usage: intent.kind === 'collect_image' ? 'image' : 'sticker', origin: 'external', visibility: 'private' });
          if (saved && !existed) media.retain(ref.id, { permanent: true });
          audit.record({ kind: saved ? 'sticker.collected' : 'sticker.collect-failed', id: saved?.id ?? null, emotion: saved?.emotion, code: saved ? undefined : 'pictures.capacity' });
          continue;
        }
        // 「学个新词」：只进候选，管理员确认前不进提示词
        if (intent.kind === 'learn_word') {
          const proposed = lexicon.propose({ word: intent.word, context: intent.context, actor: event?.from?.actor });
          audit.record({ kind: 'lexicon.proposed', word: intent.word, accepted: Boolean(proposed), hits: proposed?.hits ?? 0 });
          continue;
        }
        // 「记住」：内核自己收下，不发给包（之前包会回 unsupported，等于丢掉）
        if (intent.kind === 'remember') {
          // 注意：这里**不要**再给 event.importance（否则会被当成渠道加分再算一遍）
          const saved = memory.ingest({
            text: intent.text ?? '',
            source: 'manual',
            from: { adapter: event?.from?.adapter, channel: event?.from?.channel, kind: event?.from?.kind, actor: event?.from?.actor, at: event?.from?.at },
            tags:['scope:source-only'],
            to:{sensitive:event?.to?.sensitive === true,owner:event?.to?.owner === true},
          }, { direct: true, explicitImportance: Number(intent.importance) || 40 });
          audit.record({ kind: 'memory.remembered', importance: saved.importance, chars: String(saved.text).length });
          continue;
        }
        // 「收尾」：记下结束点（下次接法），不发给包
        if (intent.kind === 'close') {
          closure.closed(channel, event?.from?.at);
          audit.record({ kind: 'closure.closed', reason: intent.reason ?? null, summary: String(intent.summary ?? '').slice(0, 80), nextOpening: String(intent.nextOpening ?? '').slice(0, 80) });
          continue;
        }
        // 语音：模型想用语音 → 内核闸门决定放行还是降级（降级必须可见）
        if (intent.kind === 'say' && intent.voice === true) {
          const g = voiceGate(intent);
          if (!g.ok) {
            delete intent.voice;
            audit.record({ kind: 'voice.degraded', code: g.code, hint: g.hint });
          } else if (voiceEngine) {
            // 有引擎就真合成；拿不到音频就退回文字（不假装发了语音）
            // 没指定音色时，从语音库里挑一个（挑不到就用引擎默认）
            const voiceId = voiceCfg.voiceId || voices.pick({})?.id || '';
            const said = await voiceEngine.speak({ text: intent.text, voiceId });
            if (signal?.aborted) return { ...base, wake: false, reason: 'senses.conversation.cancelled', intents: [], errors: [cancelledConversation().error] };
            if (said.ok && voiceId) voices.markUsed(voiceId);
            if (!said.ok) {
              delete intent.voice;
              audit.record({ kind: 'voice.degraded', code: said.error?.code ?? 'voice.synth-failed', hint: said.error?.hint });
            } else if (said.bytes) {
              const audio = media.put({ kind: 'audio', bytes: said.bytes, caption: intent.text });
              // 语音消息 = 发媒体（内容变更：say → send_media；意图种类没变）
              intent.kind = 'send_media';
              intent.media = [{ id: audio.id, kind: 'audio', caption: intent.text }];
              intent.text = undefined;
            } else if (said.path) {
              intent.kind = 'send_media';
              intent.media = [{ path: said.path, kind: 'audio', caption: intent.text }];
              intent.text = undefined;
            }
          }
        }
        // 表情：模型只说"想发个表情"，挑哪张由内核决定（库在内核，工具不查库）
        if (intent.kind === 'send_media' && intent.sticker) {
          const query = intent.sticker;
          delete intent.sticker;
          const picked = stickers.pick({ emotion: query.emotion || undefined, tags: query.tags ?? [], text: String(event?.text ?? ''), max: 1, viewer })[0];
          if (!picked) {
            audit.record({ kind: 'sticker.miss', emotion: query.emotion || null });
            continue;   // 没挑到就不发，也不假装发了
          }
          stickers.use(picked.id);
          intent.media = [{ id: picked.mediaId, kind: 'image', caption: picked.note || '' }];
          intent.aiGenerated = picked.origin === 'generated';
        }
        if (intent.kind === 'send_media' && intent.imageQuery) {
          const query = intent.imageQuery; delete intent.imageQuery;
          const picked = stickers.search({ ...query, max: 24, viewer }).find((it) => media.refFor(it.mediaId)?.path);
          if (!picked) { audit.record({ kind: 'pictures.miss' }); continue; }
          stickers.use(picked.id);
          intent.media = [{ id: picked.mediaId, kind: 'image', caption: picked.note || picked.title || '' }];
          intent.aiGenerated = picked.origin === 'generated';
        }
      // 媒体：把内存里的编号换成**路径 + 说明**（媒体库是内核的，包不该认识 id）
        if (intent.kind === 'send_media' && Array.isArray(intent.media)) {
          intent.media = intent.media.filter((m) => {
            const saved = stickers.get(m?.id) || stickers.list().find((it) => it.mediaId === m?.id);
            return !saved || saved.visibility === 'public' || (viewer.isOwner === true && viewer.kind === 'private');
          });
          if (!intent.media.length) { audit.record({ kind: 'pictures.private-blocked' }); continue; }
          const known = intent.media.map((m) => stickers.get(m?.id) || stickers.list().find((it) => it.mediaId === m?.id));
          if (known.every(Boolean)) intent.aiGenerated = known.some((it) => it.origin === 'generated');
          intent.media = intent.media.map((m) => {
            const ref = media.refFor(m?.id);
            return ref ? { ...m, kind: m.kind ?? ref.kind, path: ref.path, caption: m.caption || ref.caption } : m;
          });
          if (!intent.media.some((m) => m.path)) {
            audit.record({ kind: 'media.unresolved', ids: intent.media.map((m) => m?.id ?? null) });
          }
        }
        // AI 标识：只要是"她产出的内容"，就带事实字段（包负责怎么呈现）
        if (aiCfg.enabled && (intent.kind === 'say' || intent.kind === 'send_media')) {
          if (intent.aiGenerated === undefined) intent.aiGenerated = true;
          if (intent.aiGenerated) intent.label = aiCfg.label;
        }
        if (signal?.aborted) return { ...base, wake: false, reason: 'senses.conversation.cancelled', intents: [], errors: [cancelledConversation().error] };
        intents.push(intent);
      }
      for (const text of saidTexts) conversation.append({ channel, role: 'her', text, at: event?.from?.at });
      audit.record({ kind: 'expression', count: out.intents.length, first: out.intents[0]?.kind ?? null });
    }

    // ⑤ 目的机制：她"被叫到"时不抢话，只在没被直接叫到时考虑
    const gate = purpose.canFire({ budgetOk: budget.canSpend('total', 0).ok });
    if (!replyOnly && gate.ok && (base.priority ?? 0) < 60) {
      // 素材来自**同一套可见性过滤**后的记忆，不是另一条旁路
      const materials = collectMaterials(memory.visible(viewer), {
        now,
        seen: purpose.state.history.map((h) => h.text),
      });
      // 历史目标也要重新核对当前会话的可见素材，不能把其它会话的旧目标带出来。
      const visibleTexts = new Set(materials.map(item => String(item.text ?? item.topic ?? '').slice(0, 120)));
      const goal = purpose.select(materials, candidate => visibleTexts.has(candidate.text));
      if (goal) {
        const fired = purpose.fire({ goal, text: goal.text });
        if (fired) {
          intents.push({ ...fired.intent, id: `purpose-${goal.id}-${now()}` });
          lastPurposeGoalId = goal.id;   // 记下来，等主人回应来闭环
          audit.record({ kind: 'purpose.fired', goalId: goal.id, need: goal.need });
        }
      }
    } else if (!gate.ok) {
      audit.record({ kind: 'purpose.skipped', reason: gate.reason });
    }

    return { ...base, intents };
  }

  /* ── 心跳 ──────────────────────────────────────────────────────── */
  function tick() {
    const out = { decayed: false, forgotten: 0, capacity: 'ok' };
    if (memory.needsDecay()) {
      const r = memory.decay();
      out.decayed = r.changed;
      out.forgotten = r.forgotten.length;
      // 从衰减卡里出去 ≠ 消失：全量卡里一直都在（入库时就写了）
      if (r.forgotten.length) audit.record({ kind: 'memory.faded', count: r.forgotten.length });
    }
    // 容量告警：只在档位变化时记一次（80 / 90 / 满），免得每 60 秒刷一条
    const level = memory.stats().capacity;
    out.capacity = level;
    if (level !== lastCapacity) {
      if (level !== 'ok') audit.record({ kind: 'memory.capacity', level });
      lastCapacity = level;
    }
    const elapsed = now() - purpose.state.lastDriveAt;
    if (elapsed > 0) purpose.tickDrives({ hours: elapsed / 3600000 });
    return out;
  }

  /* ── 落盘 / 读盘 ───────────────────────────────────────────────── */
  // 读坏或版本不符时进入"写保护"：新内容写到 recovered 文件，绝不动原文件。
  // 这是旧代码用事故换来的规矩（只读降级必须可见，不许假装正常）。
  let writeGuard = null;   // null | 'corrupt' | 'version'

  function save({ backupLabel, incremental = false } = {}) {
    if (!store) return null;
    // 跨进程单写者：拿不到锁就不写（宁可这次不存，也不让两个进程互相覆盖）
    const lock = store.acquireLock();
    if (!lock.ok) {
      audit.record({ kind: 'kernel.save-blocked', code: 'store.locked', holder: lock.pid ?? null, hint: lock.error });
      return { ok: false, code: 'store.locked', error: lock.error, hint: '另一个进程正在写状态：这次不保存，等它退出再存' };
    }
    try {
      try { admission.assertIdle(); } catch { return { ok: false, error: { code: 'memory.admission.pending', message: '有记忆收录等待核对或恢复', hint: '回到感官任务继续保存；保留内核状态与保存凭据', retryable: true } }; }
      return persistState({ backupLabel, incremental });
    } finally { store.releaseLock(); }
  }
  function persistState({ backupLabel, incremental = false } = {}) {
      const payload = {
        version: STATE_VERSION,
        savedAt: now(),
        mode: memory.mode,
        records: memory.snapshot(),
        memoryReceipts,
        mediaCatalog: media.snapshot(),
        memoryDecay: memory.decayState(),
        // 向量线已搬到 vectors.db（见 memory/vector/sqlite-store.js）。
        // 只有 SQLite 不可用时才退回把向量塞进 JSON —— 那会随记忆增长撑爆堆。
        vector: vectorDb ? undefined : (memory.vector ? memory.vector() : []),
        vectorConfig: memory.vectorConfig(),
        purpose: purpose.state,
        budget: { limits: budget.limits(), spent: budget.snapshot() },
        ledger: ledger.snapshot(),
        settings: settingsValues,
        // 这些以前没存：重启就空（顾问审阅抓到的"看起来做了"）
        conversation: conversation.snapshot(),
        conversationArchive: conversation.archive(),
        closure: closure.snapshot(),
        lexicon: lexicon.snapshot(),
        stickers: stickers.snapshot(),
        people: people.snapshot(),
        voices: voices.snapshot(),
      };
      const name = writeGuard ? 'kernel-state.recovered' : 'kernel-state';
      if (writeGuard) audit.record({ kind: 'kernel.save-detoured', reason: writeGuard, name });
      const result = store.writeJson(name, payload, { backupLabel, incremental });
      if (!writeGuard && result && result.ok !== false) {
        admission.observe(payload);
        // 主状态写成功后，再把向量落到 SQLite；顺序保证不会出现"向量新、状态旧"。
        if (vectorDb && memory.vector) {
          try {
            const rows = memory.vector();
            const from = Number.isInteger(vectorDbPendingFrom) ? vectorDbPendingFrom : 0;
            // 防护：绝不因为"我内存里没有"就删掉库里已有的条目。
            // 以前这里直接把 from 当删除边界，外部导入（稀疏索引）会被整批抹掉。
            const inDb = vectorDb.count();
            const willDelete = inDb - Math.min(from, rows.length);
            if (inDb > rows.length && willDelete > Math.max(64, Math.floor(inDb * 0.05))) {
              audit.record({ kind: 'vector.db.save-skipped', inDb, rows: rows.length, wouldDelete: willDelete });
            } else {
              const savedVectors = from === 0
                ? vectorDb.replaceAll(rows)
                : vectorDb.upsertFrom(rows, Math.max(0, Math.min(from, rows.length)));
              if (savedVectors?.ok) vectorDbPendingFrom = rows.length;
              else audit.record({ kind: 'vector.db.save-failed', rows: rows.length });
            }
          } catch (error) {
            audit.record({ kind: 'vector.db.save-failed', message: String(error?.message ?? error) });
          }
        }
      }
      return result;
  }

  function load() {
    if (!store) return null;
    const r = store.readJsonChecked('kernel-state');

    if (r.reason === 'corrupt') {
      writeGuard = 'corrupt';
      audit.record({
        kind: 'kernel.load-failed',
        code: 'store.corrupt',
        hint: '状态文件损坏：已进入只读降级，新数据会写到 kernel-state.recovered.json，原文件保留',
      });
      return null;
    }
    if (!r.ok) return null;   // 文件不存在：正常首次启动

    if (r.value?.version !== STATE_VERSION) {
      writeGuard = 'version';
      audit.record({
        kind: 'kernel.load-failed',
        code: 'store.version-mismatch',
        found: r.value?.version ?? null,
        expected: STATE_VERSION,
        hint: '版本不符：不覆盖旧文件，新数据写到 kernel-state.recovered.json',
      });
      return null;
    }

    if (!validMemoryReceipts(r.value.memoryReceipts ?? [])) {
      writeGuard = 'corrupt'; audit.record({ kind: 'kernel.load-failed', code: 'memory.receipts.invalid', hint: '保存凭据损坏，保留原状态与备份' }); return null;
    }
    if (Object.hasOwn(r.value, 'mediaCatalog')) {
      try { media.restore(r.value.mediaCatalog); }
      catch {
        writeGuard = 'corrupt';
        audit.record({ kind: 'kernel.load-failed', code: 'media.catalog.invalid', hint: '媒体目录损坏：保留原状态，后续保存转到 kernel-state.recovered.json，请从备份恢复' });
        return null;
      }
    }
    if (Array.isArray(r.value.records)) memory.restore(r.value.records, r.value.memoryDecay);
    // 向量线：优先从 vectors.db 读（含已从衰减卡消失的旧记录）。
    // 旧版本把向量塞在 r.value.vector 里，首次启动时一次性迁移过来。
    if (vectorDb) {
      const fromDb = vectorDb.loadAll();
      if (fromDb.length) {
        memory.restoreVector(fromDb);
        vectorDbPendingFrom = fromDb.length;
      } else if (vectorDb.needsMigration(r.value.vector)) {
        memory.restoreVector(r.value.vector);
        const imported = vectorDb.replaceAll(r.value.vector);
        if (imported?.ok) {
          vectorDb.markMigrated(`from-json:${r.value.vector.length}`);
          vectorDbPendingFrom = r.value.vector.length;
          audit.record({ kind: 'vector.db.migrated', rows: r.value.vector.length });
        }
      }
    } else if (Array.isArray(r.value.vector) && r.value.vector.length) {
      // SQLite 不可用：维持旧行为
      memory.restoreVector(r.value.vector);
    }
    if (r.value.purpose) purpose.restore(r.value.purpose);
    if (r.value.budget?.spent) budget.restore(r.value.budget.spent);
    if (r.value.ledger) {
      ledger.restore(r.value.ledger);
      // 重开后继续当前会话的编号，否则新调用会被账本当作旧回放去重。
      // 直接使用已保存的事实，不增加状态字段；同实例重载也不倒退编号。
      const session = String(opts.sessionId ?? 'kernel');
      for (const row of ledger.snapshot().samples) {
        if (!Number.isSafeInteger(row.turn) || row.turn < 0) continue;
        if (row.sessionId === session) usageTurn = Math.max(usageTurn, row.turn);
        else if (row.sessionId === `${session}:summary`) summaryTurn = Math.max(summaryTurn, row.turn);
      }
    }
    if (r.value.mode) memory.setMode(r.value.mode);
    if (r.value.conversation) conversation.restore(r.value.conversation);
    if (r.value.conversationArchive) conversation.restoreArchive(r.value.conversationArchive);
    if (r.value.closure) closure.restore(r.value.closure);
    if (r.value.lexicon) lexicon.restore(r.value.lexicon);
    if (Array.isArray(r.value.stickers)) stickers.restore(r.value.stickers);
    if (r.value.people) people.restore(r.value.people);
    if (Array.isArray(r.value.voices)) voices.restore(r.value.voices);
    if (r.value.settings && typeof r.value.settings === 'object') {
      for (const [k, v] of Object.entries(r.value.settings)) settingsValues[k] = v;
      // 设置恢复了 → 内核阈值也要跟着恢复（否则重启后阈值退回默认）
      applyKernelSettings();
    }
    if (r.value.vectorConfig) memory.configureVector(r.value.vectorConfig);
    if (r.value.mode) memory.setMode(r.value.mode);
    memoryReceipts = structuredClone(r.value.memoryReceipts ?? []);
    admission.observe(r.value);
    audit.record({ kind: 'kernel.loaded', records: Array.isArray(r.value.records) ? r.value.records.length : 0 });
    return r.value;
  }

  return {
    memory, purpose, audit, budget, ledger, identity, media, expression,
    subscribeMemory(viewer, receive, onError) {
      const readsOwnMemory = isOwnerMemoryViewer(viewer);
      if (!viewer?.channelId || (!readsOwnMemory && !['private', 'group'].includes(viewer.kind)) ||
          typeof receive !== 'function' || typeof onError !== 'function') throw Error('invalid scoped memory subscription');
      const entry = {viewer: readsOwnMemory ? ownerMemoryViewer() : {...structuredClone(viewer), isAdmin: false}, receive, onError};
      memoryListeners.add(entry);
      return () => memoryListeners.delete(entry);
    },
    get card() { return memory.snapshot(); },
    conversation, turnGuard, closure, lexicon, stickers, people, voices,
    get degraded() { return writeGuard; },

    /* 语音：内核决定"这次用不用"，平台包负责真的送出去 */
    voice: {
      get config() { return { ...voiceCfg }; },
      configure(patch = {}) { Object.assign(voiceCfg, patch); return { ...voiceCfg }; },
      /** 单独问一句：这次能不能用语音（不产生副作用） */
      decide({ wantVoice = false, chars = 0 } = {}) {
        if (!wantVoice) return { useVoice: false, reason: 'not-requested' };
        return voiceGate({ text: 'x'.repeat(Math.max(0, chars)) });
      },
      usage() { return voiceUsage.filter((t) => now() - t < 3600000).length; },
    },

    /* 设置：只吃声明，不认平台名；可导出带走 */
    settings: {
      model() { return buildSettingsModel(packDeclarations, settingsValues); },
      export() { return exportSettings(this.model()); },
      import(json) {
        const r = importSettings(json, packDeclarations);
        if (r.ok) {
          // 深合并：只覆盖导入成功的键，**不许把用户已有设定抹掉**
          for (const [id, kv] of Object.entries(r.applied)) {
            settingsValues[id] = { ...(settingsValues[id] ?? {}), ...kv };
          }
        }
        return r;
      },
      values() { return { ...settingsValues }; },
      set(adapterId, key, value) {
        settingsValues[adapterId] = { ...(settingsValues[adapterId] ?? {}), [key]: value };
        // 改的是内核自己的阈值 → 立刻生效（不用重启）
        if (adapterId === KERNEL_SETTINGS_ID) applyKernelSettings();
        return settingsValues[adapterId];
      },
    },

    reflex: {
      status() { return { config: structuredClone(reflexConfig), error: reflexError, purpose: purpose.summary() }; },
      checkpoint() { return { config: structuredClone(reflexConfig), present: Object.hasOwn(settingsValues[KERNEL_SETTINGS_ID] ?? {}, 'reflex'),
        stored: structuredClone(settingsValues[KERNEL_SETTINGS_ID]?.reflex), error: reflexError }; },
      configure(config) {
        if (activeResponses) return reflexFailure('busy', '正在处理对话，设置尚未修改', '等待当前对话完成后再保存');
        const checked = validateReflexConfig(config); if (!checked.ok) return checked;
        applyReflexConfig(checked.config);
        settingsValues[KERNEL_SETTINGS_ID] = { ...(settingsValues[KERNEL_SETTINGS_ID] ?? {}), reflex: structuredClone(reflexConfig) };
        return { ok: true };
      },
      rollback(saved) {
        applyReflexConfig(saved.config); reflexError = saved.error;
        if (saved.present) settingsValues[KERNEL_SETTINGS_ID].reflex = structuredClone(saved.stored);
        else if (settingsValues[KERNEL_SETTINGS_ID]) delete settingsValues[KERNEL_SETTINGS_ID].reflex;
      },
    },

    handle, respond, tick, save, load, flushVectors,
    rememberOnce(request) { return writeGuard ? { ok: false, error: { code: 'memory.admission.degraded', message: '内核处于写保护状态', hint: '先恢复可用状态再继续保存', retryable: true } } : admission.remember(request); },
    setMemoryMode(mode) {
      const chosen = memory.setMode(mode);
      settingsValues[KERNEL_SETTINGS_ID] = { ...(settingsValues[KERNEL_SETTINGS_ID] ?? {}), 'memory.mode': memory.mode };
      return chosen;
    },
    configureVector(patch) {
      const config = memory.configureVector(patch);
      const values = settingsValues[KERNEL_SETTINGS_ID] ??= {};
      for (const [key, value] of Object.entries(config)) values[`memory.vector.${key}`] = value;
      return config;
    },

    conversationStats() { return conversation.stats({includeWindows:true}); },
    snapshot() {
      return {
        mode: memory.mode,
        records: memory.snapshot().length,
        media: media.size(),
        purpose: purpose.summary(),
        budget: budget.snapshot(),
        ledger: ledger.summary(),
        audit: audit.size(),
      };
    },
  };
}
