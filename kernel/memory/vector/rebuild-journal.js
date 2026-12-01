/** 重建计算检查点：每批只追加新向量；正式索引仍由内核整轮提交。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createStore } from '../../store/persist.js';

export const indexFingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure = () => Object.assign(Error('rebuild-checkpoint'), { code: 'memory.checkpoint.corrupt' });
function validIndex(index) {
  return index?.status === 'ready' && Array.isArray(index.values) && index.values.length > 0
    && index.values.length <= 65536 && index.dim === index.values.length
    && index.values.every(Number.isFinite) && index.values.some((n) => n !== 0);
}
export function createRebuildJournal(dir) {
  if (!dir) return null;
  const root = path.join(dir, 'index-checkpoints');
  const lock = createStore({ dir: root });
  const held = lock.acquireLock();
  if (!held.ok) throw Object.assign(Error('checkpoint-locked'), { code: 'memory.checkpoint.locked' });
  const journals = [];
  function line(value, previous) {
    const payload = JSON.stringify({ previous, ...value });
    return { text: JSON.stringify({ payload, checksum: indexFingerprint(payload) }) + '\n', checksum: indexFingerprint(payload) };
  }
  return {
    open(space, identity) {
      const file = path.join(root, indexFingerprint([space, identity]) + '.jsonl');
      let previous = ''; let completed = false; const rows = new Map();
      if (fs.existsSync(file)) {
        const raw = fs.readFileSync(file, 'utf8');
        const end = raw.lastIndexOf('\n') + 1;
        const lines = raw.slice(0, end).split('\n').filter(Boolean);
        for (let i = 0; i < lines.length; i++) {
          let decoded, value;
          try { decoded = JSON.parse(lines[i]); value = JSON.parse(decoded.payload); } catch { throw failure(); }
          if (decoded.checksum !== indexFingerprint(decoded.payload) || value.previous !== previous || completed) throw failure();
          previous = decoded.checksum;
          if (i === 0) {
            if (value.kind !== 'header' || value.version !== 1 || value.space !== space || value.identity !== identity) throw failure();
          } else if (value.kind === 'complete') completed = true;
          else {
            if (value.kind !== 'batch' || !Array.isArray(value.rows)) throw failure();
            for (const row of value.rows) {
              if (!/^[a-f0-9]{64}$/.test(row.key) || !validIndex(row.index)) throw failure();
              rows.set(row.key, row.index);
            }
          }
        }
        if (raw.length !== end) {
          // 仅不完整尾行可恢复；先保留原文件，再续写最后一个已校验的完整批次。
          fs.renameSync(file, file + '.interrupted-' + randomUUID());
          fs.writeFileSync(file, raw.slice(0, end), { flag: 'wx', mode: 0o600, flush: true });
        }
        if (completed) {
          // 留一份完成记录；后续明确重建仍是新一轮，不把已完成任务当未完成续跑。
          fs.renameSync(file, file + '.completed'); rows.clear(); previous = '';
        }
      }
      if (!previous) {
        const header = line({ kind: 'header', version: 1, space, identity }, '');
        fs.writeFileSync(file, header.text, { mode: 0o600, flush: true }); previous = header.checksum;
      }
      const journal = {
        get(key) { return rows.get(key); },
        append(batch) {
          if (!batch.length) return;
          if (batch.some((row) => !validIndex(row.index))) throw failure();
          const next = line({ kind: 'batch', rows: batch }, previous);
          const disk = fs.statfsSync(root);
          if (Number(disk.bavail) * Number(disk.bsize) < Buffer.byteLength(next.text) + 16 * 1024 * 1024) throw Object.assign(Error('checkpoint-space'), { code: 'memory.checkpoint.space' });
          fs.appendFileSync(file, next.text, { encoding: 'utf8', mode: 0o600, flush: true });
          previous = next.checksum; for (const row of batch) rows.set(row.key, row.index);
        },
        finish() { const next = line({ kind: 'complete' }, previous); fs.appendFileSync(file, next.text, { encoding: 'utf8', flush: true }); previous = next.checksum; },
      };
      journals.push(journal); return journal;
    },
    finish() { for (const journal of journals) journal.finish(); },
    close() { lock.releaseLock(); },
  };
}
