/**
 * 语音 HTTP 传输：把合成请求真的发出去
 * ============================================================================
 * 位置：内核 voice 的通用 HTTP 传输。只认 endpoint / path / bodyTemplate，
 * 不认识任何厂商或旧语音包；请求体由模型 manifest 声明。
 */
import { readVoiceAudio, DEFAULT_MAX_AUDIO_BYTES } from './audio-response.js';

export const DEFAULT_TTS_HTTP = Object.freeze({ timeoutMs: 20000, path: '/tts' });

function resolvedBody(template, request) {
  if (!template || typeof template !== 'object' || Array.isArray(template) || !Object.keys(template).length) {
    return { text: String(request.text ?? ''), voiceId: String(request.voiceId ?? '') };
  }
  const out = {};
  for (const [key, value] of Object.entries(template)) {
    if (typeof value === 'string' && /^\{(text|voiceId|character|format|speed)\}$/.test(value)) {
      out[key] = request[value.slice(1, -1)] ?? '';
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * @param {object} opts { endpoint, apiKey?, path?, bodyTemplate?, timeoutMs?, fetchImpl? }
 * @returns {{synthesize:(request)=>Promise<object>}}
 */
export function createHttpVoiceTransport({
  endpoint,
  apiKey = '',
  path = DEFAULT_TTS_HTTP.path,
  bodyTemplate = null,
  timeoutMs,
  maxAudioBytes = DEFAULT_MAX_AUDIO_BYTES,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!endpoint) throw new Error('语音传输需要 endpoint（你的 TTS 服务地址）');
  const url = `${String(endpoint).replace(/\/+$/, '')}${String(path || DEFAULT_TTS_HTTP.path)}`;
  const capT = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TTS_HTTP.timeoutMs;

  return {
    url,
    async synthesize(request = {}) {
      const failed = (code, message, hint, retryable = false, status) => ({ ok: false,
        ...(status === undefined ? {} : { status }), message, error: { code, message, hint, retryable } });
      if (typeof fetchImpl !== 'function') return failed('voice.http.unavailable', '没有可用的语音网络请求能力', '检查插件运行环境后重试');
      const text = String(request.text ?? '').trim();
      if (!text) return failed('voice.text.empty', '要合成的内容是空的', '输入要朗读的文字后重试');
      if (request.signal?.aborted) return failed('voice.http.cancelled', '已停止等待语音结果', '需要时重新合成；服务端可能仍在处理原请求');
      const controller = new AbortController();
      const abort = () => controller.abort();
      request.signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => controller.abort(), capT);
      timer.unref?.();
      let reading = false;
      try {
        const body = resolvedBody(bodyTemplate, { ...request, text });
        if (request.noCache === true) body.cache = false;
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: 'Bearer ' + apiKey } : {}) },
          body: JSON.stringify(body), signal: controller.signal,
        });
        if (!res.ok) {
          // 不把远端错误体直接回显：其中可能含凭据、请求正文或内部地址。
          try { await res.body?.cancel?.(); } catch { /* HTTP状态已足够报告失败。 */ }
          const auth = res.status === 401 || res.status === 403;
          const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
          return failed(auth ? 'voice.http.credential' : 'voice.http.status',
            auth ? '语音服务拒绝了凭据' : '语音服务返回 HTTP ' + res.status,
            auth ? '检查语音服务商配置中的密钥和访问权限后重试'
              : res.status === 429 ? '服务请求过多，请稍后重试' : '检查语音服务地址、模型配置和服务状态后重试', retryable, res.status);
        }
        reading = true;
        const audio = await readVoiceAudio(res, { signal: controller.signal, maxBytes: maxAudioBytes });
        const headerDuration = Number(res.headers?.get?.('x-duration-ms'));
        const durationMs = audio.durationMs || (Number.isFinite(headerDuration) && headerDuration > 0 ? headerDuration : null);
        return { ok: true, ...audio, durationMs };
      } catch (error) {
        if (request.signal?.aborted) return failed('voice.http.cancelled', '已停止等待语音结果', '需要时重新合成；服务端可能仍在处理原请求');
        const audioErrors = {
          'voice.audio.not-audio': ['服务返回了文本或错误正文，没有返回音频', '检查服务地址、接口类型和模型配置后重试'],
          'voice.audio.empty': ['TTS 返回了空音频', '检查模型和音色配置后重新合成'],
          'voice.audio.invalid': ['返回的WAV音频不完整或格式错误', '检查语音服务输出，重新合成后再播放'],
          'voice.audio.too-large': ['返回音频超过允许大小，已停止接收', '缩短朗读文字后重试'],
        };
        if (audioErrors[error?.code]) return failed(error.code, ...audioErrors[error.code], true);
        if (controller.signal.aborted || error?.name === 'TimeoutError') return failed('voice.http.timeout',
          '语音合成或音频读取超时', '稍后重试或缩短朗读文字；服务端可能仍在处理本次请求', true);
        return reading
          ? failed('voice.audio.read-failed', '音频读取中断，未取得完整音频', '检查语音服务连接后重新合成', true)
          : failed('voice.http.network', '语音服务连接失败', '检查语音服务是否启动及网络连接后重试', true);
      } finally { clearTimeout(timer); request.signal?.removeEventListener('abort', abort); }
    },
  };
}
