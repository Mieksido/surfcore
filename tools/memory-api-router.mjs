/** 宿主 HTTP 映射：不拥有模型、记忆或任务策略，不监听端口。 */
export function createMemoryApiRouter({ control, settings, readJson, send, beforeMutation = () => {} } = {}) {
  async function cancellableRead(req, res, read) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const closed = () => { if (!res.writableFinished) cancel(); };
    req.once?.('aborted', cancel);
    res.once?.('close', closed);
    if (req.aborted || res.destroyed) cancel();
    try { return await read(controller.signal); }
    finally { req.off?.('aborted', cancel); res.off?.('close', closed); }
  }
  return {
    async handle(req, res, url) {
      const route = url.pathname.replace(/^\/surfcore-api\/memory/, '') || '/overview';
      const query = Object.fromEntries(url.searchParams);
      let result;
      if (req.method === 'GET') {
        if (route === '/overview') result = control.overview();
        else if (route === '/settings') result = { ok: true, data: settings() };
        else if (route === '/narrative') result = control.narrative(query);
        else if (route === '/library') result = await cancellableRead(req, res, (signal) => control.library(query, { signal }));
        else if (route === '/vector/space') result = await cancellableRead(req, res, (signal) => control.space(query, { signal }));
        else if (route === '/vector/status') result = control.status();
        else if (route === '/vector/models') result = control.listModels({catalogOnly:query.view==='catalog'});
        else if (route === '/jobs') result = { ok: true, data: control.jobs.list() };
        else if (/^\/jobs\/[^/]+$/.test(route)) result = control.jobs.get(decodeURIComponent(route.slice(6)));
      } else if (req.method === 'POST') {
        const body = await readJson(req);
        beforeMutation(req); // 正文读取与业务调用之间也可能发生整机启停。
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          send(res, 400, { ok: false, error: { code: 'memory.request.invalid', message: '请求体必须是对象', hint: '检查请求参数后重试', retryable: false } }); return;
        }
        if (route === '/mode') result = control.setMode(body.mode);
        else if (route === '/library/expiry') result = control.setExpiry(body);
        else if (route === '/vector/config') result = control.configure(body);
        else if (route === '/vector/maintain') result = control.encode('maintain', body);
        else if (route === '/vector/rebuild') result = control.encode('rebuild', body);
        else if (route === '/models/detach') result = control.detachModel(body);
        else if (route === '/models/import') result = control.importModel(body);
        else if (route === '/runtime/enable') result = control.enableRuntime(body.enabled);
        else {
          const provider = route.match(/^\/providers\/([^/]+)\/(config|test)$/);
          if (provider) result = provider[2] === 'config' ? control.saveProvider(decodeURIComponent(provider[1]), body) : await control.testProvider(decodeURIComponent(provider[1]));
        }
      }
      if (!result) result = { ok: false, error: { code: 'memory.route.unknown', message: '没有这个记忆操作', hint: '刷新页面并核对当前支持的接口', retryable: false } };
      const status = result.ok ? (result.data?.jobId ? 202 : 200)
        : result.error?.code === 'memory.space-missing' ? 400
        : result.error?.code === 'memory.space-not-found' ? 404
        : /busy|locked/.test(result.error?.code) ? 409
          : /missing|route.unknown/.test(result.error?.code) ? 404
            : /save.failed|corrupt/.test(result.error?.code) ? 503 : 400;
      if (!req.aborted && !res.destroyed) send(res, status, result);
    },
  };
}
