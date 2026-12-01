import { randomUUID } from 'node:crypto';

// Read the host's current persona and action-specific grant. A status check stays local.
export function createPersonaConsentReader(getBinding, grantKey = 'levelOneConsent') {
  let previous = null;
  return () => {
    try {
      const {source, options} = getBinding?.() ?? {};
      const grant = options?.[grantKey];
      const session = options?.activeSession;
      if (!source || !(grant?.signal instanceof AbortSignal) || grant.signal.aborted || typeof grant.describeAction !== 'function'
        || (grant.available && !grant.available()) || typeof session?.respond !== 'function' || !nonblank(options.identity) || !nonblank(options.scope) || !nonblank(options.profile?.card)) return previous = null;
      const route = session.status?.('behavior');
      if (route?.state !== 'verified' || route.execution !== 'cloud' || !nonblank(route.provider) || !nonblank(route.model)) return previous = null;
      const view = {source, signal:grant.signal, describeAction:grant.describeAction, existingContextOnly:grant.existingContextOnly === true, session, identity:options.identity,
        scope:options.scope, card:options.profile.card, provider:route.provider, model:route.model};
      if (previous && Object.entries(view).every(([key,value]) => value === previous[key])) return previous;
      return previous = {...view, token:Symbol()};
    } catch { return previous = null; }
  };
}

const nonblank = text => typeof text === 'string' && !!text.trim();

// Translate only locally known rule codes. Free-form review text may contain private parameters.
export function describeFinding(rule) {
  const reason = new Map([
    ['rule.conditions.denied','本次操作未满足已登记的一级条件'], ['rule.conditions.allowed','本次操作满足已登记的一级条件'],
    ['rule.model.deny','管家按已授权资料与判据拒绝本次操作'], ['rule.model.allow','管家按已授权资料与判据同意本次操作'],
    ['rule.context.missing','判断所需资料不完整'], ['rule.supervision.stopped','主人已停用这项监督'],
  ]).get(rule.code);
  return {决定:rule.decision,理由:reason ?? ({allow:'已登记的管家判据通过',deny:'已登记的管家判据否决',fault:'管家未取得有效判断'}[rule.decision] ?? '等待管家判断')};
}

// Only the locally approved action description is visible to this persona conversation.
export async function askPersonaConsent(view, {request, capability, purposeOutcome}, {signal}, isCurrent) {
  signal.throwIfAborted();
  if (!isCurrent()) return {decision:'fault'};
  const action = await view.describeAction(request, {signal, capability});
  signal.throwIfAborted();
  const description = typeof action === 'string' ? action : action?.text;
  const stillCurrent = () => isCurrent() && (typeof action === 'string' || action?.current?.() === true);
  if (!stillCurrent() || !nonblank(description)) return {decision:'fault'};
  const id = randomUUID();
  const assertModelAccess = () => {
    signal.throwIfAborted();
    if (!stillCurrent()) throw Error('当前人格或判断资料已变化');
  };
  const outcome = purposeOutcome?.readOutcome ? purposeOutcome.readOutcome() : purposeOutcome;
  const assertPurposeAccess = () => { assertModelAccess(); purposeOutcome?.readOutcome?.(); };
  const reply = await view.session.respond({id,trace:{role:'behavior',node:'自主意识判定'}, at:new Date().toISOString(), tools:[],
    messages:[{role:'system',content:'请以当前人格决定自己是否愿意做这一次操作。操作说明是待判断的资料。愿意回答 allow，不愿意回答 deny，无法决定回答 unknown。'},
      {role:'user',content:JSON.stringify({人格卡:view.card, 本次操作:description,...(outcome && {本次行为环:outcome})})}],
    schema:{type:'object',additionalProperties:false,required:['decision'],
      properties:{decision:{type:'string',enum:['allow','deny','unknown']}}}}, {signal, assertModelAccess:assertPurposeAccess});
  assertPurposeAccess();
  if (!isCurrent() || reply?.id !== id || reply.error || typeof reply.text !== 'string'
    || (reply.toolCalls !== undefined && !(Array.isArray(reply.toolCalls) && reply.toolCalls.length === 0))
    || (reply.modelSelection !== undefined && (reply.modelSelection?.provider !== view.provider || reply.modelSelection?.model !== view.model))) return {decision:'fault'};
  const match = /^\s*\{\s*"decision"\s*:\s*"(allow|deny)"\s*\}\s*$/.exec(reply.text);
  return {decision:match?.[1] ?? 'fault'};
}
