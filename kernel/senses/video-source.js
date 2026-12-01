/** 有界容器检查，用于保存视频原件；不解码、不执行外部程序。 */
const MAX = 20 * 1024 * 1024;
function mp4(bytes) {
  let budget = 10000;
  const boxes = (start, end) => {
    const rows = [];
    for (let at = start; at < end;) {
      if (--budget < 0 || at + 8 > end) throw Error('box');
      let size = bytes.readUInt32BE(at), header = 8;
      if (size === 1) { if (at + 16 > end) throw Error('box'); size = Number(bytes.readBigUInt64BE(at + 8)); header = 16; }
      if (size === 0) size = end - at;
      if (!Number.isSafeInteger(size) || size < header || at + size > end) throw Error('box');
      rows.push({ type: bytes.toString('ascii', at + 4, at + 8), start: at + header, end: at + size }); at += size;
    }
    return rows;
  };
  const top = boxes(0, bytes.length);
  if (top[0]?.type !== 'ftyp' || top[0].end - top[0].start < 8 || !top.some(v => v.type === 'mdat' && v.end > v.start)) return null;
  const roots = top.filter(v => v.type === 'moov'); if (roots.length !== 1) return null;
  const durations = [];
  for (const track of boxes(roots[0].start, roots[0].end).filter(v => v.type === 'trak')) {
    for (const media of boxes(track.start, track.end).filter(v => v.type === 'mdia')) {
      const inner = boxes(media.start, media.end), handler = inner.filter(v => v.type === 'hdlr'), headers = inner.filter(v => v.type === 'mdhd');
      if (handler.length !== 1 || handler[0].end - handler[0].start < 12) return null;
      if (bytes.toString('ascii', handler[0].start + 8, handler[0].start + 12) !== 'vide') continue;
      if (headers.length !== 1) return null;
      const h = headers[0], version = bytes[h.start]; let rate, ticks;
      if (version === 0 && h.end - h.start >= 24) { rate = bytes.readUInt32BE(h.start + 12); ticks = bytes.readUInt32BE(h.start + 16); }
      else if (version === 1 && h.end - h.start >= 36) { rate = bytes.readUInt32BE(h.start + 20); ticks = Number(bytes.readBigUInt64BE(h.start + 24)); }
      else return null;
      if (!rate || !Number.isSafeInteger(ticks) || ticks <= 0) return null;
      durations.push(ticks * 1000 / rate);
    }
  }
  return durations.length === 1 ? { mime: 'video/mp4', durationMs: durations[0] } : null;
}
function webm(bytes) {
  let budget = 20000;
  const vint = (at, id = false) => {
    const first = bytes[at]; if (!first) throw Error('vint');
    let length = 1, mask = 128; while (!(first & mask)) { mask >>= 1; length++; }
    if (length > (id ? 4 : 8) || at + length > bytes.length) throw Error('vint');
    let value = BigInt(id ? first : first & (mask - 1));
    for (let i = 1; i < length; i++) value = value * 256n + BigInt(bytes[at + i]);
    return { length, value: Number(value), unknown: !id && value === (1n << BigInt(7 * length)) - 1n };
  };
  const elements = (start, end, segment = false) => {
    const rows = [];
    for (let at = start; at < end;) {
      if (--budget < 0) throw Error('elements');
      const id = vint(at, true), size = vint(at + id.length), begin = at + id.length + size.length;
      if (size.unknown && !(segment && id.value === 0x18538067)) throw Error('unknown size');
      const finish = size.unknown ? end : begin + size.value;
      if (!Number.isSafeInteger(finish) || finish > end || finish < begin) throw Error('size');
      rows.push({ id: id.value, start: begin, end: finish }); at = finish;
    }
    return rows;
  };
  const uint = row => { if (!row || row.end - row.start > 6 || row.end <= row.start) throw Error('uint'); return bytes.readUIntBE(row.start, row.end - row.start); };
  const top = elements(0, bytes.length, true);
  if (top.length !== 2 || top[0].id !== 0x1a45dfa3 || top[1].id !== 0x18538067) return null;
  const type = elements(top[0].start, top[0].end).find(v => v.id === 0x4282);
  if (!type || bytes.toString('ascii', type.start, type.end) !== 'webm') return null;
  const children = elements(top[1].start, top[1].end), infos = children.filter(v => v.id === 0x1549a966), tracks = children.filter(v => v.id === 0x1654ae6b);
  if (infos.length !== 1 || tracks.length !== 1 || !children.some(v => v.id === 0x1f43b675 && v.end > v.start)) return null;
  const info = elements(infos[0].start, infos[0].end), scales = info.filter(v => v.id === 0x2ad7b1), ds = info.filter(v => v.id === 0x4489);
  if (scales.length > 1 || ds.length !== 1) return null;
  const d = ds[0], ticks = d.end - d.start === 8 ? bytes.readDoubleBE(d.start) : d.end - d.start === 4 ? bytes.readFloatBE(d.start) : NaN;
  const videoTracks = elements(tracks[0].start, tracks[0].end).filter(v => v.id === 0xae).filter(v => uint(elements(v.start, v.end).find(e => e.id === 0x83)) === 1);
  return videoTracks.length === 1 ? { mime: 'video/webm', durationMs: ticks * (scales.length ? uint(scales[0]) : 1000000) / 1000000 } : null;
}
export function inspectSenseVideo(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.length > MAX) return null;
  try {
    const result = bytes.readUInt32BE(0) === 0x1a45dfa3 ? webm(bytes) : mp4(bytes);
    return result && Number.isFinite(result.durationMs) && result.durationMs > 0 && result.durationMs <= 120000 ? result : null;
  } catch { return null; }
}
