/**
 * 语音模型工件存储（内核 voice）
 * ============================================================================
 * 只做：读 manifest、算哈希、校验、解压/复制到模型目录。
 * 不执行扩展包代码，不启动进程。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { normalizeModelManifest, verifyModelFiles } from './artifact.js';
import { pendingModelImport, replaceModelDirectory } from './import-transaction.js';
import { pendingProviderConfig } from './provider-transaction.js';
import { inspectZip } from '../store/zip.js';
import { fileURLToPath } from 'node:url';

const MANIFESTS = ['model.json', 'voice-model.json'];
const ZIP_WORKER = fileURLToPath(new URL('../store/zip-extract-worker.mjs', import.meta.url));
// 历史语音离线包包含GBK文件名和完整依赖环境；兼容范围仅在本模块声明。
const VOICE_ZIP_OPTIONS = Object.freeze({ legacyEncoding: 'gb18030', maxEntries: 200000 });
const VOICE_ZIP_ARGS = JSON.stringify(VOICE_ZIP_OPTIONS);
const VOICE_ZIP_TIMEOUT_MS = 30 * 60 * 1000;

export function sha256File(file, execution) {
  const hash = crypto.createHash('sha256'); const buffer = Buffer.alloc(1024 * 1024); const fd = fs.openSync(file, 'r');
  try { let n; while ((n = fs.readSync(fd, buffer, 0, buffer.length, null))) { execution?.check(); hash.update(buffer.subarray(0, n)); execution?.bytes(n); } }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function manifestIn(root) {
  return MANIFESTS.map((n) => path.join(root, n)).find((p) => fs.existsSync(p)) ?? null;
}

function findRoot(root) {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return null;
  if (manifestIn(root)) return root;
  for (const name of fs.readdirSync(root)) {
    const child = path.join(root, name);
    try {
      if (fs.statSync(child).isDirectory() && manifestIn(child)) return child;
    } catch { /* 跳过 */ }
  }
  return null;
}

function extractZip(zip, { tmpRoot } = {}) {
  try { inspectZip(zip, VOICE_ZIP_OPTIONS); } catch { return { ok: false, code: 'voice-model.zip-invalid', error: 'ZIP结构、路径或文件类型不受支持', hint: '使用完整的单卷ZIP模型包，不含链接、重名或越界路径；原模型保留' }; }
  const root = tmpRoot || process.env.SURFCORE_VOICE_TMP || os.tmpdir();
  fs.mkdirSync(root, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(root, 'sc-voice-model-'));
  fs.rmdirSync(tmp); // 只移除刚创建的空目录；解包器只写全新目标。
  const r = spawnSync(process.execPath, [ZIP_WORKER, zip, tmp, VOICE_ZIP_ARGS], { stdio: 'ignore', windowsHide: true, timeout: VOICE_ZIP_TIMEOUT_MS, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  if (r.status !== 0) {
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: false, code: 'voice-model.unzip-failed', error: 'ZIP解压或数据校验失败', hint: '检查模型包完整性和磁盘空间；原模型保留' };
  }
  return { ok: true, dir: tmp };
}

function formatBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1024 ** 3) return `${(v / 1024 ** 3).toFixed(1)}GB`;
  if (v >= 1024 ** 2) return `${(v / 1024 ** 2).toFixed(1)}MB`;
  return `${Math.round(v / 1024)}KB`;
}

/** 从 ZIP 中央目录读未压缩大小；读不到返回 0（调用方用压缩大小估算）。 */
function zipUncompressedSize(file) {
  const size = fs.statSync(file).size;
  if (size < 22) return 0;
  const fd = fs.openSync(file, 'r');
  try {
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return 0;
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    // ZIP64：EOCD 字段溢出时读 ZIP64 EOCD。
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      if (eocd >= 20 && tail.readUInt32LE(eocd - 20) === 0x07064b50) {
        const z64Off = Number(tail.readBigUInt64LE(eocd - 20 + 8));
        const z64 = Buffer.alloc(56);
        fs.readSync(fd, z64, 0, 56, z64Off);
        if (z64.readUInt32LE(0) === 0x06064b50) {
          count = Number(z64.readBigUInt64LE(32));
          cdSize = Number(z64.readBigUInt64LE(40));
          cdOffset = Number(z64.readBigUInt64LE(48));
        }
      }
    }
    if (!count || cdSize === 0xffffffff || cdOffset === 0xffffffff || cdSize > 64 * 1024 * 1024) return 0;
    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOffset);
    let off = 0;
    let total = 0;
    for (let i = 0; i < count; i += 1) {
      if (off + 46 > cd.length || cd.readUInt32LE(off) !== 0x02014b50) return 0;
      let uncompressed = cd.readUInt32LE(off + 24);
      const nameLen = cd.readUInt16LE(off + 28);
      const extraLen = cd.readUInt16LE(off + 30);
      const commentLen = cd.readUInt16LE(off + 32);
      if (uncompressed === 0xffffffff) {
        let e = off + 46 + nameLen;
        const end = e + extraLen;
        let found = false;
        while (e + 4 <= end) {
          const id = cd.readUInt16LE(e);
          const size = cd.readUInt16LE(e + 2);
          if (id === 0x0001 && e + 4 + 8 <= end) {
            uncompressed = Number(cd.readBigUInt64LE(e + 4));
            found = true;
            break;
          }
          e += 4 + size;
        }
        if (!found) return 0;
      }
      total += uncompressed;
      off += 46 + nameLen + extraLen + commentLen;
    }
    return total;
  } catch { return 0; }
  finally { try { fs.closeSync(fd); } catch {} }
}

function freeBytesAt(dir) {
  let p = path.resolve(dir);
  while (p && !fs.existsSync(p)) {
    const parent = path.dirname(p);
    if (parent === p) break;
    p = parent;
  }
  try {
    const st = fs.statfsSync(p);
    return Number(st.bavail) * Number(st.bsize);
  } catch { return 0; }
}

function defaultTmpRoot(target) {
  return path.join(path.dirname(path.resolve(target)), '.surfcore-voice-tmp');
}

function checkSpace({ zip, target, tmpRoot }) {
  const compressed = fs.statSync(zip).size;
  let uncompressed = zipUncompressedSize(zip);
  let estimated = false;
  if (!uncompressed) { uncompressed = Math.ceil(compressed * 1.6); estimated = true; }
  const need = Math.ceil(uncompressed * 2);
  const freeTemp = freeBytesAt(tmpRoot);
  const freeTarget = freeBytesAt(target);
  const sameRoot = path.parse(path.resolve(tmpRoot)).root.toLowerCase() === path.parse(path.resolve(target)).root.toLowerCase();
  const current = sameRoot ? freeTemp : Math.min(freeTemp || Infinity, freeTarget || Infinity);
  if (current && current < need) {
    return {
      ok: false,
      code: 'voice-model.tmp-space',
      error: `临时空间不足：需要 ${formatBytes(need)}，当前 ${formatBytes(current)}`,
      hint: '把安装目录换到空间足够的磁盘',
      needBytes: need,
      freeBytes: current,
      estimated,
    };
  }
  return { ok: true, need, free: current, estimated };
}

function inspectDir(root, { requireRuntime = true, execution } = {}) {
  const base = path.resolve(String(root ?? ''));
  const importing = pendingModelImport(base) || pendingProviderConfig(base); if (importing) return importing;
  const found = findRoot(base);
  if (!found) return { ok: false, code: 'voice-model.manifest-missing', error: '模型包缺少标准启动说明', hint: '请选择包含 model.json 或 voice-model.json 的语音模型包；仅有 offline-manifest.json 的旧包需先由制作者转换，原包和原模型保留' };
  const manifestFile = manifestIn(found);
  const raw = readJson(manifestFile);
  if (!raw) return { ok: false, code: 'voice-model.manifest-bad', error: '模型 manifest 不是合法 JSON' };
  const normalized = normalizeModelManifest(raw);
  if (!normalized.ok) return { ok: false, ...normalized.error };
  const observed = {};
  for (const file of normalized.value.files) {
    const abs = path.join(found, file.path);
    if (!fs.existsSync(abs)) continue;
    const relative = path.relative(fs.realpathSync(found), fs.realpathSync(abs));
    if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative) || !fs.statSync(abs).isFile()) return { ok: false, code: 'voice-model.file-outside', error: '模型文件不在工件目录内', hint: '使用完整的独立模型目录，不要用链接跳出目录' };
    observed[file.path] = { sha256: sha256File(abs, execution) };
  }
  const verified = verifyModelFiles(normalized.value, observed);
  if (!verified.ok) return { ok: false, code: 'voice-model.verify-failed', error: '模型文件与 manifest 不一致', detail: verified };
  if (!normalized.value.runtime?.endpoint && !normalized.value.runtime?.command) {
    if (requireRuntime) return { ok: false, code: 'voice-model.runtime-required', error: '导入失败：模型 manifest 必须声明 runtime.endpoint 或 runtime.command' };
  }
  if (normalized.value.runtime?.kind === 'process') {
    const required = normalized.value.runtime.entry || normalized.value.runtime.command;
    if (normalized.value.runtime.inferred !== true && !normalized.value.files.some((f) => f.path === required)) {
      return { ok: false, code: 'voice-model.command-unhashed', error: 'runtime entry/command 必须在 manifest 的 weights 里声明并带 SHA256' };
    }
    if (!fs.existsSync(path.join(found, required))) return { ok: false, code: 'voice-model.command-missing', error: 'runtime entry/command 不在模型工件里' };
    if (normalized.value.runtime.inferred === true && normalized.value.runtime.commandSha256) {
      const actual = sha256File(path.join(found, required), execution);
      if (actual !== normalized.value.runtime.commandSha256) return { ok: false, code: 'voice-model.command-changed', error: 'runtime 启动文件在导入后发生变化' };
    }
    const pre = normalized.value.runtime.preStart;
    if (pre?.command) {
      if (!fs.existsSync(path.join(found, pre.command))) return { ok: false, code: 'voice-model.command-missing', error: 'runtime.preStart 不在模型工件里' };
      if (pre.commandSha256 && sha256File(path.join(found, pre.command), execution) !== pre.commandSha256) {
        return { ok: false, code: 'voice-model.command-changed', error: 'runtime.preStart 文件在导入后发生变化' };
      }
    }
  }
  return { ok: true, manifest: normalized.value, files: normalized.value.files, dir: found };
}

export function inspectModelArtifact(dir, opts = {}) {
  const raw = String(dir ?? '');
  if (/\.zip$/i.test(raw)) {
    const extracted = extractZip(path.resolve(raw));
    if (!extracted.ok) return extracted;
    try { return inspectDir(extracted.dir, opts); } finally { fs.rmSync(extracted.dir, { recursive: true, force: true }); }
  }
  return inspectDir(raw, opts);
}

function canonicalTarget(value) {
  const absolute = path.resolve(value); let ancestor = absolute; const missing = [];
  while (!fs.existsSync(ancestor)) { missing.unshift(path.basename(ancestor)); const parent = path.dirname(ancestor); if (parent === ancestor) throw Error('target'); ancestor = parent; }
  return path.join(fs.realpathSync(ancestor), ...missing);
}
function nested(a, b) { const rel = path.relative(a, b); return !rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); }
function rejectLinks(root, execution) {
  execution?.check();
  if (fs.lstatSync(root).isSymbolicLink()) throw Error('link');
  for (const item of fs.readdirSync(root, { withFileTypes: true })) {
    if (item.isSymbolicLink()) throw Error('link');
    if (item.isDirectory()) rejectLinks(path.join(root, item.name), execution);
  }
}
export function importModelArtifact({ dir, target, force = false, registrationFile, commit, execution } = {}) {
  if (!dir || !target) return { ok: false, code: 'voice-model.import-args', error: '需要源目录和目标目录', hint: '选择完整模型包与独立安装目录' };
  let extracted = null;
  try {
    execution?.stage('checking'); execution?.check();
    const source = fs.realpathSync(dir); const dest = canonicalTarget(target);
    const importing = pendingModelImport(dest) || pendingProviderConfig(dest); if (importing) return importing;
    if (nested(source, dest) || nested(dest, source) || (registrationFile && nested(dest, path.resolve(registrationFile)))) {
      return { ok: false, code: 'voice-model.overlap', error: '源包、安装目录或登记文件相互包含', hint: '选择与源包和配置文件分开的独立安装目录；不会移动或删除源包' };
    }
    if (fs.existsSync(dest) && (!fs.statSync(dest).isDirectory() || (fs.readdirSync(dest).length && !force))) {
      return { ok: false, code: 'voice-model.target-exists', error: '目标目录已存在', hint: '确认覆盖后再导入；也可以选择新的安装目录' };
    }
    let candidate = source; let estimatedSize;
    if (/\.zip$/i.test(source)) {
      const tmpRoot = process.env.SURFCORE_VOICE_TMP || defaultTmpRoot(dest);
      const space = checkSpace({ zip: source, target: dest, tmpRoot }); if (!space.ok) return space;
      extracted = extractZip(source, { tmpRoot }); if (!extracted.ok) return extracted;
      candidate = extracted.dir; estimatedSize = space.estimated;
    }
    rejectLinks(candidate, execution);
    const inspected = inspectDir(candidate, { execution }); if (!inspected.ok) return inspected;
    const installed = replaceModelDirectory({ source: inspected.dir, target: dest, force, registry: registrationFile, execution, inspect: (root) => inspectDir(root, { execution }),
      commit: (checked, importToken) => commit ? commit({ dir: dest, model: checked.manifest.model, voiceId: checked.manifest.voiceId, runtime: checked.manifest.runtime }, importToken) : { ok: true } });
    if (!installed.ok) return installed;
    const manifest = installed.checked.manifest;
    return { ok: true, dir: dest, model: manifest.model, version: manifest.version, voiceId: manifest.voiceId,
      runtime: manifest.runtime, recoveryDir: installed.recoveryDir, warning: installed.warning, registration: installed.committed, estimatedSize };
  } catch (error) {
    if (error?.result) return error.result;
    return { ok: false, code: 'voice-model.import-failed', error: '模型导入未完成，源包和现有模型请保留', hint: '检查源包、目录权限、空间及目标旁的恢复标记；模型目录不支持指向外部的链接', retryable: true };
  } finally {
    if (extracted?.ok) { try { fs.rmSync(extracted.dir, { recursive: true, force: true }); } catch {} }
  }
}

/** 后台线程使用：解压子进程可取消，复制/校验仍复用同一工件与恢复实现。 */
export async function importModelArtifactBackground(options, execution) {
  let tmp, outcome;
  try {
    execution.check();
    if (!/\.zip$/i.test(options.dir)) return importModelArtifact({ ...options, execution });
    try { inspectZip(options.dir, VOICE_ZIP_OPTIONS); } catch { return { ok: false, code: 'voice-model.zip-invalid', error: 'ZIP结构、路径或文件类型不受支持', hint: '使用完整的单卷ZIP模型包，不含链接、重名或越界路径；原模型保留' }; }
    const source = fs.realpathSync(options.dir); const dest = canonicalTarget(options.target);
    if (nested(source, dest) || nested(dest, source)) return { ok: false, code: 'voice-model.overlap', error: '源包与安装目录相互包含', hint: '选择独立的安装目录' };
    const blocked = pendingModelImport(dest) || pendingProviderConfig(dest); if (blocked) return blocked;
    if (fs.existsSync(dest) && (!fs.statSync(dest).isDirectory() || (!options.force && fs.readdirSync(dest).length))) return { ok:false,code:'voice-model.target-exists',error:'安装目录已有内容',hint:'选择新安装位置，或确认保留旧模型备份后勾选覆盖再导入' };
    const tmpRoot = process.env.SURFCORE_VOICE_TMP || defaultTmpRoot(dest);
    const space = checkSpace({ zip: source, target: dest, tmpRoot }); if (!space.ok) return space;
    fs.mkdirSync(tmpRoot, { recursive: true }); tmp = fs.mkdtempSync(path.join(tmpRoot, 'sc-voice-model-'));
    execution.stage('extracting');
    async function command(exe, args) {
      execution.check();
      await new Promise((resolve, reject) => {
        const child = (execution.spawn || spawn)(exe, args, { windowsHide: true, stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
        let failed = false; let cancelled = false; const started = Date.now();
        const timer = setInterval(() => {
          try { execution.check(); } catch { cancelled = true; child.kill(); }
          if (Date.now() - started > VOICE_ZIP_TIMEOUT_MS) { failed = true; child.kill(); }
        }, 100);
        child.once('error', () => { failed = true; });
        child.once('close', (code) => { clearInterval(timer); if (cancelled) { try { execution.check(); } catch (e) { reject(e); return; } }
          if (failed || code !== 0) reject(Error('extract')); else resolve(); });
      });
    }
    fs.rmdirSync(tmp);
    await command(process.execPath, [ZIP_WORKER, source, tmp, VOICE_ZIP_ARGS]);
    execution.check();
    return outcome = importModelArtifact({ ...options, dir: tmp, execution });
  } catch (e) {
    return outcome = e?.result || { ok: false, code: 'voice-model.unzip-failed', error: '模型包准备或解压未完成', hint: '检查源包、磁盘空间和权限后重试；原模型保留', retryable: true };
  } finally {
    if (tmp) try { fs.rmSync(tmp, { recursive: true, force: true }); }
    catch {
      if (outcome?.ok) outcome.warning = outcome.warning
        ? { ...outcome.warning, hint: outcome.warning.hint + '；解压临时目录也尚未清理：' + tmp }
        : { code:'voice-model.temp-cleanup', message:'模型已安装，解压临时目录仍被占用',hint:'保留源包；确认没有进程使用后清理：'+tmp,retryable:true };
      else if (outcome) outcome.hint = (outcome.hint || '检查模型包后重试')+'；解压临时目录尚未清理：'+tmp;
    }
  }
}
