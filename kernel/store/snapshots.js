/** 内核存储的多代快照；只处理文件和校验，不认识记忆/模型或外部世界。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { initializeStateChanges } from './state-changes.js';
import { normalizeSnapshotFiles, verifySnapshotFiles, restoreSnapshotFiles, plainDirectory } from './snapshot-files.js';

export const SNAPSHOT_POLICY = Object.freeze({ intervalMs: 30 * 60 * 1000, periodic: 6, milestone: 4 });
export function fileDigest(file) {
  const hash = createHash('sha256'); const buffer = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try { let n; while ((n = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
export function flushFile(file) {
  const fd = fs.openSync(file, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function directory(dir, name) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw Error('snapshot-name');
  return path.join(dir, `${name}.backups`);
}
export function listSnapshots(dir, name) {
  const root = directory(dir, name);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((n) => /^[0-9]+-[a-f0-9-]+\.meta\.json$/.test(n)).map((n) => {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(root, n), 'utf8'));
      const id = n.slice(0, -10);
      if (![1, 2].includes(meta.version) || meta.id !== id || !/^[a-f0-9]{64}$/.test(meta.sha256)
        || !Number.isSafeInteger(meta.bytes) || !Number.isFinite(meta.at)) return null;
      if (meta.version === 2) normalizeSnapshotFiles(meta.files);
      return { ...meta, file: path.join(root, id + '.json'), metadata: path.join(root, n) };
    } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
}
export function verifySnapshot(snapshot, { expectedFiles } = {}) {
  try {
    if (fs.lstatSync(snapshot.file).isSymbolicLink() || fs.statSync(snapshot.file).size !== snapshot.bytes
      || fileDigest(snapshot.file) !== snapshot.sha256) throw Error('checksum');
    if (snapshot.version === 2) return verifySnapshotFiles(snapshot, expectedFiles);
    return { ok: true, originals: { status: expectedFiles?.length ? 'unprotected' : 'unknown' } };
  } catch { return { ok: false, error: { code: 'store.backup.invalid', message: '备份缺失或校验不一致', hint: '保留该文件，选择另一份验证通过的备份', retryable: false } }; }
}
/** 恢复只能写入全新目录；不能用此入口覆盖正在运行的状态。 */
export function restoreSnapshot(snapshot, targetDir, name) {
  directory(targetDir, name); // 校验逻辑名。
  const verified = verifySnapshot(snapshot);
  if (!verified.ok) return verified;
  try {
    const state = JSON.parse(fs.readFileSync(snapshot.file, 'utf8'));
    const sourceRoot = path.resolve(path.dirname(path.dirname(snapshot.file)));
    const relative = path.relative(sourceRoot, path.resolve(targetDir));
    if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) throw Error('restore-inside-source');
    plainDirectory(path.dirname(path.resolve(targetDir)));
    fs.mkdirSync(targetDir); // 故意不使用recursive：已有目录一律拒绝。
    const target = path.join(targetDir, `${name}.json`);
    const tmp = target + '.restoring';
    const pending = target + '.restore-pending';
    fs.writeFileSync(pending, 'incomplete', { flag: 'wx', mode: 0o600, flush: true });
    fs.copyFileSync(snapshot.file, tmp, fs.constants.COPYFILE_EXCL); fs.chmodSync(tmp, 0o600); flushFile(tmp);
    if (fileDigest(tmp) !== snapshot.sha256) throw Error('restore-checksum');
    if (snapshot.version === 2) restoreSnapshotFiles(snapshot, targetDir);
    if (name === 'kernel-state' && state?._checkpointId) initializeStateChanges(target, state._checkpointId);
    fs.renameSync(tmp, target);
    fs.unlinkSync(pending);
    return { ok: true, file: target };
  } catch { return { ok: false, error: { code: 'store.backup.restore-failed', message: '备份未能恢复到新目录', hint: '选择尚不存在的新目录并检查磁盘权限和空间；原始状态和备份均保留', retryable: true } }; }
}
export function archiveSnapshot({ dir, name, source, label = 'periodic', now = Date.now(), files }) {
  const root = directory(dir, name); fs.mkdirSync(root, { recursive: true });
  const bytes = fs.statSync(source).size;
  const available = fs.statfsSync(root);
  if (Number(available.bavail) * Number(available.bsize) < bytes + 16 * 1024 * 1024) throw Object.assign(Error('snapshot-space'), { code: 'store.backup.space' });
  const id = `${now}-${randomUUID()}`; const target = path.join(root, id + '.json');
  const tmp = target + '.tmp'; const metadata = path.join(root, id + '.meta.json');
  const metaTmp = metadata + '.tmp';
  try {
    fs.copyFileSync(source, tmp, fs.constants.COPYFILE_EXCL); fs.chmodSync(tmp, 0o600); flushFile(tmp);
    const sha256 = fileDigest(source);
    if (fileDigest(tmp) !== sha256) throw Error('snapshot-copy');
    fs.renameSync(tmp, target);
    if (files !== undefined) normalizeSnapshotFiles(files);
    const meta = { version: files === undefined ? 1 : 2, id, at: now, label, bytes, sha256, ...(files === undefined ? {} : { files }) };
    fs.writeFileSync(metaTmp, JSON.stringify(meta), { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(metaTmp, metadata);
    return { ...meta, file: target, metadata };
  } finally {
    for (const file of [tmp, metaTmp]) { try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  }
}
/** 只在新的完整快照和正式状态都提交后轮转；手动备份不在自动删除范围。 */
export function pruneSnapshots(dir, name) {
  const list = listSnapshots(dir, name);
  for (const [kind, count] of [['periodic', SNAPSHOT_POLICY.periodic], ['milestone', SNAPSHOT_POLICY.milestone]]) {
    const group = list.filter((s) => kind === 'periodic' ? s.label === 'periodic' : ['index-complete', 'index-rebuild'].includes(s.label));
    if (group.length <= count) continue; // 无需回收时不重复扫描多份大索引。
    const eligible = group.filter((s) => verifySnapshot(s).ok);
    for (const old of eligible.slice(count)) {
      // 坏备份保留供排查；只回收本机制生成且校验完整的过期备份。
      if (!verifySnapshot(old).ok) continue;
      fs.unlinkSync(old.file); fs.unlinkSync(old.metadata);
    }
  }
}
