/** 大脑选择的唯一写者。历史直连配置只读，等待主人重新选择。 */
import { readUserSessions, editUserSession, readPresetEdits, editPreset } from './user-sessions.js';
import { createStore } from '../store/persist.js';

const defaults = () => ({ version: 1, enabled: true, source: 'host', provider: '', model: '',
  timeoutMs: 60000, maxOutputTokens: 2048, temperature: 0.8 });

export function validateBrainConfig(raw) {
  const fail = (message, hint) => ({ ok: false, error: { code: 'brain.config.invalid', message, hint, retryable: false } });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.source !== 'host' || raw.endpoint || raw.apiKey) return fail('模型来源无效', '请在宿主可用模型中选择');
  if (typeof raw.enabled !== 'boolean') return fail('启用开关无效', '使用 true 或 false');
  const cfg = { ...defaults(), ...Object.fromEntries(Object.keys(defaults()).map((k) => [k, raw[k] ?? defaults()[k]])), version: 1 };
  for (const k of ['provider', 'model']) {
    if (typeof cfg[k] !== 'string' || cfg[k].length > 1024 || /[\r\n\0]/.test(cfg[k])) return fail('模型配置字段无效', '检查模型名称并去掉换行');
    cfg[k] = cfg[k].trim();
  }
  if (!Number.isInteger(cfg.timeoutMs) || cfg.timeoutMs < 100 || cfg.timeoutMs > 180000
    || !Number.isInteger(cfg.maxOutputTokens) || cfg.maxOutputTokens < 64 || cfg.maxOutputTokens > 8192
    || !Number.isFinite(cfg.temperature) || cfg.temperature < 0 || cfg.temperature > 2) return fail('模型参数超出范围', '超时 100–180000 毫秒，输出 64–8192 token，温度 0–2');
  if (cfg.source === 'host' && Boolean(cfg.provider) !== Boolean(cfg.model)) return fail('宿主模型选择不完整', 'provider 和 model 一起填写；都留空则跟随宿主当前选择');
  return { ok: true, value: cfg };
}

export const flowModelRoles = Object.freeze({analysis:'分析', 'worldview-training':'世界观训练', 'value-training':'价值观训练', 'ideal-training':'理想训练', behavior:'行为环（截止目的节点）', practice:'实践', expression:'大脑表达', coding:'编码会话决策', conversation:'当前对话上下文', senses:'图像与声音识别任务'});
const validPair = pair => pair && [pair.provider,pair.model].every(v => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 1024 && !/[\u0000-\u001f\u007f]/u.test(v));
const samePair = (a,b) => a.provider === b.provider && a.model === b.model;
const pairOf = ({provider,model}) => ({provider,model});
function library(raw, cfg) {
  const userSessions = readUserSessions(raw?.userSessions);
  const presetEdits = readPresetEdits(raw?.presetEdits);
  const roles = new Set([...Object.keys(flowModelRoles),...userSessions.map(row => row.id)]);
  const pairs = raw?.savedModels ?? (validPair(cfg) ? [pairOf(cfg)] : []);
  const routes = {...(raw?.roleModels ?? {})};
  // These consumers previously used the global expression model. Preserve its recipient on upgrade.
  if (raw && raw.sessionSelectionVersion === undefined && validPair(cfg)) {
    for (const role of ['expression','conversation','senses']) routes[role] ??= pairOf(cfg);
  }
  if (!Array.isArray(pairs) || pairs.length > 128 || !pairs.every(validPair) || !routes || typeof routes !== 'object' || (raw?.roleModels != null && (typeof raw.roleModels !== 'object' || Array.isArray(raw.roleModels))) ||
      !Object.entries(routes).every(([role,pair]) => roles.has(role) && validPair(pair) && pairs.some(p=>samePair(p,pair)))) throw Object.assign(Error('会话选择损坏'),{code:'brain.config.corrupt'});
  return {sessionSelectionVersion:1,...(Object.keys(presetEdits).length && {presetEdits}),...(userSessions.length && {userSessions}),savedModels:pairs.map(pairOf),roleModels:Object.fromEntries(Object.entries(routes).map(([role,pair])=>[role,pairOf(pair)]))};
}
export function publicBrainConfig(cfg) {
  return { ...cfg };
}

export function createBrainConfig({ dir }) {
  const store = createStore({ dir });
  function read() {
    const result = store.readJsonChecked('config');
    if (result.reason === 'missing') return {...defaults(),...library()};
    const raw = result.value;
    // Only an explicit owner save may move a legacy direct route to a host model.
    if (result.ok && raw?.version === 1 && raw.source === 'http') {
      const safe = validateBrainConfig({ source:'host', enabled:false, timeoutMs:raw.timeoutMs,
        maxOutputTokens:raw.maxOutputTokens, temperature:raw.temperature });
      if (safe.ok) return { ...safe.value, source:'legacy' };
    }
    const checked = validateBrainConfig(raw && { ...raw, endpoint: '', apiKey: '' });
    if (!result.ok || result.value?.version !== 1 || !checked.ok) throw Object.assign(new Error('大脑配置损坏'), { code: 'brain.config.corrupt' });
    return {...checked.value,...library(raw,checked.value)};
  }
  return { read, save(patch) {
    const lock = store.acquireLock();
    if (!lock.ok) return { ok: false, error: { code: 'brain.config.locked', message: '大脑配置正在写入', hint: '稍后重试', retryable: true } };
    try {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: { code: 'brain.config.invalid', message: '配置格式无效', hint: '提交 JSON 对象', retryable: false } };
      const current = read();
      const role = patch.forRole;
      const choices = library(current,current);
      if (patch.userSession !== undefined || patch.sessionPreset !== undefined) {
        if (current.source !== 'host' || Object.keys(patch).length !== 1) return {ok:false,error:{code:'brain.session.invalid',message:'请单独提交会话，并先选择宿主模型来源',retryable:false}};
        const rows = choices.userSessions ?? [];
        const edits = choices.presetEdits ?? {};
        const isPreset = patch.sessionPreset !== undefined;
        const result = isPreset ? editPreset(edits,patch.sessionPreset) : editUserSession(rows,patch.userSession);
        if (!result.ok) return result;
        const next = {...current,...choices,...(isPreset ? {presetEdits:edits} : {userSessions:rows})};
        store.writeJson('config',next);
        return {...result,config:publicBrainConfig(next)};
      }
      if (role !== undefined) {
        const reset = patch.provider === '' && patch.model === '';
        if (typeof role !== 'string' || (!Object.hasOwn(flowModelRoles,role) && !choices.userSessions?.some(row => row.id === role)) || current.source !== 'host' || (!reset && (!validPair(patch) || !choices.savedModels.some(p=>samePair(p,patch)))))
          return {ok:false,error:{code:'brain.session.selection.invalid',message:'会话或已保存模型无效',hint:'先保存模型，再为会话选择',retryable:false}};
        if (reset) delete choices.roleModels[role]; else choices.roleModels[role] = pairOf(patch);
        const next = {...current,...choices};
        store.writeJson('config',next);
        return {ok:true,config:publicBrainConfig(next)};
      }
      if (patch.addModel === true) {
        if (!validPair(patch) || current.source !== 'host') return {ok:false,error:{code:'brain.config.invalid',message:'请选择可用模型',retryable:false}};
        if (!choices.savedModels.some(p => samePair(p,patch))) {
          if (choices.savedModels.length >= 128) return {ok:false,error:{code:'brain.models.full',message:'已保存模型达到上限',retryable:false}};
          choices.savedModels.push(pairOf(patch));
        }
        const next = {...current,...choices};
        store.writeJson('config',next);
        return {ok:true,config:publicBrainConfig(next)};
      }
      const cfg = validateBrainConfig({ ...current, ...patch });
      if (!cfg.ok) return cfg;
      if (cfg.value.provider && !validPair(cfg.value)) return {ok:false,error:{code:'brain.config.invalid',message:'模型标识无效',hint:'重新选择宿主目录中的模型',retryable:false}};
      if (validPair(cfg.value) && !choices.savedModels.some(p=>samePair(p,cfg.value))) {
        if (choices.savedModels.length >= 128) return {ok:false,error:{code:'brain.models.full',message:'已保存模型达到上限',hint:'请选用已有条目',retryable:false}};
        choices.savedModels.push(pairOf(cfg.value));
      }
      Object.assign(cfg.value,choices);
      store.writeJson('config', cfg.value);
      return { ok: true, config: publicBrainConfig(cfg.value) };
    } catch (error) {
      return { ok: false, error: { code: error.code === 'brain.config.corrupt' ? error.code : 'brain.config.save', message: '大脑配置未保存', hint: '检查配置备份、磁盘空间和写入权限', retryable: false } };
    } finally { store.releaseLock(); }
  } };
}
