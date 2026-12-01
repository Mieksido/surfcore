/** 识别结果提问与只读取回；浏览器只留编号，不留问题/答案；不自动重发。 */
export function createSensesDialogueApi(request) {
  const normalize = out => {
    if (!out?.ok) {
      const error = out?.error;
      return { ...out, ok: false, error: { code: error?.code || 'senses.conversation.unknown', message: error?.message || '回答结果未确认',
        hint: error?.hint || '不要重复提交；先取回原回答，再决定是否明确发起新的提问', retryable: false,
        unknown: !!(out?.unknown || out?.aborted || error?.unknown || /timeout|cancelled|unknown|network|incomplete|conversation\.(missing|busy|receipt\.save)/.test(error?.code || '') || out?.status >= 500 && !/stopped|corrupt/.test(error?.code || '')) } };
    }
    const d = out.data;
    if (!d || !['answered', 'silent'].includes(d.state) || typeof d.text !== 'string' || (d.state === 'answered' ? !d.text.trim() : d.text !== '')
      || !Array.isArray(d.jobIds) || !d.jobIds.length || d.jobIds.length > 5 || d.jobIds.some(id => !/^sn_[a-f0-9-]{36}$/.test(id))
      || !(d.model === null || typeof d.model === 'string') || d.perception?.state !== 'ready'
      || d.question !== undefined && (typeof d.question !== 'string' || d.question.length > 2000))
      return { ok: false, error: { code: 'senses.conversation.response', message: '回答内容未通过核对', hint: '不会自动再问；先取回原回答', unknown: true } };
    return out;
  };
  const call = async (path, options) => {
    try { return normalize(await request(path, { base: '/surfcore-api/senses', domain: 'senses', label: '识别结果提问', ...options })); }
    catch { return normalize({ ok: false, error: { code: 'senses.conversation.unknown', message: '回答结果未知', hint: '先取回原回答；不会自动重新提问' } }); }
  };
  return {
    ask: (body, signal, timeoutMs) => call('/conversation', { method: 'POST', body, signal, timeoutMs }),
    get: (key, signal) => call('/conversation?requestKey=' + encodeURIComponent(key), { method: 'GET', signal }),
  };
}

export function createSensesDialogueState({ api, environment = globalThis }) {
  const listeners = new Set(), slot = 'surfcore.senses.dialogue.last-key.v1';
  const validKey = key => typeof key === 'string' && /^sq_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key);
  let alive = false, generation = 0, controller = null;
  let state = { phase: 'idle', data: null, error: null, lastKey: null, recovered: false };
  const emit = patch => { state = { ...state, ...patch }; listeners.forEach(fn => fn(state)); };
  const unknown = () => ({ code: 'senses.conversation.cancelled', message: '已停止等待，回答结果未知', hint: '可取回原回答；原识别任务仍保留，服务商可能已计费，不会自动重新提问', unknown: true });
  async function run(work, key, expected, recovered) {
    const token = ++generation, current = new AbortController(); controller = current;
    emit({ phase: recovered ? 'recovering' : 'submitting', data: null, error: null, recovered });
    let out; try { out = await work(current.signal); } catch { out = { ok: false, error: unknown() }; }
    if (!alive || token !== generation) return out;
    controller = null;
    if (out?.ok && (out.data?.requestKey !== key || expected && (out.data?.jobIds?.length !== expected.length || expected.some(id => !out.data.jobIds.includes(id)))))
      out = { ok: false, error: { ...unknown(), message: '回答对应的提问或任务未确认' } };
    if (out?.ok) emit({ phase: 'success', data: out.data, error: null });
    else { const error = out?.error || unknown(); emit({ phase: error.unknown || out?.unknown || out?.aborted ? 'unknown' : 'failed', data: null, error }); }
    return out;
  }
  return {
    snapshot: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    start() { alive = true; try { const key = environment.sessionStorage?.getItem(slot); if (validKey(key)) emit({ lastKey: key }); } catch { /* 提交前仍须验证存储。 */ } },
    stop() { alive = false; generation++; controller?.abort(); controller = null; },
    cancel() { if (!controller) return; generation++; controller.abort(); controller = null; emit({ phase: 'unknown', data: null, error: unknown() }); },
    reset() { if (!controller) emit({ phase: 'idle', data: null, error: null, recovered: false }); },
    async ask(body, timeoutMs) {
      if (!alive || controller) return null;
      let key;
      try {
        key = 'sq_' + environment.crypto.randomUUID();
        if (!validKey(key) || !environment.sessionStorage) throw Error('key');
        environment.sessionStorage.setItem(slot, key);
        if (environment.sessionStorage.getItem(slot) !== key) throw Error('storage');
      } catch {
        const error = { code: 'senses.conversation.storage', message: '无法保存本次提问编号，尚未提交', hint: '允许本页会话存储后再提问，以便断线时取回结果', unknown: false };
        emit({ phase: 'failed', error }); return { ok: false, error };
      }
      emit({ lastKey: key });
      const expected = [...body.jobIds];
      const request = { ...body, requestKey: key, jobIds: [...body.jobIds], mediaIds: [...body.mediaIds], brainSelection: { ...body.brainSelection } };
      return run(signal => api.ask(request, signal, timeoutMs), key, expected, false);
    },
    async recover() {
      if (!alive || controller || !validKey(state.lastKey)) return null;
      return run(signal => api.get(state.lastKey, signal), state.lastKey, null, true);
    },
  };
}
