/** 本地模型解除时只处理其索引空间。状态文件沿用人格写锁、增量合并和媒体备份。 */
import path from 'node:path';
import { createStore } from '../../store/persist.js';
import { createMediaStore } from '../media.js';
import { createMemoryAdmission, validMemoryReceipts } from '../admission.js';
import { memoryModelError } from './model-config.js';

const unavailable = () => memoryModelError('memory.index.unavailable', '无法核实记忆索引', '检查记忆状态及备份后重试；也可选择保留索引', true);

// 原地保留行引用。保存失败时，连同旧格式的镜像字段一起恢复。
export function clearModelIndex(rows, space, save) {
  const undo = [];
  try {
    for (const row of rows) {
      const legacy = !row.vectors && space === 'default' && row.vector;
      if (!legacy && !Object.hasOwn(row.vectors ?? {}, space)) continue;
      const old = row.vectors;
      const mirror = row.vector;
      const removed = old?.[space]?.values;
      undo.push(() => {
        if (old === undefined) delete row.vectors; else row.vectors = old;
        if (mirror === undefined) delete row.vector; else row.vector = mirror;
      });
      row.vectors = { ...old };
      delete row.vectors[space];
      if (legacy || (removed && mirror?.values?.length === removed.length && removed.every((n,i) => n === mirror.values[i]))) delete row.vector;
    }
    const result = undo.length ? save() : { ok: true };
    if (result?.ok) return { ok: true, removed: undo.length };
    for (const restore of undo) restore();
    return result ?? unavailable();
  } catch {
    for (const restore of undo) restore();
    return unavailable();
  }
}

export function createSavedModelIndexes(dir, version) {
  const media = createMediaStore({ dir: path.join(dir, 'media') });
  const store = createStore({ dir, filesFor: value => media.backupFiles(value.mediaCatalog) });
  function read() {
    const result = store.readJsonChecked('kernel-state');
    if (result.reason === 'missing') return { rows: [], state: null };
    const state = result.value;
    if (!result.ok || state?.version !== version || !validMemoryReceipts(state.memoryReceipts ?? []) ||
        (state.vector != null && !Array.isArray(state.vector)) || !Array.isArray(state.records ?? [])) return null;
    const rows = state.vector?.length ? state.vector : state.records ?? [];
    if (!rows.every(row => row && typeof row === 'object' && !Array.isArray(row))) return null;
    return { state, rows };
  }
  return {
    counts() {
      const saved = read(); if (!saved) return null;
      const counts = new Map();
      for (const row of saved.rows) {
        const slots = row.vectors ?? (row.vector?.values ? { default: { status: 'ready' } } : {});
        for (const [space, slot] of Object.entries(slots)) if (slot?.status === 'ready') counts.set(space, (counts.get(space) ?? 0) + 1);
      }
      return counts;
    },
    clear(space) {
      if (!store.acquireLock().ok) return memoryModelError('memory.index.locked', '记忆状态有其他写入者', '稍后重试', true);
      try {
        createMemoryAdmission({ store }).assertIdle();
        const saved = read(); if (!saved) return unavailable();
        if (saved.state?.mediaCatalog) media.restore(saved.state.mediaCatalog);
        // 旧存档可能仅有叙事卡。单独写回向量投影，保留原件。
        const rows = saved.rows.map(row => ({ ...row }));
        return clearModelIndex(rows, space, () => {
          store.writeJson('kernel-state', { ...saved.state, vector: rows });
          return { ok: true };
        });
      } catch { return unavailable(); }
      finally { store.releaseLock(); }
    },
  };
}
