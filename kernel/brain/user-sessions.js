import {officialPrompts,inputTemplate} from '../session-prompts.js';
// Definitions share the brain configuration's single writer. Flow nodes retain only the stable id.
export const userSessionId = value => typeof value === 'string' && /^user-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const cleanName = name => typeof name === 'string' && name.trim().length > 0 && name.length <= 100 && !/[\u0000-\u001f]/u.test(name);
const cleanPrompt = prompt => typeof prompt === 'string' && prompt.length <= 8000 && !prompt.includes('\0');
const valid = row => row && userSessionId(row.id) && cleanName(row.name) && cleanPrompt(row.prompt) && (row.variableTemplate === undefined || cleanPrompt(row.variableTemplate)) && Number.isSafeInteger(row.revision) && row.revision > 0;
export function readUserSessions(rows = []) {
  if (!Array.isArray(rows) || !rows.every(valid) || new Set(rows.map(row => row.id)).size !== rows.length) {
    throw Object.assign(Error('自定义会话配置损坏'), {code:'brain.config.corrupt'});
  }
  return rows.map(({id,name,prompt,variableTemplate = inputTemplate,revision}) => ({id,name,prompt,variableTemplate,revision}));
}
function failure(code, message, hint) { return {ok:false,error:{code:'brain.session.'+code,message,hint,retryable:false}}; }
export function editUserSession(rows, input) {
  if (!input || !userSessionId(input.id) || !cleanName(input.name) || !cleanPrompt(input.prompt) || !cleanPrompt(input.variableTemplate ?? inputTemplate) || !Number.isSafeInteger(input.revision) || input.revision < 0) {
    return failure('invalid','请核对会话名称和提示词','名称限 100 字，提示词限 8000 字');
  }
  const existing = rows.find(row => row.id === input.id);
  const name = input.name.trim(), prompt = input.prompt, variableTemplate = input.variableTemplate ?? existing?.variableTemplate ?? inputTemplate;
  if (existing?.name === name && existing.prompt === prompt && existing.variableTemplate === variableTemplate) return {ok:true,session:existing};
  if ((existing?.revision ?? 0) !== input.revision) return failure('conflict','会话已有更新','刷新并核对最新内容后再保存');
  const session = {id:input.id,name,prompt,variableTemplate,revision:input.revision+1};
  if (existing) Object.assign(existing,session); else rows.push(session);
  return {ok:true,session};
}

// Store only local differences so new package defaults reach untouched fields on upgrade.
export function readPresetEdits(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Object.assign(Error('官方预设配置损坏'),{code:'brain.config.corrupt'});
  const out = {};
  for (const [id, row] of Object.entries(raw)) {
    if (!Object.hasOwn(officialPrompts,id) || !Number.isSafeInteger(row?.revision) || row.revision < 1 ||
        ['prompt','variableTemplate'].some(k => Object.hasOwn(row,k) && !cleanPrompt(row[k]))) throw Object.assign(Error('会话预设配置损坏'),{code:'brain.config.corrupt'});
    out[id] = {revision:row.revision};
    for (const key of ['prompt','variableTemplate']) if (Object.hasOwn(row,key)) out[id][key] = row[key];
  }
  return out;
}
export function presetDefinition(id, edits) {
  if (!Object.hasOwn(officialPrompts,id)) return null;
  const row = edits?.[id];
  return {id, prompt:row?.prompt ?? officialPrompts[id], variableTemplate:row?.variableTemplate ?? inputTemplate,
    revision:row?.revision ?? 0, modified:row?.prompt !== undefined || row?.variableTemplate !== undefined};
}
export function editPreset(edits, input) {
  const current = input && presetDefinition(input.id,edits);
  if (!current || !Number.isSafeInteger(input.revision) || (!input.reset && (!cleanPrompt(input.prompt) || !cleanPrompt(input.variableTemplate))))
    return failure('invalid','会话或模板无效','每段最多 8000 字');
  if (input.revision !== current.revision) return failure('conflict','会话已有更新','刷新并核对最新内容后再保存');
  const row = {revision:current.revision+1};
  if (!input.reset && input.prompt !== officialPrompts[input.id]) row.prompt = input.prompt;
  if (!input.reset && input.variableTemplate !== inputTemplate) row.variableTemplate = input.variableTemplate;
  edits[input.id] = row;
  return {ok:true,session:presetDefinition(input.id,edits)};
}
