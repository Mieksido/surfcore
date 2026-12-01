/** 管理检索的短期结果快照；不保存向量，不写盘，不拥有模型或HTTP。 */
import { randomBytes, createHmac } from 'node:crypto';
import { memoryModelError } from './model-config.js';

export function createMemoryLibraryPages({ project, visible, now = Date.now, ttlMs = 300000,
  maxSnapshots = 8, maxBytes = 16 * 1024 * 1024 } = {}) {
  const snapshots = new Map();
  const secret = randomBytes(32);
  let bytes = 0;
  const invalid = () => memoryModelError('memory.library.cursor', '翻页位置已失效或不属于当前查询', '点击刷新，从第一页重新读取', true);
  const sign = (value) => createHmac('sha256', secret).update(value).digest('base64url');
  function remove(id) { bytes -= snapshots.get(id)?.bytes ?? 0; snapshots.delete(id); }
  function prune(context) {
    for (const [id, s] of snapshots) if (now() - s.at >= ttlMs || s.context.kernel !== context.kernel) remove(id);
  }
  function page(s, offset, limit) {
    const end = Math.min(s.rows.length, offset + limit);
    const position = `${s.id}.${end}`;
    return { ok: true, data: { items: s.rows.slice(offset, end).map((row) => ({ ...row.value })),
      nextCursor: end < s.rows.length ? `${position}.${sign(position)}` : null,
      total: s.rows.length, retrieval: s.retrieval, modelSpace: s.context.modelSpace } };
  }
  return {
    clear() { snapshots.clear(); bytes = 0; },
    first(rows, context, retrieval, limit) {
      prune(context);
      const s = { id: randomBytes(16).toString('hex'), rows: [], context, retrieval, at: now(), bytes: 0 };
      const caching = rows.length > limit;
      for (const source of rows) {
        const value = project(source);
        const serialized = JSON.stringify(value);
        // 字符串、结果对象和弱引用的保守预算；不复制或强持有索引向量。
        s.bytes += Buffer.byteLength(serialized, 'utf8') * 2 + 128;
        if (caching && s.bytes > maxBytes) return memoryModelError('memory.library.limit', '检索结果超过临时分页容量', '缩小搜索范围后重试；原始记忆没有修改');
        s.rows.push({ value, serialized, source: new WeakRef(source) });
      }
      if (caching) {
        while (snapshots.size && (snapshots.size >= maxSnapshots || bytes + s.bytes > maxBytes)) remove(snapshots.keys().next().value);
        snapshots.set(s.id, s); bytes += s.bytes;
      }
      return page(s, 0, limit);
    },
    next(cursor, context, limit, records) {
      prune(context);
      if (typeof cursor !== 'string' || cursor.length > 160) return invalid();
      const parts = cursor.split('.');
      const [id, position, signature] = parts;
      if (parts.length !== 3 || !/^[1-9]\d*$/.test(position) || signature !== sign(`${id}.${position}`)) return invalid();
      const s = snapshots.get(id); const offset = Number(position);
      if (!s || s.context.kernel !== context.kernel || s.context.q !== context.q || s.context.modelSpace !== context.modelSpace
        || s.context.node !== context.node || s.context.expiry !== context.expiry
        || s.context.category !== context.category
        || !Number.isSafeInteger(offset) || offset >= s.rows.length) return invalid();
      const current = new Set(records);
      for (const row of s.rows) {
        const source = row.source.deref();
        if (!source || !current.has(source) || !visible(source) || JSON.stringify(project(source)) !== row.serialized) {
          remove(id); return invalid();
        }
      }
      return page(s, offset, limit);
    },
  };
}
