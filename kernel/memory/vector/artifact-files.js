/** 模型资产的只读校验；目录、清单和启动器共用，不拥有配置。 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function memoryArtifactPath(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)
    || /[:\x00-\x1f]/.test(relative) || relative.split(/[\\/]/).some((p) => !p || p === '.' || p === '..')) throw new Error('artifact-path');
  const base = fs.realpathSync(root);
  const target = fs.realpathSync(path.resolve(base, relative));
  const rel = path.relative(base, target);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('artifact-path');
  if (!fs.statSync(target).isFile()) throw new Error('artifact-file');
  return target;
}

export async function digestMemoryFile(file, { signal, onBytes = () => {} } = {}) {
  const hash = crypto.createHash('sha256');
  signal?.throwIfAborted();
  for await (const chunk of fs.createReadStream(file)) { signal?.throwIfAborted(); hash.update(chunk); onBytes(chunk.length); }
  return hash.digest('hex');
}

export function readMemoryManifest(root, name) {
  const file = memoryArtifactPath(root, name);
  if (fs.statSync(file).size > 1024 * 1024) throw new Error('manifest-size');
  const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('manifest-object');
  return value;
}

export async function verifyMemoryFiles(root, files, { signal, progress = () => {} } = {}) {
  if (!Array.isArray(files) || files.length > 100000) throw new Error('files');
  const seen = new Set();
  let sizeBytes = 0;
  let verifiedBytes = 0;
  const total = files.reduce((n, item) => n + fs.statSync(memoryArtifactPath(root, item?.path)).size, 0);
  progress(0, total, { stage: 'verifying' });
  for (const item of files) {
    signal?.throwIfAborted();
    const file = memoryArtifactPath(root, item?.path);
    if (seen.has(file.toLowerCase()) || !/^[a-f0-9]{64}$/i.test(item.sha256)) throw new Error('file-hash');
    seen.add(file.toLowerCase());
    const size = fs.statSync(file).size;
    if ((item.size !== undefined && item.size !== size) || await digestMemoryFile(file, { signal, onBytes: (n) => { verifiedBytes += n; progress(verifiedBytes, total, { stage: 'verifying' }); } }) !== item.sha256.toLowerCase()) {
      throw Object.assign(new Error('hash'), { code: 'memory.model.hash' });
    }
    sizeBytes += size;
  }
  const artifactHash = crypto.createHash('sha256').update(JSON.stringify(files.map((item) => [item.path.replaceAll('\\', '/'), item.sha256.toLowerCase()]).sort())).digest('hex');
  return { sizeBytes, artifactHash };
}
