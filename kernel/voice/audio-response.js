/** 合成响应的数据边界：不把错误正文当音频；识别容器，不负责解码或播放。 */
export const DEFAULT_MAX_AUDIO_BYTES = 32 * 1024 * 1024;
const rejected = (code) => Object.assign(Error(code), { code });
const types = { 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'application/ogg': 'ogg', 'audio/flac': 'flac',
  'audio/x-flac': 'flac', 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/aac': 'aac' };
const mimes = { wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm', m4a: 'audio/mp4', aac: 'audio/aac' };

function waveInfo(bytes) {
  if (bytes.length < 44) throw rejected('voice.audio.invalid');
  const riffSize = bytes.readUInt32LE(4);
  if (riffSize !== 0xffffffff && (riffSize < 36 || riffSize + 8 > bytes.length)) throw rejected('voice.audio.invalid');
  const end = riffSize === 0xffffffff ? bytes.length : riffSize + 8;
  let off = 12, byteRate = 0, audioBytes = 0;
  while (off + 8 <= end) {
    const id = bytes.toString('ascii', off, off + 4), size = bytes.readUInt32LE(off + 4), start = off + 8;
    if (id === 'data' && size === 0xffffffff) { audioBytes += end - start; off = end; break; }
    if (start + size > end) throw rejected('voice.audio.invalid');
    if (id === 'fmt ') {
      if (size < 16) throw rejected('voice.audio.invalid');
      byteRate = bytes.readUInt32LE(start + 8);
    }
    if (id === 'data') audioBytes += size;
    off = start + size + size % 2;
  }
  if (!byteRate || !audioBytes || off !== end) throw rejected('voice.audio.invalid');
  return { durationMs: Math.max(1, Math.round(audioBytes / byteRate * 1000)) };
}

export function describeVoiceAudio(bytes, contentType = '') {
  if (!bytes.length) throw rejected('voice.audio.empty');
  const type = String(contentType).split(';')[0].trim().toLowerCase();
  const prefix = bytes.subarray(0, 256).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^(text\/|application\/(?:[^;]*\+)?(?:json|xml))/.test(type) || /^[\[{<]/.test(prefix)) throw rejected('voice.audio.not-audio');
  let format = null, durationMs = null;
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') {
    format = 'wav'; durationMs = waveInfo(bytes).durationMs;
  } else if (bytes.length >= 10 && (bytes.toString('ascii', 0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 6) !== 0))) format = 'mp3';
  else if (bytes.length >= 27 && bytes.toString('ascii', 0, 4) === 'OggS') format = 'ogg';
  else if (bytes.length >= 42 && bytes.toString('ascii', 0, 4) === 'fLaC') format = 'flac';
  else if (bytes.length >= 12 && bytes.readUInt32BE(0) === 0x1a45dfa3) format = 'webm';
  else if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') format = 'm4a';
  else if (bytes.length >= 7 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) format = 'aac';
  if (types[type] === 'wav' && format !== 'wav') throw rejected('voice.audio.invalid');
  // 非WAV仅识别容器头，不声称已经解码验证；未知二进制交给播放器判断。
  return { format, mimeType: format ? mimes[format] : types[type] ? type : 'application/octet-stream', durationMs };
}

export async function readVoiceAudio(response, { signal, maxBytes = DEFAULT_MAX_AUDIO_BYTES } = {}) {
  const max = Number.isSafeInteger(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_AUDIO_BYTES;
  const type = response.headers?.get?.('content-type') || '';
  const length = Number(response.headers?.get?.('content-length'));
  const rejectEarly = async (code) => { try { await response.body?.cancel?.(); } catch {} throw rejected(code); };
  signal?.throwIfAborted();
  if (/^(text\/|application\/(?:[^;]*\+)?(?:json|xml))/i.test(type)) return rejectEarly('voice.audio.not-audio');
  if (Number.isFinite(length) && length > max) return rejectEarly('voice.audio.too-large');
  let bytes;
  if (response.body?.getReader) {
    const reader = response.body.getReader(), chunks = []; let count = 0;
    const abort = () => { reader.cancel().catch(() => {}); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      while (true) {
        signal?.throwIfAborted(); const item = await reader.read(); signal?.throwIfAborted(); if (item.done) break;
        count += item.value.byteLength; if (count > max) { try { await reader.cancel(); } catch {} throw rejected('voice.audio.too-large'); }
        chunks.push(Buffer.from(item.value));
      }
      bytes = Buffer.concat(chunks, count);
    } finally { signal?.removeEventListener('abort', abort); reader.releaseLock(); }
  } else {
    // 兼容注入式传输；生产fetch使用上面的受限流式路径。
    bytes = Buffer.from(await response.arrayBuffer()); signal?.throwIfAborted();
    if (bytes.length > max) throw rejected('voice.audio.too-large');
  }
  return { bytes, ...describeVoiceAudio(bytes, type) };
}
