/** 单数组大状态的增量存储。数据先刷盘，提交清单最后原子替换；只读者不修盘。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const CHANGE_POLICY = Object.freeze({ batches: 128, bytes: 32 * 1024 * 1024 });
const digest = (text) => createHash('sha256').update(text).digest('hex');
const bad = () => Object.assign(Error('状态增量缺失或校验失败；保留原文件与增量目录，使用完整备份恢复'), { code: 'store.changes.corrupt' });
const idValid = (id) => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
const wrapped = (value) => { const payload = JSON.stringify(value); return { payload, checksum: digest(payload) }; };
function unpack(text) {
  try { const envelope = JSON.parse(text); if (typeof envelope.payload !== 'string' || digest(envelope.payload) !== envelope.checksum) throw bad();
    return { value: JSON.parse(envelope.payload), checksum: envelope.checksum }; } catch { throw bad(); }
}
function folder(file, id) { if (!idValid(id)) throw bad(); return path.join(file + '.changes', id); }
function fingerprint(file) { const s = fs.statSync(file); return `${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`; }
function headAt(root, id) {
  const file = path.join(root, 'head.json');
  if (!fs.existsSync(file)) throw bad();
  const { value } = unpack(fs.readFileSync(file, 'utf8'));
  if (value.version !== 1 || value.checkpointId !== id || !Array.isArray(value.items) || value.items.length > CHANGE_POLICY.batches
    || !Number.isSafeInteger(value.bytes) || value.bytes < 0) throw bad();
  return value;
}
/** 离线维护只读核对旧代；不要求仍有旧主文件，不把批次当完整状态。 */
export function inspectStateChangeGeneration(file, id) {
  const root = folder(file, id); const head = headAt(root, id); let previous = '';
  const seen = new Set();
  for (const item of head.items) {
    if (!item || !/^[a-f0-9-]{36}\.json$/.test(item.file) || !/^[a-f0-9]{64}$/.test(item.checksum) || seen.has(item.file)) throw bad();
    seen.add(item.file);
    const record = unpack(fs.readFileSync(path.join(root, item.file), 'utf8'));
    if (record.checksum !== item.checksum || record.value.checkpointId !== id || record.value.previous !== previous) throw bad();
    previous = item.checksum;
  }
  return { batches: head.items.length, bytes: head.bytes };
}
export function initializeStateChanges(file, id) {
  const root = folder(file, id);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'head.json'), JSON.stringify(wrapped({ version: 1, checkpointId: id, items: [], bytes: 0 })),
    { flag: 'wx', mode: 0o600, flush: true });
}
function apply(state, patch, key, id, previous) {
  if (patch.checkpointId !== id || patch.previous !== previous || patch.key !== key
    || !Number.isSafeInteger(patch.length) || patch.length < 0 || !Array.isArray(patch.rows)
    || !patch.rest || typeof patch.rest !== 'object' || Array.isArray(patch.rest)) throw bad();
  const rows = state[key]; if (!Array.isArray(rows)) throw bad();
  const seen = new Set();
  for (const row of patch.rows) {
    if (!Number.isSafeInteger(row.index) || row.index < 0 || row.index >= patch.length || seen.has(row.index)
      || row.value === undefined) throw bad();
    seen.add(row.index); rows[row.index] = row.value;
  }
  for (let i = rows.length; i < patch.length; i++) if (!seen.has(i)) throw bad();
  rows.length = patch.length;
  for (let i = 0; i < rows.length; i++) if (!Object.hasOwn(rows, i)) throw bad();
  return { ...patch.rest, [key]: rows, _checkpointId: id };
}

/** 以主状态中的代号选中唯一批次目录；旧代目录保留但永远不会盖回新主状态。 */
export function readStateFile(file, key = 'vector') {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  let state = JSON.parse(raw);
  if (!state?._checkpointId) return { value: state, head: { items: [], bytes: 0 } };
  const root = folder(file, state._checkpointId); const head = headAt(root, state._checkpointId);
  let previous = '';
  for (let i = 0; i < head.items.length; i++) {
    const item = head.items[i];
    if (!item || !/^[a-f0-9-]{36}\.json$/.test(item.file) || !/^[a-f0-9]{64}$/.test(item.checksum)) throw bad();
    let record;
    try { record = unpack(fs.readFileSync(path.join(root, item.file), 'utf8')); } catch { throw bad(); }
    if (record.checksum !== item.checksum) throw bad();
    state = apply(state, record.value, key, state._checkpointId, previous); previous = item.checksum;
  }
  return { value: state, head };
}

/** 每个store实例独占缓存；仍通过外部单写者锁串行写盘。 */
export function createStateChanges(file, key = 'vector') {
  let cached = null;
  function headStamp(root) { const head = path.join(root, 'head.json'); return fs.existsSync(head) ? fingerprint(head) : 'missing'; }
  function current() {
    const stamp = fingerprint(file);
    if (cached && cached.stamp === stamp && cached.headStamp === headStamp(cached.root)) return cached;
    const { value, head } = readStateFile(file, key);
    if (!value?._checkpointId || !Array.isArray(value[key])) return null;
    const root = folder(file, value._checkpointId);
    cached = { stamp, root, id: value._checkpointId, head, headStamp: headStamp(root), rows: value[key].map((row) => JSON.stringify(row)) };
    return cached;
  }
  return {
    invalidate() { cached = null; },
    /** false表示需要合并成完整文件；失败抛错，绝不能退回完整写覆盖坏增量。 */
    append(value) {
      if (!fs.existsSync(file) || !Array.isArray(value?.[key])) return false;
      const base = current();
      if (!base || base.head.items.length >= CHANGE_POLICY.batches || base.head.bytes >= CHANGE_POLICY.bytes) return false;
      const rows = []; const nextRows = value[key].map((row, index) => {
        const text = JSON.stringify(row); if (text !== base.rows[index]) rows.push({ index, value: row }); return text;
      });
      const { [key]: ignored, _checkpointId: ignoredId, ...rest } = value;
      const record = wrapped({ checkpointId: base.id, previous: base.head.items.at(-1)?.checksum || '', key,
        length: nextRows.length, rows, rest });
      const text = JSON.stringify(record); const recordName = randomUUID() + '.json';
      const head = { version: 1, checkpointId: base.id, items: [...base.head.items, { file: recordName, checksum: record.checksum }],
        bytes: base.head.bytes + Buffer.byteLength(text) };
      const headText = JSON.stringify(wrapped(head));
      fs.mkdirSync(base.root, { recursive: true });
      const disk = fs.statfsSync(base.root);
      if (Number(disk.bavail) * Number(disk.bsize) < Buffer.byteLength(text) + Buffer.byteLength(headText) + 16 * 1024 * 1024) {
        throw Object.assign(Error('增量保存空间不足；已提交批次保留'), { code: 'store.changes.space' });
      }
      const recordFile = path.join(base.root, recordName); const temporary = recordFile + '.tmp';
      const headTemp = path.join(base.root, randomUUID() + '.head.tmp');
      try {
        fs.writeFileSync(temporary, text, { flag: 'wx', mode: 0o600, flush: true });
        fs.renameSync(temporary, recordFile);
        fs.writeFileSync(headTemp, headText, { flag: 'wx', mode: 0o600, flush: true });
        fs.renameSync(headTemp, path.join(base.root, 'head.json'));
      } catch (error) { cached = null; throw error; }
      finally {
        // 仅清理本调用自己的未提交临时文件；数据文件/旧代目录始终留存。
        for (const temp of [temporary, headTemp]) { try { fs.unlinkSync(temp); } catch {} }
      }
      // head提交后只更新内存；此后不再做可能误报保存失败的磁盘操作。
      try { cached = { ...base, rows: nextRows, head, headStamp: headStamp(base.root) }; }
      catch { cached = null; } // 已提交，缓存统计失败不能反转成功。
      return true;
    },
  };
}
