/** 宿主通用装配：只调用包的小适配器入口；业务仍经过既有 runtime。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { plainDirectory } from '../kernel/store/snapshot-files.js';
import { butlerCanonical } from '../kernel/butler/manifest.js';
import { validExtensionEntry } from './extension-entry-contract.mjs';
import { managedCapabilityPack } from './extension-capability-port.mjs';
import { composeExtensionOwner } from './extension-owner.mjs';
import { createExtensionMediaIngress } from './extension-media-ingress.mjs';
import { extensionFailure as fail } from './extension-inspect.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && value.trim() === value;
function mkdir(dir) {
  const missing = []; let p = dir;
  while (!fs.existsSync(p)) { missing.push(p); p = path.dirname(p); }
  plainDirectory(p);
  for (const child of missing.reverse()) { fs.mkdirSync(child); plainDirectory(child); }
}
function receptionOf(value) {
  const r = JSON.parse(butlerCanonical(value));
  const list = (v, max) => Array.isArray(v) && v.length > 0 && v.length <= max
    && v.every(text) && new Set(v).size === v.length;
  if (!r || Object.keys(r).some(k => !['accountId', 'channels', 'types'].includes(k))
    || !text(r.accountId) || !list(r.channels, 128) || !list(r.types, 32)
    || r.types.some(t => t.startsWith('surfcore.gate.') || t === 'decision.requested'))
    throw Error('invalid reception declaration');
  return r;
}

/** Resolver is read-only: status never imports code, creates directories or invokes a factory. */
export function createExtensionAssemblyResolver({ installer, dir, getKernel, invokeKernel, allowIngressReceipt, ingestRecognized, flowLibrary }) {
  const root = path.resolve(dir);
  return row => {
    if (!validExtensionEntry(row.assembly)) return null;
    const identity = structuredClone(row.identity), packId = row.packId, digest = row.digest;
    const lifetime = new AbortController();
    let receiver, source, sessionCurrent, active = false, constructed = false;
    const current = () => {
      if (!active || !sessionCurrent?.()) return false;
      const state = installer.status();
      return state.ok === true && state.packages.some(p => p.packId === packId && p.digest === digest);
    };
    return {
      assemble(namespace, ports, snapshot) {
        if (constructed) throw Error('assembly already used'); constructed = true;
        const checked = installer.resolveInstalled(row);
        if (!checked.ok || !validExtensionEntry(checked.assembly)
          || typeof namespace.createExtension !== 'function') throw Error('entry unavailable');
        const base = path.join(root, hash(packId)), dataDir = path.join(base, 'module');
        mkdir(dataDir);
        // No kernel/butler/receiver callback is handed to extension code.
        // Constructor and module evaluation must be side-effect free; acquire resources in open.
        const options = {authority:structuredClone(ports.authority), manifestDigest:ports.manifestDigest, dataDir};
        // Existing packs may enumerate their three construction fields. Expose the new method by name.
        if (flowLibrary) Object.defineProperty(options, 'listInformationFlows', {
          value:() => flowLibrary.list().map(({id,name}) => ({id,name})),
        });
        const built = namespace.createExtension(options);
        if (built && typeof built.then === 'function') {
          void Promise.resolve(built).catch(() => {}); throw Error('async constructor');
        }
        const inventory = installer.readCapabilities({packId,digest});
        if (!inventory.ok || !snapshot?.ok || snapshot.digest !== digest) throw Error('capability inventory changed');
        sessionCurrent = ports.isActive;
        const managed = managedCapabilityPack(built, snapshot, inventory.capabilities, {
          ...ports, isActive: () => ports.isActive() && current(),
        });
        const owner = composeExtensionOwner({...built,pack:managed});
        let closing;
        return { ...owner,
          async open(ctx) {
            // Validate after session ownership, so invalid reception still closes all companions.
            const reception = receptionOf(built.reception);
            source = Object.freeze({kind:'module',packId,digest,accountId:reception.accountId});
            const eventsDir = path.join(base, 'receipts', hash(reception.accountId)); mkdir(eventsDir);
            receiver = createExtensionMediaIngress({ dir: eventsDir,
              source: { packId, accountId: reception.accountId, digest, stamp: identity.publisher + '@' + identity.name },
              accepts: event => reception.channels.includes(event.from.channel) && reception.types.includes(event.type),
              isCurrent: current, getKernel, ingestRecognized, resolveFlow:flowLibrary?.resolve,
              allowIngressReceipt: request => allowIngressReceipt?.({...request,source}) === true });
            active = true;
            return owner.open(ctx);
          },
          close() {
            active = false;
            lifetime.abort();
            return closing ??= owner.close();
          },
        };
      },
      onEvent(event) {
        if (!current() || !receiver) return { status: 'unconfirmed', ...fail('assembly.closed',
          '扩展接收实例已关闭或安装身份变化', '保留原事实，确认当前安装与账号后再投递，不重复平台动作') };
        if (event.type === 'surfcore.kernel.invoke') {
          if (typeof invokeKernel !== 'function' || event.from?.adapter !== identity.publisher+'@'+identity.name)
            return fail('kernel.unavailable','内核调用来源或服务未就绪','请刷新扩展状态');
          const signal = AbortSignal.any([lifetime.signal,AbortSignal.timeout(45000)]);
          return invokeKernel({id:event.abilityId,parameters:event.parameters,source,isCurrent:current,signal});
        }
        return receiver.receive(event);
      },
    };
  };
}
