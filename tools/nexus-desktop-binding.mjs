import {lstatSync,readFileSync,watchFile,unwatchFile} from 'node:fs';
import {createDshNexusBinding} from './dsh-nexus-binding.mjs';
import {desktopGrant} from './nexus-desktop-grant.mjs';

export function createDesktopWorldviewEmbedding(getModels) {
  function localModel(models, space) {
    return models.list(space).local.find(model => model.modelSpace === space && (
      (model.managed && !model.endpoint) || /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(model.endpoint)
    ));
  }
  return {
    has:space => getModels().has(space),
    isLocal:space => Boolean(localModel(getModels(), space)),
    embed(texts, {modelSpace, signal, beforeSend, independent}) {
      const models = getModels();
      const send = () => beforeSend() && !signal?.aborted
        ? models.embed(texts, {modelSpace,signal}) : {ok:false};
      const local = independent && localModel(models, modelSpace);
      if (!local?.managed || local.status === 'running') return send();
      if (!beforeSend() || signal?.aborted) return {ok:false};
      // The shared model registry releases only the process acquired by this request.
      return models.withRuntime(modelSpace, send, {signal});
    },
  };
}

// This host-owned file is read only. Same-origin web requests and module ZIPs never write it.
export function openDesktopNexusBinding(file,modelPort,onError=()=>{},readRoleSelection,readCard,hasGateFlow,readSessionPrompt) {
  let generation, lease, grant, expiry, retryTimer, pending;
  let personaCore;
  let closed = false, retryAfter = 0, unavailableCode = null;
  const listeners = new Set();
  function stamp() {
    try {
      const s = lstatSync(file, {bigint:true});
      if (!s.isFile() || s.size > 256000n) return 'invalid';
      return [s.dev,s.ino,s.ctimeNs,s.mtimeNs,s.size].join('/');
    } catch (error) { return error.code === 'ENOENT' ? 'missing' : 'unreadable'; }
  }
  function notify() {
    for (const fn of listeners) {try {Promise.resolve(fn()).catch(onError);} catch(error) {onError(error);}}
  }
  function retire() {
    clearTimeout(expiry);
    clearTimeout(retryTimer);
    personaCore = undefined;
    grant = undefined;
    lease?.abort();
    lease = undefined;
  }
  function refresh() {
    const id = stamp();
    if (closed || (id === generation && !(retryAfter && Date.now() >= retryAfter))) return;
    retire();
    generation = id;
    retryAfter = 0;
    unavailableCode = null;
    const controller = lease = new AbortController();
    const current = () => !closed && lease === controller && !controller.signal.aborted && stamp() === id;
    function unavailable(code, retry = false) {
      if (!current()) return;
      unavailableCode = code;
      if (retry) {
        retryAfter = Date.now() + 30000;
        if (listeners.size) {
          retryTimer = setTimeout(refresh, 30000);
          retryTimer.unref?.();
        }
      }
      notify();
    }
    // Card presence is a local fact even while the model catalogue is unavailable.
    function readDocument() {
      if (id === 'missing') return {issue:'nexus.grant.missing'};
      if (id === 'invalid') return {issue:'nexus.grant.invalid'};
      if (id === 'unreadable') return {issue:'nexus.grant.unreadable',retry:true};
      let content;
      try { content = readFileSync(file,'utf8'); }
      catch { return {issue:'nexus.grant.unreadable',retry:true}; }
      try {
        const doc = JSON.parse(content.replace(/^\uFEFF/,''));
        const candidate = desktopGrant(doc,{current,signal:controller.signal,onError,readRoleSelection,readCard,hasGateFlow,readDefaultSelection:()=>modelPort.currentSelection?.()});
        if (Date.now() >= doc.expiresAt) return {issue:'nexus.grant.expired'};
        return {doc,candidate};
      } catch { return {issue:'nexus.grant.invalid'}; }
    }
    const {issue,retry,doc,candidate} = readDocument();
    const permanent = doc?.schema === 'surfcore.nexus-owner/2';
    if (permanent) personaCore = () => {
      const card = current() && readCard?.();
      return card ? {identity:'local-persona',profile:{card:card.text}} : null;
    };
    else if (doc) personaCore = () => current() && Date.now() < doc.expiresAt
      ? {identity:doc.identity,profile:{card:doc.card}} : null;
    pending = Promise.resolve().then(async () => {
      if (!current()) return;
      if (issue) return unavailable(issue,retry);
      if (!permanent) {
        let route;
        try { route = await modelPort.status(doc.model); }
        catch { return unavailable('nexus.grant.model-unavailable', true); }
        if (!current()) return;
        if (Date.now() >= doc.expiresAt) return unavailable('nexus.grant.expired');
        if (route?.available !== true || route.provider !== doc.model.provider || route.model !== doc.model.model) {
          return unavailable('nexus.grant.model-unavailable', true);
        }
      }
      function expire() {
        if (!current()) return;
        const remaining = doc.expiresAt - Date.now();
        if (remaining <= 0) {
          unavailableCode = 'nexus.grant.expired';
          retire();
          notify();
          return;
        }
        expiry = setTimeout(expire, Math.min(remaining,2147483647));
        expiry.unref?.();
      }
      grant = candidate;
      if (!permanent) expire();
      if (grant) notify();
    }).catch(() => { if (current()) { unavailable('nexus.binding.unavailable', true); onError(Error('Nexus 人格授权资料暂不可用')); } });
    if (listeners.size) queueMicrotask(() => {if (current() && !unavailableCode && !grant) notify();});
  }
  function readGrant() { if (closed) return null; refresh(); return grant ?? null; }
  function subscribe(fn) {
    if (!listeners.size) watchFile(file,{interval:500,persistent:false},refresh);
    listeners.add(fn);
    refresh();
    return () => {listeners.delete(fn); if (!listeners.size) unwatchFile(file,refresh);};
  }
  const binding = Object.freeze({...createDshNexusBinding(modelPort,{readGrant,subscribe,readSessionPrompt}),
    getUnavailableCode: () => closed ? null : unavailableCode,
  });
  return {binding,readPersonaCore() {refresh(); return personaCore?.() ?? null;},ready:async () => {if (retryAfter) retryAfter = 1; refresh(); await pending;},
    close() {closed=true; retire(); unwatchFile(file,refresh); listeners.clear();}};
}
