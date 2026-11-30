// The host publishes a new grant before notifying its listeners. Scoping the session to that
// notification also supports hosts which construct a new model session on each resolve().
export function createHostPersonaReader(getOwner, onCleanupError = () => {}) {
  let current;
  function releaseSubscription(release) {
    try { release?.(); } catch { onCleanupError(); }
  }
  function detach() {
    const old = current;
    current = undefined;
    if (!old) return;
    old.lifetime.removeEventListener('abort', old.onStop);
    old.lease.abort();
    releaseSubscription(old.release);
  }
  function read(kernel, lifetime) {
    let owner;
    try { owner = getOwner(); } catch { detach(); return null; }
    const id = owner?.[Symbol.for('cordis.original')] ?? owner;
    if (current && (id !== current.id || lifetime !== current.lifetime || kernel !== current.kernel)) detach();
    if (!kernel || lifetime.aborted || typeof owner?.resolve !== 'function') {
      detach();
      return null;
    }
    // An older provider with no notification contract is polled afresh on every check.
    if (typeof owner.subscribe !== 'function') {
      detach();
      return {source:id, options:owner.resolve(kernel)?.sessionOptions};
    }
    if (!current) {
      const slot = {id, kernel, lifetime, lease:new AbortController()};
      current = slot;
      slot.onStop = () => { if (current === slot) detach(); };
      lifetime.addEventListener('abort', slot.onStop, {once:true});
      try {
        const release = owner.subscribe(() => {
          if (current !== slot) return;
          const previous = slot.lease;
          slot.lease = new AbortController();
          slot.snapshot = undefined;
          previous.abort();
        });
        if (typeof release !== 'function') throw Error('Missing persona subscription cleanup');
        if (current !== slot) { releaseSubscription(release); return null; }
        slot.release = release;
      } catch (error) { if (current === slot) detach(); throw error; }
    }
    const slot = current;
    if (!slot.release) return null; // A provider may call back before subscribe() returns.
    if (slot.snapshot !== undefined) return slot.snapshot;
    const lease = slot.lease;
    const options = owner.resolve(kernel)?.sessionOptions;
    if (current !== slot || slot.lease !== lease || lease.signal.aborted) return null;
    const grants = {};
    for (const key of ['levelOneConsent', 'levelTwoConsent']) {
      const grant = options?.[key];
      if (grant?.signal instanceof AbortSignal) grants[key] = {describeAction:grant.describeAction, available:grant.available, existingContextOnly:grant.existingContextOnly, signal:AbortSignal.any([grant.signal, lease.signal])};
    }
    if (!Object.keys(grants).length) return null;
    const {identity, scope, profile, activeSession} = options;
    slot.snapshot = {source:lease, options:{identity, scope, profile, activeSession, ...grants}};
    return slot.snapshot;
  }
  return {read, close:detach};
}
