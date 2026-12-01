/**
 * 语音 model API 路由（宿主/控制面共用的纯 HTTP 适配）
 * ============================================================================
 * 不监听端口、不做鉴权、不做 CORS；只把 Request 映射到 kernel/voice model 公共面。
 * 出口统一 {ok:false,error:{code,message,hint}}。
 */

function send(res, status, body) {
  if (res.destroyed || res.writableEnded) return;
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data),
  });
  res.end(data);
}

/** 管理请求断开时停止等待/读取，不把本地取消当服务商退款或停算承诺。 */
export async function voiceRequestLifetime(req, res, action) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const closed = () => { if (!res.writableFinished) abort(); };
  req.once?.('aborted', abort); res.once?.('close', closed);
  if (req.aborted || res.destroyed) abort();
  try { return await action(controller.signal); }
  finally { req.off?.('aborted', abort); res.off?.('close', closed); }
}

function fail(res, status, code, message, hint = '') {
  send(res, status, { ok: false, error: { code, message, hint, retryable: false } });
}

/** 兼容内核旧顶层错误与结构化错误，保留用户可行动的原因。 */
export function voiceModelFailure(out, fallbackCode = 'voice-model.operation-failed') {
  const detail = out?.error && typeof out.error === 'object' ? out.error : {};
  return { ok: false, error: {
    code: detail.code ?? out?.code ?? fallbackCode,
    message: detail.message ?? (typeof out?.error === 'string' ? out.error : out?.message) ?? '语音操作失败',
    hint: detail.hint || out?.hint || '检查所选语音模型和配置后重试',
    retryable: detail.retryable ?? out?.retryable ?? false,
  } };
}

function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

/**
 * @param {object} opts { models, readBody?, beforeMutation? }；宿主可注入入口检查。
 * @returns {{handle:(req,res,url)=>Promise<void>}}
 */
export function createVoiceApiRouter({ models, readBody = readJson, beforeMutation = () => {}, onModelReady } = {}) {
  if (!models || typeof models.status !== 'function') throw new Error('语音路由需要 models');
  return {
    async handle(req, res, url) {
      const path = url.pathname;
      try {
        if (req.method === 'GET' && path === '/voice/import-jobs') {
          const out = models.importJobs(); send(res, out.ok ? 200 : 500, out); return;
        }
        if (/^\/voice\/import-jobs\/[^/]+(?:\/cancel)?$/.test(path)) {
          const parts = path.split('/'); const id = decodeURIComponent(parts[3]);
          if (req.method === 'GET' && parts.length === 4) { const out = models.importJob(id); send(res, out.ok ? 200 : 404, out.ok ? out : voiceModelFailure(out)); return; }
          if (req.method === 'POST' && parts[4] === 'cancel') { const out = models.cancelImport(id); send(res, out.ok ? 200 : 409, out.ok ? out : voiceModelFailure(out)); return; }
        }
        if (req.method === 'GET' && path === '/voice/status') {
          const out = await models.status();
          send(res, out.ok ? 200 : 500, out);
          return;
        }
        if (req.method === 'GET' && path === '/voice/models') {
          const out = models.list();
          send(res, out.ok ? 200 : 500, out);
          return;
        }
        if (req.method === 'GET' && path === '/voice/providers') {
          const out = models.listProviders();
          send(res, out.ok ? 200 : 500, out);
          return;
        }
        if (req.method === 'POST' && path === '/voice/providers') {
          const body = await readBody(req); beforeMutation(req);
          const out = models.setProvider(body);
          send(res, out.ok ? 200 : 400, out.ok ? out : voiceModelFailure(out));
          return;
        }
        if (req.method === 'DELETE' && path.startsWith('/voice/providers/')) {
          const id = decodeURIComponent(path.slice('/voice/providers/'.length));
          const out = models.removeProvider(id);
          send(res, out.ok ? 200 : 404, out.ok ? { ok: true } : { ok: false, error: out.error });
          return;
        }
        if (req.method === 'POST' && path === '/voice/models/import') {
          const body = await readBody(req); beforeMutation(req);
          const payload = {
            sourceDir: String(body.sourceDir ?? ''),
            targetDir: String(body.targetDir ?? ''),
            force: body.force === true,
            deleteSource: body.deleteSource === true,
            model: body.model ?? {},
          };
          const out = body.background === true ? models.submitImport(payload, body.requestId) : await models.importModel(payload);
          send(res, out.ok ? (body.background === true ? 202 : 200) : 400, out.ok ? out : voiceModelFailure(out));
          return;
        }
        if (req.method === 'POST' && /^\/voice\/models\/(load|unload|probe|select|relink|detach)$/.test(path)) {
          const action = path.split('/').pop();
          const body = await readBody(req); beforeMutation(req);
          const modelId = String(body.modelId ?? body.id ?? '');
          const out = action === 'load' ? await models.load(modelId)
            : action === 'unload' ? await models.unload(modelId)
              : action === 'detach' ? models.detach(modelId)
              : action === 'select' ? models.select(modelId)
                : action === 'relink' ? models.relink(modelId, String(body.dir ?? ''))
                  : await voiceRequestLifetime(req, res, signal => models.probe(modelId, String(body.text ?? ''), { signal }));
          if (out.ok && (action === 'load' || action === 'select')) await onModelReady?.(modelId, req);
          if (out.ok) send(res, 200, out);
          else send(res, 400, voiceModelFailure(out));
          return;
        }
        if (req.method === 'POST' && path === '/voice/models/synthesize') {
          const body = await readBody(req); beforeMutation(req);
          const out = await voiceRequestLifetime(req, res, signal => models.synthesize({ modelId: String(body.modelId ?? ''), text: String(body.text ?? ''), voiceId: String(body.voiceId ?? ''), signal }));
          if (out.ok) send(res, 200, { ok: true, bytes: out.bytes?.length ?? 0, durationMs: out.durationMs ?? null, format: out.format ?? null, mimeType: out.mimeType ?? null });
          else send(res, 400, voiceModelFailure(out, 'voice-model.synthesize-failed'));
          return;
        }
        fail(res, 404, 'voice.control.route-unknown', `未知接口：${req.method} ${path}`);
      } catch (error) {
        if (error?.code === 'kernel.lifecycle.busy') {
          send(res, 409, { ok: false, error: { code: error.code, message: error.message, hint: error.hint, retryable: true } }); return;
        }
        fail(res, 500, 'voice.control.internal', String(error?.message ?? error));
      }
    },
  };
}
