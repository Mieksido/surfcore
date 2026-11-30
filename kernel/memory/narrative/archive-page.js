/** 管理界面的全量档案翻页：固定快照、按字节倒读、有界内存；不改变日常召回。 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const error = (code, message, hint) => ({ ok: false, error: { code, message, hint, retryable: false } });
export function createArchivePager({ file, memory, maxScanBytes }) {
  const secret = crypto.randomBytes(32);
  const seal = (text) => crypto.createHmac('sha256', secret).update(text).digest('base64url');
  const encode = (state) => { const text = Buffer.from(JSON.stringify(state)).toString('base64url'); return `${text}.${seal(text)}`; };
  function decode(token) {
    if (typeof token !== 'string' || token.length > 10000) throw new Error('cursor');
    const [text, sig, extra] = token.split('.');
    if (extra || !sig || seal(text) !== sig) throw new Error('cursor');
    return JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  }
  return function page({ query = '', cursor = '', limit = 50 } = {}) {
    const q = String(query ?? '').trim();
    const count = Number(limit);
    if (q.length > 1000 || !Number.isInteger(count) || count < 1 || count > 100) return error('memory.archive.query', '档案查询参数无效', '每页使用 1–100 条，关键词不超过 1000 字');
    let state;
    if (cursor && cursor !== '0') {
      try { state = decode(cursor); if (state.q !== q) throw new Error('query'); }
      catch { return error('memory.archive.cursor', '翻页位置已失效或不属于当前查询', '刷新列表，从第一页重新读取'); }
    }
    let fd;
    try {
      let size = memory.length, identity = 'memory';
      if (file) {
        try { fd = fs.openSync(file, 'r'); }
        catch (e) { if (e.code !== 'ENOENT' || state) throw e; return { ok: true, items: [], nextCursor: null, skipped: 0 }; }
        const stat = fs.fstatSync(fd); size = stat.size; identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
      }
      if (state && (state.identity !== identity || size < state.size)) return error('memory.archive.changed', '档案文件已被替换或缩短', '刷新列表，重新建立读取快照');
      state ??= { size, end: size, identity, q };
      const items = []; let skipped = 0;
      if (!file) {
        while (state.end > 0 && items.length < count) {
          const row = memory[--state.end];
          if (!q || String(row.text).includes(q)) items.push({ ...row, id: row.id ?? `archive:${state.end}` });
        }
      } else {
        const start = Math.max(0, state.end - maxScanBytes);
        const buf = Buffer.alloc(state.end - start);
        const read = fs.readSync(fd, buf, 0, buf.length, start);
        if (read !== buf.length) return error('memory.archive.changed', '读取时档案发生变化', '刷新列表后重试');
        // 顶部的半行留给下一页，从其行尾继续倒读，不丢掉跨块记录。
        const previousByte = Buffer.alloc(1);
        const startsOnBoundary = start === 0 || (fs.readSync(fd, previousByte, 0, 1, start - 1) === 1 && previousByte[0] === 10);
        const first = startsOnBoundary ? 0 : buf.indexOf(10) + 1;
        if (!startsOnBoundary && (!first || first === buf.length)) return error('memory.archive.row-too-large', '档案中有单条超出读取上限的记录', '保留原档案；检查异常长记录，或调高内核档案读取上限后重试');
        let end = buf.length;
        while (end > first && items.length < count) {
          if (buf[end - 1] === 10) end--;
          const lineStart = end > first ? Math.max(first, buf.lastIndexOf(10, end - 1) + 1) : first;
          const text = buf.subarray(lineStart, end).toString('utf8').trim();
          state.end = start + lineStart; end = lineStart;
          if (!text) continue;
          let row;
          try { row = JSON.parse(text); if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('row'); }
          catch { skipped++; continue; }
          if (!q || String(row.text).includes(q)) items.push({ ...row, id: row.id ?? `archive:${state.end}` });
        }
      }
      return { ok: true, items, nextCursor: state.end > 0 ? encode(state) : null, skipped };
    } catch {
      return error('memory.archive.read', '全量档案无法读取', '检查档案文件及目录权限，再刷新列表；原文件不会被修改');
    } finally { if (fd !== undefined) fs.closeSync(fd); }
  };
}
