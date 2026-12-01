/** 生图传输细节，只在表达内部；一次POST，后续只GET，不自动换模型或重试推理。 */
import { setTimeout as delay } from 'node:timers/promises';
import { modelRequest, modelJson } from '../expression/request.js';
import { loopback } from './config.js';
import { imageProtocolSizeValid } from './schema.js';

const error = (code, definitive = false) => Object.assign(Error('image-transport'), { code: 'image.' + code, definitive });
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
function usageOf(value) {
  return Object.fromEntries(['image_count', 'input_tokens', 'output_tokens', 'total_tokens'].filter(key => Number.isFinite(value?.[key]) && value[key] >= 0).map(key => [key, value[key]]));
}
function resultOf(json, protocol) {
  let items;
  if (protocol === 'async-multimodal-image') {
    const choices = json?.output?.choices;
    if (!Array.isArray(choices) || choices.length !== 1) throw error('response.invalid');
    const content = choices[0]?.message?.content;
    if (!Array.isArray(content) || content.length !== 1 || typeof content[0]?.image !== 'string') throw error('response.invalid');
    items = [{ url: content[0].image }];
  } else items = protocol === 'async-image' ? json?.output?.results : json?.data;
  if (!Array.isArray(items) || items.length !== 1 || items[0]?.code) throw error('response.invalid');
  const row = items[0];
  if ((typeof row.b64_json === 'string') === (typeof row.url === 'string')) throw error('response.invalid');
  return { base64: row.b64_json ?? null, url: row.url ?? null, usage: usageOf(json.usage),
    actualModel: typeof json.model === 'string' && json.model.length <= 200 ? json.model : null };
}
export function createImageTransport({ fetchImpl = globalThis.fetch, sleep = delay } = {}) {
  async function jsonAt(url, cfg, { method = 'GET', body, signal, timeoutMs, asyncHeader = false } = {}) {
    return modelRequest(async inner => {
      const res = await fetchImpl(url, { method, redirect: 'error', signal: inner,
        headers: { ...(cfg.apiKey ? { Authorization: 'Bearer ' + cfg.apiKey } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(asyncHeader ? { 'X-DashScope-Async': 'enable' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (!res.ok) {
        void res.body?.cancel?.().catch(() => {});
        // 查询失败不等于生成任务失败；408也不能证明提交未到服务端。
        throw error('provider.rejected', method === 'POST' && res.status >= 400 && res.status < 500 && res.status !== 408);
      }
      const json = await modelJson(res, 6 * 1024 * 1024);
      if (!json || typeof json !== 'object' || Array.isArray(json)) throw error('response.invalid');
      if (json.code && (method === 'POST' || !json.output?.task_status)) throw error('provider.rejected', method === 'POST');
      return json;
    }, { signal, timeoutMs: timeoutMs ?? cfg.timeoutMs });
  }
  return {
    async submit(cfg, request, { signal, onTask, onUsage } = {}) {
      if (!imageProtocolSizeValid(cfg.protocol, request.size)) throw error('size.unsupported', true);
      const asynchronous = ['async-image', 'async-multimodal-image'].includes(cfg.protocol);
      const input = cfg.protocol === 'async-multimodal-image'
        ? { messages: [{ role: 'user', content: [{ text: request.prompt }] }] } : { prompt: request.prompt };
      const body = asynchronous ? { model: cfg.model, input, parameters: { n: 1, size: request.size.replace('x', '*'), watermark: true,
        ...(request.seed === null ? {} : { seed: request.seed }) } }
        : { model: cfg.model, prompt: request.prompt, n: 1, size: request.size, response_format: 'b64_json',
          ...(request.seed === null ? {} : { seed: request.seed }) };
      const json = await jsonAt(cfg.endpoint, cfg, { method: 'POST', body, signal, asyncHeader: asynchronous });
      // 完整成功的用量随结果返回，不能让用量写盘挡在图片暂存之前。
      if (!asynchronous) return resultOf(json, cfg.protocol);
      if (!safeId(json.output?.task_id)) throw error('response.invalid');
      await onTask?.(json.output.task_id);
      onUsage?.(usageOf(json.usage));
      return null;
    },
    async poll(cfg, taskId, { signal, onUsage } = {}) {
      if (!safeId(taskId)) throw error('task.invalid');
      while (true) {
        signal?.throwIfAborted();
        const json = await jsonAt(cfg.taskBase + '/' + encodeURIComponent(taskId), cfg, { signal, timeoutMs: Math.min(cfg.timeoutMs, 30000) });
        const state = json.output?.task_status;
        if (state === 'SUCCEEDED') return resultOf(json, cfg.protocol);
        onUsage?.(usageOf(json.usage));
        if (['FAILED', 'CANCELED'].includes(state)) throw error('provider.task-failed', true);
        if (!['PENDING', 'RUNNING'].includes(state)) throw error('provider.task-unknown');
        await sleep(cfg.pollMs, undefined, { signal });
      }
    },
    async download(cfg, value, { signal } = {}) {
      let url;
      try { url = new URL(value); } catch { throw error('download.invalid'); }
      const origin = new URL(cfg.endpoint).origin;
      if (url.username || url.password || url.hash || !['https:', 'http:'].includes(url.protocol)
        || !([...cfg.downloadOrigins, ...(loopback(new URL(cfg.endpoint)) ? [origin] : [])].includes(url.origin))
        || (url.protocol === 'http:' && (!loopback(url) || url.origin !== origin))) {
        const out = error('download.blocked'); out.downloadOrigin = url.origin; throw out;
      }
      return modelRequest(async inner => {
        // 下载绝不携带模型密钥，拒绝自动跳转至其他域名。
        const res = await fetchImpl(url.href, { signal: inner, redirect: 'error', method: 'GET' });
        if (!res.ok || Number(res.headers.get('content-length') || 0) > 4 * 1024 * 1024) { void res.body?.cancel?.().catch(() => {}); throw error('download.failed'); }
        const reader = res.body?.getReader(); if (!reader) throw error('download.failed');
        let total = 0; const chunks = [];
        try {
          while (true) { const { value, done } = await reader.read(); if (done) break; total += value.byteLength; if (total > 4 * 1024 * 1024) throw error('result.large'); chunks.push(value); }
          return Buffer.concat(chunks);
        } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
      }, { signal, timeoutMs: Math.min(cfg.timeoutMs, 60000) });
    },
  };
}
