import {bindingIssue} from './binding-issue.mjs';
// Adapt the established SurfCore runtime ports. Its clock remains the only clock.
function runtimeBinding(runtimeOptions, owner, resolveBinding, checkBinding) {
  const {kernel, system} = runtimeOptions;
  let binding, boundMode, unsubscribe, reportError, readPersonaBinding;
  let started = false;
  let generation;
  let unavailableCode = null;
  function recordBindingIssue(error) {
    if (!bindingIssue(error?.code)) throw error;
    unavailableCode = error.code;
  }
  const retiring = new Set();
  let flight = null;
  let rebind = null;
  let cleanupFailed = false;
  function pulse(current) {
    if (!current || flight) return;
    const work = Promise.resolve().then(() => current.heartbeat());
    flight = work;
    work.catch(error => {
      if (current === binding) reportError(error);
    }).finally(() => { if (flight === work) flight = null; }).catch(() => {});
  }

  async function detach() {
    const old = binding, release = unsubscribe, pending = flight;
    generation = null;
    readPersonaBinding = null;
    binding = null;
    boundMode = null;
    unsubscribe = null;
    try { old?.stop(); }
    finally {
      try { await release?.(); }
      finally { await pending?.catch(() => {}); }
    }
  }

  function retire() {
    const report = reportError;
    const work = detach(); // Invalidates the old owner synchronously, before any await.
    retiring.add(work);
    work.then(() => retiring.delete(work), error => {
      retiring.delete(work);
      cleanupFailed = true;
      report?.(error);
    }).catch(() => {});
    return work;
  }

  function syncMemoryMode() {
    if (!started || cleanupFailed) return;
    const mode = kernel.memory.mode;
    const supported = !kernel.degraded && ['narrative', 'vector'].includes(mode);
    if (binding && supported && boundMode === mode) return;
    unavailableCode = null;
    if (binding) retire();
    if (!supported) return;
    if (retiring.size) {
      // Multiple mode changes share one teardown. Re-read the live mode only
      // after both the previous subscription and its heartbeat have settled.
      if (!rebind) {
        rebind = Promise.all(retiring).then(() => {
          rebind = null;
          return syncMemoryMode();
        }, error => {
          rebind = null;
          throw error;
        });
        // The host's setMode port is synchronous. Deferred errors go to its
        // configured reporter; retire already reports cleanup failures.
        rebind.catch(error => { if (!cleanupFailed) reportError?.(error); }).catch(() => {});
      }
      return rebind;
    }
    const lease = {};
    generation = lease;
    const isCurrent = () => started && generation === lease && !kernel.degraded && kernel.memory.mode === mode;
    let config;
    try { config = resolveBinding(kernel, isCurrent); }
    catch (error) { generation = null; recordBindingIssue(error); return; }
    if (!config) { generation = null; return; }
    const {sessionOptions, subscribe, subscribePractice, readPracticeStatus, onError, isHostCurrent = () => true} = config;
    if (typeof onError !== 'function') { generation = null; throw Error('configure Nexus error reporting'); }
    reportError = onError;
    try {
      binding = owner.start(kernel, {...sessionOptions,readPracticeStatus,isHostCurrent,onError});
    } catch (error) {
      generation = null;
      recordBindingIssue(error);
      reportError(error);
      return;
    }
    boundMode = mode;
    const releases = [];
    unsubscribe = async () => {
      const errors = [];
      for (const release of releases.reverse()) {
        try { await release(); } catch (error) { errors.push(error); }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, 'Nexus host subscription cleanup failed');
    };
    const addSubscription = (release, label) => {
      if (typeof release !== 'function') throw Error(label + ' must return a cleanup function');
      releases.push(release);
    };
    try {
      const current = binding;
      const ingest = record => {
        if (binding === current && isHostCurrent()) current.ingest(record);
      };
      if (subscribe) {
        addSubscription(subscribe(ingest), 'memory subscription');
      } else if (typeof kernel.subscribeMemory === 'function') {
        const viewer = {...sessionOptions.viewer, channelId:sessionOptions.scope, isAdmin:false};
        addSubscription(kernel.subscribeMemory(viewer, ingest, onError), 'memory subscription');
      } else {
        throw Error('configure a scoped host memory subscription');
      }
      if (subscribePractice !== undefined) {
        if (typeof subscribePractice !== 'function') throw Error('practice subscription must be a function');
        addSubscription(subscribePractice((stepId, observation) => {
          if (binding !== current || !isHostCurrent()) return false;
          try { return current.observe(stepId, observation); }
          catch (error) { onError(error); return false; }
        }), 'practice subscription');
      }
      // The level-one gate shares this generation and its authorized session.
      const persona = {source:lease, options:sessionOptions, ingestRecognized(record,flow) {
        if (isCurrent() && isHostCurrent()) return current.ingestRecognized?.(record,flow);
      }};
      readPersonaBinding = () => isCurrent() && isHostCurrent() ? persona : null;
    } catch (error) {
      retire();
      throw error;
    }
  }

  async function shutdown() {
    started = false;
    unavailableCode = null;
    if (binding) retire();
    await Promise.all(retiring);
  }

  const options = {...runtimeOptions, kernel:{
    get memory() { return kernel.memory; },
    get degraded() { return kernel.degraded; },
    save:() => kernel.save(),
    ...(kernel.snapshot && {snapshot:() => kernel.snapshot()}),
    ...(kernel.flushVectors && {flushVectors:() => kernel.flushVectors()}),
    async tick() {
      const current = binding;
      const result = await kernel.tick();
      if (checkBinding) {
        Promise.resolve().then(checkBinding).catch(error => reportError?.(error)).catch(() => {});
      }
      if (current === binding && !kernel.degraded && !result?.error) pulse(current);
      return result;
    },
  }, system:{
    async start(context) {
      const packs = await system.start(context);
      started = true;
      try { await syncMemoryMode(); }
      catch (error) {
        try { await shutdown(); } finally { await system.stop(); }
        throw error;
      }
      return packs;
    },
    // runtime invokes flush before stop; cancel judgments before waiting on the host.
    async flush() { try { await shutdown(); } finally { await system.flush?.(); } },
    async stop() { try { await shutdown(); } finally { await system.stop(); } },
  }};
  // A host identity, persona card, authorization or conversation can change while
  // the memory mode stays the same. Retire immediately, then resolve the latest
  // host configuration after all work for the previous binding has drained.
  function refreshBinding() {
    if (binding) retire();
    return syncMemoryMode();
  }
  return {options, syncMemoryMode, refreshBinding, getUnavailableCode: () => unavailableCode,
    readPersonaBinding: currentKernel => currentKernel === kernel ? readPersonaBinding?.() ?? null : null};
}

export function withNexusRuntime(options, config) {
  return runtimeBinding(options, config.owner, () => config).options;
}

// Used by the startup patch and the UI patch as a single host-owned object.
// Resolve the configured identity and its permissions afresh on each kernel start.
export function createNexusRuntimeHost(owner, resolveBinding, checkBinding) {
  let runtime;
  return {...owner, getUnavailableCode: () => runtime?.getUnavailableCode(), register(ports) {
    return owner.register({...ports, getUnavailableCode: () => runtime?.getUnavailableCode()});
  }, bindRuntime(options) {
    runtime = runtimeBinding(options, owner, resolveBinding, checkBinding);
    return runtime.options;
  }, readPersonaBinding(kernel) { return runtime?.readPersonaBinding(kernel) ?? null; },
  syncMemoryMode() { return runtime?.syncMemoryMode(); },
  refreshBinding() { return runtime?.refreshBinding(); }};
}
