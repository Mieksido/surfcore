import { legacyWriterExited } from './tools/legacy-writer-owner.mjs';
/**
 * SurfCore 新宿主入口
 * ============================================================================
 * 旧 src/bridge.js 不进入新包。
 * 这里只做：DSH host 生命周期 + packs 管理 API；真正的内核/大适配器接线后续补。
 *
 * 四层边界：
 *   kernel/  ←  runtime/  ←  packs/
 * 本文件是宿主壳，不是第五层。
 */
import {describeBrainSessions} from './tools/brain-session-view.mjs';
import fs from 'node:fs';
import {paperPrefix,servePaperArt} from './tools/butler-paper-assets.mjs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createPowerOrbit, validOrbit } from './tools/kernel-power-orbit.mjs';
import { mediaServices, powerReport } from './tools/kernel-power-report.mjs';
import { bindingIssue } from './kernel/nexus/integration/binding-issue.mjs';
import { createAbilityCatalog } from './kernel/abilities/catalog.js';
import { createAbilityAuthorization } from './kernel/abilities/authorization.js';
import { readNexusInventory } from './kernel/nexus/integration/inventory.mjs';
import { createSenseReader } from './kernel/nexus/ring/recognition.js';
import {dshTurnReceipt} from './tools/practice-coding-receipt.mjs';
import {modelPathWindow} from './tools/sense-zip-window.mjs';
import {createWindowReceipt} from './tools/desktop-window-receipt.mjs';
import {openPersonaCards} from './kernel/nexus/integration/persona-cards.mjs';
import {personaCardWindow} from './tools/nexus-persona-card-window.mjs';
import {ownerSetupWindow} from './tools/nexus-owner-window.mjs';
import {openDesktopNexusBinding,createDesktopWorldviewEmbedding} from './tools/nexus-desktop-binding.mjs';
import {createPracticeCoding} from './tools/practice-coding.mjs';
import {bindPracticeWriter} from './tools/practice-write-source.mjs';
import {codingEngines,inspectDshSession,pickPracticeFolder} from './tools/practice-coding-host.mjs';
import { mountNexusHost } from './kernel/nexus/integration/surfcore-mount.mjs';
import { RUNTIME_VERSION } from './runtime/index.js';
import {createCoreUpdateService} from './tools/core-update-service.mjs';
import {admitInstalledHost} from './tools/core-update-ownership.mjs';
import { parseReleaseVersion } from './tools/core-updates.mjs';
import {kernelPackages} from './tools/kernel-pack.mjs';
import { createKernel, STATE_VERSION } from './kernel/index.js';
import { createKernelRuntime } from './kernel/runtime.js';
import { createMemoryModels } from './kernel/memory/vector/models.js';
import { createSavedModelIndexes } from './kernel/memory/vector/catalog-index.js';
import { createMemoryControl } from './kernel/memory/control.js';
import { createMemoryApiRouter } from './tools/memory-api-router.mjs';
import { createVoiceControl } from './kernel/voice/control.js';
import { createVoiceModels } from './kernel/voice/models.js';
import { openVoiceSourceFolder } from './tools/voice-source-folder.mjs';
import { createVoiceApiRouter } from './tools/voice-api-router.mjs';
import { createLexiconControl } from './kernel/lexicon/control.js';
import { createPicturesControl } from './kernel/sticker/control.js';
import { createReflexControl } from './kernel/settings/reflex-control.js';
import { createBrainControl } from './kernel/brain/control.js';
import { createImageGenerationControl } from './kernel/image-generation/control.js';
import { createSensesControl } from './kernel/senses/control.js';
import { createSensesDialogue } from './kernel/senses/dialogue.js';
import { createStore } from './kernel/store/persist.js';
import { createHostPersonaReader } from './tools/host-persona-binding.mjs';
import { createDshModelPort } from './tools/dsh-model-port.mjs';
import { createButlerDetailNavigation, startButlerDesktop } from './tools/butler-desktop.mjs';
import { createGateControl } from './kernel/gates/control.js';
import { traceHostDisposal } from './tools/host-exit-trace.mjs';
import { createExtensionInstaller } from './tools/extension-install.mjs';
import { createExtensionManagement } from './tools/extension-management.mjs';
import {openFlowLibrary, flowLabels} from './kernel/information-flows/library.js';
import { createExtensionAssemblyResolver } from './tools/extension-assembly.mjs';
import { createReflexModManagement } from './tools/reflex-mod-management.mjs';
import { createPetLauncher } from './kernel/pet-launcher.js';

export const name = 'surfcore';
export const inject = ['webServer'];
/* 人格卡读取器：mountSurfCore 里接上真实实现，startMemory 里消费。
   必须放模块级——两者不在同一个函数作用域内。 */
let readPersonaForKernel = () => ({});

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const localAppData = process.platform === 'win32'
  ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  : process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const userData = path.join(localAppData, 'SurfCore', 'user-data');
const PACKS_DIR = process.env.SURFCORE_PACKS_DIR ? path.resolve(process.env.SURFCORE_PACKS_DIR) : path.join(userData, 'packs');
const KERNEL_STATE_DIR = process.env.SURFCORE_STATE_DIR ? path.resolve(process.env.SURFCORE_STATE_DIR) : path.join(userData, 'state', 'persona-core');
const informationFlows = openFlowLibrary(path.join(KERNEL_STATE_DIR, 'information-flows'));
const KERNEL_CONFIG_FILE = path.join(KERNEL_STATE_DIR, 'kernel-start.json');

// ── 桌宠启动器路径 ──────────────────────────────────────────────────────────
// 优先级：环境变量 > state/pet-config.json > （空，接口里明确报"未配置"）
const PET_CONFIG_FILE = path.join(KERNEL_STATE_DIR, 'pet-config.json');
function readPetConfig() {
  let fromFile = {};
  try { fromFile = JSON.parse(fs.readFileSync(PET_CONFIG_FILE, 'utf8')) ?? {}; }
  catch { fromFile = {}; }
  const pick = (key) => process.env[key] || (typeof fromFile?.[key] === 'string' ? fromFile[key] : '');
  return {
    appDir: pick('SURFCORE_PET_APP'),
    bridgeScript: pick('SURFCORE_PET_BRIDGE'),
    electronExe: pick('SURFCORE_PET_ELECTRON'),
  };
}

const DEFAULT_KERNEL_CONFIG = Object.freeze({
  memory: { enabled: true, mode: 'vector' },
  voice: { enabled: true, mode: 'local' },
});

const installedKernels=kernelPackages(KERNEL_STATE_DIR);
let kernel = null;
let kernelStartedAt = 0;
let lastKernelConfig = null;
let voiceApi = null;
let memoryControl = null;
let kernelRuntime = null;
let lifecycle = Promise.resolve();
let pendingStart = null;
let lifecycleEntryGeneration = null;
let lifecycleGeneration = 0;
let lifecycleController = new AbortController();
let generationReady = true;
const mutationChecks = new WeakMap();
let activeVoiceModels = null;
let currentVoiceEngine = null;
let awaitingManualVoice = false;
let voiceControl = null;
let brainControl = null;
let imageGenerationControl = null;
let sensesControl = null;
let sensesDialogue = null;

function getSensesDialogue() {
  return sensesDialogue ??= createSensesDialogue({ dir: path.join(KERNEL_STATE_DIR, 'senses'), getKernel: getStartedMemoryKernel,
    getResults: request => getSensesControl().conversation(request) });
}

// 原件和图储由记忆保管；对象还在内存里不代表记忆已经启用或可接单。
function getStartedMemoryKernel() {
  return kernelRuntime?.started && lastKernelConfig?.memory?.enabled
    && lastKernelConfig.state !== 'stopping' && ['running','failed'].includes(lastKernelConfig.memory.state) ? kernel : null;
}

function getSensesControl() {
  return sensesControl ??= createSensesControl({ dir: path.join(KERNEL_STATE_DIR, 'senses'),
    getKernel: getStartedMemoryKernel });
}

function getImageGenerationControl() {
  return imageGenerationControl ??= createImageGenerationControl({ dir: path.join(KERNEL_STATE_DIR, 'image-generation'),
    getKernel: getStartedMemoryKernel });
}

function getBrainControl() {
  return brainControl ??= createBrainControl({ dir: path.join(KERNEL_STATE_DIR, 'brain') });
}

function getMemoryControl() {
  if (!memoryControl) memoryControl = createMemoryControl({
    getKernel: () => lastKernelConfig?.memory?.enabled !== false ? kernel : null,
    savedIndexes: createSavedModelIndexes(KERNEL_STATE_DIR, STATE_VERSION),
    residentKernel: () => kernel,
    transitioning: () => ['starting', 'stopping'].includes(lastKernelConfig?.state),
    readSavedModelSpace: () => {
      const saved = createStore({ dir: KERNEL_STATE_DIR }).readJsonChecked('kernel-state');
      if (saved.reason === 'missing') return 'default';
      return saved.ok && saved.value?.version === STATE_VERSION ? saved.value.vectorConfig?.modelSpace ?? 'default' : null;
    },
    models: createMemoryModels({ dir: path.join(KERNEL_STATE_DIR, 'memory-models') }),
  });
  return memoryControl;
}

function advanceKernelGeneration() {
  lifecycleGeneration++;
  generationReady = false;
  // Keep the old controller until cancellation succeeds, so a retry can reach its waiters.
  lifecycleController.abort();
  lifecycleController = new AbortController();
  generationReady = true;
}

function serialLifecycle(action) {
  const run = async () => {
    lifecycleEntryGeneration = lifecycleGeneration;
    try { return await action(); } finally { lifecycleEntryGeneration = null; }
  };
  const next = lifecycle.then(run, run);
  lifecycle = next.catch(() => {});
  return next;
}

// 宿主只管理入口时序，各功能仍拥有自己的取消、任务与保存策略。
function checkMutation() {
  const generation = lifecycleGeneration;
  const check = () => {
    if (lifecycleEntryGeneration !== null || generation !== lifecycleGeneration || ['starting', 'stopping'].includes(lastKernelConfig?.state)) {
      throw Object.assign(Error('内核正在启停或已切换，本次操作未执行'), {
        code: 'kernel.lifecycle.busy', hint: '等待内核启停完成，刷新确认当前状态后再操作', retryable: true,
      });
    }
  };
  check(); return check;
}

async function readMutationBody(req, limit) {
  const check = mutationChecks.get(req);
  check?.();
  const body = await readJsonBody(req, limit);
  check?.(); // 正文跨过停机/重开才读完，也不能改到新一轮内核。
  return body;
}

function lifecycleFailure(res, error) {
  if (error?.code !== 'kernel.lifecycle.busy') return false;
  json(res, 409, { ok: false, error: { code: error.code, message: error.message, hint: error.hint, retryable: true } });
  return true;
}

function getVoiceModels() {
  return activeVoiceModels ??= createVoiceModels({
    configFile: path.join(KERNEL_STATE_DIR, 'voice-models.json'),
    providersFile: path.join(KERNEL_STATE_DIR, 'voice-providers.json'),
  });
}

function getVoiceApi() {
  if (!voiceApi) {
    voiceApi = createVoiceApiRouter({
      readBody: req => readMutationBody(req, 1024 * 1024),
      beforeMutation: req => mutationChecks.get(req)?.(),
      models: getVoiceModels(),
      async onModelReady(modelId, req) {
        if (!awaitingManualVoice || !kernelRuntime?.started || !kernel) return;
        const check = mutationChecks.get(req);
        check();
        const result = await getVoiceControl().attachReady(modelId, check);
        if (!result) return;
        check();
        currentVoiceEngine = result.engine;
        kernel.voice.configure({ enabled: true });
        const previous = lastKernelConfig;
        lastKernelConfig = { ...previous,
          state: previous.memory.state === 'running' ? 'running' : previous.state,
          voice: { ...previous.voice, mode: result.mode, state: 'running', error: null },
        };
        awaitingManualVoice = false;
      },
    });
  }
  return voiceApi;
}

function getVoiceControl() {
  return voiceControl ??= createVoiceControl({ models: getVoiceModels(),
    fallback: Object.fromEntries(['local', 'cloud'].map((mode) => [mode, {
      endpoint: String(process.env[`SURFCORE_TTS_ENDPOINT_${mode.toUpperCase()}`] || process.env.SURFCORE_TTS_ENDPOINT || '').trim(),
      path: String(process.env.SURFCORE_TTS_PATH || '/tts'), apiKey: String(process.env.SURFCORE_TTS_KEY || ''),
    }])),
  });
}

function normalizeKernelConfig(raw = {}, selectedVoice = null) {
  return {
    memory: {
      enabled: true,
      mode: 'vector',
    },
    voice: {
      enabled: true,
      mode: selectedVoice?.kind ?? (raw?.voice?.mode === 'cloud' ? 'cloud' : 'local'),
    },
  };
}

function readKernelConfig(selectedVoice = null) {
  try {
    const raw = JSON.parse(fs.readFileSync(KERNEL_CONFIG_FILE, 'utf8'));
    return normalizeKernelConfig(raw, selectedVoice);
  } catch (error) {
    if (error.code !== 'ENOENT') throw Object.assign(new Error('内核启动配置损坏；请检查备份'), { code: 'kernel.config.corrupt' });
    return normalizeKernelConfig(DEFAULT_KERNEL_CONFIG, selectedVoice);
  }
}

function writeKernelConfig(raw, selectedVoice = null) {
  const cfg = normalizeKernelConfig(raw, selectedVoice);
  fs.mkdirSync(KERNEL_STATE_DIR, { recursive: true });
  const tmp = `${KERNEL_CONFIG_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  if (fs.existsSync(KERNEL_CONFIG_FILE)) fs.copyFileSync(KERNEL_CONFIG_FILE, `${KERNEL_CONFIG_FILE}.bak`);
  fs.renameSync(tmp, KERNEL_CONFIG_FILE);
  return cfg;
}


let activeNexusStatus = () => false;
let nexusIssueCode = () => null, powerOrbit, powerStage = null, mediaErrors = {}, startingMedia = null;
function reportPower(raw) {
  const media = raw.state === 'stopped' || !kernel ? ['vision','hearing','image'].map((id,i)=>({id,name:['视觉','听觉','生图'][i],state:'stopped'}))
    : mediaServices(getSensesControl(),getImageGenerationControl()).snapshot();
  const pictureKernel = getStartedMemoryKernel();
  const pictures = {id:'pictures',name:'图储',state:pictureKernel?.stickers && pictureKernel?.media && !pictureKernel.degraded ? 'ready' : 'blocked',
    detail:'可收藏图片、管理原件',error:pictureKernel?.degraded ? {code:'pictures.readonly',message:'图储处于写保护',hint:'核对记忆存储后重试'} : null};
  return powerReport(raw,{media,pictures,orbit:powerOrbit?.snapshot() ?? {modules:[],error:null},stage:powerStage,mediaErrors,startingMedia,
    nexusError:raw.nexus?.state==='running'?null:bindingIssue(raw.memory?.state==='failed'?'nexus.kernel.memory-unavailable':nexusIssueCode()) ?? bindingIssue('nexus.session.unbound')});
}
async function statusOf() {
  // 只读查询不占启停队列；所有await结束后才核对同一轮并取同步快照。
  for (let attempt = 0; attempt < 2; attempt++) {
    const generation = lifecycleGeneration, instance = kernel, runtime = kernelRuntime;
    const config = lastKernelConfig, brainSource = getBrainControl(), voiceSource = voiceControl;
    const [brain, voice] = await Promise.all([
      brainSource.status(),
      config?.voice?.state === 'running' && voiceSource ? voiceSource.status() : null,
    ]);
    if (generation !== lifecycleGeneration || config !== lastKernelConfig || instance !== kernel
      || runtime !== kernelRuntime || brainSource !== brainControl || voiceSource !== voiceControl) continue;
    if (!instance) return reportPower({
      ok: true, state: config?.state || 'stopped', startedAt: null, brain,
      memory: config?.memory ?? { enabled: false, mode: null, state: 'stopped' },
      voice: config?.voice ?? { enabled: false, mode: null, state: 'stopped' },
    });
    const snap = instance.snapshot(), vector = instance.memory?.vectorStatus?.() ?? null, running = runtime?.status() ?? null;
    return reportPower({
      ok: true,
      state: (voice && voice.state !== 'running' || brain?.state !== 'ready' || !activeNexusStatus()) && config?.state === 'running' ? 'partial' : config?.state || 'running',
      runtime: running, brain, nexus:{state:activeNexusStatus() ? 'running' : '等待主人授权或模型连接'}, startedAt: kernelStartedAt || null,
      memory: {
        enabled: config?.memory?.enabled !== false, mode: instance.memory?.mode ?? null,
        state: config?.memory?.state || 'running',
        error: config?.memory?.error ?? (instance.degraded ? { code: 'memory.store.degraded', message: '记忆状态处于写保护', hint: '检查状态文件及备份后重新启动', retryable: false } : running?.lastError ?? null),
        records: Number(snap?.records) || 0,
        vector: vector ? { records: vector.records, indexed: vector.indexed, pending: vector.pending, failed: vector.failed, modelSpace: vector.modelSpace } : null,
      },
      voice: {
        enabled: config?.voice?.enabled === true, mode: config?.voice?.mode || null,
        state: config?.voice?.state || 'stopped', error: config?.voice?.error || null, ...(voice || {}),
      },
    });
  }
  return { ok: false, state: 'unknown', error: { code: 'kernel.status.changed', message: '内核正在切换状态，本次查询未能取得一致结果',
    hint: '等待当前启停结束后刷新状态；不要重复点击启动或停止', retryable: true, unknown: true } };
}

function startKernel(input, nexusUi, orbit, selectedModels) {
  // Identical adjacent start requests share the same attempt, including a partial result.
  // Omitted mode inherits the saved setting at execution time and is a distinct intent.
  const mode = input?.voice?.mode === undefined ? null : normalizeKernelConfig(input).voice.mode;
  const scope = JSON.stringify([orbit === undefined ? 'legacy' : orbit, selectedModels]);
  if (pendingStart && pendingStart.scope === scope && pendingStart.mode === mode && pendingStart.nexusUi === nexusUi) return pendingStart.promise;
  const request = {mode, nexusUi, scope};
  request.promise = serialLifecycle(async () => {
    powerOrbit?.begin(orbit);
    powerStage = 'core'; mediaErrors = {}; startingMedia = new Set();
    const onStart = () => {
      lifecycleEntryGeneration = lifecycleGeneration;
      return orbit === undefined ? undefined : powerOrbit?.start();
    };
    const onMemorySettled = async () => {
      const syncPersona = async () => {
        if (kernelRuntime?.started && lastKernelConfig?.memory?.state === 'running' && !activeNexusStatus()) {
          await nexusUi?.syncMemoryMode?.();
        }
      };
      const services = mediaServices(getSensesControl(),getImageGenerationControl());
      await Promise.allSettled([syncPersona(), selectedModels && services.startSelected(mediaErrors,
        (id, active) => active ? startingMedia.add(id) : startingMedia.delete(id))]);
    };
    try {
      const core = await doStartKernel(input,nexusUi,onStart,onMemorySettled);
      if (!core.ok) { powerStage = null; return { ...await statusOf(), ok:false, error:core.error }; }
    } finally { powerStage = null; }
    return statusOf();
  }).finally(() => {
    if (pendingStart === request) pendingStart = null;
  });
  pendingStart = request;
  return request.promise;
}

async function doStartKernel(input, nexusUi, onStart, onMemorySettled) {
  const saved = readKernelConfig();
  // A cached start dialog can carry the mode from before the voice-page selection.
  const selectedVoice = getVoiceModels().selected();
  const cfg = normalizeKernelConfig({
    memory: { ...saved.memory, ...(input?.memory ?? {}) },
    voice: { ...saved.voice, ...(input?.voice ?? {}) },
  }, selectedVoice);
  if (kernel && lastKernelConfig?.state === 'running' && kernelRuntime?.started
    && (!cfg.memory.enabled || input?.memory?.mode === undefined || kernel.memory.mode === cfg.memory.mode)
    && JSON.stringify(cfg) === JSON.stringify(normalizeKernelConfig(lastKernelConfig))) {
    const observed = await statusOf();
    // Overall status also includes the owner's Nexus grant and brain selection. Neither
    // requires replacing the running kernel or cancelling a judgment in progress.
    const vector = kernel.memory.vectorConfig();
    const selected = getMemoryControl().models.list(vector.modelSpace).models.find(model => model.modelSpace === vector.modelSpace);
    const memoryReady = !kernel.degraded && vector.enabled && selected && (selected.kind !== 'local' || selected.status === 'running');
    if (observed.ok && observed.runtime?.started && memoryReady && observed.memory.state === 'running' &&
        observed.voice.state === 'running' && observed.voice.mode === cfg.voice.mode &&
        (!selectedVoice || observed.voice.modelId === selectedVoice.modelId)) {
      await Promise.all([onStart(), onMemorySettled()]);
      return observed;
    }
  }
  awaitingManualVoice = false;
  try {
    advanceKernelGeneration();
  } catch {
    if (lastKernelConfig) lastKernelConfig = { ...lastKernelConfig, state: 'partial' };
    return { ...await statusOf(), ok: false, error: { code: 'kernel.start-judgments-failed',
      message: '旧内核的判断未能确认结束，本次启动配置尚未应用', hint: '重试启动或停止内核', retryable: true } };
  }
  writeKernelConfig(cfg);
  const { memory, voice } = cfg;
  const retryMemory = lastKernelConfig?.memory?.state === 'failed';
  const memoryChanged = lastKernelConfig && (lastKernelConfig.memory.enabled !== memory.enabled ||
    (memory.enabled && input?.memory?.mode !== undefined && kernel?.memory.mode !== memory.mode));
  lastKernelConfig = { state: 'starting',
    memory: { ...memory, state: memory.enabled ? 'starting' : 'disabled', error: null },
    voice: { ...voice, state: voice.enabled ? 'starting' : 'disabled', error: null } };
  getBrainControl().start();
  async function startVoice() {
    let result;
    try { result = await getVoiceControl().start(voice); }
    catch { result = {ok:false,error:{code:'voice.start.failed',message:'语音启动未完成',hint:'核对语音模型后重试',retryable:true}}; }
    currentVoiceEngine = result.engine ?? null;
    lastKernelConfig = {...lastKernelConfig,voice:{...voice,state:result.ok ? (voice.enabled ? 'running':'disabled'):'failed',error:result.error ?? null}};
  }
  async function startMemory() {
    let memoryError = null;
    try {
      if (memoryChanged && kernelRuntime?.started) {
        const stopped = await kernelRuntime.stop();
        if (stopped.errors?.length) throw new Error('save-failed');
      }
      const memoryModels = getMemoryControl().models;
      if (!kernel) {
        kernel = await installedKernels.create({
          stateDir: KERNEL_STATE_DIR, mode: memory.mode, voice: { enabled: false },
          // 人格卡必须进表达层：identity.personaLayers() 取的是 persona.core，
          // 不传就只有 nexus 行为环里能看到卡，她说话时看不到（2026-12-04 修）。
          persona: readPersonaForKernel(),
          voiceEngine: { speak: (args) => currentVoiceEngine ? currentVoiceEngine.speak(args) : Promise.resolve({ ok: false, error: { code: 'voice.engine-missing', message: '语音引擎未就绪', hint: '配置语音模型后重试启动', retryable: true } }) },
          embedder: { embed: (texts, options) => memoryModels.embed(texts, options) },
          model: getBrainControl().model,
          senses: { conversation: request => getSensesControl().conversation(request) },
        },createKernel);
        kernel.load();
      }
      // 兜底：内核可能在 apply() 里就被创建（那时人格卡读取器还是占位），
      // 所以每次启动内核都补写一次，保证表达层拿到的永远是当前卡。
      try {
        const card = readPersonaForKernel();
        if (card.core) kernel.identity?.setCore?.(card.core);
        if (card.name !== undefined) kernel.identity?.setName?.(card.name);
      } catch (error) {
        ctx.logger?.warn?.('surfcore: 人格卡写入表达层失败：' + (error?.message ?? error));
      }
      if (kernel.memory.mode !== 'vector') kernel.setMemoryMode('vector');
      const prepared = await getMemoryControl().start({ enabled: memory.enabled });
      if (!prepared.ok) memoryError = prepared.error;
      if (kernelRuntime?.started && !memoryError && !kernel.degraded && nexusUi?.bindRuntime && retryMemory) await kernelRuntime.stop();
      if (!kernelRuntime?.started) {
        const options = { kernel,
          system: { start: async () => [], stop: async () => {} },
          vectorEveryMs: 0, tickMs: memory.enabled ? 60000 : 0,
        };
        kernelRuntime = createKernelRuntime(memory.enabled && !memoryError && !kernel.degraded && nexusUi?.bindRuntime
          ? nexusUi.bindRuntime(options) : options);
        await kernelRuntime.start();
      }
    } catch {
      memoryError = { code: 'kernel.start-failed', message: '记忆启动未完成', hint: '检查状态目录和配置后重试；已有内存状态会保留', retryable: true };
    }
    lastKernelConfig = {...lastKernelConfig,memory:{...memory,state:memoryError || kernel?.degraded?'failed':'running',error:memoryError}};
    await onMemorySettled();
  }
  await Promise.all([onStart(), startVoice(), startMemory()]);
  awaitingManualVoice = Boolean(kernel && kernelRuntime?.started && voice.enabled && lastKernelConfig.voice.state === 'failed');
  kernel?.voice.configure({enabled:voice.enabled && lastKernelConfig.voice.state === 'running'});
  const failed = [lastKernelConfig.memory,lastKernelConfig.voice].some(item=>item.state === 'failed');
  lastKernelConfig = {...lastKernelConfig,state:failed ? 'partial':'running'};
  kernelStartedAt ||= Date.now();
  return {ok:true};
}

function stopKernel({ keepCatalog = true } = {}) {
  pendingStart = null;
  return serialLifecycle(() => doStopKernel(keepCatalog));
}

async function doStopKernel(keepCatalog) {
  awaitingManualVoice = false;
  if (lastKernelConfig) lastKernelConfig = { ...lastKernelConfig, state: 'stopping' };
  // 一部分关闭异常不能跳过后面的清理；失败实例保留，供用户检查后重试。
  const closePart = async (name, label, action) => {
    try { return await action() ?? { ok: true }; }
    catch { return { ok: false, error: { code: `kernel.stop-${name}-failed`, message: `${label}停止未完成`,
      hint: '其余部分已继续清理；检查状态和模型进程后重试停止', retryable: true } }; }
  };
  const orbitClosed = keepCatalog ? await closePart('orbit','在轨模块',()=>powerOrbit?.stop()) : {ok:true};
  const judgmentsClosed = await closePart('judgments', '待处理的能力判断', advanceKernelGeneration);
  const dialogueClosed = await closePart('dialogue', '识别结果提问', () => sensesDialogue?.close());
  const brainClosed = await closePart('brain', '大脑', () => getBrainControl().close());
  const imageClosed = await closePart('image', '生图', () => imageGenerationControl?.close());
  const sensesClosed = await closePart('senses', '感官', () => sensesControl?.close());
  const stopped = await closePart('runtime', '内核运行任务', () => kernelRuntime?.stop());
  const closed = await closePart('memory', '记忆', () => memoryControl?.close());
  const voiceClosed = await closePart('voice', '语音', () => getVoiceControl().close());
  currentVoiceEngine = null;
  kernel?.voice.configure({ enabled: false });
  if (lastKernelConfig) {
    lastKernelConfig = { ...lastKernelConfig, state: 'partial',
      memory: { ...lastKernelConfig.memory, state: closed.ok ? 'stopped' : 'failed', error: closed.ok ? null : closed.error },
      voice: { ...lastKernelConfig.voice, state: voiceClosed.ok ? 'stopped' : 'failed', error: voiceClosed.ok ? null : voiceClosed.error },
    };
  }
  const closeFailure = [orbitClosed, judgmentsClosed, dialogueClosed, brainClosed, imageClosed, sensesClosed, stopped, closed, voiceClosed].find(out => out.ok === false);
  if (closeFailure) return { ...await statusOf(), ok: false, error: closeFailure.error };
  if (kernel) {
    try {
      const saved = kernel.save();
      if (stopped.errors?.length || saved?.ok === false || kernel.degraded) throw new Error('save-failed');
    } catch { return { ...await statusOf(), ok: false, error: { code: 'kernel.stop-save-failed', message: '记忆未保存，不能丢弃当前内存状态', hint: '检查磁盘与写入锁后重试停止', retryable: true } }; }
  }
  kernel = null;
  kernelRuntime = null;
  kernelStartedAt = 0;
  lastKernelConfig = null; mediaErrors = {};
  if (keepCatalog && memoryControl) {
    const catalog = await memoryControl.openCatalog();
    if (!catalog.ok) return { ...await statusOf(), ok: false, error: catalog.error };
  }
  return statusOf();
}

/* ── 记忆只读/基础适配：把 kernel.memory 映射成 UI 契约 ──────────────
 * 这是宿主适配层，不是内核业务。
 */
function memorySettings() {
  const m = kernel?.memory;
  const vc = m?.vectorConfig?.() ?? { enabled: false, modelSpace: '', batchSize: 8, maxChars: 1200 };
  const values = {
    'memory.mode': m?.mode ?? 'vector',
    'memory.vector.enabled': vc.enabled !== false,
    'memory.vector.modelSpace': String(vc.modelSpace || ''),
    'memory.vector.batchSize': Number(vc.batchSize) || 8,
    'memory.vector.maxChars': Number(vc.maxChars) || 1200,
  };
  const field = (key, label, defaultValue, extra = {}) => ({
    key, label, defaultValue, value: values[key], isDefault: values[key] === defaultValue,
    writable: Boolean(getStartedMemoryKernel() && !kernel?.degraded), ...extra,
  });
  return {
    groupId: 'surfcore/kernel', issues: [],
    fields: [
      field('memory.mode', '记忆方式', 'vector', { type: 'choice', options: ['vector'], writable: false, group: 'basic' }),
      field('memory.vector.enabled', '启用向量存储', true, { type: 'choice', options: [true, false], group: 'basic' }),
      field('memory.vector.modelSpace', '当前向量模型索引', '', { type: 'text', maxChars: 80, group: 'advanced' }),
      field('memory.vector.batchSize', '每批编码多少条', 8, { type: 'choice', options: [8, 16, 32, 64], group: 'advanced' }),
      field('memory.vector.maxChars', '向量记忆注入上限（字）', 1200, { type: 'choice', options: [400, 600, 1200, 2000], group: 'advanced' }),
    ],
  };
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

function isLoopback(req) {
  const ip = String(req.socket?.remoteAddress ?? '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function sameOrigin(req) {
  const origin = String(req.headers?.origin ?? '');
  if (!origin) return true;
  const host = String(req.headers?.host ?? '');
  try {
    const u = new URL(origin);
    const target = new URL(`http://${host}`);
    return u.host === target.host && (u.protocol === 'http:' || u.protocol === 'https:');
  } catch { return false; }
}

function readJsonBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error('body-too-large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new Error('bad-json')); }
    });
    req.on('error', reject);
  });
}

export function apply(ctx) { return mountSurfCore(ctx); }

// Trusted host composition only. DSH options, model configuration and ZIP data cannot supply votes.
export function mountSurfCore(ctx, { kernelJudges } = {}) {
  const ws = ctx?.webServer;
  if (!ws || typeof ws.register !== 'function') {
    ctx?.logger?.warn?.('surfcore: webServer 不可用，packs API 未挂载');
    return;
  }
  const coreUpdates = createCoreUpdateService({root:ROOT,dir:path.join(KERNEL_STATE_DIR,'core-updates')});
  api('/surfcore-api/butler/update-status','GET',async(req,res)=>json(res,200,await coreUpdates.status()));
  if (!admitInstalledHost(ROOT)) {
    ctx.logger?.warn?.('SurfCore 正在更新，请在安装完成后重新打开 DSH。');
    return;
  }
  ctx.webServer.register({kind:'prefix',path:paperPrefix,handler:servePaperArt});
  // 可选宿主服务用 ctx.get 动态读取；缺失时仍允许记忆、发声正常使用。
  // 管家属内核层，实例由插件持有；普通内核停止不销毁它。
  // 仅从本机状态目录装入负责人配置。文件缺失或损坏时，一级模型票不可用。
  let butlerModelConfig;
  try {
    const file = path.join(KERNEL_STATE_DIR, 'butler-model.json');
    if (fs.statSync(file).size > 160 * 1024) throw Error('invalid model configuration');
    butlerModelConfig = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) { if (error.code !== 'ENOENT') butlerModelConfig = null; }
  const hostModels = createDshModelPort({ getService:name => typeof ctx.get === 'function' ? ctx.get(name) : ctx[name] });
  // Keep the owner's instructions and grants in their existing file. The UI owns only the model selection.
  const choiceStore = createStore({ dir:path.join(KERNEL_STATE_DIR, 'butler-selection') });
  const readChoice = choiceStore.readJsonChecked('selection');
  const validPair = pair => [pair?.provider,pair?.model].every(v => typeof v === 'string' && v.trim() === v && v.length > 0);
  const choiceFailure = (code,message,hint) => ({ok:false,error:{code,message,hint,retryable:true}});
  const followsHost = pair => pair?.provider === '' && pair.model === '';
  const followHost = {provider:'',model:''};
  let butlerChoice = readChoice.reason === 'missing' ? undefined : readChoice.ok && (validPair(readChoice.value) || followsHost(readChoice.value)) ? readChoice.value : null;
  const effectiveButler = (choice = butlerModelConfig === undefined ? followHost : undefined) => {
    if (choice === null || butlerModelConfig === null) return null;
    if (!choice) return butlerModelConfig;
    const base = butlerModelConfig ?? {schema:'surfcore.butler-model/2',fieldGrants:[],instruction:'依据本次获准提供的事实进行判断。'};
    return {...base,provider:choice.provider,model:choice.model,followsHost:followsHost(choice)};
  };
  const desktopGrant = openDesktopNexusBinding(path.join(KERNEL_STATE_DIR,'nexus-owner.json'),hostModels,
    () => ctx.logger?.warn?.('surfcore: 人格授权资料或模型路由暂不可用，请检查本机授权设置'),role => getBrainControl().readRoleSelection(role), () => personaCards.read(), informationFlows.hasGateFlow, role => getBrainControl().readSessionPrompt(role));
  const externalNexusBinding = () => typeof ctx.get === 'function' ? ctx.get('nexusBinding') : ctx.nexusBinding;
  const readNexusBinding = () => externalNexusBinding() ?? desktopGrant.binding;
  const personaCards=openPersonaCards(path.join(KERNEL_STATE_DIR,'nexus','personas'));
  readPersonaForKernel = () => {
    try {
      const card = personaCards.read();
      if (!card?.text) return {};
      // 名字从卡正文里取（"你是若叶睦。"）。取不到就留空——留空比回退成默认的
      // "她"更安全：self-card 会生成「我叫：她」，和卡里的名字直接打架。
      const matched = /^[ \t]*你是[「"'（(]?([^。，,\n「」"'…]{1,16})[」"'）)]?[。，,]/mu.exec(card.text);
      return { core: card.text, name: matched ? matched[1].trim() : '' };
    } catch (error) {
      ctx.logger?.warn?.('surfcore: 人格卡读取失败，本次按空人格启动：' + (error?.message ?? error));
      return {};
    }
  };
  // Preflight reads only the owner's card. It neither binds a session nor starts a runtime.
  function offlineCardOptions() {
    const external = externalNexusBinding();
    return external ? external.resolve?.(kernel)?.sessionOptions : desktopGrant.readPersonaCore();
  }
  function readStartBlock() {
    try {
      const options = nexusUi?.readPersonaBinding?.(kernel)?.options ?? offlineCardOptions();
      return personaCards.hasCore(options) ? null : bindingIssue('nexus.card.missing');
    } catch (error) {
      return bindingIssue(error?.code) ?? bindingIssue('nexus.binding.unavailable');
    }
  }
  function withStartBlock(status) {
    if (status.startBlock || !['stopped','partial'].includes(status.state)) return status;
    const cardIssue = readStartBlock();
    return {...status,startBlock:cardIssue,components:status.components?.map(item =>
      item.id === 'nexus' && cardIssue && status.state === 'partial' ? {...item,state:'blocked',error:cardIssue} : item)};
  }
  const desktopWindows=[];
  const ownerWindow = ownerSetupWindow({file:path.join(KERNEL_STATE_DIR,'nexus-owner.json'),
    external:externalNexusBinding, ready:desktopGrant.ready});
  let nexusUi = typeof ctx.get === 'function' ? ctx.get('nexusUi') : ctx.nexusUi;
  const personaReader = createHostPersonaReader(
    readNexusBinding,
    () => ctx.logger?.warn?.('surfcore: 管家已撤回旧人格授权，宿主退订回执异常'),
  );
  const butler = createGateControl({
    legacyOwnerExited:legacyWriterExited,
    kernelJudges,
    // The mounted persona supplies the judgments exposed by its current grant.
    getPersonaBinding: kernelJudges === undefined ? () => {
      if (!kernelRuntime?.started || !generationReady) return null;
      const active=nexusUi?.readPersonaBinding?.(kernel);
      if (active) return active;
      const fallback=personaReader.read(kernel,lifecycleController.signal);
      if (!fallback) return null;
      const options = personaCards.bind(fallback.options);
      // The imported flow uses the mounted consciousness session. Older host grants retain their fallback.
      return {...fallback, options:{...options,
        ...(options?.levelOneConsent?.existingContextOnly && {levelOneConsent:undefined}),
        ...(options?.levelTwoConsent?.existingContextOnly && {levelTwoConsent:undefined})}};
    } : undefined,
    butlerModel: { config: effectiveButler(butlerChoice), port: hostModels, readSessionPrompt:role => getBrainControl().readSessionPrompt(role) },
    registryDir: path.join(KERNEL_STATE_DIR, 'butler'), getKernelState: () => ({
    // A same-configuration start reads status without invalidating the running kernel.
    running: Boolean(kernelRuntime?.started && generationReady && (lifecycleEntryGeneration === null || lifecycleEntryGeneration === lifecycleGeneration)
      && lastKernelConfig?.state !== 'stopping'
      && (lastKernelConfig?.state !== 'starting' || lastKernelConfig.memory?.state === 'running')),
    generation: lifecycleGeneration, signal: lifecycleController.signal,
    autonomous: Boolean(kernelRuntime?.started && nexusUi?.readPersonaBinding?.(kernel)),
  }) });
  const extensions = createExtensionInstaller({
    legacyOwnerExited:legacyWriterExited,
    dir: path.join(KERNEL_STATE_DIR, 'extensions'), packsDir: PACKS_DIR, butler });
  // 模块启动核对可信装配。实际调用按该项能力的等级取得签名。
  // During orbit assembly the core generation has settled. The owner's existing
  // persona and per-call permissions still apply to initialization events.
  const moduleKernelReady = () => kernelRuntime?.started && generationReady && (lifecycleEntryGeneration === null ||
    (powerStage === 'core' && lifecycleEntryGeneration === lifecycleGeneration && lastKernelConfig?.memory?.state === 'running'));
  const abilities = createAbilityCatalog({dir:path.join(KERNEL_STATE_DIR,'abilities'),
    sessionAbility:request => nexusUi?.getSession?.()?.readAbility?.(request),
    authorize:createAbilityAuthorization(() => moduleKernelReady()
      ? nexusUi?.readPersonaBinding?.(kernel) : null)});
  const extensionManagement = createExtensionManagement({installer:extensions,butler,
    resolveAssembly:createExtensionAssemblyResolver({installer:extensions,flowLibrary:informationFlows,
      invokeKernel:abilities.invokeForModule,
      ingestRecognized:(record,flow) => moduleKernelReady() && nexusUi?.readPersonaBinding?.(kernel)?.ingestRecognized?.(record,flow),
      allowIngressReceipt:request => moduleKernelReady()
        && nexusUi?.readPersonaBinding?.(kernel)?.options?.allowIngressReceipt?.(request) === true,
      dir:path.join(KERNEL_STATE_DIR,'extensions','instances'),
      getKernel:()=>{const active=getStartedMemoryKernel();return {running:Boolean(active),kernel:active};}})});
  const codingController=()=>typeof ctx.get==='function'?ctx.get('sessionController'):ctx.sessionController;
  const practiceCoding = createPracticeCoding({dir:path.join(KERNEL_STATE_DIR,'practice'),protectedRoots:[ROOT,KERNEL_STATE_DIR],
    session:()=>nexusUi?.getSession?.(),engines:codingEngines(codingController,undefined,undefined,request=>{
      const agents=typeof ctx.get==='function'?ctx.get('agents'):ctx.agents;
      return bindPracticeWriter(agents?.get(request.sessionId),request);
    }),
    inspectDsh:(cwd,sessionId,signal)=>inspectDshSession(codingController(),cwd,sessionId,signal),
    followReceipt:(sessionId,id,signal)=>dshTurnReceipt(codingController(),sessionId,id,signal)});
  const mountedNexus = nexusUi ? null : mountNexusHost(path.join(KERNEL_STATE_DIR, 'nexus'),
    readNexusBinding,
    {bindPersona:personaCards.bind,bindKernelCapability(target,ownerCurrent) {
      const enabled=()=>ownerCurrent() && abilities.snapshot().data?.abilities.some(row=>row.id===target.id && row.enabled);
      if (!enabled()) return null;
      return {async deliver(step,{isAuthorized,signal,observe}={}) {
        const current=()=>!signal?.aborted && isAuthorized?.()===true && enabled();
        if(!current() || step.scope!==target.scope || step.ability!==target.id || step.level!==target.level) return {status:'not-executed'};
        const out=await abilities.invoke({id:target.id,source:target.source,parameters:target.parameters,isCurrent:current});
        if(!out.ok || !current()) return {status:'not-executed',detail:out.error?.message};
        // New observations confirm execution only. Private return values retain the read port's scope.
        observe?.({id:'kernel-result/'+step.id,scope:target.scope,fact:target.effect,time:Date.now(),present:true,confidence:1,text:'已调用 '+target.id});
        return {status:'delivered',intentId:step.id,detail:'内核能力已返回'};
      }};
    },bindPracticeCapability:extensionManagement.bindPracticeCapability,practiceWorkspace:practiceCoding.workspace,reconcileCoding:practiceCoding.reconcile,
      sense:createSenseReader(getSensesControl),
      inventory:persona => readNexusInventory({abilities:abilities.snapshot,packages:extensionManagement.status,
        capabilities:extensions.readCapabilities,reflex:input => reflexMods.status(input)},persona),
      embedding:createDesktopWorldviewEmbedding(() => getMemoryControl().models)});
  nexusUi ??= mountedNexus.host;
  activeNexusStatus = () => Boolean(nexusUi?.getSession?.());
  nexusIssueCode = () => nexusUi?.getUnavailableCode?.();
  powerOrbit = createPowerOrbit(extensionManagement);
  const reflexMods = createReflexModManagement({dir:path.join(KERNEL_STATE_DIR,'reflex-mods'),
    installer:extensions,management:extensionManagement});
  const attachedBrain = brainControl ??= createBrainControl({ dir: path.join(KERNEL_STATE_DIR, 'brain'),
    hostModel: hostModels });
  const desktopNavigation = createButlerDetailNavigation();
  const closeDesktop = process.platform === 'win32' && typeof ctx.effect === 'function'
    ? startButlerDesktop({gate:butler,navigation:desktopNavigation,warn:message=>ctx.logger?.warn?.(message)}) : undefined;
  if (typeof ctx.effect === 'function') ctx.effect(() => traceHostDisposal(KERNEL_STATE_DIR, async step => {
    await step('nexus', async () => { desktopGrant.close(); await mountedNexus?.dispose(); });
    for (const receipt of desktopWindows) receipt.close();
    ownerWindow.close();
    await step('practice', () => practiceCoding.close());
    await step('desktop', () => closeDesktop?.());
    const reflexClosed = await step('reflex', () => reflexMods.close());
    if (!reflexClosed.ok) ctx.logger?.warn?.('surfcore: reflex.unlock；保留反射弧工作台锁并核对');
    const extensionsClosed = await step('extensions', () => extensionManagement.close());
    if (extensionsClosed && !extensionsClosed.ok) ctx.logger?.warn?.('surfcore: extension.unlock；保留安装事务目录并核对写锁');
    const butlerClosed = await step('butler', () => {
      personaReader.close();
      return butler.close();
    });
    if (!butlerClosed.ok) ctx.logger?.warn?.(`surfcore: ${butlerClosed.error.code}；请保留管家登记目录并检查写锁`);
    const result = await step('kernel', () => stopKernel({ keepCatalog: false }));
    if (result.ok && brainControl === attachedBrain) brainControl = null;
    if (!result.ok) ctx.logger?.warn?.(`surfcore: ${result.error?.code || 'kernel.stop-failed'}；状态尚未保存，请检查状态目录`);
  }));

  function allowed(req, res, method, contentType = 'application/json') {
    if (!isLoopback(req) || !sameOrigin(req)) { json(res, 403, { ok: false, error: { code: 'host.access.denied', message: '只接受本机同源访问', hint: '从本机插件页面操作', retryable: false } }); return false; }
    if (req.method !== method) { json(res, 405, { ok: false, error: `只接受 ${method}` }); return false; }
    if (method !== 'GET') {
      if (!sameOrigin(req)) { json(res, 403, { ok: false, error: '跨站请求被拒绝' }); return false; }
      if (String(req.headers?.['content-type'] ?? '').toLowerCase().split(';')[0].trim() !== contentType) {
        json(res, 415, { ok: false, error: { code: 'host.content-type', message: '请求格式不符', hint: '从插件页面重新提交', retryable: false } });
        return false;
      }
    }
    return true;
  }

  function api(pathname, method, handler, contentType = 'application/json') {
    ctx.webServer.register({
      kind: 'exact',
      path: pathname,
      handler: async (req, res) => {
        const expected = Array.isArray(method) ? (method.includes(req.method) ? req.method : method.join(' 或 ')) : method;
        if (!allowed(req, res, expected, contentType)) return;
        try {
          if (req.method !== 'GET' && !['/surfcore-api/kernel/start', '/surfcore-api/kernel/stop', '/surfcore-api/chat'].includes(pathname)) mutationChecks.set(req, checkMutation());
          await handler(req, res);
        } catch (error) {
          if (lifecycleFailure(res, error)) return;
          json(res, 500, { ok: false, error: { code: error.code || 'host.request.failed', message: '操作未完成', hint: '检查配置、状态目录及运行日志后重试', retryable: true } });
        } finally { mutationChecks.delete(req); }
      },
    });
  }

  api('/surfcore-api/information-flows','GET',(_req,res) => json(res,200,{ok:true,items:informationFlows.list(),labels:flowLabels()}));
  api('/surfcore-api/information-flows/import','POST',async (req,res) => {
    const body = await readMutationBody(req,16384);
    try { json(res,200,{ok:true,...informationFlows.add(body)}); }
    catch (error) {
      if (!['flow.format','flow.edge','flow.conflict','flow.busy'].includes(error.code)) throw error;
      const conflict = ['flow.conflict','flow.busy'].includes(error.code);
      json(res,conflict ? 409 : 400,{ok:false,error:{code:error.code,message:error.message,hint:'核对文件后重新导入。',retryable:error.code==='flow.busy'}});
    }
  });
  nexusUi.register?.({api,readMutationBody,getKernelIssue: () => {
    if (!kernel && !lastKernelConfig) return 'nexus.kernel.stopped';
    if (lastKernelConfig?.memory?.state === 'failed') return 'nexus.kernel.memory-unavailable';
    return null;
  }});
  function registerNativeWindow(route,open) {
    const receipt=createWindowReceipt(signal=>open({},signal));
    desktopWindows.push(receipt);
    api(route,['GET','POST'],async(req,res)=>{
      const url=new URL(req.url,'http://localhost');
      const body=req.method==='POST' ? await readMutationBody(req,128) : null;
      if (url.searchParams.has('window')) {
        const reply=receipt.handle(url.searchParams.get('window'),req.method,body);
        return json(res,reply.status,reply.body);
      }
      if (req.method!=='POST') return json(res,405,{ok:false,error:'请使用窗口回执编号'});
      // Existing callers still receive the final result on the original POST.
      const controller=new AbortController();
      const cancel=()=>controller.abort();
      res.once('close',cancel);
      try {
        if (!res.destroyed) {
          const reply=await open(body,controller.signal);
          if (!res.destroyed) json(res,reply.status,reply.body);
        }
      } finally {res.off('close',cancel);}
    });
  }
  registerNativeWindow('/surfcore-api/kernel/setup-persona',ownerWindow.show);
  const cardWindow=personaCardWindow({cards:personaCards,
    current:()=>nexusUi?.readPersonaBinding?.(kernel),
    offlineOptions:offlineCardOptions, changed:async ()=>{
      personaReader.close();
      // 换卡要立刻进表达层，否则新卡只对行为环生效，她说话还是旧人格。
      try {
        const next = readPersonaForKernel();
        if (kernel?.identity?.setCore) kernel.identity.setCore(next.core ?? '');
        if (kernel?.identity?.setName) kernel.identity.setName(next.name ?? '');
      } catch (error) {
        ctx.logger?.warn?.('surfcore: 换卡后写入表达层失败，需重启内核：' + (error?.message ?? error));
      }
      if (nexusUi?.readPersonaBinding?.(kernel)) await nexusUi.refreshBinding();
    }});
  const customCardIssue={ok:false,error:{code:'nexus.card.unsupported',message:'当前宿主自行管理人格卡。',hint:'请在该宿主的人格设置中操作。',retryable:false}};
  api('/surfcore-api/kernel/persona-card','GET',(req,res)=>{
    if (!mountedNexus) return json(res,503,customCardIssue);
    try { return json(res,200,{ok:true,data:cardWindow.status()}); }
    catch { return json(res,503,{ok:false,error:bindingIssue('nexus.card.unreadable')}); }
  });
  registerNativeWindow('/surfcore-api/kernel/inject-persona-card',(body,signal)=>mountedNexus ? cardWindow.show(body,signal) : {status:503,body:customCardIssue});
  registerNativeWindow('/surfcore-api/kernel/edit-persona-card',(body,signal)=>{
    if (!mountedNexus) return {status:503,body:customCardIssue};
    return cardWindow.show(body?.constructor===Object && !Object.keys(body).length ? {mode:'edit'} : {invalid:true},signal);
  });
  let pickerOpen=false;
  registerNativeWindow('/surfcore-api/butler/coding/folder',async(_body,signal)=>{
    if (pickerOpen) return {status:409,body:{ok:false,error:{code:'practice.picker.busy',message:'文件夹窗口已打开，请在窗口中选择或取消。'}}};
    pickerOpen=true;
    try {return {status:200,body:{ok:true,data:await pickPracticeFolder(signal)}};}
    catch {if (signal.aborted) return {status:200,body:{ok:true,data:{cancelled:true}}};
      return {status:503,body:{ok:false,error:{code:'practice.picker.unavailable',message:'文件夹窗口已关闭或无法打开。',hint:'请回到本机桌面后重试。'}}};}
    finally {pickerOpen=false;}
  });
  api('/surfcore-api/butler/coding',['GET','POST'],async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try {
      const body=req.method==='POST'?await readMutationBody(req,8192):null;
      const check=mutationChecks.get(req);
      check?.();
      const result=req.method==='GET'?practiceCoding.snapshot():body?.action==='configure'
        ?await practiceCoding.configure(body,check):['inspect-quota','apply-quota'].includes(body?.action)
          ?await practiceCoding.systemQuota(body,check):await practiceCoding.decide(body ?? {},check);
      json(res,200,{ok:true,data:result});
    } catch(error) {
      if (!String(error.code).startsWith('practice.') && !['ENOENT','EACCES','ENOTDIR','EPERM'].includes(error.code)) throw error;
      json(res,409,{ok:false,error:{code:error.code,message:error.code.startsWith('practice.')?error.message:'无法访问实践目录',hint:'刷新并核对实践目录、计划与会话记录',retryable:true}});
    }
  });
  api('/surfcore-api/kernel/abilities', ['GET','POST'], async (req,res) => {
    const snapshot=()=>{const out=abilities.snapshot();if(out.ok)out.data.kernelPackage=installedKernels.selected();return out;};
    if (req.method === 'GET') return json(res,200,snapshot());
    const body = await readMutationBody(req,1024*1024);
    mutationChecks.get(req)?.();
    if (body.action==='restoreKernel' || body.action==='import' && body.document?.schema==='surfcore.kernel/1') {
      const assertStopped=()=>{mutationChecks.get(req)?.();if(req.aborted || res.destroyed || lifecycleEntryGeneration !== null || kernel || kernelRuntime?.started) throw Error('请先停止内核，再切换内核包');};
      try {assertStopped();if(body.action==='restoreKernel') installedKernels.restore();else await installedKernels.install(body.document,assertStopped);}
      catch(error) {return json(res,409,{ok:false,error:{code:'kernel.pack.switch',message:error.code?'内核安装未获确认或状态已变化':error.message,hint:'停止内核后，核对作者与系统确认窗口。'}});}
      return json(res,200,snapshot());
    }
    const out = abilities.change(body); if(out.ok) out.data.kernelPackage=installedKernels.selected();
    json(res,out.ok ? 200 : out.error.code.endsWith('.revision') ? 409 : 422,out);
  });
  api('/surfcore-api/kernel/abilities/invoke', 'POST', async (req,res) => {
    const {id,parameters} = await readMutationBody(req,4*1024*1024);
    const check = mutationChecks.get(req);
    check?.();
    const out = await abilities.invoke({id,parameters,source:{kind:'local-ui'},isCurrent:() => {
      try { check?.(); return !req.aborted && !res.destroyed; } catch { return false; }
    }});
    json(res,out.ok ? 200 : 422,out);
  });
  api('/surfcore-api/kernel/status', 'GET', async (req, res) => {
    const status = await statusOf();
    json(res, 200, { ...withStartBlock(status), config: readKernelConfig(getVoiceModels().selected()) });
  });

  api('/surfcore-api/butler/check-update','POST',async(req,res)=>{
    const {channel}=await readMutationBody(req,4096);mutationChecks.get(req)?.();
    const result = await coreUpdates.check(channel);
    json(res,result.ok ? 200 : result.error.code === 'update.input' ? 400 : 503,result);
  });
  api('/surfcore-api/butler/install-update','POST',async(req,res)=>{
    const input = await readMutationBody(req,4096); mutationChecks.get(req)?.();
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k=>!['receipt','version','channel'].includes(k))) {
      return json(res,400,{ok:false,error:{code:'update.input',message:'请使用刚检查到的更新。'}});
    }
    const result = await coreUpdates.install(input);
    json(res,result.ok ? 202 : 409,result);
  });
  api('/surfcore-api/butler/versions', 'GET', async (req, res) => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    json(res, 200, { ok: true, surfcore: manifest.version, channel: parseReleaseVersion(manifest.version)?.channel ?? null, runtime: RUNTIME_VERSION,
      kernel: { version: null, distribution: 'surfcore' } });
  });
  api('/surfcore-api/butler/status', 'GET', async (req, res) => json(res, 200, butler.status()));
  api('/surfcore-api/butler/duties', ['GET', 'POST'], async (req, res) => {
    let result;
    if (req.method === 'POST') {
      const body = await readMutationBody(req,16*1024);
      mutationChecks.get(req)?.();
      result = butler.dutyCommand(body);
    } else result = butler.dutySnapshot();
    res.setHeader('Cache-Control','no-store');
    json(res,result.ok ? 200 : 409,result);
  });
  api('/surfcore-api/butler/open-detail', ['GET','POST'], async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    if (req.method === 'POST') {
      const body = await readMutationBody(req,1024);
      mutationChecks.get(req)?.();
      const result = desktopNavigation.seen(body);
      return json(res,result.ok ? 200 : 409,result);
    }
    const abort = new AbortController(), cancel = () => abort.abort();
    res.once?.('close',cancel);
    try {
      const after = new URL(req.url,'http://localhost').searchParams.get('after');
      const result = await desktopNavigation.watch(after,abort.signal);
      if (!abort.signal.aborted) json(res,200,result);
    } finally { res.off?.('close',cancel); }
  });
  api('/surfcore-api/butler/interceptions', ['GET','POST'], async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    let body;
    if (req.method === 'POST') {
      body = await readMutationBody(req,160*1024);
      mutationChecks.get(req)?.();
    }
    const query = new URL(req.url,'http://localhost').searchParams;
    if (req.method === 'GET' && query.has('after')) {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      res.once?.('close',cancel);
      try {
        const result = await butler.watchInterceptions(query.get('after'),controller.signal,{selectedId:query.get('id')});
        if (!controller.signal.aborted) json(res,result.ok ? 200 : 409,result);
      } finally { res.off?.('close',cancel); }
      return;
    }
    const out = butler.interceptions(body, {selectedId:query.get('id')});
    json(res,out.ok ? 200 : 409,out);
  });
  api('/surfcore-api/butler/history', 'GET', async (req, res) => {
    const query=new URL(req.url,'http://localhost').searchParams;
    const out=butler.history({...(query.has('before')?{before:Number(query.get('before'))}:{}),
      ...(query.has('limit')?{limit:Number(query.get('limit'))}:{})});
    json(res,out.ok?200:409,out);
  });

  api('/surfcore-api/packs/status', 'GET', async (req, res) => json(res, 200, extensionManagement.status()));
  api('/surfcore-api/packs/capabilities','GET',async(req,res)=>{
    const query=new URL(req.url,'http://localhost').searchParams;
    const out=extensions.readCapabilities({packId:query.get('packId'),digest:query.get('digest')});
    res.setHeader('Cache-Control','no-store');
    json(res,out.ok?200:409,out);
  });
  api('/surfcore-api/packs/set-capability','POST',async(req,res)=>{
    const body=await readMutationBody(req,32*1024);mutationChecks.get(req)?.();
    const out=extensions.changeCapability(body,extensionManagement.toolInstallAvailable);
    json(res,out.ok?200:409,out);
  });
  api('/surfcore-api/packs/capability-preset','POST',async(req,res)=>{
    const body=await readMutationBody(req,32*1024);mutationChecks.get(req)?.();
    const out=extensions.capabilityPreset(body,extensionManagement.toolInstallAvailable);
    json(res,out.ok?200:409,out);
  });
  api('/surfcore-api/reflex-mods/status','GET',async(req,res)=>{
    const packId=new URL(req.url,'http://localhost').searchParams.get('packId');
    const out=reflexMods.status({packId});json(res,out.ok?200:409,out);
  });
  api('/surfcore-api/reflex-mods/panel','GET',async(req,res)=>{
    const query=new URL(req.url,'http://localhost').searchParams;
    const out=extensions.readReflexPanel({packId:query.get('packId'),digest:query.get('digest'),arcId:query.get('arcId')});
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    json(res,out.ok?200:409,out);
  });
  for(const action of ['initialize','import','import-text','preview','build','apply','recovery-check','recover'])api('/surfcore-api/reflex-mods/'+action,'POST',async(req,res)=>{
    const body=await readMutationBody(req,action==='import-text'?1024*1024:32*1024);mutationChecks.get(req)?.();
    const out=await reflexMods.command(action,body);json(res,out.ok?200:409,out);
  });
  for(const action of ['preview-selection','save-preset','apply-preset','apply-selection','import-arcs','remove-arcs','export-arcs','export-preset','import-preset'])api('/surfcore-api/reflex-mods/'+action,'POST',async(req,res)=>{
    const body=await readMutationBody(req,action==='import-preset'?5*1024*1024:action==='import-arcs'?256*1024:128*1024);mutationChecks.get(req)?.();
    const out=await extensionManagement.reflex(action,body);json(res,out.ok?200:409,out);
  });
  for (const action of ['enable', 'disable']) api('/surfcore-api/packs/' + action, 'POST', async (req, res) => {
    const body = await readMutationBody(req,16*1024); mutationChecks.get(req)?.();
    const out = await extensionManagement[action](body);
    json(res, out.ok ? 200 : 409, out);
  });
  let receivingZip = false;
  for(const route of ['prepare-zip','check-tool-zip','install-tool-zip']) api('/surfcore-api/packs/'+route, 'POST', async (req, res) => {
    // Only the bytes selected by the user cross this boundary. The installer owns its staging path.
    if (receivingZip) {
      json(res, 409, {ok:false,error:{code:'extension.zip.busy',message:'另一个 ZIP 正在检查',hint:'请稍后重试',retryable:true}});
      return;
    }
    receivingZip = true;
    const cancel = new AbortController();
    const disconnected = () => cancel.abort();
    res.once?.('close',disconnected);
    try {
      const query = new URL(req.url,'http://localhost').searchParams;
      const toolTarget = route !== 'prepare-zip' ? {packId:query.get('packId'),digest:query.get('digest'),confirm:route==='install-tool-zip',receipt:req.headers['x-surfcore-tool-receipt'],available:extensionManagement.toolInstallAvailable} : undefined;
      const out = route!=='prepare-zip' && extensionManagement.isSwitching()
        ? {ok:false,error:{code:'extension.management.replacement.busy',message:'模块配置正在切换',hint:'稍后重试',retryable:true}}
        : await extensions.prepare({},req,{signal:cancel.signal,checkUpload:mutationChecks.get(req),toolTarget});
      if(!cancel.signal.aborted) json(res,out.ok ? 200 : 409,out);
    } finally { res.off?.('close',disconnected); receivingZip = false; }
  }, 'application/zip');
  for (const action of ['prepare', 'commit', 'remove']) api('/surfcore-api/packs/' + action, 'POST', async (req, res) => {
    const body = await readMutationBody(req); mutationChecks.get(req)?.();
    const out = action==='prepare' ? await extensions.prepare(body) : await extensionManagement.installOrRemove(action,body);
    json(res, out.ok ? 200 : 409, out);
  });

  const choicesBusy = new Set();
  async function saveChoice(kind, body, req) {
    if (choicesBusy.has(kind)) return choiceFailure('model.selection.busy','正在保存模型','请稍后刷新');
    choicesBusy.add(kind);
    try {
      if (!body || typeof body !== 'object' || Array.isArray(body)) return choiceFailure('model.selection.invalid','模型设置无效','请重新选择');
      const explicit = Object.hasOwn(body,'provider') || Object.hasOwn(body,'model');
      if ((kind === 'butler' || explicit) && !followsHost(body)) {
        if (!validPair(body) || !(await hostModels.status(body)).available)
          return choiceFailure('model.selection.unavailable','此模型当前不可选','请刷新宿主模型清单');
      }
      mutationChecks.get(req)?.();
      if (kind === 'brain') return getBrainControl().configure(body);
      if (butlerChoice === null) return choiceFailure('model.selection.corrupt','已保存的管家选择损坏','请核对选择文件及备份');
      const pair = {provider:body.provider,model:body.model};
      const out = butler.replaceModel(effectiveButler(pair), () => {
        if (butlerChoice?.provider === pair.provider && butlerChoice.model === pair.model) return {ok:true};
        if (!choiceStore.acquireLock().ok) return choiceFailure('model.selection.locked','管家设置正在写入','稍后刷新');
        try { choiceStore.writeJson('selection',pair); return {ok:true}; }
        catch { return choiceFailure('model.selection.save','管家模型未保存','请检查磁盘和目录权限'); }
        finally { choiceStore.releaseLock(); }
      });
      if (out.ok) butlerChoice = pair;
      return out.ok ? {ok:true,selection:pair} : out;
    } finally { choicesBusy.delete(kind); }
  }
  api('/surfcore-api/brain/models','GET',async (_req,res) => {
    try { json(res,200,{ok:true,...await hostModels.list()}); }
    catch { json(res,503,choiceFailure('model.catalog.unavailable','读取宿主模型清单失败','请刷新或检查宿主服务')); }
  });
  api('/surfcore-api/butler/model',['GET','POST'],async (req,res) => {
    if (req.method === 'POST') {
      const body = await readMutationBody(req); mutationChecks.get(req)?.();
      const out = await saveChoice('butler',body,req); return json(res,out.ok?200:409,out);
    }
    const cfg = effectiveButler(butlerChoice);
    if (cfg === null) return json(res,409,choiceFailure('model.selection.corrupt','管家模型配置损坏','请核对原配置与备份'));
    json(res,200,{ok:true,selection:validPair(cfg) || followsHost(cfg) ? {provider:cfg.provider,model:cfg.model} : null});
  });
  api('/surfcore-api/brain/status', 'GET', async (req, res) => json(res, 200, await getBrainControl().status(new URL(req.url,'http://localhost').searchParams.get('role'))));
  api('/surfcore-api/brain/sessions','GET',async (_req,res)=>{
    const brain = await getBrainControl().status('expression');
    if (!brain.ok) return json(res,503,brain);
    const binding = nexusUi?.getSession?.();
    const sessions = describeBrainSessions({brain, gate:butler.status(), senses:getSensesControl().status(),
      senseJobs:getSensesControl().jobs(), roles:binding?.roleSessions?.(), bound:Boolean(binding), conversation:kernel?.conversationStats?.() ?? null,
      plans:practiceCoding.snapshot()});
    json(res,200,{ok:true,data:{sessions}});
  });

  api('/surfcore-api/brain/config', 'POST', async (req, res) => {
    const body = await readMutationBody(req,128*1024); mutationChecks.get(req)?.();
    const out = await saveChoice('brain',body,req);
    json(res, out.ok ? 200 : 400, out);
  });
  api('/surfcore-api/brain/test', 'POST', async (req, res) => {
    await readMutationBody(req); mutationChecks.get(req)?.();
    const cancellation = new AbortController();
    const closed = () => { if (!res.writableEnded) cancellation.abort(); };
    res.once?.('close', closed);
    try {
      const out = await getBrainControl().test({ signal: cancellation.signal });
      if (!cancellation.signal.aborted) json(res, out.ok ? 200 : 503, out);
    } finally { res.removeListener?.('close', closed); }
  });

  // ── 桌宠启动（0.8.11 没有桌宠页，这里补一个最小启动器）──────────────────
  // 端口从请求的 Host 头推断：浏览器打过来时带的就是真实 DSH 端口。
  function petLauncherFor(req) {
    let dshPort = 0;
    try {
      const host = String(req?.headers?.host ?? '');
      const parsed = new URL(`http://${host}`);
      dshPort = Number(parsed.port) || 80;
    } catch { /* Host 头异常时留 0，由启动器报"拿不到端口" */ }
    const petConfig = readPetConfig();
    return createPetLauncher({
      stateDir: KERNEL_STATE_DIR,
      dshPort,
      appDir: petConfig.appDir,
      bridgeScript: petConfig.bridgeScript,
      electronExe: petConfig.electronExe,
      nodeExe: process.env.DSH_NODE_EXECUTABLE || process.execPath,
    });
  }

  api('/surfcore-api/pet/status', 'GET', async (req, res) => {
    try { json(res, 200, await petLauncherFor(req).status()); }
    catch (error) { json(res, 500, { ok: false, error: { code: error?.code || 'pet.status', message: String(error?.message ?? error) } }); }
  });

  api('/surfcore-api/pet/launch', 'POST', async (req, res) => {
    await readMutationBody(req, 8 * 1024);
    try {
      const out = await petLauncherFor(req).launch();
      json(res, out.ok ? 200 : 503, out);
    } catch (error) {
      json(res, 500, { ok: false, error: { code: error?.code || 'pet.launch', message: String(error?.message ?? error), hint: '检查桌宠目录、桥接脚本和 electron.exe 路径' } });
    }
  });

  api('/surfcore-api/pet/stop', 'POST', async (req, res) => {
    await readMutationBody(req, 8 * 1024);
    try { json(res, 200, petLauncherFor(req).stop()); }
    catch (error) { json(res, 500, { ok: false, error: { code: error?.code || 'pet.stop', message: String(error?.message ?? error) } }); }
  });

  // ── 外部桥接对话入口（桌宠 / 自定义渠道）────────────────────────────────
  // 走内核完整管线：嵌入 → 记忆召回 → 人格表达 → 用量记账。
  // 只接受回环来源；与 kernel/start|stop 同列，不要求页面防伪令牌。
  api('/surfcore-api/chat', 'POST', async (req, res) => {
    const body = await readMutationBody(req, 64 * 1024);
    const started = getStartedMemoryKernel();
    if (!started) return json(res, 503, { ok: false, error: { code: 'kernel.stopped', message: '内核未就绪', hint: '先在内核页启动内核，并等待记忆就绪', retryable: true } });
    const text = String(body?.text ?? '').trim();
    if (!text) return json(res, 400, { ok: false, error: { code: 'chat.empty', message: '要说的内容是空的', hint: '传入非空 text', retryable: false } });
    if (text.length > 8000) return json(res, 400, { ok: false, error: { code: 'chat.too-long', message: '单条内容超过 8000 字', hint: '拆成多条再发', retryable: false } });
    const adapter = String(body?.adapter ?? 'pet').trim().slice(0, 40) || 'pet';
    const channel = String(body?.channel ?? adapter).trim().slice(0, 40) || adapter;
    const at = Number(body?.at) || Date.now();
    let out;
    try {
      out = await started.respond(
        { text, from: { adapter, channel, kind: 'private', actor: 'owner', at } },
        { adapter, channelId: channel, kind: 'private', isOwner: true },
        { replyOnly: true });
    } catch (error) {
      return json(res, 500, { ok: false, error: { code: error?.code || 'chat.failed', message: '对话未完成', hint: '检查内核与模型状态后重试', retryable: true } });
    }
    const intents = Array.isArray(out?.intents) ? out.intents : [];
    const said = intents.find(item => item?.kind === 'say');
    json(res, 200, {
      ok: true,
      wake: Boolean(out?.wake),
      reason: out?.reason ?? null,
      text: String(said?.text ?? ''),
      voice: said?.voice === true,
      intents: intents.map(item => item?.kind).filter(Boolean),
      errors: (Array.isArray(out?.errors) ? out.errors : []).map(item => ({ code: item?.code ?? null, message: item?.message ?? null })),
    });
  });

  const imageResult = (res, out) => json(res, out.ok ? 200 : /busy|conflict|changed/.test(out.error?.code) ? 409
    : /stopped|corrupt|save.failed/.test(out.error?.code) ? 503 : 400, out);
  const modelZipPicker = modelPathWindow();
  registerNativeWindow('/surfcore-api/senses/models/browse', modelZipPicker);
  registerNativeWindow('/surfcore-api/model-files/zip', modelZipPicker);
  registerNativeWindow('/surfcore-api/model-files/folder', modelPathWindow(true));
  api('/surfcore-api/senses/models', 'GET', async (req, res) => imageResult(res, getSensesControl().models()));
  api('/surfcore-api/senses/status', 'GET', async (req, res) => imageResult(res, getSensesControl().status()));
  const reflex = createReflexControl({ getKernel: getStartedMemoryKernel });
  api('/surfcore-api/reflex', 'GET', async (req, res) => imageResult(res, reflex.status()));
  api('/surfcore-api/reflex/config', 'POST', async (req, res) => {
    const body = await readMutationBody(req, 16 * 1024); mutationChecks.get(req)?.();
    imageResult(res, reflex.configure(body));
  });
  api('/surfcore-api/senses/materials', 'GET', async (req, res) => {
    imageResult(res, getSensesControl().taskMaterials(Object.fromEntries(new URL(req.url, 'http://127.0.0.1').searchParams)));
  });
  api('/surfcore-api/senses/material', 'GET', async (req, res) => {
    const query = new URL(req.url, 'http://127.0.0.1').searchParams;
    const out = getSensesControl().taskMaterial(Object.fromEntries(query));
    if (!out.ok) { imageResult(res, out); return; }
    res.setHeader('Content-Type', out.mime); res.setHeader('Content-Length', out.bytes.length);
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (query.get('download') === '1') {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/flac': 'flac', 'video/mp4': 'mp4', 'video/webm': 'webm' }[out.mime] || 'bin';
      res.setHeader('Content-Disposition', 'attachment; filename="' + query.get('mediaId') + '.' + ext + '"');
    }
    res.end(out.bytes);
  });
  api('/surfcore-api/senses/conversation', ['GET', 'POST'], async (req, res) => {
    if (req.method === 'GET') { imageResult(res, getSensesDialogue().get(new URL(req.url, 'http://127.0.0.1').searchParams.get('requestKey'))); return; }
    const body = await readMutationBody(req, 32 * 1024); mutationChecks.get(req)?.();
    const cancellation = new AbortController();
    const closed = () => { if (!res.writableEnded) cancellation.abort(); };
    const aborted = () => cancellation.abort();
    res.once?.('close', closed);
    req.once?.('aborted', aborted);
    if (req.aborted || res.destroyed) cancellation.abort();
    try {
      const out = await getSensesDialogue().ask(body, { signal: cancellation.signal });
      if (!cancellation.signal.aborted) imageResult(res, out);
    } finally { res.removeListener?.('close', closed); req.removeListener?.('aborted', aborted); }
  });
  api('/surfcore-api/senses/jobs', ['GET', 'POST'], async (req, res) => {
    if (req.method === 'GET') { imageResult(res, getSensesControl().jobs()); return; }
    const body = await readMutationBody(req, 64 * 1024); mutationChecks.get(req)?.();
    imageResult(res, getSensesControl().submit(body));
  });
  api('/surfcore-api/senses/jobs/archive', 'GET', async (req, res) => {
    const query = new URL(req.url, 'http://127.0.0.1').searchParams;
    imageResult(res, getSensesControl().archivedJobs({ offset: Number(query.get('offset') ?? 0), limit: Number(query.get('limit') ?? 20),
      ...(query.has('kind') ? { kind: query.get('kind') } : {}) }));
  });
  for (const [route, action] of [['models/import', 'importModel'], ['models/start', 'startModel'], ['models/stop', 'stopModel'], ['models/detach', 'detachModel'], ['models/recover', 'recoverModel'], ['models/cancel', 'cancelModel'], ['models/use', 'useModel'], ['config', 'configure'], ['media', 'media'], ['jobs/stop-waiting', 'stopWaiting'], ['jobs/recover-result', 'recoverResult'], ['jobs/store', 'storeResult'], ['jobs/recover-memory', 'recoverMemory']]) {
    api('/surfcore-api/senses/' + route, 'POST', async (req, res) => {
      let body;
      try { body = await readMutationBody(req, action === 'media' ? 52 * 1024 * 1024 : 64 * 1024); }
      catch (error) { if (lifecycleFailure(res, error)) return; imageResult(res, { ok: false, error: { code: 'senses.request.invalid', message: '感官请求无效或过大', hint: '使用JSON对象，识别图片最大4MiB；制作副本时原图最大20MiB，音频最大8MiB', retryable: false } }); return; }
      mutationChecks.get(req)?.(); imageResult(res, await getSensesControl()[action](body));
    });
  }
  api('/surfcore-api/image-generation/status', 'GET', async (req, res) => imageResult(res, getImageGenerationControl().status()));
  api('/surfcore-api/image-generation/models', 'GET', async (req, res) => imageResult(res, getImageGenerationControl().models()));
  api('/surfcore-api/image-generation/jobs', ['GET', 'POST'], async (req, res) => {
    if (req.method === 'GET') { imageResult(res, getImageGenerationControl().jobs()); return; }
    let body;
    try { body = await readMutationBody(req, 64 * 1024); }
    catch (error) { if (lifecycleFailure(res, error)) return; imageResult(res, { ok: false, error: { code: 'image.request.invalid', message: '生图请求无效或过大', hint: '使用JSON对象，描述最多4000字', retryable: false } }); return; }
    mutationChecks.get(req)?.(); imageResult(res, getImageGenerationControl().submit(body));
  });
  api('/surfcore-api/image-generation/jobs/archive', 'GET', async (req, res) => {
    const query = new URL(req.url, 'http://127.0.0.1').searchParams;
    imageResult(res, getImageGenerationControl().archivedJobs({ offset: Number(query.get('offset') ?? 0), limit: Number(query.get('limit') ?? 20) }));
  });
  for (const [route, action] of [['config', 'configure'], ['jobs/resume', 'resume'], ['jobs/stop-waiting', 'stopWaiting'],
    ['models/import', 'importModel'], ['models/start', 'startModel'], ['models/stop', 'stopModel'], ['models/use', 'useModel'], ['models/cancel', 'cancelModel'], ['models/detach', 'detachModel'], ['models/recover', 'recoverModel']]) {
    api('/surfcore-api/image-generation/' + route, 'POST', async (req, res) => {
      let body;
      try { body = await readMutationBody(req, 64 * 1024); }
      catch (error) { if (lifecycleFailure(res, error)) return; imageResult(res, { ok: false, error: { code: 'image.request.invalid', message: '生图请求无效或过大', hint: '使用JSON对象，描述最多4000字', retryable: false } }); return; }
      mutationChecks.get(req)?.(); imageResult(res, await getImageGenerationControl()[action](body));
    });
  }

  api('/surfcore-api/kernel/config', 'POST', async (req, res) => {
    const body = await readMutationBody(req); mutationChecks.get(req)?.();
    const config = writeKernelConfig(body?.config ?? body, getVoiceModels().selected());
    json(res, 200, { ok: true, config });
  });

  api('/surfcore-api/kernel/start', 'POST', async (req, res) => {
    const body = await readJsonBody(req);
    if (!validOrbit(body?.orbit)) return json(res,400,{ok:false,error:{code:'kernel.orbit.invalid',message:'在轨清单格式无效',hint:'刷新扩展列表后重试',retryable:true}});
    const out = await startKernel(body?.config ?? body, nexusUi, body?.orbit, body?.startSelectedModels===true);
    // 手动启动过一次，就记成「以后也自动启动」。
    if (out.ok) setKernelAutoStart(true);
    let httpStatus = out.ok ? 200 : 500;
    if (out.error?.code === 'kernel.start-judgments-failed') httpStatus = 503;
    json(res, httpStatus, withStartBlock(out));
  });

  api('/surfcore-api/kernel/stop', 'POST', async (req, res) => {
    const out = await stopKernel();
    // 手动停止等于「这次不要了」，下次打开 DSH 不再自动拉起。
    if (out.ok) setKernelAutoStart(false);
    json(res, out.ok ? 200 : 503, withStartBlock(out));
  });

  const lexiconControl = createLexiconControl({ getKernel: () => kernelRuntime?.started && lastKernelConfig?.state !== 'stopping' ? kernel : null });
  const lexiconResult = (res, out) => json(res, out.ok ? 200 : /changed/.test(out.error?.code) ? 409
    : /stopped|readonly|save.failed/.test(out.error?.code) ? 503 : 400, out);
  api('/surfcore-api/lexicon', 'GET', async (req, res) => {
    lexiconResult(res, lexiconControl.list(Object.fromEntries(new URL(req.url, 'http://127.0.0.1').searchParams)));
  });
  for (const action of ['confirm', 'reject']) api('/surfcore-api/lexicon/' + action, 'POST', async (req, res) => {
    const body = await readMutationBody(req); mutationChecks.get(req)?.();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      json(res, 400, { ok: false, error: { code: 'lexicon.request', message: '审核请求格式无效', hint: '刷新词库后重试', retryable: false } }); return;
    }
    lexiconResult(res, lexiconControl[action](body));
  });

  const pictures = createPicturesControl({ getKernel: getStartedMemoryKernel });
  const pictureResult = (res, out) => json(res, out.ok ? 200 : /changed/.test(out.error?.code) ? 409 : /stopped/.test(out.error?.code) ? 503 : 400, out);
  api('/surfcore-api/pictures', 'GET', async (req, res) => pictureResult(res, pictures.list(Object.fromEntries(new URL(req.url, 'http://127.0.0.1').searchParams))));
  for (const action of ['add', 'update']) api('/surfcore-api/pictures/' + action, 'POST', async (req, res) => {
    let body;
    try { body = await readMutationBody(req, action === 'add' ? 6 * 1024 * 1024 : 16 * 1024); }
    catch (error) { if (lifecycleFailure(res, error)) return; pictureResult(res, { ok: false, error: { code: 'pictures.request', message: '图储请求无效或过大', hint: '图片最大4MiB，压缩后重试', retryable: false } }); return; }
    mutationChecks.get(req)?.(); pictureResult(res, pictures[action](body));
  });
  api('/surfcore-api/pictures/image', 'GET', async (req, res) => {
    const out = pictures.image(new URL(req.url, 'http://127.0.0.1').searchParams.get('id'));
    if (!out.ok) { pictureResult(res, out); return; }
    res.setHeader('Content-Type', out.mime); res.setHeader('Content-Length', out.bytes.length);
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.end(out.bytes);
  });

  const memoryPort = Object.create(getMemoryControl());
  memoryPort.setMode = mode => {
    const result = getMemoryControl().setMode(mode);
    if (result.ok) nexusUi.syncMemoryMode?.();
    return result;
  };
  const memoryRouter = createMemoryApiRouter({ control: memoryPort, settings: memorySettings, readJson: readMutationBody,
    beforeMutation: req => mutationChecks.get(req)?.(), send: json });
  ctx.webServer.register({
    kind: 'prefix', path: '/surfcore-api/memory',
    handler: async (req, res) => {
      if (!['GET', 'POST'].includes(req.method)) { json(res, 405, { ok: false, error: { code: 'memory.method', message: '请求方法不支持', hint: '使用 GET 或 POST', retryable: false } }); return; }
      if (!allowed(req, res, req.method)) return;
      try {
        if (req.method !== 'GET') mutationChecks.set(req, checkMutation());
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        await memoryRouter.handle(req, res, url);
      } catch (error) {
        if (lifecycleFailure(res, error)) return;
        json(res, /bad-json|body-too-large/.test(error.message) ? 400 : 500, { ok: false, error: { code: 'memory.request.failed', message: '记忆请求未完成', hint: '检查请求格式、模型配置和状态目录后重试', retryable: true } });
      } finally { mutationChecks.delete(req); }
    },
  });

  /* 语音 UI：委托 kernel/voice 的 model API 路由（prefix）。 */
  ctx.webServer.register({
    kind: 'prefix',
    path: '/surfcore-api/voice',
    handler: async (req, res) => {
      if (!isLoopback(req)) { json(res, 403, { ok: false, error: '只接受本机回环访问' }); return; }
      if (req.method !== 'GET' && !sameOrigin(req)) { json(res, 403, { ok: false, error: '跨站请求被拒绝' }); return; }
      if (req.method !== 'GET' && String(req.headers?.['content-type'] ?? '').toLowerCase().split(';')[0].trim() !== 'application/json') {
        json(res, 415, { ok: false, error: '必须是 application/json' });
        return;
      }
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const suffix = url.pathname.startsWith('/surfcore-api/voice')
        ? url.pathname.slice('/surfcore-api/voice'.length) || '/status'
        : url.pathname;
      const target = new URL(`/voice${suffix}${url.search || ''}`, 'http://127.0.0.1');
      try {
        if (req.method !== 'GET') mutationChecks.set(req, checkMutation());
        if (suffix === '/source-folder/open') {
          if (!allowed(req, res, 'POST')) return;
          const body = await readMutationBody(req, 128);
          if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).length) {
            return json(res, 400, {ok:false, error:{code:'voice.source.input', message:'音色目录由当前安装包确定', hint:'请从语音页打开目录'}});
          }
          const result = await openVoiceSourceFolder();
          return json(res, result.ok ? 200 : 422, result);
        }
        await getVoiceApi().handle(req, res, target);
      } catch (error) { if (!lifecycleFailure(res, error)) throw error; }
      finally { mutationChecks.delete(req); }
    },
  });

  /* ── 内核随 DSH 启动 ─────────────────────────────────────────────────
   * 语音模型由 SurfCore 托管进程（voice-models.json 里的 runtime.command），
   * 只要内核起来，GPT-SoVITS 就跟着起来，不用另外开窗口、也不用手动点语音。
   * 这里补上「内核自己起来」这一环：宿主启动完成后按上次的配置拉一次。
   * 用户手动点停止内核，就不再自动启动，直到再次手动启动。
   */
  const AUTO_START_FILE = path.join(KERNEL_STATE_DIR, 'kernel-autostart.json');
  const setKernelAutoStart = (enabled) => {
    try {
      fs.mkdirSync(KERNEL_STATE_DIR, { recursive: true });
      fs.writeFileSync(AUTO_START_FILE, `${JSON.stringify({ enabled: Boolean(enabled) }, null, 2)}\n`, 'utf8');
    } catch (error) {
      ctx.logger?.warn?.('surfcore: 记录自动启动开关失败：' + (error?.message ?? error));
    }
  };
  const kernelAutoStartEnabled = (() => {
    try { return JSON.parse(fs.readFileSync(AUTO_START_FILE, 'utf8'))?.enabled !== false; }
    catch { return true; }
  })();
  if (kernelAutoStartEnabled) {
    // 晚一点再起：先让宿主把界面和其它插件装好，别抢启动时间。
    const boot = setTimeout(async () => {
      try {
        if (kernelRuntime?.started) return;
        const cfg = readKernelConfig(getVoiceModels().selected());
        if (!cfg?.memory?.enabled && !cfg?.voice?.enabled) return;
        await startKernel(cfg, nexusUi, undefined, true);
      } catch (error) {
        ctx.logger?.warn?.('surfcore: 内核自动启动失败，可在界面手动启动：' + (error?.message ?? error));
      }
    }, 8000);
    boot.unref?.();
  }

}

/* ── 独立宿主模式：node index.js ─────────────────────────────────────
 * 这是启动入口，不是第五层。
 * 只给 UI 提供 /surfcore-api/*；不碰旧 bridge，也不改 runtime。
 */
const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const routes = new Map();
  apply({
    webServer: { register: (entry) => routes.set(entry.path, entry) },
    logger: { warn: (message) => console.warn(String(message)) },
  });

  const port = Number(process.env.SURFCORE_HOST_PORT) || 14660;
  const server = http.createServer(async (req, res) => {
    const origin = String(req.headers?.origin ?? '');
    if (origin && sameOrigin(req)) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }

    const pathname = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`).pathname;
    const entry = routes.get(pathname) || [...routes.values()].filter((r) => r.kind === 'prefix' && (pathname === r.path || pathname.startsWith(r.path + '/'))).sort((a, b) => b.path.length - a.path.length)[0];
    const handler = entry?.handler;
    if (!handler) { json(res, 404, { ok: false, error: '没有这个接口' }); return; }
    try { await handler(req, res); }
    catch (error) { json(res, 500, { ok: false, error: String(error?.message ?? error) }); }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`SurfCore host: http://127.0.0.1:${port}`);
    console.log('Kernel API: /surfcore-api/kernel/status | config | start | stop');
  });
}
