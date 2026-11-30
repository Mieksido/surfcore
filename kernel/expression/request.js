/** 模型请求的整个生命周期（连接、正文、流）共用一个截止时间；不自动重试。 */
export async function modelRequest(run, { signal, timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  let timer;
  const forward = () => controller.abort(signal.reason);
  if (signal?.aborted) forward();
  else signal?.addEventListener('abort', forward, { once: true });
  const aborted = new Promise((_, reject) => {
    const fail = () => reject(Object.assign(new Error('模型请求已结束'), {
      code: signal?.aborted ? 'model.cancelled' : 'model.timeout',
    }));
    if (controller.signal.aborted) fail();
    else controller.signal.addEventListener('abort', fail, { once: true });
  });
  timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await Promise.race([Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return run(controller.signal);
    }), aborted]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}

/** 不把服务端回显的密钥、请求正文、内部路径传给调用方。 */
export function modelFailure(code, message, hint, retryable = false) {
  return { error: { code, message, hint, retryable } };
}

export async function modelJson(response, maxBytes = 4 * 1024 * 1024) {
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    let size = 0;
    const chunks = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw Object.assign(new Error('响应过大'), { code: 'model.response.large' });
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  const value = await response.json();
  if (Buffer.byteLength(JSON.stringify(value)) > maxBytes) throw Object.assign(new Error('响应过大'), { code: 'model.response.large' });
  return value;
}
