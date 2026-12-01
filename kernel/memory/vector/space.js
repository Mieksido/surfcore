/** 记忆空间管理：筛选、采样、内容校验和单份缓存；模型调用与持久化不在此处。 */
import { createHash } from 'node:crypto';
import { memoryModelError } from './model-config.js';
import { matchesNode } from './node-tags.js';
import { projectVectors } from './projection.js';

const visible = (row) => row.sensitive !== true && row.to?.sensitive !== true;
const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const display = (row, i) => ({ id: String(row.id ?? `memory:${i}`), text: String(row.text ?? '').slice(0, 160),
  at: finite(row.from?.at ?? row.at), importance: Math.max(0, Math.min(100, finite(row.importance))),
  channel: String(row.from?.channel ?? row.channel ?? ''), scene: ['public', 'private'].includes(row.from?.scene ?? row.scene) ? (row.from?.scene ?? row.scene) : 'unknown' });
const pause = async (signal) => { await new Promise(setImmediate); signal?.throwIfAborted(); };

function inspect(memory, space, signal, query) {
  const rows = memory.vector(); const entries = []; const hash = createHash('sha256');
  const nodeVisible = memory.nodeStore?.reader();
  let total = 0; let hidden = 0; let dim = 0; let exists = false;
  for (let i = 0; i < rows.length; i++) {
    signal?.throwIfAborted();
    const row = rows[i]; const index = row.vectors?.[space];
    if (row.nodeMemory && !nodeVisible?.(row)) continue;
    if (index) exists = true;
    if (index?.status !== 'ready' || !matchesNode(row, query)) continue;
    total++;
    if (!visible(row)) { hidden++; continue; }
    const values = index.values;
    if (!Array.isArray(values) || !values.length || (index.dim != null && index.dim !== values.length)) {
      return memoryModelError('memory.index.incompatible', '空间中存在不完整索引', '核对模型和索引，重新编码损坏记录后重试');
    }
    if (values.length > 8192) return memoryModelError('memory.space.limit', '该索引维度超过投影计算上限', '当前最多支持8192维；原索引不受影响');
    if (dim && values.length !== dim) return memoryModelError('memory.index.incompatible', '同一空间存在不同维度的索引', '不同模型使用独立索引空间，修复索引后重试');
    dim = values.length;
    let norm = 0;
    for (const value of values) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return memoryModelError('memory.index.incompatible', '空间索引包含无效数字', '重新编码损坏索引后重试');
      norm += value * value;
    }
    if (!norm || !Number.isFinite(norm)) return memoryModelError('memory.index.incompatible', '空间索引包含无效向量', '重新编码损坏索引后重试');
    const meta = display(row, i);
    hash.update(JSON.stringify(meta));
    const bytes = Float64Array.from(values);
    hash.update(Buffer.from(bytes.buffer));
    entries.push({ values, norm: Math.sqrt(norm), meta });
  }
  if (!exists && !query.node) return memoryModelError('memory.space-not-found', '没有这个模型空间的索引', '先为所选模型编码记忆，再刷新空间列表');
  hash.update(JSON.stringify([total, hidden, dim]));
  return { ok: true, entries, total, hidden, dim, fingerprint: hash.digest('hex') };
}

export function createMemorySpaceProjection({ now = Date.now, project = projectVectors } = {}) {
  let cache = null; let busy = false;
  const cancelled = () => memoryModelError('memory.space.cancelled', '空间计算已取消', '需要时重新查看空间', true);
  return {
    clear() { cache = null; },
    async read(memory, query = {}, { signal, current = () => true } = {}) {
      if (signal?.aborted) return cancelled();
      const modelSpace = String(query.modelSpace ?? '').trim(); const limit = Number(query.limit ?? 800);
      if (!modelSpace) return memoryModelError('memory.space-missing', '尚未选择模型空间', '选择已编码的模型后查看空间');
      if (!/^[a-z0-9][a-z0-9._:@/-]{0,79}$/i.test(modelSpace) || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
        return memoryModelError('memory.space.query', '空间查询参数无效', '使用有效模型空间，每次显示1–1000个点');
      }
      if (busy) return memoryModelError('memory.space.busy', '正在计算记忆空间', '等待完成或关闭当前空间后重试', true);
      busy = true;
      try {
        const start = inspect(memory, modelSpace, signal, query);
        if (!start.ok) return start;
        if (!current()) return memoryModelError('memory.space.stale', '计算期间内核已变化', '刷新当前状态后重试', true);
        if (cache?.memory === memory && cache.modelSpace === modelSpace && cache.limit === limit && cache.fingerprint === start.fingerprint) {
          return { ok: true, data: structuredClone(cache.data) };
        }
        const eligible = start.entries.length; const count = Math.min(eligible, limit);
        const picked = Array.from({ length: count }, (_, i) => start.entries[Math.floor(i * eligible / count)]);
        const values = new Float64Array(count * start.dim);
        for (let i = 0; i < count; i++) {
          if (i % 64 === 0) await pause(signal);
          for (let j = 0; j < start.dim; j++) values[i * start.dim + j] = picked[i].values[j] / picked[i].norm;
        }
        const projected = count ? await project({ vectors: values, dim: start.dim, limit, signal }) : { points: [], explained: [0, 0, 0] };
        // 最后检查与返回之间不让出执行权，防止已检查的记录随后被改成敏感。
        const after = inspect(memory, modelSpace, signal, query);
        if (!current() || !after.ok || after.fingerprint !== start.fingerprint) {
          return memoryModelError('memory.space.stale', '计算期间记忆索引或可见内容已变化', '重新查看空间以读取最新数据', true);
        }
        const data = { modelSpace, dim: start.dim, method: 'pca3', explained: projected.explained,
          total: start.total, eligible, hidden: start.hidden, returned: count, sampled: eligible > count, limit,
          points: projected.points.map((point) => ({ ...picked[point.row].meta, x: point.x, y: point.y, z: point.z })), updatedAt: now() };
        cache = { memory, modelSpace, limit, fingerprint: start.fingerprint, data };
        return { ok: true, data: structuredClone(data) };
      } catch {
        return signal?.aborted ? cancelled() : memoryModelError('memory.space.failed', '记忆空间计算未完成', '缩小显示点数后重试，并检查索引状态', true);
      } finally { busy = false; }
    },
  };
}
