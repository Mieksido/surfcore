/** 完整文件副本：摘要清单最后提交；只写新目录，不解释文件业务或调用模型。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { plainDirectory } from './snapshot-files.js';
import { fileDigest, flushFile } from './snapshots.js';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bad = () => Object.assign(Error('file-bundle-invalid'), { code: 'backup.bundle.invalid' });
const stamp = st => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(':');
function relative(file) {
  if (typeof file !== 'string' || file.length > 400 || file.split('/').some(p => !/^[a-z0-9][a-z0-9._-]*$/i.test(p)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))) throw bad();
  return file;
}
function regular(file) {
  plainDirectory(path.dirname(file)); const st = fs.lstatSync(file);
  if (!st.isFile() || st.isSymbolicLink()) throw bad(); return st;
}
function disjoint(a, b) {
  const inside = (x, y) => { const r = path.relative(x, y); return !r || r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
  if (inside(a, b) || inside(b, a)) throw bad();
}
function newDirectory(targetDir, sourceDir, bytes) {
  const target = path.resolve(targetDir); plainDirectory(path.dirname(target));
  disjoint(path.resolve(sourceDir), target);
  const disk = fs.statfsSync(path.dirname(target)), available = Number(disk.bavail) * Number(disk.bsize);
  if (!Number.isSafeInteger(bytes) || bytes < 0 || !Number.isFinite(available) || available < bytes + 16 * 1024 ** 2)
    throw Object.assign(Error('file-bundle-space'), { code: 'backup.space' });
  fs.mkdirSync(target); plainDirectory(target); return target;
}
function copy(source, target, expected) {
  const before = regular(source); fs.mkdirSync(path.dirname(target), { recursive: true }); plainDirectory(path.dirname(target));
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL); flushFile(target);
  const sha256 = fileDigest(target), bytes = regular(target).size;
  if (stamp(regular(source)) !== stamp(before) || fileDigest(source) !== sha256 || stamp(regular(source)) !== stamp(before)
    || expected && (expected.sha256 !== sha256 || expected.bytes !== bytes)) throw bad();
  return { sha256, bytes };
}
function report(meta) { return { id: meta.id, at: meta.at, files: meta.files.length, bytes: meta.files.reduce((n, row) => n + row.bytes, 0) }; }

export function createFileBundle({ sourceDir, targetDir, files, validate = () => {} }) {
  if (!Array.isArray(files) || !files.length || files.length > 100000 || new Set(files.map(r => r.file.toLowerCase())).size !== files.length) throw bad();
  files.forEach(row => relative(row.file));
  const bytes = files.reduce((n, row) => n + (row.source ? regular(row.source).size : row.content?.length ?? NaN), 0);
  const target = newDirectory(targetDir, sourceDir, bytes), marker = path.join(target, 'bundle.pending');
  fs.writeFileSync(marker, 'incomplete', { flag: 'wx', mode: 0o600, flush: true });
  const manifest = { version: 1, id: randomUUID(), at: Date.now(), files: [] };
  for (const row of files) {
    const dest = path.join(target, 'data', row.file); let info;
    if (row.source) info = copy(row.source, dest, row.sha256 ? row : undefined);
    else {
      if (!Buffer.isBuffer(row.content)) throw bad();
      fs.mkdirSync(path.dirname(dest), { recursive: true }); plainDirectory(path.dirname(dest));
      fs.writeFileSync(dest, row.content, { flag: 'wx', mode: 0o600, flush: true });
      info = { bytes: row.content.length, sha256: createHash('sha256').update(row.content).digest('hex') };
    }
    manifest.files.push({ file: row.file, ...info });
  }
  validate(path.join(target, 'data'));
  fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify({ ...manifest, checksum: hash(manifest) }), { flag: 'wx', mode: 0o600, flush: true });
  fs.unlinkSync(marker); return report(manifest);
}
export function verifyFileBundle(bundleDir) {
  const root = path.resolve(bundleDir); plainDirectory(root);
  if (fs.existsSync(path.join(root, 'bundle.pending'))) throw bad();
  const mf = path.join(root, 'manifest.json'); if (regular(mf).size > 32 * 1024 ** 2) throw bad();
  const { checksum, ...meta } = JSON.parse(fs.readFileSync(mf, 'utf8'));
  if (meta.version !== 1 || !/^[a-f0-9-]{36}$/.test(meta.id) || !Number.isFinite(meta.at) || checksum !== hash(meta)
    || !Array.isArray(meta.files) || !meta.files.length || meta.files.length > 100000) throw bad();
  const seen = new Set();
  for (const row of meta.files) {
    relative(row.file); const key = row.file.toLowerCase(); if (seen.has(key)) throw bad(); seen.add(key);
    const file = path.join(root, 'data', row.file);
    if (!Number.isSafeInteger(row.bytes) || row.bytes < 0 || !/^[a-f0-9]{64}$/.test(row.sha256)
      || regular(file).size !== row.bytes || fileDigest(file) !== row.sha256) throw bad();
  }
  return meta;
}
export function restoreFileBundle({ bundleDir, targetDir, guard, finalize = () => {} }) {
  const meta = verifyFileBundle(bundleDir); relative(guard);
  if (meta.files.some(row => row.file.toLowerCase() === guard.toLowerCase())) throw bad();
  const target = newDirectory(targetDir, bundleDir, meta.files.reduce((n, row) => n + row.bytes, 0)), marker = path.join(target, guard);
  fs.writeFileSync(marker, 'incomplete', { flag: 'wx', mode: 0o600, flush: true });
  for (const row of meta.files) copy(path.join(bundleDir, 'data', row.file), path.join(target, row.file), row);
  finalize(target, meta); fs.unlinkSync(marker); return report(meta);
}
