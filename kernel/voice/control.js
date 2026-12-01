/** 内核语音启动用例；模型选择、装载与就绪规则不交给宿主。 */
import { createVoiceEngine } from './engine.js';
import { createHttpVoiceTransport } from './tts-http.js';
import { probeEndpoint } from './model-runtime.js';

export function createVoiceControl({ models, fallback = {}, probe = probeEndpoint } = {}) {
  let selected = null;
  let enabled = false, fallbackMode = null, generation = 0;
  let lifecycle = Promise.resolve(), intent = 0;
  const failed = (out) => ({ ok: false, error: {
    code: out?.error?.code || out?.code || 'voice.start-failed',
    message: out?.error?.message || (typeof out?.error === 'string' ? out.error : '语音模型启动失败'),
    hint: out?.error?.hint || out?.hint || '检查语音模型配置后点重试启动', retryable: true,
  } });
  function enqueue(action) {
    const next = lifecycle.then(action, action);
    lifecycle = next.catch(() => {});
    return next;
  }
  function invalidate() { enabled = false; fallbackMode = null; generation++; }
  const superseded = () => failed({ code: 'voice.start-superseded', error: '本次语音启动已被后续启停请求替代', hint: '等待最新启停操作完成后刷新内核状态' });
  function close() {
    intent++; invalidate();
    return enqueue(stopModels);
  }
  async function stopModels() {
    enabled = false; fallbackMode = null; generation++;
    try { const out = await models.close(); if (out.ok) selected = null; return out.ok ? out : failed(out); }
    catch { return failed({ code: 'voice.stop-failed', error: '语音停止未完成', hint: '检查模型进程后重试停止' }); }
  }
  async function status() {
    if (!enabled) return { state: 'stopped', mode: null, modelId: null, error: null };
    const stamp = generation;
    try {
      if (fallbackMode) {
        const mode = fallbackMode, available = await probe(fallback[mode].endpoint);
        if (stamp !== generation) return { state: 'unknown', mode: null, error: failed({ code: 'voice.state-changed', error: '语音状态正在变化，请刷新' }).error };
        return { mode, modelId: null, state: available ? 'running' : 'failed', error: available ? null : failed({ code: 'voice.model-unavailable', error: '语音服务当前未连通' }).error };
      }
      const st = await models.status();
      if (stamp !== generation) return { state: 'unknown', mode: null, error: failed({ code: 'voice.state-changed', error: '语音状态正在变化，请刷新' }).error };
      if (!st.ok) return { state: 'unknown', mode: null, error: failed(st).error };
      const model = st.models.find(m => m.modelId === st.active);
      if (!model) return { state: 'failed', mode: null, modelId: null, error: failed({ code: 'voice.model-unselected', error: '没有选中的语音模型', hint: '到语音页选择模型并启动，或返回内核页重试启动' }).error };
      const state = model.available ? 'running' : ['starting', 'stopping', 'failed'].includes(model.state) ? model.state : model.state === 'idle' || model.state === 'missing' ? 'stopped' : 'unknown';
      return { state, mode: model.kind, modelId: model.modelId, label: model.label || model.modelId,
        error: state === 'running' ? null : failed(model.configError ? { error: model.configError } : { code: 'voice.model-unavailable', error: '当前选中的语音模型尚未就绪', hint: '到语音页启动当前模型，或返回内核页重试启动' }).error };
    } catch { return { state: 'unknown', mode: null, error: failed({ code: 'voice.status-unavailable', error: '无法确认语音模型状态', hint: '刷新语音状态后重试' }).error }; }
  }
  function start({ enabled: requestedEnabled = false, mode = 'local' } = {}) {
    if (!requestedEnabled) return close();
    const ticket = ++intent; invalidate();
    return enqueue(() => startModels(mode, ticket));
  }
  async function startModels(mode, ticket) {
    // 参数只表示本次启动意图；运行事实由status读取当前模型。
    try {
      if (ticket !== intent) return superseded();
      const st = await models.status();
      if (ticket !== intent) return superseded();
      if (!st.ok) return failed(st);
      const matching = st.models.filter((m) => m.kind === mode);
      const chosen = matching.find((m) => m.modelId === st.active) ?? matching[0];
      if (selected && (selected !== chosen?.modelId || st.models.some(m => m.available && m.modelId !== chosen?.modelId))) {
        const stopped = await stopModels(); if (!stopped.ok) return stopped;
        if (ticket !== intent) return superseded();
      }
      if (chosen) {
        const loaded = await models.load(chosen.modelId);
        if (!loaded.ok) return failed(loaded);
        // 已装载的进程也归本次启动负责；新请求只能在回收结束后继续。
        selected = chosen.modelId;
        if (ticket !== intent) {
          const stopped = await stopModels(); return stopped.ok ? superseded() : stopped;
        }
        const after = await models.status();
        if (ticket !== intent) {
          const stopped = await stopModels(); return stopped.ok ? superseded() : stopped;
        }
        if (!after.ok || !after.models.find((m) => m.modelId === chosen.modelId)?.available) {
          return failed({ code: 'voice.model-unavailable', error: '语音模型启动后仍未连通' });
        }
        const selection = models.select(chosen.modelId);
        if (!selection.ok) return failed(selection);
        selected = chosen.modelId;
        return bindSelected(chosen.modelId);
      }
      const config = fallback[mode];
      if (!config?.endpoint) return failed({ code: 'voice.engine-missing', error: '尚未配置所选类型的语音模型', hint: '在语音页导入或配置对应模型，再回来点启动；无需先手动启动模型' });
      const available = await probe(config.endpoint);
      if (ticket !== intent) return superseded();
      if (!available) return failed({ code: 'voice.model-unavailable', error: '配置的语音服务未连通', hint: '检查外部语音服务地址和连接后重试' });
      activate(mode);
      const engine = createVoiceEngine({ transport: createHttpVoiceTransport(config) }), stamp = generation;
      return { ok: true, engine: { speak: (args) => stamp === generation && enabled ? engine.speak(args)
        : Promise.resolve(failed({ code: 'voice.engine-stopped', error: '语音引擎已停止或重新启动' })) } };
    } catch { return failed({ code: 'voice.start-failed', error: '语音启动未完成', hint: '检查语音模型配置和目录后重试启动' }); }
  }
  function bindSelected(modelId) {
    selected = modelId;
    activate(null);
    const stamp = generation;
    return { ok: true, modelId: selected, engine: { speak: async ({ text = '', voiceId = '', signal } = {}) => {
      const current = await status();
      if (stamp !== generation || !enabled) return failed({ code: 'voice.engine-stopped', error: '这次朗读的语音引擎已停止或重新启动', hint: '刷新内核状态后重试' });
      if (current.state !== 'running') return { ok: false, error: current.error };
      return models.synthesize({ modelId: current.modelId, text, voiceId, signal });
    } } };
  }
  // Only adopt a model already running and still selected by the voice page.
  // No load, selection change, or process start happens here.
  async function attachReady(modelId, check) {
    const stamp = generation;
    const st = await models.status();
    check();
    const model = st.models?.find(item => item.modelId === modelId);
    if (stamp !== generation || !st.ok || st.active !== modelId || !model?.available || models.selected()?.modelId !== modelId) return null;
    return { ...bindSelected(modelId), mode: model.kind };
  }
  function activate(mode) { enabled = true; fallbackMode = mode; generation++; }
  return { start, close, status, attachReady };
}
