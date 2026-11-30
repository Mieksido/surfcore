/** 快照依赖文件：内容寻址的独立副本；不认识媒体、模型或外部平台。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const digest = /^[a-f0-9]{64}$/;
const invalid = () => Object.assign(Error('snapshot-files-invalid'), { code: 'store.backup.files' });
const signature = st => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(':');
export function plainDirectory(dir) {
  let current = path.resolve(dir);
  while (true) {
    const st = fs.lstatSync(current);
    if (!st.isDirectory() || st.isSymbolicLink()) throw invalid();
    const parent = path.dirname(current); if (parent === current) break; current = parent;
  }
}
function makeDirectory(dir) {
  const missing = []; let current = path.resolve(dir);
  while (!fs.existsSync(current)) { missing.push(current); current = path.dirname(current); }
  plainDirectory(current);
  for (const child of missing.reverse()) { fs.mkdirSync(child); plainDirectory(child); }
}
function regular(file) {
  plainDirectory(path.dirname(file)); const st = fs.lstatSync(file);
  if (!st.isFile() || st.isSymbolicLink()) throw invalid(); return st;
}
function hashFile(file) {
  const hash = createHash('sha256'), buffer = Buffer.alloc(1024 * 1024), fd = fs.openSync(file, 'r');
  try { let n; while ((n = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
function checkedFile(file, row, cache) {
  const st = regular(file); if (st.size !== row.bytes) throw invalid();
  const key = file + ':' + row.sha256, stamp = signature(st);
  if (cache?.get(key) !== stamp) {
    if (hashFile(file) !== row.sha256 || signature(regular(file)) !== stamp) throw invalid();
    cache?.set(key, stamp);
  }
}
function flush(file) { const fd = fs.openSync(file, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
export function normalizeSnapshotFiles(rows) {
  if (!Array.isArray(rows) || rows.length > 100000) throw invalid();
  const seen = new Set();
  return rows.map(row => {
    const parts = typeof row?.file === 'string' ? row.file.split('/') : [];
    if (parts.length < 2 || parts.length > 8 || parts.some(p => !/^[a-z0-9][a-z0-9._-]*$/i.test(p)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))
      || seen.has(row.file) || !digest.test(row.sha256) || !Number.isSafeInteger(row.bytes) || row.bytes < 0) throw invalid();
    seen.add(row.file); return { file: row.file, sha256: row.sha256, bytes: row.bytes };
  });
}
function rootOf(dir, name) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw invalid();
  return path.join(dir, name + '.backup-objects');
}
function objectAt(root, sha) { return path.join(root, sha.slice(0, 2), sha); }
function snapshotRoot(snapshot) {
  const parent = path.dirname(snapshot.file), name = path.basename(parent);
  if (!name.endsWith('.backups')) throw invalid();
  plainDirectory(parent); return rootOf(path.dirname(parent), name.slice(0, -8));
}

/** 每次保存先保护新依赖。已有对象只验证不覆盖；缺失历史原件显式标为不完整。 */
export function protectSnapshotFiles({ dir, name, files, cache = new Map() }) {
  const rows = normalizeSnapshotFiles(files), root = rootOf(dir, name);
  return rows.map((row, i) => {
    const target = objectAt(root, row.sha256);
    try { checkedFile(target, row, cache); return { ...row, available: true }; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const source = files[i].source;
    if (typeof source !== 'string') return { ...row, available: false };
    try { const st = regular(source); if (st.size !== row.bytes) throw invalid(); }
    catch (error) { if (error.code === 'ENOENT') return { ...row, available: false }; throw error; }
    makeDirectory(path.dirname(target));
    const disk = fs.statfsSync(root);
    if (Number(disk.bavail) * Number(disk.bsize) < row.bytes + 16 * 1024 ** 2) throw Object.assign(Error('snapshot-space'), { code: 'store.backup.space' });
    const tmp = target + '.' + randomUUID() + '.tmp';
    try {
      fs.copyFileSync(source, tmp, fs.constants.COPYFILE_EXCL); fs.chmodSync(tmp, 0o600); flush(tmp);
      checkedFile(tmp, row);
      // 仅把完整临时副本发布为新对象，绝不硬链接源文件或覆盖既有对象。
      try { fs.linkSync(tmp, target); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      checkedFile(target, row, cache);
      return { ...row, available: true };
    } finally { try { fs.unlinkSync(tmp); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
  });
}

export function verifySnapshotFiles(snapshot, expectedFiles) {
  const rows = normalizeSnapshotFiles(snapshot.files);
  if (expectedFiles) {
    const sorted = values => normalizeSnapshotFiles(values).sort((a, b) => a.file.localeCompare(b.file));
    if (JSON.stringify(sorted(rows)) !== JSON.stringify(sorted(expectedFiles))) throw invalid();
  }
  if (snapshot.files.some(row => typeof row.available !== 'boolean')) throw invalid();
  const missing = snapshot.files.filter(row => !row.available).length;
  if (missing) return { ok: false, error: { code: 'store.backup.incomplete', message: '这份快照有原件未被完整保护', hint: '保留目录与摘要，查找其他完整备份；不能把这份快照当作原件已齐全', retryable: false }, originals: { status: 'incomplete', files: rows.length, missing } };
  if (rows.length) {
    const root = snapshotRoot(snapshot);
    for (const row of rows) checkedFile(objectAt(root, row.sha256), row);
  }
  return { ok: true, originals: { status: rows.length ? 'protected' : 'none', files: rows.length, bytes: rows.reduce((n, row) => n + row.bytes, 0) } };
}

/** 调用方已验证完整快照并创建全新目标；原件复制和校验完成后才允许发布状态。 */
export function restoreSnapshotFiles(snapshot, targetDir) {
  const rows = normalizeSnapshotFiles(snapshot.files), root = rows.length ? snapshotRoot(snapshot) : null;
  plainDirectory(targetDir);
  for (const row of rows) {
    const target = path.join(targetDir, ...row.file.split('/'));
    makeDirectory(path.dirname(target));
    fs.copyFileSync(objectAt(root, row.sha256), target, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(target, 0o600); flush(target); checkedFile(target, row);
  }
}

/** 只读统计；未知/中断材料计数但不删除，不跟随链接。 */
export function snapshotObjectInventory(dir, name) {
  const root = rootOf(dir, name); let bytes = 0, files = 0, unknownFiles = 0;
  try { plainDirectory(root); } catch (error) { if (error.code === 'ENOENT') return { bytes, files, unknownFiles }; throw error; }
  for (const bucket of fs.readdirSync(root)) {
    const sub = path.join(root, bucket); const st = fs.lstatSync(sub);
    if (!/^[a-f0-9]{2}$/.test(bucket) || !st.isDirectory() || st.isSymbolicLink()) throw invalid();
    for (const name of fs.readdirSync(sub)) {
      const file = path.join(sub, name), stat = regular(file); bytes += stat.size;
      if (digest.test(name) && name.startsWith(bucket)) files++; else unknownFiles++;
    }
  }
  return { bytes, files, unknownFiles };
}
