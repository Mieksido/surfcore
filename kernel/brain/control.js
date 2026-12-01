import {presetDefinition,userSessionId} from './user-sessions.js';
import {renderSessionMessages,renderInput} from '../session-prompts.js';
/** 大脑：显式选择模型，独立生命周期；没有隐式云端兜底或自动重试。 */
import { createBrainConfig, publicBrainConfig, flowModelRoles } from './config.js';
import { modelFailure, modelRequest } from '../expression/request.js';
import { isDeepStrictEqual } from 'node:util';

export function createBrainControl({ dir, hostModel } = {}) {
  const config = createBrainConfig({ dir });
  let lifetime = null;
  let pending = 0;
  let lastError = null;
  let lastModel = null;
  let statusGeneration = 0;
  const calls = new Set();
  function read() {
    try { return { ok: true, value: config.read() }; }
    catch { return { ok: false, ...modelFailure('brain.config.corrupt', '大脑配置损坏，已停止调用', '检查大脑配置备份后恢复；不会覆盖旧文件') }; }
  }
  const legacyRoute = () => modelFailure('brain.model.reselect', '原直连模型已停用', '请在大脑页选择宿主模型并保存');
  function route({userSessions,presetEdits,...cfg}, role) {
    if (!role || (!Object.hasOwn(flowModelRoles,role) && !userSessions?.some(row => row.id === role))) return cfg;
    return {...cfg,...(cfg.roleModels?.[role] ?? {provider:'',model:''})};
  }
  async function status(role) {
    const unknown = (code, message) => ({ ok: false, state: 'unknown', error: {
      ...modelFailure(code, message, '等待启停或配置保存结束后刷新；状态查询不会调用模型', true).error, unknown: true } });
    for (let attempt = 0; attempt < 2; attempt++) {
      const stamp = statusGeneration, cfg = read();
      if (!cfg.ok) return cfg;
      let selected, error;
      try {
        selected = cfg.value.source === 'host'
          ? hostModel?.status ? await modelRequest(() => hostModel.status(route(cfg.value,role)), { timeoutMs: 2000 }) : { available: false }
          : { available: false, ...legacyRoute() };
      } catch { error = unknown('brain.status.unavailable', '暂时无法确认大脑模型状态'); }
      const current = read();
      if (!current.ok) return current;
      if (stamp !== statusGeneration || !isDeepStrictEqual(cfg.value, current.value)) continue;
      if (error) return error;
      if (typeof selected?.available !== 'boolean') return unknown('brain.status.invalid', '模型状态返回不完整，当前状态未知');
      return { ok: true, state: !cfg.value.enabled ? 'disabled' : !lifetime ? 'stopped' : selected.available ? 'ready' : 'unavailable',
        config: publicBrainConfig(cfg.value), flowModelRoles, selected, pending, lastError, lastModel };
    }
    return unknown('brain.status.changed', '大脑配置或启停状态正在变化');
  }
  async function run(request = {}, testing = false) {
    const cfg = read();
    if (!cfg.ok) return cfg;
    if (cfg.value.source !== 'host') return legacyRoute();
    if ((!lifetime || !cfg.value.enabled) && !testing) return modelFailure('brain.stopped', '大脑尚未启用', '返回内核页启动内核，并启用大脑');
    if (pending >= 1) return modelFailure('brain.busy', '大脑正在处理另一个请求', '等待当前请求结束再试', true);
    const choice = route(cfg.value,request.brainRole);
    if (userSessionId(request.brainRole) && !cfg.value.userSessions?.some(row => row.id === request.brainRole))
      return modelFailure('brain.session.missing','找不到此会话','核对会话编号');
    const selection = choice;
    if (request.brainRole === 'conversation') {
      const edit = presetDefinition('conversation',cfg.value.presetEdits);
      request = {...request,messages:renderSessionMessages('conversation',edit,request.messages)};
    }
    let selectedChoice = selection;
    if (request.expectedSelection) {
      const expected = request.expectedSelection;
      if (expected.source !== choice.source || (!expected.provider || !expected.model || choice.provider && (expected.provider !== choice.provider || expected.model !== choice.model)))
        return modelFailure('brain.selection.changed', '大脑模型已变化，本次尚未调用', '刷新大脑状态并重新确认文字使用后提交');
      // 跟随宿主的选择也固定为用户确认的这一对模型；不在异步等待后悄悄换模型。
      selectedChoice = { ...selection, provider: expected.provider, model: expected.model };
    }
    const cancellation = new AbortController();
    const signal = AbortSignal.any([cancellation.signal, ...(lifetime ? [lifetime.signal] : []), ...(request.signal ? [request.signal] : [])]);
    pending++;
    const work = (async () => {
      try {
        const port = hostModel;
        if (!port?.complete) return modelFailure('brain.host.unavailable', '宿主没有提供模型接口', '在宿主中选择可用模型');
        const result = await modelRequest((signal) => port.complete({ ...request, selection: selectedChoice, signal }), { signal, timeoutMs: choice.timeoutMs });
        lastError = result?.error ?? null;
        if (!result?.error && result?.model) lastModel = result.model;
        return result;
      } catch (error) {
        const out = error?.code === 'model.timeout'
          ? modelFailure('model.timeout', '模型请求超时，结果未知', '可重新发起；服务商可能已经计费', true)
          : signal.aborted ? modelFailure('model.cancelled', '模型请求已取消，结果未知', '需要时重新发起；不会自动重试')
          : modelFailure('model.failed', '模型调用未完成', '检查模型服务及配置后重试', true);
        lastError = out.error;
        return out;
      } finally { pending--; }
    })();
    const call = { cancellation, work };
    calls.add(call);
    try { return await work; } finally { calls.delete(call); }
  }
  function userSessions() { return config.read().userSessions ?? []; }
  async function runSession(id, text, signal) {
    if (typeof text !== 'string') return modelFailure('brain.session.input','会话需要文字输入','传入文字或序列化的节点数据');
    const cfg = read();
    if (!cfg.ok) return cfg;
    const session = cfg.value.userSessions?.find(row => row.id === id);
    if (!session) return modelFailure('brain.session.missing','找不到此会话','在大脑中核对会话编号');
    const messages = [];
    if (session.prompt) messages.push({role:'system',content:session.prompt});
    messages.push({role:'user',content:renderInput(session.variableTemplate,text)});
    return run({brainRole:id,messages,tools:[],signal});
  }
  const readSessionPrompt = role => presetDefinition(role,config.read().presetEdits);
  return { status, userSessions, runSession, readSessionPrompt, readRoleSelection(role) { const routes = config.read().roleModels; return routes && typeof role === 'string' && Object.hasOwn(routes,role) ? routes[role] : null; }, model: { readSessionPrompt, complete: (req) => run(req) },
    configure(patch) {
      if (pending) return { ok: false, ...modelFailure('brain.busy', '模型调用期间不能切换配置', '等待当前请求结束后保存', true) };
      const out = config.save(patch);
      if (out.ok) { statusGeneration++; lastError = null; lastModel = null; }
      return out;
    },
    start() { if (!lifetime) { statusGeneration++; lifetime = new AbortController(); } },
    async close() {
      statusGeneration++;
      lifetime?.abort(); lifetime = null;
      for (const call of calls) call.cancellation.abort();
      await Promise.allSettled([...calls].map((call) => call.work));
    },
    async test({ signal } = {}) {
      const result = await run({ messages: [{ role: 'user', content: '请只回复：连接成功' }], tools: [], signal }, true);
      return result.error ? { ok: false, error: result.error } : { ok: true, ...result };
    },
  };
}
