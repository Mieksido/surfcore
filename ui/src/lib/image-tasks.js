/** 单一任务数据更新器：页面和后台卡共享；不依赖React，不自动重复POST。 */
export function createImageTasks({ api, environment = globalThis, intervalMs = 2000 }) {
  const listeners = new Set(), missingJobs = new Map(), doc = environment.document;
  const pendingSlot = 'surfcore.image.unconfirmed';
  let state = { phase: 'loading', items: [], archivedCount: 0, error: null, at: 0, action: { phase: 'idle', error: null }, pendingKey: null };
  let alive = false, generation = 0, lifetime = 0, timer = null, request = null, actionController = null, busy = false, failures = 0;
  const hidden = () => doc?.visibilityState === 'hidden';
  const emit = patch => { state = { ...state, ...patch }; for (const fn of listeners) fn(state); };
  const clear = () => { if (timer !== null) environment.clearTimeout(timer); timer = null; };
  const unknown = () => ({ code: 'image.ui.network', message: '任务状态暂未确认', hint: '后端可能仍在运行；刷新任务核对，不要重复生成', retryable: true, unknown: true });
  const storePending = key => {
    const storage = environment.sessionStorage;
    if (key === null) storage?.removeItem(pendingSlot);
    else { if (!storage) throw Error('storage'); storage.setItem(pendingSlot, key); if (storage.getItem(pendingSlot) !== key) throw Error('storage'); }
  };
  const schedule = delay => { clear(); if (alive && !hidden()) timer = environment.setTimeout(refresh, delay); };
  async function refresh() {
    clear(); request?.abort();
    const token = ++generation;
    if (!alive || hidden()) return null;
    const ctrl = new AbortController(); request = ctrl;
    emit({ phase: state.items.length ? 'refreshing' : 'loading' });
    let out;
    try { out = await api.jobs(ctrl.signal); } catch { out = { ok: false, error: unknown() }; }
    if (!alive || hidden() || token !== generation) return out;
    request = null;
    if (out?.ok) {
      failures = 0;
      const items = out.data.items.slice();
      for (const job of items) missingJobs.delete(job.jobId);
      for (const job of state.items.filter(j => j.active && !items.some(n => n.jobId === j.jobId))) {
        missingJobs.set(job.jobId, { ...job, state: 'unknown', active: false, canResume: false, error: unknown() });
      }
      items.push(...missingJobs.values());
      let pendingKey = state.pendingKey;
      if (pendingKey && items.some(j => j.requestKey === pendingKey)) {
        try { storePending(null); pendingKey = null; } catch { /* 保守保留未确认键，用户可明确核对解除。 */ }
      }
      const action = state.action.phase === 'unknown' && !pendingKey ? { phase: 'idle', error: null } : state.action;
      emit({ phase: missingJobs.size ? 'unknown' : 'ready', items, archivedCount: out.data.archivedCount || 0, error: missingJobs.size ? unknown() : null, at: Date.now(), pendingKey, action });
      if (items.some(j => j.active)) schedule(intervalMs);
    } else {
      failures++;
      emit({ phase: 'unknown', error: out?.error || unknown(), at: Date.now() });
      if (failures < 4 && state.items.some(j => j.active)) schedule(intervalMs * failures);
    }
    return out;
  }
  const visibility = () => { clear(); generation++; request?.abort(); request = null; if (!hidden()) refresh(); };
  async function mutate(name, input) {
    if (busy || !alive) return null;
    if (name === 'submit' && (state.pendingKey || state.items.some(j => j.active) || state.phase !== 'ready')) return null;
    if (name === 'submit') {
      try { storePending(input.requestKey); }
      catch {
        const error = { code: 'image.ui.storage', message: '无法保留这次操作的请求键，尚未提交生成', hint: '允许本页使用浏览器会话存储后重试', retryable: true };
        emit({ action: { phase: 'failed', error } }); return { ok: false, error };
      }
      emit({ pendingKey: input.requestKey });
    }
    busy = true; emit({ action: { phase: 'submitting', error: null } });
    const ctrl = new AbortController(), token = lifetime; actionController = ctrl;
    let out;
    try { out = await api[name](input, ctrl.signal); } catch { out = { ok: false, error: unknown() }; }
    if (!alive || token !== lifetime) return out;
    busy = false; if (actionController === ctrl) actionController = null;
    if (out?.ok) {
      let pendingKey = state.pendingKey;
      if (name === 'submit') { try { storePending(null); pendingKey = null; } catch {} }
      emit({ items: [out.data, ...state.items.filter(j => j.jobId !== out.data.jobId)], pendingKey, action: { phase: 'success', error: null } });
    } else {
      const error = out?.error || unknown();
      let pendingKey = state.pendingKey;
      if (name === 'submit' && !error.unknown && !out?.aborted) { try { storePending(null); pendingKey = null; } catch {} }
      emit({ pendingKey, action: { phase: error.unknown || out?.aborted ? 'unknown' : 'failed', error } });
    }
    await refresh(); return out;
  }
  return {
    snapshot: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    start() {
      if (alive) return;
      alive = true; lifetime++;
      try { const saved = environment.sessionStorage?.getItem(pendingSlot); if (saved) emit({ pendingKey: saved }); } catch { /* 生成前仍会检查能否写入。 */ }
      doc?.addEventListener?.('visibilitychange', visibility); refresh();
    },
    stop() {
      alive = false; generation++; lifetime++; clear(); request?.abort();
      if (actionController) { actionController.abort(); emit({ action: { phase: 'unknown', error: unknown() } }); }
      actionController = null; busy = false;
      doc?.removeEventListener?.('visibilitychange', visibility);
    },
    refresh,
    submit: body => mutate('submit', body),
    resume: jobId => mutate('resume', jobId),
    stopWaiting: jobId => mutate('stopWaiting', jobId),
    acknowledge() {
      if (busy) return;
      try { storePending(null); emit({ pendingKey: null, action: { phase: 'idle', error: null } }); }
      catch { emit({ action: { phase: 'unknown', error: unknown() } }); }
    },
  };
}
