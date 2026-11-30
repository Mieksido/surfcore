/** 本地模型包规则与流式校验；不启动程序、不修改登记。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { localPackageFailure } from './errors.js';

export function localModelPath(value) {
  if (typeof value !== 'string' || !value || value.length > 500 || value.includes('\\') || value.startsWith('/')) return '';
  return value.split('/').some(p => !p || p === '.' || p === '..' || /[:\x00-\x1f]/.test(p) || /[. ]$/.test(p)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)) ? '' : value;
}
const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\x00-\x1f]/.test(v);
const httpPath = v => text(v, 200) && /^\/(?!\/)/.test(v) && !/[?#\\]/.test(v) && !v.split('/').some(p => p === '.' || p === '..');
export function createModelArtifact(spec) {
const failure = localPackageFailure(spec);
const invalid = () => failure('model.manifest', spec.label + '模型包说明无效或不完整', '使用带' + spec.manifestFile + '、文件大小/SHA256、许可文件和明确前台启动方式的完整模型包');
function normalizeManifest(raw) {
  try {
    if (Object.entries(spec.required).some(([key, value]) => raw?.[key] !== value) || raw?.schema !== 1 || raw.format !== spec.format || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(raw.id)
      || !text(raw.label, 100) || !text(raw.model, 200) || !text(raw.version, 80)) throw Error();
    if (!Array.isArray(raw.files) || !raw.files.length || raw.files.length > 100000) throw Error();
    const files = raw.files.map(f => {
      if (!localModelPath(f?.path) || f.path === spec.manifestFile || !/^[a-f0-9]{64}$/.test(f.sha256)
        || !Number.isSafeInteger(f.size) || f.size < 0 || f.size > 64 * 1024 ** 3) throw Error();
      return { path: f.path, size: f.size, sha256: f.sha256 };
    });
    if (new Set(files.map(f => f.path.toLowerCase())).size !== files.length || files.reduce((n, f) => n + f.size, 0) > 64 * 1024 ** 3) throw Error();
    if (!Array.isArray(raw.licenses) || !raw.licenses.length || raw.licenses.length > 32) throw Error();
    const licenses = raw.licenses.map(l => {
      if (!text(l?.name, 100) || !text(l.spdx, 100) || !files.some(f => f.path === l.path)) throw Error();
      return { name: l.name, spdx: l.spdx, path: l.path };
    });
    const r = raw.runtime;
    if (!r || !['node', 'process'].includes(r.kind) || !['win32', 'linux', 'darwin'].includes(r.platform)
      || !['x64', 'arm64'].includes(r.arch) || !httpPath(r.healthPath) || !httpPath(r[spec.endpointField])
      || !Number.isSafeInteger(r.startupMs) || r.startupMs < 500 || r.startupMs > 600000) throw Error();
    const command = r.kind === 'node' ? '' : localModelPath(r.command), entry = r.entry === undefined ? '' : localModelPath(r.entry);
    if ((r.kind === 'node' && !entry) || (r.kind === 'process' && (!command || /\.(cmd|bat|ps1|sh)$/i.test(command)))
      || (r.entry !== undefined && !entry) || [command, entry].filter(Boolean).some(p => !files.some(f => f.path === p))) throw Error();
    if (!Array.isArray(r.args) || r.args.length > 80 || r.args.some(a => typeof a !== 'string' || a.length > 2000 || /[\x00-\x1f]/.test(a)
      || [...a.matchAll(/\{([^{}]+)\}/g)].some(m => !['port', 'root', 'work'].includes(m[1])))) throw Error();
    return { ok: true, value: { schema: 1, format: raw.format, id: raw.id, label: raw.label, model: raw.model, version: raw.version,
      ...spec.required, files, licenses, runtime: { kind: r.kind, command, entry, args: r.args.slice(), platform: r.platform, arch: r.arch,
        healthPath: r.healthPath, [spec.endpointField]: r[spec.endpointField], startupMs: r.startupMs } } };
  } catch { return invalid(); }
}

function plainPath(file) {
  let current = path.resolve(file);
  for (;;) {
    if (fs.lstatSync(current).isSymbolicLink()) throw Error('link');
    const parent = path.dirname(current); if (parent === current) return; current = parent;
  }
}
async function inspect(root, { check = () => {}, progress = () => {} } = {}) {
  try {
    check(); plainPath(root);
    const manifestFile = path.join(root, spec.manifestFile), stat = fs.lstatSync(manifestFile);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 ** 2) return invalid();
    const bytes = fs.readFileSync(manifestFile), parsed = normalizeManifest(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
    if (!parsed.ok) return parsed;
    const m = parsed.value, declared = new Map(m.files.map(f => [f.path, f])), seen = new Set();
    let entries = 0;
    const scan = (dir, prefix = '', depth = 0) => {
      if (depth > 64) throw Error('depth');
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (++entries > 200000) throw Error('entries');
        check(); const rel = prefix + entry.name, full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) throw Error('link');
        if (entry.isDirectory()) scan(full, rel + '/', depth + 1);
        else if (!entry.isFile() || (rel !== spec.manifestFile && !declared.has(rel))) throw Error('unlisted');
        else seen.add(rel);
      }
    };
    scan(root);
    const total = m.files.reduce((n, f) => n + f.size, 0); let done = 0;
    progress(0, total, 'verifying');
    for (const f of m.files) {
      check(); const file = path.join(root, f.path), before = fs.lstatSync(file);
      if (!seen.has(f.path) || !before.isFile() || before.isSymbolicLink() || before.size !== f.size) throw Error('size');
      const hash = createHash('sha256');
      for await (const chunk of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) { check(); hash.update(chunk); done += chunk.length; progress(done, total, 'verifying'); }
      const after = fs.lstatSync(file);
      if (hash.digest('hex') !== f.sha256 || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ino !== before.ino) throw Error('hash');
    }
    check();
    if (!fs.readFileSync(manifestFile).equals(bytes)) throw Error('manifest-changed');
    return { ok: true, manifest: m, digest: createHash('sha256').update(bytes).digest('hex'), bytes: total };
  } catch (error) {
    if (error.result) return error.result;
    return failure('model.integrity', '模型文件、摘要或目录校验未通过', '保留原包和旧版本；检查文件是否缺失、变化、含链接或未登记文件，再重新导入');
  }
}

return { normalizeManifest, inspect, plainPath };
}
