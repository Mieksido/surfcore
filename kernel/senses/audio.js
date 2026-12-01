/** 第一阶段听觉只识别人声文字；读取格式与时长，不解码或转换原件。 */
export function inspectSenseAudio(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 8 * 1024 * 1024 || bytes.length < 44) return null;
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') {
    if (bytes.readUInt32LE(4) + 8 !== bytes.length) return null;
    let fmt = null, size = 0, at = 12;
    const chunks = [];
    for (; at + 8 <= bytes.length;) {
      const name = bytes.toString('ascii', at, at + 4), length = bytes.readUInt32LE(at + 4), start = at + 8;
      if (length > bytes.length - start) return null;
      if (name === 'fmt ') {
        if (fmt || length < 16) return null;
        fmt = { encoding: bytes.readUInt16LE(start), channels: bytes.readUInt16LE(start + 2), rate: bytes.readUInt32LE(start + 4),
          speed: bytes.readUInt32LE(start + 8), block: bytes.readUInt16LE(start + 12), bits: bytes.readUInt16LE(start + 14) };
      }
      if (name === 'data') { size += length; chunks.push(length); }
      at = start + length + (length % 2);
    }
    if (at !== bytes.length || !fmt || fmt.encoding !== 1 || fmt.bits !== 16 || ![1, 2].includes(fmt.channels) || fmt.rate < 8000 || fmt.rate > 192000
      || fmt.block !== fmt.channels * 2 || fmt.speed !== fmt.rate * fmt.block || !size || chunks.some(length => length % fmt.block)) return null;
    const durationMs = size / fmt.speed * 1000;
    return durationMs <= 120000 ? { mime: 'audio/wav', filename: 'audio.wav', durationMs, channels: fmt.channels, sampleRate: fmt.rate } : null;
  }
  if (bytes.toString('ascii', 0, 4) !== 'OggS') return null;
  return inspectOpus(bytes);
}

// 仅核对容器与必要头，不解码音频；CRC不是来源认证。
const crcTable = Array.from({ length: 256 }, (_, value) => {
  let crc = value << 24;
  for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc & 0x80000000 ? 0x04c11db7 : 0);
  return crc >>> 0;
});
function pageCrc(bytes, start, end) {
  let crc = 0;
  for (let at = start; at < end; at++) crc = ((crc << 8) ^ crcTable[(crc >>> 24) ^ (at >= start + 22 && at < start + 26 ? 0 : bytes[at])]) >>> 0;
  return crc;
}
function validTags(packet) {
  if (packet.length < 16 || packet.toString('ascii', 0, 8) !== 'OpusTags') return false;
  let at = 12 + packet.readUInt32LE(8);
  if (at + 4 > packet.length) return false;
  const count = packet.readUInt32LE(at); at += 4;
  if (count > (packet.length - at) / 4) return false;
  for (let n = 0; n < count; n++) {
    if (at + 4 > packet.length) return false;
    const length = packet.readUInt32LE(at); at += 4 + length;
    if (at > packet.length) return false;
  }
  return true;
}
function validHead(packet) {
  if (packet.length < 19 || packet.toString('ascii', 0, 8) !== 'OpusHead' || packet[8] >= 16 || ![1, 2].includes(packet[9])) return false;
  if (packet[18] === 0) return true;
  if (![1, 255].includes(packet[18]) || packet.length < 21 + packet[9]) return false;
  const streams = packet[19], coupled = packet[20], coded = streams + coupled;
  return streams > 0 && coupled <= streams && coded <= 255
    && [...packet.subarray(21, 21 + packet[9])].every(value => value === 255 || value < coded);
}
function inspectOpus(bytes) {
  let at = 0, serial = null, sequence = 0, packets = 0, end = false, granule = 0n, skip = 0, channels = 0;
  let pending = [], pendingSize = 0;
  while (at < bytes.length) {
    if (at + 27 > bytes.length || bytes.toString('ascii', at, at + 4) !== 'OggS' || bytes[at + 4] !== 0) return null;
    const flags = bytes[at + 5], count = bytes[at + 26], header = at + 27 + count;
    if (header > bytes.length || end || flags & ~7 || Boolean(flags & 1) !== (pendingSize > 0) || Boolean(flags & 2) !== (sequence === 0)) return null;
    const id = bytes.readUInt32LE(at + 14), seq = bytes.readUInt32LE(at + 18);
    if (serial === null) serial = id;
    if (id !== serial || seq !== sequence++) return null;
    let length = 0; for (let n = at + 27; n < header; n++) length += bytes[n];
    if (header + length > bytes.length || pageCrc(bytes, at, header + length) !== bytes.readUInt32LE(at + 22)) return null;
    let offset = header;
    for (let n = 0; n < count; n++) {
      const size = bytes[at + 27 + n]; pending.push(bytes.subarray(offset, offset + size)); pendingSize += size; offset += size;
      if (size === 255) continue;
      const packet = Buffer.concat(pending, pendingSize); pending = []; pendingSize = 0;
      if (packets === 0) {
        if (sequence !== 1 || n !== count - 1 || !validHead(packet)) return null;
        skip = packet.readUInt16LE(10); channels = packet[9];
      } else if (packets === 1) {
        if (n !== count - 1 || !validTags(packet)) return null;
      } else if (!packet.length) return null;
      packets++;
    }
    if (sequence === 1 && packets !== 1) return null;
    const next = bytes.readBigUInt64LE(at + 6);
    if (next !== 0xffffffffffffffffn) { if (next < granule) return null; granule = next; }
    else if (flags & 4) return null;
    end = !!(flags & 4); at = header + length;
  }
  const durationMs = Number(granule - BigInt(skip)) / 48;
  return packets >= 3 && end && !pendingSize && durationMs > 0 && durationMs <= 120000
    ? { mime: 'audio/ogg', filename: 'audio.ogg', durationMs, channels, sampleRate: 48000 } : null;
}
