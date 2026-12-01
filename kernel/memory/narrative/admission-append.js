/** 全量卡自己的可恢复追加；固定偏移，已写的字节只核对，不重写或截断。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = () => { throw Object.assign(Error('archive admission conflict'), { code: 'memory.admission.archive-conflict' }); };
function plain(file) {
  for (let current = path.resolve(file);;) {
    if (fs.lstatSync(current).isSymbolicLink()) fail();
    const parent = path.dirname(current); if (parent === current) return; current = parent;
  }
}
function read(fd, start, size) {
  const out = Buffer.alloc(size); if (fs.readSync(fd, out, 0, size, start) !== size) fail(); return out;
}
export function createAdmissionAppend({ file, rowOf }) {
  const bytesFor = record => Buffer.from(JSON.stringify({ ...rowOf(record), admissionId: record.admissionId }) + '\n');
  function inspectPortable(record, plan) {
    const bytes = bytesFor(record);
    if (!plan || !Number.isSafeInteger(plan.offset) || plan.offset < 0 || plan.bytes !== bytes.length || plan.hash !== hash(bytes)
      || !['dev', 'ino', 'birth'].every(k => Number.isFinite(plan[k])) || !/^[a-f0-9]{64}$/.test(plan.tailHash)) fail();
    plain(file); const fd = fs.openSync(file, 'r');
    try {
      const stat = fs.fstatSync(fd), tail = Math.min(plan.offset, 65536), length = stat.size - plan.offset;
      if (!stat.isFile() || length < 0 || length > bytes.length || hash(read(fd, plan.offset - tail, tail)) !== plan.tailHash
        || !read(fd, plan.offset, length).equals(bytes.subarray(0, length))) fail();
      return { ...plan, dev: stat.dev, ino: stat.ino, birth: stat.birthtimeMs };
    } finally { fs.closeSync(fd); }
  }
  return {
    // 仅完整备份恢复到新目录时使用；核对原偏移、尾部和已写前缀，再绑定新文件身份。
    // 正常commit仍严格核对旧身份，不会因同内容文件替换而放行。
    rebind(record, plan) { return inspectPortable(record, plan); },
    prepare(record) {
      if (!file) fail();
      fs.mkdirSync(path.dirname(file), { recursive: true }); plain(path.dirname(file));
      if (!fs.existsSync(file)) { try { fs.writeFileSync(file, '', { flag: 'wx', mode: 0o600, flush: true }); } catch (e) { if (e.code !== 'EEXIST') throw e; } }
      plain(file); const fd = fs.openSync(file, 'r');
      try {
        const stat = fs.fstatSync(fd), bytes = bytesFor(record), tail = Math.min(stat.size, 65536);
        if (!stat.isFile() || bytes.length > 128 * 1024 || (stat.size && read(fd, stat.size - 1, 1)[0] !== 10)) fail();
        return { offset: stat.size, dev: stat.dev, ino: stat.ino, birth: stat.birthtimeMs, tailHash: hash(read(fd, stat.size - tail, tail)), bytes: bytes.length, hash: hash(bytes) };
      } finally { fs.closeSync(fd); }
    },
    commit(record, plan) {
      const bytes = bytesFor(record);
      if (!plan || !Number.isSafeInteger(plan.offset) || plan.offset < 0 || plan.bytes !== bytes.length || plan.hash !== hash(bytes)
        || !['dev', 'ino', 'birth'].every(k => Number.isFinite(plan[k])) || !/^[a-f0-9]{64}$/.test(plan.tailHash)) fail();
      plain(file); const fd = fs.openSync(file, 'r+');
      try {
        const stat = fs.fstatSync(fd), tail = Math.min(plan.offset, 65536), length = stat.size - plan.offset;
        if (!stat.isFile() || stat.dev !== plan.dev || stat.ino !== plan.ino || stat.birthtimeMs !== plan.birth
          || length < 0 || length > bytes.length || hash(read(fd, plan.offset - tail, tail)) !== plan.tailHash
          || !read(fd, plan.offset, length).equals(bytes.subarray(0, length))) fail();
        // 若上次只写了半行，只补严格匹配的剩余字节；不改已有行，也不追加第二行。
        let written = length;
        while (written < bytes.length) { const n = fs.writeSync(fd, bytes, written, bytes.length - written, plan.offset + written); if (!n) fail(); written += n; }
        fs.fsyncSync(fd);
        return { ok: true, reused: length === bytes.length };
      } finally { fs.closeSync(fd); }
    },
  };
}
