import { modelObservations, validPolicyPath } from './policy.js';
import { modelRequest } from '../expression/request.js';

const fault = code => ({ decision: 'fault', code: `rule.model.${code}` });
// Only the port's stable error codes may enter a gate receipt.
const portFaults = new Map([
  ['brain.host.unavailable', 'unavailable'], ['model.host.failed', 'unavailable'],
  ['model.unauthorized', 'unavailable'], ['model.quota', 'unavailable'], ['model.rate-limit', 'unavailable'],
  ['model.incomplete', 'incomplete'], ['model.timeout', 'timeout'], ['model.cancelled', 'cancelled'],
]);
const size = value => Buffer.byteLength(JSON.stringify(value));
import {butlerProtocol,renderInput,inputTemplate} from '../session-prompts.js';
export {butlerProtocol};

// Compile local field grants once so changes require a new session and fresh history.
function compileFieldGrants(entries) {
  if (!Array.isArray(entries)) return null;
  const grants = new Map();
  for (const entry of entries) {
    if (!entry || Object.keys(entry).length !== 3) return null;
    const { packId, capabilityId, paths } = entry;
    if (typeof packId !== 'string' || !packId.includes('/') || packId.trim() !== packId
      || typeof capabilityId !== 'string' || !/^[a-z][a-z0-9._-]{0,95}$/.test(capabilityId)
      || !Array.isArray(paths) || !paths.every(validPolicyPath)) return null;
    const key = JSON.stringify([packId, capabilityId]);
    const fields = new Set(paths.map(path => path.join('.')));
    if (grants.has(key) || fields.size !== paths.length) return null;
    grants.set(key, fields);
  }
  return grants;
}

// The host owns the configuration. Module text and request values are always data.
export function createButlerModelSession({ config, port, timeoutMs = 30000, ownerNote, readSessionPrompt }) {
  const budget = config?.inputBytes ?? 16384;
  const validText = value => typeof value === 'string' && Boolean(value.trim());
  const scoped = config?.schema === 'surfcore.butler-model/2';
  const grants = scoped ? compileFieldGrants(config.fieldGrants) : null;
  const validScope = scoped ? grants !== null : config?.schema === 'surfcore.butler-model/1' && !Object.hasOwn(config, 'fieldGrants');
  const followsHost = config?.followsHost === true && config.provider === '' && config.model === '' && typeof port?.currentSelection === 'function';
  const configured = validScope
    && (followsHost || validText(config.provider) && validText(config.model)) && validText(config.instruction)
    && Number.isSafeInteger(budget) && budget >= 1024 && budget <= 131072
    && Buffer.byteLength(config.instruction) < budget && typeof port?.complete === 'function';
  const settings = configured ? { provider: config.provider, model: config.model, temperature: 0, maxOutputTokens: 512 } : null;
  const instruction = configured ? config.instruction : '';
  let generation = 1, closed = false, active = null, history = [], pack = null;
  let lastRecipient;
  function recipient() {
    try { return followsHost ? port.currentSelection() : settings; } catch { return null; }
  }
  function rotate() {
    generation++;
    active?.abort(); active = null; history = []; pack = null;
  }
  function status() {
    return { state: closed ? 'closed' : !configured ? (config === undefined ? 'awaiting-configuration' : 'invalid-configuration')
      : followsHost && !validText(recipient()?.model) ? 'awaiting-configuration' : active ? 'judging' : 'configured', generation, retainedTurns: history.length };
  }
  function decisionProtocol(edit) {
    return (edit?.prompt ?? butlerProtocol) + (scoped ? '本次只提供本机授权的观察值。' : '');
  }
  function instructionWith(supplement) {
    return supplement ? instruction + '\n\n主人对本能力的最新判据（与上文冲突时以下文为准）。对照本次实际提供的观察值，若缺少判断所需内容，只能答 unknown：\n' + supplement : instruction;
  }
  function buildMessages({packId,capabilityId},conditions,prior,supplement,edit) {
    // One system message carries both editor sections, including the owner's newest note.
    const protocol = decisionProtocol(edit);
    return [{ role: 'system', content: protocol + '\n\n' + instructionWith(supplement) },
      { role: 'user', content: renderInput(edit?.variableTemplate ?? inputTemplate,JSON.stringify({ source: 'registered-capability-and-request', packId,
        history: { source: 'prior-model-votes', turns: prior }, capabilityId, conditions })) } ];
  }
  async function judge({ request, capability, binding }, { signal, requestCurrent }) {
    if (closed || signal.aborted || !requestCurrent() || capability.gate.level !== 1) return fault('cancelled');
    if (!configured) return fault('configuration');
    if (active) return fault('busy');
    const { packId, capabilityId } = request;
    const visiblePaths = grants?.get(JSON.stringify([packId, capabilityId]));
    if (scoped && !visiblePaths) return fault('fields.unapproved');
    const projection = modelObservations(capability.gate.policy, request, visiblePaths);
    if (projection.decision === 'fault') return projection;
    const { conditions } = projection;
    let supplement;
    try { supplement = ownerNote?.({packId,capabilityId,manifestDigest:binding?.manifestDigest}); }
    catch { return fault('owner-note'); }
    let edit;
    try { edit = readSessionPrompt?.('butler'); } catch { return fault('configuration'); }
    const messages = prior => buildMessages(request,conditions,prior,supplement,edit);
    const fresh = messages([]);
    const freshBytes = size(fresh);
    if (freshBytes > budget) return fault('input.large');
    const route = recipient();
    if (!validText(route?.provider) || !validText(route.model)) return fault('unavailable');
    const selected = { ...settings, provider:route.provider, model:route.model };
    const stillSelected = () => {
      const current = recipient();
      return current?.provider === selected.provider && current?.model === selected.model;
    };
    if ((pack !== null && pack !== packId) || (lastRecipient && (lastRecipient.provider !== selected.provider || lastRecipient.model !== selected.model))) rotate();
    lastRecipient = selected;
    let input = history.length ? messages(history) : fresh;
    if (input !== fresh && size(input) > budget) { rotate(); input = fresh; }
    const epoch = generation, controller = new AbortController();
    pack = packId; active = controller;
    const combined = AbortSignal.any([signal, controller.signal]);
    try {
      const reply = await modelRequest(s => port.complete({ selection: selected, verifyPreparedSelection:stillSelected, messages: input, tools: [], signal: s }),
        { signal: combined, timeoutMs });
      if (closed || epoch !== generation || !stillSelected() || combined.aborted || !requestCurrent()) return fault('cancelled');
      if (reply?.error) return fault(portFaults.get(reply.error.code) ?? 'response');
      if (!Array.isArray(reply?.toolCalls) || reply.toolCalls.length || typeof reply.text !== 'string' || reply.text.length > 4096) return fault('response');
      // Exact JSON shape also rejects duplicate keys and surrounding prose.
      const match = /^\s*\{\s*"decision"\s*:\s*"(allow|deny|unknown)"\s*\}\s*$/.exec(reply.text);
      let decision = match?.[1], explanation;
      if (!decision) {
        // Exactly two unique keys, in either JSON order. The original single-field votes remain readable.
        const string = '"(?:[^"\\\\\\x00-\\x1f]|\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4}))*"';
        const denial = '"decision"\\s*:\\s*"deny"', detail = '"explanation"\\s*:\\s*'+string;
        if (!new RegExp('^\\s*\\{\\s*(?:'+denial+'\\s*,\\s*'+detail+'|'+detail+'\\s*,\\s*'+denial+')\\s*\\}\\s*$').test(reply.text)) return fault('response');
        decision = 'deny';
        const text = JSON.parse(reply.text).explanation.trim();
        if (text && !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text)) explanation = text;
      }
      if (decision === 'unknown') return fault('uncertain');
      history.push({ capabilityId, decision });
      // Only the byte count accompanies the live alert. Never retain the request projection to weigh a future note.
      const detail = decision === 'deny' ? { fixedInputBytes: freshBytes - size(instructionWith(supplement)), explanation } : null;
      return { decision, code: `rule.model.${decision}`, generation: epoch, ...detail };
    } catch (error) {
      if (combined.aborted) return fault('cancelled');
      return fault(error?.code === 'model.timeout' ? 'timeout' : 'unavailable');
    }
    finally { if (active === controller) active = null; }
  }
  function fitsNote(fixedInputBytes, note) {
    return configured && Number.isSafeInteger(fixedInputBytes) && fixedInputBytes >= 0
      && fixedInputBytes + size(instructionWith(note)) <= budget;
  }
  return { judge, status, rotate, fitsNote, promptSettings:(supplement) => configured ? {instruction,effectiveInstruction:instructionWith(supplement),protocol:decisionProtocol(readSessionPrompt?.('butler')),provider:recipient()?.provider,model:recipient()?.model,inputBytes:budget} : null, current: epoch => !closed && epoch === generation,
    close() { closed = true; rotate(); } };
}
