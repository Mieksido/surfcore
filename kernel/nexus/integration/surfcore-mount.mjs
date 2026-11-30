import {bindingIssue, bindingError} from './binding-issue.mjs';
import {createNexusOwner} from './surfcore-owner.mjs';
import {createNexusRuntimeHost} from './surfcore-runtime.mjs';

// The host may register or replace the service while its kernel is running.
export function mountNexusHost(dataDir, sourceOrLookup, hostPorts = {}) {
  const lookup = typeof sourceOrLookup === 'function' ? sourceOrLookup : () => sourceOrLookup;
  let disposed = false;
  let activeRuntime = null;
  let watch = null;
  const runtimeHost = createNexusRuntimeHost(createNexusOwner(dataDir,hostPorts), (kernel, isCurrentRuntime) => {
    const current = watch;
    if (current?.unavailable) throw Object.assign(Error('宿主授权服务暂不可用'), {code:'nexus.binding.unavailable',cause:current.error});
    if (disposed || !current?.source) throw Object.assign(Error('尚未绑定当前人格的云会话'), {code:'nexus.session.unbound'});
    const isHostCurrent = () => isCurrentRuntime() && ownsSource(current);
    const practicePorts = Object.freeze({
      bindKernelCapability(target,current) {
        if(!isHostCurrent()) return null;
        return hostPorts.bindKernelCapability?.(target,()=>isHostCurrent() && current());
      },
      ...(typeof hostPorts.bindPracticeCapability === 'function' && {
        bindPracticeCapability(target, toParameters) {
          if (!isHostCurrent()) return null;
          const handle = hostPorts.bindPracticeCapability(target, toParameters);
          if (!handle) return null;
          return Object.freeze({deliver(step, {isAuthorized, signal, workspace} = {}) {
            return handle.deliver(step, {signal, workspace, isAuthorized:() => isHostCurrent() && isAuthorized?.() === true});
          }});
        },
      }),
    });
    let binding;
    try { binding = current.source.resolve(kernel, practicePorts); }
    catch (cause) {
      if (bindingIssue(cause?.code)) throw cause;
      throw Object.assign(Error('宿主授权服务暂不可用'), {code:'nexus.binding.unavailable',cause});
    }
    if (!binding) {
      const issue = bindingIssue(current.source.getUnavailableCode?.());
      throw bindingError(issue?.code ?? 'nexus.session.unbound');
    }
    const sessionOptions=hostPorts.bindPersona ? hostPorts.bindPersona(binding.sessionOptions) : binding.sessionOptions;
    return {...binding,sessionOptions,isHostCurrent:() => isHostCurrent() && (!binding.isGrantCurrent || binding.isGrantCurrent())};
  }, ensureBinding);

  function readSource() {
    try { return {source:lookup() ?? null,lookupFailed:false}; }
    catch (error) { return {source:null,lookupFailed:true,error}; }
  }

  function ownsSource(current) {
    return !disposed && watch === current && activeRuntime === current.runtime &&
      Boolean(current.source) && readSource().source === current.source;
  }

  function openWatch(snapshot) {
    const current = {runtime:activeRuntime,...snapshot,unavailable:snapshot.lookupFailed};
    watch = current;
    try {
      if (!current.source) return current;
      if (typeof current.source.resolve !== 'function' || typeof current.source.subscribe !== 'function') throw Error('invalid Nexus binding service');
      const release = current.source.subscribe(() => {
        if (current.release && ownsSource(current)) return runtimeHost.refreshBinding();
      });
      if (typeof release !== 'function') throw Error('Nexus binding service must return an unsubscribe function');
      current.release = release;
    } catch (error) {
      current.unavailable = true;
      current.error = error;
    }
    return current;
  }

  function ensureBinding() {
    if (disposed || !activeRuntime) return;
    const next = readSource();
    const previous = watch;
    if (previous?.source === next.source && previous.lookupFailed === next.lookupFailed &&
        (!previous.unavailable || next.lookupFailed || previous.pending)) return previous.pending;
    const current = openWatch(next);
    // Retire the old owner synchronously before a request can access its generation.
    let refresh;
    try { refresh = runtimeHost.refreshBinding(); }
    catch (error) { refresh = Promise.reject(error); }
    const release = Promise.resolve().then(() => previous?.release?.());
    const pending = Promise.allSettled([previous?.pending,refresh,release]).then(results => {
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, 'Nexus host binding refresh failed');
    });
    current.pending = pending;
    const clear = () => { current.pending = undefined; };
    pending.then(clear,clear);
    return pending;
  }

  function detachWatch(runtime) {
    if (activeRuntime !== runtime) return;
    activeRuntime = null;
    const current = watch;
    watch = null;
    return current;
  }

  async function releaseWatch(current) {
    if (!current) return;
    try { await current.release?.(); }
    finally { await current.pending; }
  }

  const host = {...runtimeHost,
    register(ports) { return runtimeHost.register({...ports,ensureBinding}); },
    bindRuntime(options) {
      const runtime = runtimeHost.bindRuntime(options);
      return {...runtime,system:{...runtime.system,
        async start(context) {
          activeRuntime = runtime;
          openWatch(readSource());
          try { return await runtime.system.start(context); }
          catch (error) { await releaseWatch(detachWatch(runtime)); throw error; }
        },
        async stop() {
          const current = detachWatch(runtime);
          try { return await runtime.system.stop(); }
          finally { await releaseWatch(current); }
        },
      }};
    },
  };
  return {host,async dispose() {
    if (disposed) return;
    disposed = true;
    const current = detachWatch(activeRuntime);
    try { await runtimeHost.refreshBinding(); }
    finally { await releaseWatch(current); }
  }};
}
