/**
 * 语音 UI 同源 API 层
 * ============================================================================
 * 前端只调 16460 的 /surfcore-api/voice/*；宿主代理内部转发到语音控制面。
 * 不填地址、不填 token、不处理 CORS；不读 state、不启动进程。
 */

export const VOICE_CONTROL_BASE = '/surfcore-api/voice';

export function voiceControlErr(code, message, hint, extra) {
  return Object.assign({
    code: String(code || 'voice-control.failed'),
    message: String(message || '语音控制面请求失败'),
    hint: String(hint || '确认语音控制面已启动后重试'),
    retryable: false,
    notWired: false,
    unknown: false,
  }, extra || {});
}

function fromHttp(status, payload) {
  const rawError = payload && typeof payload === 'object' ? payload.error : null;
  const e = rawError && typeof rawError === 'object'
    ? rawError
    : {
      code: payload && typeof payload === 'object' ? payload.code : '',
      message: typeof rawError === 'string' ? rawError : (payload && typeof payload === 'object' ? payload.message : ''),
      hint: payload && typeof payload === 'object' ? payload.hint : '',
      retryable: payload && typeof payload === 'object' ? payload.retryable : false,
      missing: payload && typeof payload === 'object' ? payload.missing : undefined,
      detail: payload && typeof payload === 'object' ? payload.detail : undefined,
    };
  const code = String(e.code || '');
  if (status === 503 || code === 'voice.control.no-token' || status === 502 || code === 'voice.control.down') {
    return voiceControlErr('VOICE_CONTROL_UNAVAILABLE', '语音服务暂时不可用', '稍后重试；如果持续这样，请联系管理员', { retryable: true, unknown: true });
  }
  if (status === 401 || status === 403) {
    return voiceControlErr('VOICE_CONTROL_UNAVAILABLE', '语音服务暂时不可用', '稍后重试；如果持续这样，请联系管理员', { retryable: true, unknown: true });
  }
  if (status === 404) {
    return voiceControlErr('VOICE_CONTROL_UNAVAILABLE', '语音服务暂时不可用', '稍后重试；如果持续这样，请联系管理员', { retryable: true, unknown: true });
  }
  if (code === 'voice-model.unzip-failed') {
    return voiceControlErr(code, 'zip 解压失败', '临时磁盘空间不足或压缩包损坏；本地模型解压后约 7GB+，把语音临时目录放到空间足够的磁盘后重试', { retryable: true });
  }
  if (code === 'voice-model.operation-failed') {
    return voiceControlErr(code, '试合成失败', '检查本机语音引擎是否在跑：本地 8765 + 9880，云端 8767；看服务日志后重试', { retryable: true });
  }
  return voiceControlErr(
    code || ('voice-control.http-' + status),
    e.message || ('语音服务失败（HTTP ' + status + '）'),
    e.hint || (status >= 500 ? '稍后重试；如果持续这样，请联系管理员' : '按提示修正后重试'),
    { retryable: e.retryable === true || status >= 500, missing: e.missing, detail: e.detail,
      unknown: ['voice.http.timeout', 'voice.http.network', 'voice.audio.read-failed', 'voice.http.cancelled', 'voice-model.state-changed'].includes(code) },
  );
}

/**
 * 同源请求；health 不存在，直接用 /status 判断。
 * @param {{path:string,method?:string,body?:any,signal?:AbortSignal,timeoutMs?:number}} options
 */
export async function voiceControlRequest(options) {
  const opt = options || {};
  const path = String(opt.path || '/status');
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const signal = opt.signal || null;
  const timeoutMs = Math.max(1000, Number(opt.timeoutMs) || 15000);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { if (ctrl) ctrl.abort(); } catch (error) { /* 已中止 */ }
  }, timeoutMs);
  const onAbort = () => { try { if (ctrl) ctrl.abort(); } catch (error) { /* 已中止 */ } };
  if (signal) {
    if (signal.aborted) { clearTimeout(timer); return { ok: false, aborted: true }; }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const headers = {};
    const init = { method: String(opt.method || 'GET').toUpperCase(), headers, credentials: 'same-origin', signal: ctrl ? ctrl.signal : undefined, cache: 'no-store' };
    if (opt.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opt.body);
    }
    const res = await fetch(VOICE_CONTROL_BASE + path, init);
    const text = await res.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch (error) { payload = null; }
    if (!res.ok) return { ok: false, status: res.status, error: fromHttp(res.status, payload) };
    if (!payload || typeof payload !== 'object') {
      return { ok: false, status: res.status, error: voiceControlErr('VOICE_CONTROL_BAD_JSON', '语音代理返回非 JSON', '刷新状态核对，不要重复提交', { retryable: true, unknown: true }) };
    }
    if (payload.ok === false) return { ok: false, status: res.status, error: fromHttp(res.status, payload) };
    return { ok: true, status: res.status, data: payload };
  } catch (error) {
    if (signal && signal.aborted) return { ok: false, aborted: true };
    if (timedOut) {
      return { ok: false, error: voiceControlErr('VOICE_CONTROL_TIMEOUT', '语音请求超时', '确认控制面/导入还在跑；如果是长导入，先刷新状态', { retryable: true, unknown: true }) };
    }
    return { ok: false, error: voiceControlErr('VOICE_CONTROL_UNREACHABLE', '语音代理不可达', '确认 DSH 宿主与语音控制面都在运行', { retryable: true, unknown: true }) };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export const voiceControlApi = {
  openSourceFolder: () => voiceControlRequest({ path: '/source-folder/open', method: 'POST', body: {} }),
  status: (opts) => voiceControlRequest(Object.assign({}, opts || {}, { path: '/status', timeoutMs: 15000 })),
  models: (opts) => voiceControlRequest(Object.assign({}, opts || {}, { path: '/models', timeoutMs: 15000 })),
  providers: (opts) => voiceControlRequest(Object.assign({}, opts || {}, { path: '/providers', timeoutMs: 15000 })),
  // 辅助模型 180s + 主服务 60s + 失败清理 15s，另留请求往返余量。
  load: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/models/load', method: 'POST', body: { modelId: o.modelId }, timeoutMs: 260000 })); },
  unload: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/models/unload', method: 'POST', body: { modelId: o.modelId }, timeoutMs: 30000 })); },
  detach: ({ modelId }) => voiceControlRequest({ path: '/models/detach', method: 'POST', body: { modelId } }),
  select: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/models/select', method: 'POST', body: { modelId: o.modelId }, timeoutMs: 15000 })); },
  relink: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/models/relink', method: 'POST', body: { modelId: o.modelId, dir: o.dir }, timeoutMs: 130000 })); },
  probe: async (opts) => {
    const o = opts || {};
    const result = await voiceControlRequest(Object.assign({}, o, { path: '/models/probe', method: 'POST', body: { modelId: o.modelId, text: o.text }, timeoutMs: 130000 }));
    const bytes = result.data?.bytes?.data;
    if (result.ok && (!Array.isArray(bytes) || !bytes.length || bytes.length > 32 * 1024 * 1024 || !bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255))) {
      return { ok: false, error: voiceControlErr('VOICE_AUDIO_RESPONSE_INVALID', '没有收到完整的试听音频', '结果未知；检查服务状态后再决定是否重新合成', { unknown: true, retryable: true }) };
    }
    return result;
  },
  synthesize: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/models/synthesize', method: 'POST', body: { modelId: o.modelId, text: o.text, voiceId: o.voiceId || undefined }, timeoutMs: 130000 })); },
  importModel: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/models/import', method: 'POST', body: o.payload, timeoutMs: 20 * 60 * 1000 })); },
  submitImport: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/models/import', method: 'POST', body: { ...o.payload, background: true, requestId: o.requestId }, timeoutMs: 15000 })); },
  jobs: (signal) => voiceControlRequest({ path: '/import-jobs', signal }),
  importJob: (opts) => voiceControlRequest({ path: '/import-jobs/' + encodeURIComponent(opts.jobId), signal: opts.signal }),
  cancelImport: (opts) => voiceControlRequest({ path: '/import-jobs/' + encodeURIComponent(opts.jobId) + '/cancel', method: 'POST', body: {} }),
  saveProvider: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/providers', method: 'POST', body: o.provider, timeoutMs: 20000 })); },
  deleteProvider: (opts) => { const o = opts || {}; return voiceControlRequest(Object.assign({}, o, { path: '/providers/' + encodeURIComponent(o.id), method: 'DELETE', timeoutMs: 20000 })); },
};

export function voiceModelStateLabel(state) {
  return {
    missing: '工件缺失',
    idle: '未启动',
    loaded: '已启动',
  }[String(state || '')] || '状态未知';
}

export function voiceKindLabel(kind) {
  return kind === 'cloud' ? '服务商' : '本地';
}

/** 正式宿主异步窗口回执，ZIP 和目录分别选择。 */
export async function browseLocalPath(opts, request = requestNativeWindow, controller = new AbortController()) {
  const path = opts.mode === 'dir' ? '/folder' : '/zip';
  try {
    const reply = await request(path, { base: '/surfcore-api/model-files', domain: 'model-files', label: '模型文件选择器' }, controller);
    if (controller.signal.aborted || reply.data?.cancelled) return { ok: false, cancelled: true };
    if (reply.ok && reply.data?.path) return { ok: true, path: reply.data.path };
    return { ok: false, error: reply.error || voiceControlErr('VOICE_BROWSE_EMPTY', '选择器没有返回路径', '重新选择') };
  } catch {
    if (controller.signal.aborted) return { ok: false, cancelled: true };
    return { ok: false, error: voiceControlErr('VOICE_BROWSE_UNREACHABLE', '未收到系统窗口回执', '重新浏览文件或目录', { retryable: true, unknown: true }) };
  }
}
