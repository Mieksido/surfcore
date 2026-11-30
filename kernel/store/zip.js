/** ZIP文件边界与流式解包；只懂文件，不懂模型、配置或界面。 */
import fs from 'node:fs';
import path from 'node:path';
import { createInflateRaw, inflateRawSync } from 'node:zlib';

const invalid = () => { throw Object.assign(Error('ZIP结构或路径不受支持'), { code: 'archive.invalid' }); };
const safeNumber = (n) => { const value = Number(n); if (!Number.isSafeInteger(value) || value < 0) invalid(); return value; };
function read(fd, at, size, length) {
  if (!Number.isSafeInteger(at + size) || at < 0 || size < 0 || at + size > length) invalid();
  const out = Buffer.alloc(size); if (fs.readSync(fd, out, 0, size, at) !== size) invalid(); return out;
}
function nameOf(bytes, flags, directory, legacyEncoding) {
  const legacy = !(flags & 0x800) && bytes.some((v) => v > 127);
  if (legacy && !legacyEncoding) invalid();
  let name = new TextDecoder(legacy ? legacyEncoding : 'utf-8', { fatal: true }).decode(bytes).replaceAll('\\', '/');
  while (name.startsWith('./')) name = name.slice(2);
  if (directory) name = name.replace(/\/$/, '');
  if (!name && directory) return '';
  if (!name || name.startsWith('/') || /[:\x00-\x1f]/.test(name) || name.length > 1024) invalid();
  if (name.split('/').some((p) => !p || p === '.' || p === '..' || /[. ]$/.test(p)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) invalid();
  return name;
}
function zip64Values(extra, fields) {
  let pos = 0;
  while (pos < extra.length) {
    if (pos + 4 > extra.length) invalid();
    const id = extra.readUInt16LE(pos), len = extra.readUInt16LE(pos + 2); pos += 4;
    if (pos + len > extra.length) invalid();
    if (id === 1) {
      let off = pos;
      return fields.map((value) => { if (value !== 0xffffffff) return value; if (off + 8 > pos + len) invalid(); const out = safeNumber(extra.readBigUInt64LE(off)); off += 8; return out; });
    }
    pos += len;
  }
  if (fields.includes(0xffffffff)) invalid(); return fields;
}

/** 先检查全部中央目录及每个本地记录，拒绝链接/重名/穿越/隐藏额外记录。 */
export function inspectZip(file, options = {}) {
  const fd = fs.openSync(file, 'r');
  try { return inspectFd(fd, options); } finally { fs.closeSync(fd); }
}
function inspectFd(fd, { maxBytes = 64 * 1024 ** 3, maxEntries = 100000, legacyEncoding = null } = {}) {
  // 只有调用模块明确声明历史编码才接受未带UTF-8标记的非ASCII文件名。
  if (legacyEncoding !== null && legacyEncoding !== 'gb18030') invalid();
  const stat = fs.fstatSync(fd), length = stat.size; if (!stat.isFile() || length < 22) invalid();
  const tailAt = Math.max(0, length - 65557), tail = read(fd, tailAt, length - tailAt, length);
  let end = -1;
  for (let p = tail.length - 22; p >= 0; p--) if (tail.readUInt32LE(p) === 0x06054b50 && p + 22 + tail.readUInt16LE(p + 20) === tail.length) { end = p; break; }
  if (end < 0 || tail.readUInt16LE(end + 4) || tail.readUInt16LE(end + 6)) invalid();
  let count = tail.readUInt16LE(end + 10), size = tail.readUInt32LE(end + 12), offset = tail.readUInt32LE(end + 16);
  if (tail.readUInt16LE(end + 8) !== count) invalid();
  let centralEnd = tailAt + end;
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    const loc = read(fd, centralEnd - 20, 20, length);
    if (loc.readUInt32LE(0) !== 0x07064b50 || loc.readUInt32LE(4) || loc.readUInt32LE(16) !== 1) invalid();
    const at = safeNumber(loc.readBigUInt64LE(8)), z = read(fd, at, 56, length);
    if (z.readUInt32LE(0) !== 0x06064b50 || z.readUInt32LE(16) || z.readUInt32LE(20)
      || z.readBigUInt64LE(24) !== z.readBigUInt64LE(32) || at + 12 + safeNumber(z.readBigUInt64LE(4)) !== centralEnd - 20) invalid();
    count = safeNumber(z.readBigUInt64LE(32)); size = safeNumber(z.readBigUInt64LE(40)); offset = safeNumber(z.readBigUInt64LE(48)); centralEnd = at;
  }
  if (!count || count > maxEntries || size > 64 * 1024 ** 2 || offset + size !== centralEnd) invalid();
  const central = read(fd, offset, size, length), entries = [], seen = new Map(); let p = 0, total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > central.length || central.readUInt32LE(p) !== 0x02014b50) invalid();
    const flags = central.readUInt16LE(p + 8), method = central.readUInt16LE(p + 10);
    const nl = central.readUInt16LE(p + 28), el = central.readUInt16LE(p + 30), cl = central.readUInt16LE(p + 32);
    if (p + 46 + nl + el + cl > central.length || flags & ~0x080e || ![0, 8].includes(method) || central.readUInt16LE(p + 34)) invalid();
    const rawName = central.subarray(p + 46, p + 46 + nl), extra = central.subarray(p + 46 + nl, p + 46 + nl + el);
    const [bytes, compressed, at] = zip64Values(extra, [central.readUInt32LE(p + 24), central.readUInt32LE(p + 20), central.readUInt32LE(p + 42)]);
    const attrs = central.readUInt32LE(p + 38), unixType = (attrs >>> 16) & 0xf000;
    const directory = /[\\/]$/.test(rawName.toString('utf8'));
    if (![0, 0x4000, 0x8000].includes(unixType) || (unixType === 0x4000 && !directory) || (unixType === 0x8000 && directory)
      || (attrs & 0x10 && !directory) || (directory && bytes !== 0) || (method === 0 && bytes !== compressed)) invalid();
    const name = nameOf(rawName, flags, directory, legacyEncoding), key = name.normalize('NFC').toLowerCase();
    if (seen.has(key)) invalid(); seen.set(key, directory);
    total += bytes; if (!Number.isSafeInteger(total) || total > maxBytes) throw Object.assign(Error('解压大小超过限制'), { code: 'archive.size' });
    entries.push({ name, rawName, directory, flags, method, bytes, compressed, at, crc: central.readUInt32LE(p + 16) });
    p += 46 + nl + el + cl;
  }
  if (p !== central.length) invalid();
  for (const entry of entries) {
    const parts = entry.name.normalize('NFC').toLowerCase().split('/'); parts.pop();
    while (parts.length) { if (seen.get(parts.join('/')) === false) invalid(); parts.pop(); }
    const local = read(fd, entry.at, 30, offset);
    if (local.readUInt32LE(0) !== 0x04034b50 || local.readUInt16LE(6) !== entry.flags || local.readUInt16LE(8) !== entry.method) invalid();
    const nl = local.readUInt16LE(26), el = local.readUInt16LE(28);
    if (!read(fd, entry.at + 30, nl, offset).equals(entry.rawName)) invalid();
    entry.dataAt = entry.at + 30 + nl + el; entry.end = entry.dataAt + entry.compressed;
    if (entry.end > offset) invalid();
    if (!(entry.flags & 8)) {
      const values = zip64Values(read(fd, entry.at + 30 + nl, el, offset), [local.readUInt32LE(22), local.readUInt32LE(18)]);
      if (values[0] !== entry.bytes || values[1] !== entry.compressed || local.readUInt32LE(14) !== entry.crc) invalid();
    }
  }
  const physical = [...entries].sort((a, b) => a.at - b.at);
  if (physical[0].at !== 0) invalid();
  for (let i = 0; i < physical.length; i++) {
    const e = physical[i], next = physical[i + 1]?.at ?? offset, gap = next - e.end;
    if (e.flags & 8) {
      if (![12, 16, 20, 24].includes(gap)) invalid();
      const desc = read(fd, e.end, gap, offset); let n = [16, 24].includes(gap) ? 4 : 0;
      if (n && desc.readUInt32LE(0) !== 0x08074b50) invalid();
      if (desc.readUInt32LE(n) !== e.crc) invalid(); n += 4;
      const wide = gap >= 20;
      if ((wide ? safeNumber(desc.readBigUInt64LE(n)) : desc.readUInt32LE(n)) !== e.compressed
        || (wide ? safeNumber(desc.readBigUInt64LE(n + 8)) : desc.readUInt32LE(n + 4)) !== e.bytes) invalid();
    } else if (gap !== 0) invalid();
  }
  return { entries, total, size: length, mtimeMs: stat.mtimeMs, ino: stat.ino, dev: stat.dev };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
// 预检只读小型说明文件。使用已校验的文件描述符、偏移、长度和 CRC。
function readSmallEntry(fd, info, entry) {
  const limit = 16 * 1024 ** 2;
  if (!info.entries.includes(entry) || entry.directory || entry.bytes > limit || entry.compressed > limit + 65536) invalid();
  const packed = read(fd, entry.dataAt, entry.compressed, info.size);
  const bytes = entry.method === 8 ? inflateRawSync(packed, { maxOutputLength: limit }) : packed;
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  if (bytes.length !== entry.bytes || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) invalid();
  return bytes;
}
/** 目标必须不存在；失败保留部分目录供调用方隔离。每次只保留一块解压数据。 */
export async function extractCheckedZip(file, target, { signal, check = () => {}, progress = () => {}, preflight, ...limits } = {}) {
  const verifyCancel = () => { signal?.throwIfAborted(); check(); };
  const fd = fs.openSync(file, 'r'); let done = 0;
  try {
    verifyCancel(); const info = inspectFd(fd, limits);
    preflight?.(info.entries, entry => readSmallEntry(fd, info, entry));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const disk = fs.statfsSync(path.dirname(target));
    if (Number(disk.bavail) * Number(disk.bsize) < info.total + 16 * 1024 ** 2) throw Object.assign(Error('解压磁盘空间不足'), { code: 'archive.space' });
    fs.mkdirSync(target); progress(0, info.total);
    for (const item of info.entries) {
      verifyCancel(); if (!item.name) continue;
      const dest = path.join(target, item.name);
      if (item.directory) { fs.mkdirSync(dest, { recursive: true }); continue; }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const out = fs.openSync(dest, 'wx', 0o600); let size = 0, crc = 0xffffffff, source, stream;
      try {
        if (item.compressed) {
          const streamFd = fs.openSync(file, 'r'), current = fs.fstatSync(streamFd);
          if (current.ino !== info.ino || current.dev !== info.dev || current.size !== info.size || current.mtimeMs !== info.mtimeMs) {
            fs.closeSync(streamFd); throw Object.assign(Error('ZIP在读取时发生变化'), { code: 'archive.changed' });
          }
          source = fs.createReadStream(file, { fd: streamFd, autoClose: true, start: item.dataAt, end: item.end - 1, highWaterMark: 64 * 1024 });
          stream = item.method === 8 ? source.pipe(createInflateRaw()) : source;
          if (stream !== source) source.on('error', (error) => stream.destroy(error));
          for await (const chunk of stream) {
            verifyCancel(); size += chunk.length; if (size > item.bytes) invalid();
            for (const byte of chunk) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
            let off = 0; while (off < chunk.length) { const n = fs.writeSync(out, chunk, off); if (!n) invalid(); off += n; }
            done += chunk.length; progress(done, info.total);
          }
        }
        if (size !== item.bytes || ((crc ^ 0xffffffff) >>> 0) !== item.crc) throw Object.assign(Error('ZIP数据校验失败'), { code: 'archive.integrity' });
        fs.fsyncSync(out);
      } finally { source?.destroy(); if (stream !== source) stream?.destroy(); fs.closeSync(out); }
    }
    verifyCancel(); const after = fs.fstatSync(fd);
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs) throw Object.assign(Error('ZIP在读取时发生变化'), { code: 'archive.changed' });
    return { bytes: done, entries: info.entries.length };
  } finally { fs.closeSync(fd); }
}
