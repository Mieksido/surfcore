/** 本地模型包的管理API和唯一数据更新器；不自动重发任何写请求。 */
export const LOCAL_MODEL_LABELS = { installed: '已导入，未启动', starting: '正在启动', running: '已确认就绪', stopping: '正在停止', failed: '进程已退出，待核对', unknown: '状态未知，待核对' };
export const LOCAL_MODEL_OPERATION_LABELS = { import: '导入模型', start: '启动模型', stop: '停止模型', recover: '解除遗留记录', detach: '解除关联' };
export const LOCAL_MODEL_STAGE_LABELS = { queued: '等待开始', checking: '检查说明', extracting: '解压文件', verifying: '核对文件摘要', registering: '登记模型', starting: '启动并检查身份', stopping: '等待进程及服务退出', recovering: '核对遗留状态', done: '已完成' };
export function localModelOperationValid(j, modelPrefix = 'imi_', operationPrefix = 'imop_') {
  return Boolean(j && new RegExp('^' + operationPrefix + '[a-f0-9-]{36}$').test(j.jobId) && /^[A-Za-z0-9_-]{8,80}$/.test(j.requestKey)
    && Object.hasOwn(LOCAL_MODEL_OPERATION_LABELS, j.kind) && ['queued', 'running', 'done', 'failed', 'cancelled', 'unknown'].includes(j.state)
    && Object.hasOwn(LOCAL_MODEL_STAGE_LABELS, j.stage) && (j.modelId === null || new RegExp('^' + modelPrefix + '[a-f0-9-]{36}$').test(j.modelId))
    && typeof j.active === 'boolean' && typeof j.cancellable === 'boolean' && Number.isFinite(j.createdAt) && Number.isFinite(j.updatedAt)
    && Number.isSafeInteger(j.progress) && j.progress >= 0 && Number.isSafeInteger(j.total) && j.total >= 0 && !('fingerprint' in j) && !('sourceZip' in j));
}
export function localModelSnapshotValid(data, modelPrefix = 'imi_', operationPrefix = 'imop_') {
  return Boolean(data && typeof data.busy === 'boolean' && Array.isArray(data.items) && data.items.length <= 100
    && data.items.every(m => new RegExp('^' + modelPrefix + '[a-f0-9-]{36}$').test(m?.id) && typeof m.label === 'string' && typeof m.model === 'string' && typeof m.version === 'string'
      && Object.hasOwn(LOCAL_MODEL_LABELS, m.state) && typeof m.owned === 'boolean' && typeof m.recoveryRequired === 'boolean'
      && Array.isArray(m.licenses) && m.licenses.every(l => typeof l.name === 'string' && typeof l.spdx === 'string') && Number.isFinite(m.createdAt)
      && !('lease' in m) && !('apiKey' in m) && !('root' in m))
    && new Set(data.items.map(m => m.id)).size === data.items.length && Array.isArray(data.operations) && data.operations.length <= 200
    && data.operations.every(j => localModelOperationValid(j, modelPrefix, operationPrefix)) && new Set(data.operations.map(j => j.jobId)).size === data.operations.length);
}
export function createLocalModelTasks({ api, environment = globalThis, intervalMs = 2000, domain = 'image', slot = 'surfcore.image.models.unconfirmed' }) {
  const doc = environment.document, listeners = new Set(), missing = new Map(), missingModels = new Map();
  let state = { phase: 'loading', items: [], operations: [], backendBusy: false, pendingKey: null, error: null, action: { phase: 'idle', error: null } };
  let alive = false, generation = 0, lifetime = 0, timer = null, get = null, post = null, busy = false, failures = 0, pendingChecks = 0;
  const hidden = () => doc?.visibilityState === 'hidden';
  const emit = patch => { state = { ...state, ...patch }; listeners.forEach(fn => fn(state)); };
  const unknown = () => ({ code: domain + '.models.ui.unknown', message: '模型操作状态尚未确认', hint: '后台可能仍在执行；刷新核对，不要重复启动', retryable: true, unknown: true });
  const clear = () => { if (timer !== null) environment.clearTimeout(timer); timer = null; };
  const saveKey = key => { const s = environment.sessionStorage; if (!s) throw Error('storage'); if (key === null) s.removeItem(slot); else { s.setItem(slot, key); if (s.getItem(slot) !== key) throw Error('storage'); } };
  const schedule = delay => { clear(); if (alive && !hidden()) timer = environment.setTimeout(refresh, delay); };
  async function refresh() {
    clear(); get?.abort(); const token = ++generation;
    if (!alive || hidden()) return null;
    const ctrl = new AbortController(); get = ctrl; emit({ phase: state.items.length || state.operations.length ? 'refreshing' : 'loading' });
    let out; try { out = await api.status(ctrl.signal); } catch { out = { ok: false, error: unknown() }; }
    if (!alive || hidden() || token !== generation) return out;
    get = null;
    if (out?.ok) {
      failures = 0; const operations = out.data.operations.slice();
      operations.forEach(j => missing.delete(j.jobId));
      for (const j of state.operations.filter(j => j.active && !operations.some(n => n.jobId === j.jobId))) missing.set(j.jobId, { ...j, state: 'unknown', active: false, cancellable: false, error: unknown() });
      operations.push(...missing.values());
      const items = out.data.items.slice(); items.forEach(m => missingModels.delete(m.id));
      for (const m of state.items.filter(m => !items.some(n => n.id === m.id))) missingModels.set(m.id, { ...m, state: 'unknown', owned: false, recoveryRequired: false });
      for (const job of operations) if (job.kind === 'detach' && job.state === 'done') missingModels.delete(job.modelId);
      items.push(...missingModels.values());
      let pendingKey = state.pendingKey;
      if (pendingKey && operations.some(j => j.requestKey === pendingKey)) { try { saveKey(null); pendingKey = null; } catch {} }
      emit({ phase: missing.size || missingModels.size ? 'unknown' : 'ready', items, operations, backendBusy: out.data.busy, pendingKey,
        error: missing.size || missingModels.size ? unknown() : null, action: state.action.phase === 'unknown' && !pendingKey ? { phase: 'idle', error: null } : state.action });
      if (!pendingKey) pendingChecks = 0;
      if (out.data.busy || operations.some(j => j.active) || (pendingKey && ++pendingChecks < 4)) schedule(intervalMs);
    } else {
      failures++; emit({ phase: 'unknown', error: out?.error || unknown() });
      if (failures < 4 && (state.backendBusy || state.pendingKey)) schedule(intervalMs * failures);
    }
    return out;
  }
  async function mutate(kind, body) {
    if (!alive || busy || (kind !== 'cancel' && (state.phase !== 'ready' || state.backendBusy || state.pendingKey))) return null;
    if (kind !== 'cancel') {
      try { saveKey(body.requestKey); } catch { const error = { ...unknown(), code: domain + '.models.ui.storage', message: '无法保留操作请求键，尚未提交', unknown: false }; emit({ action: { phase: 'failed', error } }); return { ok: false, error }; }
      emit({ pendingKey: body.requestKey });
    }
    busy = true; emit({ action: { phase: 'submitting', error: null } }); const token = lifetime, ctrl = new AbortController(); post = ctrl;
    let out; try { out = kind === 'cancel' ? await api.cancel(body.operationId, ctrl.signal) : await api.operation(kind, body, ctrl.signal); } catch { out = { ok: false, error: unknown() }; }
    if (!alive || token !== lifetime) return out;
    busy = false; post = null; let pendingKey = state.pendingKey;
    if (kind !== 'cancel' && (out?.ok || (!out?.aborted && !out?.error?.unknown))) { try { saveKey(null); pendingKey = null; } catch {} }
    if (out?.ok && kind !== 'cancel') emit({ operations: [out.data, ...state.operations.filter(j => j.jobId !== out.data.jobId)] });
    emit({ pendingKey, action: out?.ok ? { phase: 'success', error: null } : { phase: out?.error?.unknown || out?.aborted ? 'unknown' : 'failed', error: out?.error || unknown() } });
    await refresh(); return out;
  }
  const visibility = () => { clear(); generation++; get?.abort(); get = null; if (!hidden()) refresh(); };
  return { snapshot: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }, refresh, mutate,
    start() { if (alive) return; alive = true; lifetime++; try { const saved = environment.sessionStorage?.getItem(slot); if (saved) emit({ pendingKey: saved }); } catch {} doc?.addEventListener?.('visibilitychange', visibility); refresh(); },
    stop() { alive = false; generation++; lifetime++; clear(); get?.abort(); if (post) { post.abort(); emit({ action: { phase: 'unknown', error: unknown() } }); } busy = false; post = null; doc?.removeEventListener?.('visibilitychange', visibility); },
    acknowledge() { if (busy) return; try { saveKey(null); emit({ pendingKey: null, action: { phase: 'idle', error: null } }); } catch { emit({ action: { phase: 'unknown', error: unknown() } }); } },
  };
}
