/** Small-adapter capability calls for one verified installation and one open instance. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID, verify } from 'node:crypto';
import { butlerCanonical, butlerDigest } from '../kernel/butler/manifest.js';
import { extensionFailure } from './extension-inspect.mjs';

const clone = value => JSON.parse(butlerCanonical(value));
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const failure = (code, message, status = 'failed') => ({status, ...extensionFailure('capability.' + code, message,
  '请核对能力设置和这次操作的结果，再决定如何处理。')});

function signed(value, request, role, consumed, ports) {
  try {
    const {signature, ...payload} = value, binding = value.binding;
    return value.session === ports.authority.session && value.role === role &&
      (consumed ? value.kind === 'consumed' : value.decision === 'allow') &&
      binding.requestDigest === butlerDigest(request) && binding.manifestDigest === ports.manifestDigest &&
      binding.packId === request.packId && binding.capabilityId === request.capabilityId &&
      binding.requestId === request.requestId && binding.expiresAt === request.expiresAt &&
      Date.now() < request.expiresAt && verify(null, Buffer.from(butlerCanonical(payload)),
        ports.authority.keys[role], Buffer.from(signature, 'base64'));
  } catch { return false; }
}

export function managedCapabilityPack({pack, nativeCapabilities = {}}, {directory, hasToolOverlay, assembly, packId}, inventory, ports) {
  if (typeof pack?.send !== 'function') throw Error('invalid extension pack');
  const capabilities = new Map(inventory.map(c => [c.id, c]));
  const implementations = new Map();
  for (const id of assembly.nativeEntries ?? []) {
    if (!capabilities.has(id) || !Object.hasOwn(nativeCapabilities,id) || typeof nativeCapabilities[id] !== 'function')
      throw Error('missing native capability implementation');
    implementations.set(id, () => nativeCapabilities[id]);
  }
  if (hasToolOverlay) {
    const root = path.join(directory,'user-capability-tools');
    const index = JSON.parse(fs.readFileSync(path.join(root,'index.json'),'utf8'));
    if (index.schema !== 'surfcore.capability-tools/1') throw Error('invalid tool index');
    for (const {id,implementation} of index.tools) {
      const file = path.resolve(root,implementation);
      if (!capabilities.has(id) || implementations.has(id) || !file.startsWith(root + path.sep) || !file.endsWith('.mjs')) throw Error('invalid tool entry');
      implementations.set(id, async () => (await import(pathToFileURL(file).href)).default);
    }
  }
  const pending = new Map();
  let context, closed = false;
  const live = () => !!context && !closed && ports.isActive();
  function ask(operation, request, ballots) {
    const correlationId = randomUUID();
    return new Promise(resolve => {
      const finish = value => { clearTimeout(timer); pending.delete(correlationId); resolve(value); };
      const timer = setTimeout(() => finish(null), Math.max(1, request.expiresAt - Date.now()));
      pending.set(correlationId, {operation,finish});
      const gate = {schema:'surfcore.gate/1', operation, correlationId, request, ...(ballots ? {ballots} : {})};
      Promise.resolve().then(() => live() && context.emit({type:'surfcore.gate.request', text:'', media:[], gate}))
        .then(out => { if (out === false || out?.ok === false) finish(null); })
        .catch(() => finish(null));
    });
  }
  async function invoke(id, parameters, scope, depth = 0, permitted = () => true) {
    const current = () => live() && permitted() === true;
    if (!current()) return failure('stopped','这次调用的授权或模块实例已失效');
    const cap = capabilities.get(id);
    if (!cap || !cap.enabled) return failure('disabled','这项能力未登记或已禁用');
    if (!implementations.has(id)) return failure('entry','这个原生能力没有提供可复用的调用入口');
    if (depth >= 24 || pending.size >= 64) return failure('limit','嵌套调用或等待中的判断过多');
    let request;
    try {
      request = {packId, capabilityId:id, requestId:randomUUID(), expiresAt:Date.now()+45000,
        scope:clone(scope), parameters:clone(parameters)};
      if (!record(request.scope) || !record(request.parameters)) throw Error('object expected');
    } catch { return failure('input','需要本次操作的范围和参数'); }
    if (cap.level !== 3) {
      const verdict = await ask('judge',request);
      const roles = cap.level === 1 ? ['kernel','butler'] : ['kernel'];
      if (verdict?.allowed !== true || verdict.ok !== true || verdict.ballots?.length !== roles.length ||
          !roles.every(role => verdict.ballots.some(b => signed(b,request,role,false,ports))))
        return { ...failure('judgment','本次操作未取得许可',verdict?.decision === 'deny' ? 'failed' : 'unconfirmed'), ...(verdict?.error ? {error:verdict.error} : {}) };
      if (!current()) return failure('stopped','这次调用的授权或模块实例已失效');
      const result = await ask('consume',request,verdict.ballots);
      if (!result?.ok || result.consumed !== true || !signed(result.receipt,request,'kernel',true,ports))
        return failure('consumption','本次许可消费未确认','unconfirmed');
    }
    if (!current() || Date.now() >= request.expiresAt) return failure('expired','本次调用已结束');
    let running = true;
    try {
      const execute = await implementations.get(id)();
      if (!current() || Date.now() >= request.expiresAt) return failure('expired','本次调用已结束');
      if (typeof execute !== 'function') return failure('entry','能力文件缺少执行函数');
      const nested = (next,input) => running ? invoke(next,input,request.scope,depth+1,permitted) : failure('expired','原调用已结束');
      const value = await execute(request.parameters,{invoke:nested,scope:clone(request.scope),requestId:request.requestId});
      if (current()) return {status:'delivered',value};
    } catch { /* An implementation may have acted before throwing. */ }
    finally { running = false; }
    return failure('unknown','操作结果待核对','unconfirmed');
  }
  const call = (id,parameters,scope) => invoke(id,parameters,scope);
  const invokeKernelCapability = (abilityId,parameters) => {
    if (!live()) return Promise.resolve(failure('stopped','当前模块实例已停止'));
    return context.emit({type:'surfcore.kernel.invoke',abilityId,parameters,text:'',media:[]});
  };
  return {...pack,
    open(ctx) { context = ctx; return pack.open?.({...ctx,invokeCapability:call,invokeKernelCapability}); },
    send(intent) {
      const action = intent?.action;
      if (action?.type === 'surfcore.gate.result') {
        const gate = action.gate, item = pending.get(gate?.correlationId);
        if (item && gate.schema === 'surfcore.gate/1' && item.operation === gate.operation) {
          item.finish(gate.result); return {status:'delivered'};
        }
      }
      if (intent?.kind === 'act' && action?.type === 'surfcore.practice.invoke') {
        const permitted = () => ports.deliveryGrant?.(intent)?.() === true;
        if (!live() || !permitted()) return failure('stopped','本笔实践授权已失效');
        if (capabilities.get(action.capabilityId)?.enabled !== true) return failure('disabled','这项能力未登记或已禁用');
        if (implementations.has(action.capabilityId)) return invoke(action.capabilityId,action.parameters,action.scope,0,permitted);
        // Older small adapters own the gate and implement their declared action through send.
        return pack.send({...intent,action:{capability:action.capabilityId,parameters:action.parameters}});
      }
      if (intent?.kind === 'act' && action?.type === 'surfcore.capability.invoke') return call(action.capabilityId,action.parameters,action.scope);
      return pack.send(intent);
    },
    close() { closed = true; context = null; for (const item of pending.values()) item.finish(null); return pack.close?.(); },
  };
}
