/** 根页面唯一感官快照；跨页保留任务，隐藏停轮询；不自动重新POST。 */
export function createSensesTasks({ api, environment = globalThis, intervalMs = 2000 }) {
  const doc = environment.document, listeners = new Set(), slot = 'surfcore.senses.unconfirmed', missing = new Map();
  let state = { phase: 'loading', items: [], archivedCount: 0, pendingKey: null, error: null, action: { phase: 'idle', error: null } };
  let alive = false, epoch = 0, generation = 0, timer = null, read = null, action = null, busy = false, errors = 0, misses = 0;
  const unknown = () => ({ code: 'senses.ui.unknown', message: '任务结果暂未确认', hint: '刷新核对，后端可能仍在识别；不要重复提交', retryable: true, unknown: true });
  const hidden = () => doc?.visibilityState === 'hidden';
  const emit = patch => { state = { ...state, ...patch }; listeners.forEach(fn => fn(state)); };
  const clear = () => { if (timer !== null) environment.clearTimeout(timer); timer = null; };
  const pending = key => {
    const storage = environment.sessionStorage;
    if (key) { if (!storage) throw Error('storage'); storage.setItem(slot, key); if (storage.getItem(slot) !== key) throw Error('storage'); }
    else storage?.removeItem(slot);
  };
  const schedule = ms => { clear(); if (alive && !hidden()) timer = environment.setTimeout(refresh, ms); };
  async function refresh() {
    clear(); read?.abort(); const token = ++generation;
    if (!alive || hidden()) return;
    read = new AbortController(); emit({ phase: state.items.length ? 'refreshing' : 'loading' });
    let out; try { out = await api.jobs(read.signal); } catch { out = { ok: false, error: unknown() }; }
    if (!alive || hidden() || token !== generation) return;
    read = null;
    if (out?.ok) {
      errors = 0; const items = out.data.items.slice();
      items.forEach(j => missing.delete(j.jobId));
      state.items.filter(j => j.active && !items.some(n => n.jobId === j.jobId)).forEach(j => missing.set(j.jobId, { ...j, state: 'unknown', active: false, error: unknown() }));
      items.push(...missing.values()); let pendingKey = state.pendingKey;
      if (pendingKey && items.some(j => j.requestKey === pendingKey)) { try { pending(null); pendingKey = null; misses = 0; } catch {} }
      const actionState = state.pendingKey && !pendingKey && state.action.phase === 'unknown' ? { phase: 'idle', error: null } : state.action;
      emit({ items, archivedCount: out.data.archivedCount || 0, pendingKey, action: actionState, phase: missing.size ? 'unknown' : 'ready', error: missing.size ? unknown() : null });
      if (items.some(j => j.active) || pendingKey && ++misses <= 4) schedule(intervalMs);
    } else { errors++; emit({ phase: 'unknown', error: out?.error || unknown() }); if (errors < 4 && (state.pendingKey || state.items.some(j => j.active))) schedule(intervalMs * errors); }
  }
  async function mutate(name, body) {
    if (!alive || busy || name === 'submit' && (state.pendingKey || state.phase !== 'ready' || state.items.some(j => j.active))) return null;
    if (name === 'submit') {
      try { pending(body.requestKey); } catch { const error = { ...unknown(), message: '无法保留请求编号，识别尚未提交', unknown: false }; emit({ action: { phase: 'failed', error } }); return { ok: false, error }; }
      emit({ pendingKey: body.requestKey }); misses = 0;
    }
    busy = true; const token = epoch, controller = new AbortController(); action = controller; emit({ action: { phase: 'submitting', error: null } });
    let out; try { out = await api[name](body, controller.signal); } catch { out = { ok: false, error: unknown() }; }
    if (!alive || token !== epoch) return out;
    busy = false; action = null; let pendingKey = state.pendingKey;
    if (name === 'submit' && (out?.ok || out?.error && !out.error.unknown && !out.aborted)) { try { pending(null); pendingKey = null; } catch {} }
    if (out?.ok) emit({ pendingKey, items: [out.data, ...state.items.filter(j => j.jobId !== out.data.jobId)], action: { phase: 'success', error: null } });
    else { const error = out?.error || unknown(); emit({ pendingKey, action: { phase: error.unknown || out?.aborted ? 'unknown' : 'failed', error } }); }
    await refresh(); return out;
  }
  const visibility = () => { generation++; clear(); read?.abort(); if (!hidden()) refresh(); };
  return { snapshot: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }, refresh,
    start() { if (alive) return; alive = true; epoch++; try { const key = environment.sessionStorage?.getItem(slot); if (key) emit({ pendingKey: key }); } catch {} doc?.addEventListener('visibilitychange', visibility); refresh(); },
    stop() { alive = false; epoch++; generation++; clear(); read?.abort(); action?.abort(); if (busy) emit({ action: { phase: 'unknown', error: unknown() } }); busy = false; doc?.removeEventListener('visibilitychange', visibility); },
    submit: body => mutate('submit', body), stopWaiting: id => mutate('stopWaiting', id), recoverResult: id => mutate('recoverResult', id), storeResult: id => mutate('storeResult', id), recoverMemory: id => mutate('recoverMemory', id),
    acknowledge() { if (busy) return; try { pending(null); emit({ pendingKey: null, action: { phase: 'idle', error: null } }); } catch {} },
  };
}
