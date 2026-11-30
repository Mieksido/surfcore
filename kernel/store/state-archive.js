/** 离线旧增量归档：保护恢复依赖、独占原写锁、整目录改名，不删除归档。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { readStateFile, inspectStateChangeGeneration } from './state-changes.js';
import { fileDigest, flushFile, listSnapshots, verifySnapshot } from './snapshots.js';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const entryName = /^(head|[a-f0-9-]{36})\.json$/;
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure = (code, message, hint) => ({ ok: false, error: { code: 'store.archive.' + code, message, hint, retryable: true } });
const unsafe = () => { throw Error('unsafe-or-invalid'); };
function regular(file, directory = false) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())) unsafe();
  return stat;
}
function location(stateDir) {
  const dir = path.resolve(stateDir); let cursor = dir;
  while (true) { regular(cursor, true); const parent = path.dirname(cursor); if (parent === cursor) break; cursor = parent; }
  return { dir, file: path.join(dir, 'kernel-state.json'), changes: path.join(dir, 'kernel-state.json.changes'), archives: path.join(dir, 'kernel-state.json.archives') };
}
function inventory(dir) {
  regular(dir, true);
  return fs.readdirSync(dir).sort().map((name) => {
    if (!entryName.test(name)) unsafe();
    const file = path.join(dir, name); const stat = regular(file);
    return { name, bytes: stat.size, sha256: fileDigest(file) };
  });
}
function reference(file, protectedIds, evidence) {
  regular(file); const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!value || typeof value !== 'object' || Array.isArray(value)) unsafe();
  if (value._checkpointId !== undefined) {
    if (!uuid.test(value._checkpointId)) unsafe();
    protectedIds.add(value._checkpointId);
  }
  evidence.push({ file: path.basename(file), sha256: fileDigest(file) });
  return value;
}

/** 预览不取得写锁、不改任何文件；执行时必须在锁内重新生成并比较token。 */
export function planStateArchive({ stateDir } = {}) {
  try {
    const { dir, file, changes } = location(stateDir); const protectedIds = new Set(), evidence = [];
    const current = reference(file, protectedIds, evidence);
    if (fs.existsSync(changes)) regular(changes, true);
    if (current._checkpointId) evidence.push({ active: current._checkpointId, files: inventory(path.join(changes, current._checkpointId)) });
    readStateFile(file); // 正式主文件与全部已提交批次必须能读回。
    // 上一版和中断保存留下的文件也可能承担恢复作用，无法判断就拒绝归档。
    for (const name of fs.readdirSync(dir).sort()) {
      if (name.startsWith('kernel-state.json.') && !['kernel-state.json.changes', 'kernel-state.json.archives'].includes(name)) {
        reference(path.join(dir, name), protectedIds, evidence);
      }
    }
    const backups = path.join(dir, 'kernel-state.backups');
    if (fs.existsSync(backups)) {
      regular(backups, true); const list = listSnapshots(dir, 'kernel-state');
      const known = new Set(list.flatMap((item) => [path.basename(item.file), path.basename(item.metadata)]));
      if (fs.readdirSync(backups).some((name) => !known.has(name))) unsafe();
      for (const item of list) {
        regular(item.metadata); regular(item.file); if (!verifySnapshot(item).ok) unsafe();
        reference(item.file, protectedIds, evidence);
        evidence.push({ file: path.basename(item.metadata), sha256: fileDigest(item.metadata) });
      }
    }
    const candidates = [], retained = [];
    for (const id of fs.existsSync(changes) ? fs.readdirSync(changes).sort() : []) {
      if (protectedIds.has(id)) { retained.push({ generation: id, reason: '当前状态或恢复文件仍引用' }); continue; }
      try {
        if (!uuid.test(id)) unsafe();
        const files = inventory(path.join(changes, id));
        const checked = inspectStateChangeGeneration(file, id);
        candidates.push({ generation: id, files, batches: checked.batches, bytes: files.reduce((n, f) => n + f.bytes, 0) });
      } catch { retained.push({ generation: id, reason: '名称、文件类型或校验无法确认；原地保留' }); }
    }
    const token = hash({ dir, evidence, candidates, retained });
    return { ok: true, token, candidates, retained, bytes: candidates.reduce((n, c) => n + c.bytes, 0),
      hint: '只移动已确认无引用的旧增量，不删除或压缩；不减少磁盘占用。归档不是完整索引备份' };
  } catch { return failure('inspect', '当前状态或恢复依赖无法完整核对，未生成归档计划', '保留全部文件，先检查主状态、上一版、完整备份、临时文件与目录链接；不要删除恢复材料'); }
}

function manifestAt(loc, id) {
  if (!uuid.test(id)) unsafe();
  regular(loc.archives, true); const root = path.join(loc.archives, id); regular(root, true);
  const file = path.join(root, 'manifest.json'); regular(file);
  const envelope = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!envelope.value || envelope.checksum !== hash(envelope.value)) unsafe();
  const value = envelope.value;
  if (value.version !== 1 || value.kind !== 'state-changes' || value.id !== id || !uuid.test(value.generation)
    || !Array.isArray(value.files) || !value.files.some((f) => f.name === 'head.json')
    || value.files.some((f) => !entryName.test(f.name) || !Number.isSafeInteger(f.bytes) || f.bytes < 0 || !/^[a-f0-9]{64}$/.test(f.sha256))
    || new Set(value.files.map((f) => f.name)).size !== value.files.length) unsafe();
  return { root, value, payload: path.join(root, 'payload') };
}
export function verifyStateArchive({ stateDir, id } = {}) {
  try {
    const loc = location(stateDir); const { value, payload } = manifestAt(loc, id);
    if (!fs.existsSync(payload)) return failure('prepared', '归档清单已保存，但目录移动尚未完成', '原增量应仍在.changes中；重新预览核对，保留此清单供排查');
    if (hash(inventory(payload)) !== hash(value.files)) unsafe();
    return { ok: true, id, generation: value.generation, files: value.files.length, bytes: value.files.reduce((n, f) => n + f.bytes, 0),
      hint: '校验通过；这是一代增量材料，需要对应主文件才能重建历史状态' };
  } catch { return failure('invalid', '归档清单或内容校验失败', '保留归档及原目录，不取回、不覆盖当前状态，检查其他完整备份'); }
}
export function listStateArchives({ stateDir } = {}) {
  try {
    const loc = location(stateDir); if (!fs.existsSync(loc.archives)) return { ok: true, items: [] };
    regular(loc.archives, true);
    return { ok: true, items: fs.readdirSync(loc.archives).sort().map((id) => ({ id, ...verifyStateArchive({ stateDir, id }) })) };
  } catch { return failure('list', '无法读取增量归档列表', '检查状态目录和归档目录权限；保留所有材料，不根据读取失败判断没有归档'); }
}

/** 任何已有锁（包括陈旧/空锁）都拒绝；不抢运行内核或恢复工具的写入权。 */
export function archiveStateChanges({ stateDir, token } = {}) {
  let loc, fd, lockStat, result; const moved = [];
  try {
    loc = location(stateDir);
    const lock = path.join(loc.dir, '.writer.lock');
    try { fd = fs.openSync(lock, 'wx', 0o600); lockStat = fs.fstatSync(fd); fs.writeFileSync(fd, String(process.pid)); fs.fsyncSync(fd); }
    catch { result = failure('locked', '无法取得独占写入权，未整理旧增量', '等内核停止并释放写锁后重新预览；已有锁无论是否完整都不会被自动移除'); return result; }
    const plan = planStateArchive({ stateDir });
    if (!plan.ok) return result = plan;
    if (!token || plan.token !== token) return result = failure('stale', '归档预览已过期或缺少确认编号', '重新运行plan，再使用返回的token执行archive；状态变化后旧计划不能使用');
    if (plan.candidates.length) {
      fs.mkdirSync(loc.archives, { recursive: true }); regular(loc.archives, true);
    }
    for (const item of plan.candidates) {
      const id = randomUUID(), root = path.join(loc.archives, id); fs.mkdirSync(root);
      const value = { version: 1, kind: 'state-changes', id, generation: item.generation, createdAt: Date.now(), files: item.files };
      const temporary = path.join(root, 'manifest.tmp');
      fs.writeFileSync(temporary, JSON.stringify({ value, checksum: hash(value) }), { flag: 'wx', mode: 0o600, flush: true });
      fs.renameSync(temporary, path.join(root, 'manifest.json'));
      // 同盘整目录移动；中断前源目录存在，中断后归档目录存在，清单已经耐久保存。
      fs.renameSync(path.join(loc.changes, item.generation), path.join(root, 'payload'));
      moved.push({ id, generation: item.generation });
      const verified = verifyStateArchive({ stateDir, id }); if (!verified.ok) return result = { ...verified, moved };
    }
    return result = { ok: true, moved, bytes: plan.bytes, hint: '归档已保留校验清单；没有删除文件，也没有减少磁盘占用' };
  } catch { return result = { ...failure('move', '归档未全部完成，现存文件和清单均已保留', '核对.archives中的manifest.json与payload；已移动项不要当丢失，不要删除源目录或重建索引'), moved }; }
  finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd); const lock = path.join(loc.dir, '.writer.lock'); const current = fs.lstatSync(lock);
        if (current.ino !== lockStat.ino || current.dev !== lockStat.dev || current.isSymbolicLink() || fs.readFileSync(lock, 'utf8') !== String(process.pid)) unsafe();
        fs.unlinkSync(lock);
      } catch { if (result) { result.ok = false; result.error = failure('unlock', '归档写锁未能安全释放', '保留归档，核对.writer.lock；不要重复运行或启动另一个写入者').error; } }
    }
  }
}

/** 只取回到全新目录；不接回正在使用的.changes，不把增量伪装成完整备份。 */
export function restoreStateArchive({ stateDir, id, targetDir } = {}) {
  const verified = verifyStateArchive({ stateDir, id }); if (!verified.ok) return verified;
  try {
    const loc = location(stateDir); const { value, payload } = manifestAt(loc, id);
    const target = path.resolve(targetDir); const parent = path.dirname(target); location(parent);
    const normalized = (p) => process.platform === 'win32' ? p.toLowerCase() : p;
    if (normalized(target) === normalized(loc.dir) || normalized(target).startsWith(normalized(loc.dir) + path.sep)) unsafe();
    fs.mkdirSync(target);
    for (const file of value.files) {
      const dest = path.join(target, file.name); fs.copyFileSync(path.join(payload, file.name), dest, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(dest, 0o600); flushFile(dest);
    }
    if (hash(inventory(target)) !== hash(value.files)) unsafe();
    return { ok: true, targetDir: target, generation: value.generation, hint: '增量材料已取回到新目录；需要对应主文件，不能直接当完整索引使用' };
  } catch { return failure('restore', '归档未能完整取回到新目录', '选择状态目录以外、尚不存在的新目录；原归档保留，失败目标保留供检查，不覆盖当前索引'); }
}
