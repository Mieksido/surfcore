/** 保留音频原件的容器检查；不解码，不把文件名或调用方MIME当成内容证明。 */
import { inspectSenseAudio } from './audio.js';

// RFC9639帧CRC16初值为0；包含各帧尾CRC的连续帧区，其整体余数也须为0。
// 这是截断/损坏检查，不代替解码或对音频真实性的判断。
const flacCrc = Uint16Array.from({ length: 256 }, (_, byte) => {
  let crc = byte << 8;
  for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc & 0x8000 ? 0x8005 : 0);
  return crc & 0xffff;
});

export function inspectSenseAudioSource(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.length > 8 * 1024 * 1024) return null;
  const ready = inspectSenseAudio(bytes); if (ready) return ready;
  const text = (at, count) => bytes.toString('ascii', at, at + count);
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WAVE') {
    if (bytes.readUInt32LE(4) + 8 !== bytes.length) return null;
    let fmt, size = 0, at = 12;
    for (; at + 8 <= bytes.length;) {
      const n = bytes.readUInt32LE(at + 4), start = at + 8; if (n > bytes.length - start) return null;
      if (text(at, 4) === 'fmt ') {
        if (fmt || n < 16) return null;
        fmt = { encoding: bytes.readUInt16LE(start), channels: bytes.readUInt16LE(start + 2), sampleRate: bytes.readUInt32LE(start + 4),
          speed: bytes.readUInt32LE(start + 8), block: bytes.readUInt16LE(start + 12), bits: bytes.readUInt16LE(start + 14) };
      }
      if (text(at, 4) === 'data') { if (!fmt || !fmt.block || n % fmt.block) return null; size += n; }
      at = start + n + n % 2;
    }
    if (at !== bytes.length || !fmt || !size || ![1, 2].includes(fmt.channels) || fmt.sampleRate < 8000 || fmt.sampleRate > 192000
      || !(fmt.encoding === 1 && [8, 16, 24, 32].includes(fmt.bits) || fmt.encoding === 3 && [32, 64].includes(fmt.bits))
      || fmt.block !== fmt.channels * fmt.bits / 8 || fmt.speed !== fmt.sampleRate * fmt.block) return null;
    const durationMs = size / fmt.speed * 1000;
    return durationMs <= 120000 ? { mime: 'audio/wav', durationMs, channels: fmt.channels } : null;
  }
  if (text(0, 4) === 'fLaC') {
    let at = 4, info, last = false;
    while (!last && at + 4 <= bytes.length) {
      last = !!(bytes[at] & 128); const type = bytes[at] & 127, size = bytes.readUIntBE(at + 1, 3); at += 4;
      if (type === 127 || size > bytes.length - at || !info && type !== 0) return null;
      if (type === 0) {
        if (info || size !== 34) return null;
        const packed = bytes.readBigUInt64BE(at + 10), rate = Number(packed >> 44n), channels = Number((packed >> 41n) & 7n) + 1;
        const samples = Number(packed & 0xfffffffffn);
        if (!rate || !samples || channels > 2) return null;
        info = { mime: 'audio/flac', durationMs: samples / rate * 1000, channels };
      }
      at += size;
    }
    if (!(last && info?.durationMs <= 120000 && at + 2 < bytes.length && bytes[at] === 255 && (bytes[at + 1] & 252) === 248)) return null;
    let crc = 0;
    for (; at < bytes.length; at++) crc = ((crc << 8) ^ flacCrc[(crc >> 8) ^ bytes[at]]) & 0xffff;
    return crc === 0 ? info : null;
  }
  if (bytes.length >= 24 && text(4, 4) === 'ftyp') {
    // 完整的ISO-BMFF顶层盒；只接受带音轨、没有视频轨的文件。真正解码由本机完成。
    let at = 0, ftyp = false, media = false, audioTracks = 0, video = false, movie = false, count = 0;
    const durations = [];
    function boxes(start, end, depth) {
      let pos = start;
      while (pos + 8 <= end) {
        if (++count > 10000 || depth > 6) return false;
        let size = bytes.readUInt32BE(pos), head = 8; const type = text(pos + 4, 4);
        if (size === 1) { if (pos + 16 > end) return false; const big = bytes.readBigUInt64BE(pos + 8); if (big > BigInt(end - pos)) return false; size = Number(big); head = 16; }
        else if (size === 0) size = end - pos;
        if (size < head || size > end - pos) return false;
        if (depth === 0 && type === 'ftyp') { if (pos !== 0 || size < head + 8) return false; ftyp = true; }
        if (depth === 0 && type === 'mdat' && size > head) media = true;
        if (type === 'moov' && depth === 0) movie = true;
        if (type === 'hdlr' && depth === 3 && size >= head + 12) { if (text(pos + head + 8, 4) === 'soun') audioTracks++; video ||= text(pos + head + 8, 4) === 'vide'; }
        if (type === 'mdhd' && depth === 3) {
          const p = pos + head, version = bytes[p];
          if (![0, 1].includes(version) || size < head + (version === 1 ? 36 : 24)) return false;
          const rate = bytes.readUInt32BE(p + (version === 1 ? 20 : 12));
          const ticks = version === 1 ? Number(bytes.readBigUInt64BE(p + 24)) : bytes.readUInt32BE(p + 16);
          if (!rate || !Number.isSafeInteger(ticks) || !ticks) return false;
          durations.push(ticks / rate * 1000);
        }
        if (['moov', 'trak', 'mdia'].includes(type) && !boxes(pos + head, pos + size, depth + 1)) return false;
        pos += size;
      }
      return pos === end;
    }
    return boxes(at, bytes.length, 0) && ftyp && movie && media && audioTracks === 1 && !video && durations.length === 1 && durations[0] <= 120500
      ? { mime: 'audio/mp4', durationMs: durations[0] } : null;
  }
  // MPEG Layer III：逐帧核对边界，拒绝被截断的最后一帧与非音频尾部。
  let at = 0, durationMs = 0, frames = 0;
  if (text(0, 3) === 'ID3') {
    if (![2, 3, 4].includes(bytes[3]) || bytes.subarray(6, 10).some(v => v > 127)) return null;
    at = 10 + bytes.subarray(6, 10).reduce((n, v) => n * 128 + v, 0) + (bytes[3] === 4 && bytes[5] & 16 ? 10 : 0);
  }
  const end = bytes.length >= 128 && text(bytes.length - 128, 3) === 'TAG' ? bytes.length - 128 : bytes.length;
  while (at + 4 <= end) {
    const b = bytes[at + 1], c = bytes[at + 2], version = b >> 3 & 3, rateIndex = c >> 2 & 3, bitIndex = c >> 4;
    if (bytes[at] !== 255 || (b & 224) !== 224 || version === 1 || (b >> 1 & 3) !== 1 || rateIndex === 3 || !bitIndex || bitIndex === 15) return null;
    const rate = [44100, 48000, 32000][rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const kbps = (version === 3 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[bitIndex];
    const size = Math.floor((version === 3 ? 144000 : 72000) * kbps / rate) + (c >> 1 & 1);
    if (size < 4 || at + size > end) return null;
    at += size; frames++; durationMs += (version === 3 ? 1152 : 576) / rate * 1000;
  }
  return frames && at === end && durationMs <= 120500 ? { mime: 'audio/mpeg', durationMs } : null;
}
