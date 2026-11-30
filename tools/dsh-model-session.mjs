import {renderSessionMessages} from '../kernel/session-prompts.js';
import {sessionModelRole} from '../kernel/nexus/app/conversation-judge.mjs';
import {isDeepStrictEqual} from 'node:util';

const unknownRoute = () => Object.assign(
  Error('宿主无法确认当前模型是已授权的云端模型。'),
  {code:'nexus.model.route.unknown'},
);

function resolveRoute(resolveCloudSelection,role) {
  let route;
  try { route = resolveCloudSelection(role); }
  catch { throw unknownRoute(); }
  if (route?.execution !== 'cloud' || route?.verified !== true
    || typeof route.provider !== 'string' || !route.provider.trim()
    || typeof route.model !== 'string' || !route.model.trim()) throw unknownRoute();
  return Object.freeze({provider:route.provider,model:route.model});
}

function includeSchema(messages, schema) {
  const copy = structuredClone(messages);
  const instruction = `请只输出符合此 JSON Schema 的 JSON，不要 Markdown 或额外文字。\n${JSON.stringify(schema)}`;
  const system = copy.find(message => message.role === 'system');
  if (system) system.content = `${system.content}\n${instruction}`;
  else copy.unshift({role:'system',content:instruction});
  return copy;
}

// DSH's model selector reports provider/model registration, not execution location.
// The host must attest the exact current selection as authorized cloud execution.
export function createDshModelSession(modelPort, {resolveCloudSelection, readSessionPrompt, deferRouteCheck = false} = {}) {
  if (typeof modelPort?.complete !== 'function') throw Error('configure the host DSH model port');
  if (typeof resolveCloudSelection !== 'function') throw unknownRoute();
  if (!deferRouteCheck) resolveRoute(resolveCloudSelection);
  return Object.freeze({
    status(role) {
      const route = resolveRoute(resolveCloudSelection,role);
      return {state:'verified', execution:'cloud', provider:route.provider, model:route.model};
    },
    async respond(request, {signal,assertModelAccess} = {}) {
    signal?.throwIfAborted();
    if (typeof request?.id !== 'string' || !request.id.trim()
      || !Array.isArray(request.messages) || !request.schema || typeof request.schema !== 'object'
      || !isDeepStrictEqual(request.tools ?? [], [])) {
      throw Object.assign(Error('Nexus 判断请求格式无效。'),{code:'nexus.model.request.invalid'});
    }
    const role = sessionModelRole(request.trace);
    const selection = resolveRoute(resolveCloudSelection,role);
    const verifyPreparedSelection = () => isDeepStrictEqual(resolveRoute(resolveCloudSelection,role), selection);
    assertModelAccess?.();
    const result = await modelPort.complete({
      messages:includeSchema(renderSessionMessages(role,readSessionPrompt?.(role),request.messages),request.schema),
      tools:[],selection,signal,verifyPreparedSelection,assertModelAccess,
    });
    signal?.throwIfAborted();
    if (result?.error) throw Object.assign(Error(result.error.code ?? 'DSH cloud model request failed'),{code:result.error.code ?? 'nexus.model.failed'});
    assertModelAccess?.();
    if (result?.toolCalls?.length) throw Object.assign(Error('Nexus 判断端不接受模型工具调用。'),{code:'nexus.model.tools.unsupported'});
    if (typeof result?.text !== 'string') throw Object.assign(Error('DSH 云模型没有返回文本。'),{code:'nexus.model.incomplete'});
    // The host can revoke the selection while its stream is open.
    if (!verifyPreparedSelection()) throw unknownRoute();
    if (result.provider !== selection.provider || result.model !== selection.model) {
      throw Object.assign(Error('宿主回执中的模型与本次获准选择不符。'), {code:'nexus.model.attribution.unknown'});
    }
    return {id:request.id,text:result.text, modelSelection:{provider:result.provider, model:result.model}};
  }});
}
