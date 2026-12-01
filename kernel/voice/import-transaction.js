/** 模型目录与登记文件的替换事务；失败回退，中断留下明确恢复标记。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { writeVoiceConfig } from './config-file.js';

const markerOf = (target) => path.resolve(target) + '.importing.json';
const failure = (code, message, hint) => ({ ok: false, code, error: message, hint, retryable: true });
export function pendingModelImport(target, token) {
  const marker = markerOf(target);
  if (!fs.existsSync(marker)) return null;
  try { const record = JSON.parse(fs.readFileSync(marker, 'utf8')); if (token && record.token === token) return null; } catch {}
  return failure('voice-model.import-recovery-required', '模型导入尚未结束或上次导入中断', '保留导入目录与.importing.json标记；等待导入结束，若进程已退出，使用离线恢复工具处理后再启动');
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } }
function saveMarker(marker, value) { writeVoiceConfig(marker, JSON.stringify(value)); }
const validToken = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
function plainPath(file, directory, optional = true) {
  let st;
  try { st = fs.lstatSync(file); } catch (error) { if (optional && error.code === 'ENOENT') return; throw error; }
  if (st.isSymbolicLink() || (directory ? !st.isDirectory() : !st.isFile())) throw Error('path-type');
}
function directoryIdentity(file) {
  const stat = fs.lstatSync(file, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.ino <= 0n) throw Error('directory-identity');
  return { dev: String(stat.dev), ino: String(stat.ino), birthtimeNs: String(stat.birthtimeNs) };
}
function validDirectoryIdentity(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && ['dev', 'ino', 'birthtimeNs'].every(key => typeof value[key] === 'string' && /^\d+$/.test(value[key]))
    && BigInt(value.ino) > 0n;
}
function sameDirectory(file, expected) {
  try { const actual = directoryIdentity(file); return ['dev', 'ino', 'birthtimeNs'].every(key => actual[key] === expected[key]); }
  catch { return false; }
}
function readImportRecovery(dest) {
  const marker = markerOf(dest); plainPath(marker, false, false);
  const record = JSON.parse(fs.readFileSync(marker, 'utf8'));
  if (!record || record.version !== 1 || record.target !== dest || !validToken(record.token)
    || record.workspace !== dest + '.import-' + record.token || !Number.isInteger(record.pid) || record.pid <= 0
    || !['preparing', 'committed', 'rolled-back'].includes(record.phase)
    || ['hadTarget', 'hadRegistry', 'prepared'].some(key => typeof record[key] !== 'boolean')
    || typeof record.registry !== 'string' || (record.registry && path.resolve(record.registry) !== record.registry)
    || (record.previousIdentity !== undefined && (!record.hadTarget || !validDirectoryIdentity(record.previousIdentity)))) throw Error('marker');
  plainPath(record.workspace, true, false); plainPath(dest, true);
  plainPath(path.join(record.workspace, 'previous'), true);
  if (record.registry) { plainPath(record.registry, false); plainPath(markerOf(record.registry), false); }
  return record;
}
// 不删除旧锁抢占；同一父token下只有一个wx创建者，崩溃后沿历史链继续领取。
function claimImportRecovery(record) {
  let parent = record.token;
  for (let n = 0; n < 64; n++) {
    const lock = path.join(record.workspace, 'recover-' + parent + '.json');
    const owner = { token: randomUUID(), pid: process.pid, released: false };
    try { fs.writeFileSync(lock, JSON.stringify(owner), { flag: 'wx', mode: 0o600, flush: true }); return { lock, owner }; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    plainPath(lock, false, false);
    const previous = JSON.parse(fs.readFileSync(lock, 'utf8'));
    if (!previous || !validToken(previous.token) || !Number.isInteger(previous.pid) || previous.pid <= 0 || typeof previous.released !== 'boolean') throw Error('recovery-owner');
    if (!previous.released && alive(previous.pid)) throw Object.assign(Error('recovery-busy'), { code: 'recovery-busy' });
    parent = previous.token;
  }
  throw Error('recovery-depth');
}
function flushTree(root, execution) {
  for (const item of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, item.name);
    execution?.check();
    if (item.isDirectory()) flushTree(file, execution);
    else { const fd = fs.openSync(file, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
  }
}
function checkRegistryOwner(record) {
  if (!record.registry) return false;
  const marker = markerOf(record.registry);
  if (!fs.existsSync(marker)) {
    if (record.prepared && !['committed', 'rolled-back'].includes(record.phase)) throw Error('registry-lock-missing');
    return false;
  }
  const lock = JSON.parse(fs.readFileSync(marker, 'utf8'));
  if (lock.token !== record.token || lock.target !== record.target) throw Error('registry-owner');
  return true;
}
function unlockRegistry(record) {
  if (checkRegistryOwner(record)) fs.unlinkSync(markerOf(record.registry));
}
function registryBackup(record) {
  if (!/^[a-f0-9]{64}$/.test(record.registryBeforeSha256 || '')) return failure(
    'voice-model.import-backup-unverified', '旧导入记录没有登记备份校验信息，不能自动覆盖当前登记',
    '保留.importing.json、.import-*及现有模型目录；先人工核对旧登记备份，不要删除标记或再次强制导入');
  try {
    const file = path.join(record.workspace, 'registry.previous');
    if (fs.lstatSync(record.workspace).isSymbolicLink() || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw Error('backup-type');
    const bytes = fs.readFileSync(file);
    if (createHash('sha256').update(bytes).digest('hex') !== record.registryBeforeSha256) throw Error('backup-hash');
    return { ok: true, bytes };
  } catch {
    return failure('voice-model.import-backup-invalid', '旧模型登记备份缺失或校验不通过，恢复尚未执行',
      '保留现有模型、登记、.importing.json及.import-*目录；找回完整的registry.previous后重试离线恢复，不要强制覆盖');
  }
}
function checkModelBackup(record, previous, dest) {
  const exists = fs.existsSync(previous);
  if (record.hadTarget && !exists && !record.previousIdentity) return failure(
    'voice-model.import-model-backup-unverified', '旧模型备份不存在，历史记录不足以确认当前目录是否已恢复',
    '保留模型目录、登记和恢复标记；找回完整previous目录或人工核对，不要清除标记或强制覆盖');
  if (record.hadTarget ? (exists ? record.previousIdentity && !sameDirectory(previous, record.previousIdentity)
    : !sameDirectory(dest, record.previousIdentity)) : exists) return failure(
    'voice-model.import-model-backup-invalid', '旧模型备份缺失或目录身份不符，尚未恢复登记',
    '保留现有模型、登记及.import-*目录；找回原previous目录后重试恢复，不要将其他目录冒充旧备份');
  return { ok: true };
}
/** 仅处理本机制写出的固定子路径；离线调用不会停止模型或进程。 */
export function recoverModelImport(target, { ownedToken } = {}) {
  const dest = path.resolve(String(target || '')); const marker = markerOf(dest);
  let record, claim;
  try {
    record = readImportRecovery(dest);
    if (record.token !== ownedToken && alive(record.pid)) return failure('voice-model.import-busy', '导入进程仍在运行', '等待该进程结束后再恢复，工具不会中止运行中的导入');
    claim = claimImportRecovery(record);
    const current = readImportRecovery(dest);
    if (JSON.stringify(current) !== JSON.stringify(record)) throw Error('record-changed');
    // 在移动模型或恢复登记之前确认两份标记仍属于同一次导入。
    checkRegistryOwner(record);
    const workspace = record.workspace; const previous = path.join(workspace, 'previous');
    if (!['committed', 'rolled-back'].includes(record.phase) && record.prepared) {
      // 先确认登记备份完整，再移动任何模型目录，避免回退了一半才发现备份损坏。
      const backup = record.registry && record.hadRegistry ? registryBackup(record) : null;
      if (backup && !backup.ok) return backup;
      const modelBackup = checkModelBackup(record, previous, dest);
      if (!modelBackup.ok) return modelBackup;
      if (fs.existsSync(previous)) {
        if (fs.existsSync(dest)) fs.renameSync(dest, path.join(workspace, 'not-applied-' + randomUUID()));
        fs.renameSync(previous, dest);
      } else if (!record.hadTarget && fs.existsSync(dest)) {
        fs.renameSync(dest, path.join(workspace, 'not-applied-' + randomUUID()));
      }
      if (record.registry) {
        if (record.hadRegistry) writeVoiceConfig(record.registry, backup.bytes);
        else if (fs.existsSync(record.registry)) fs.renameSync(record.registry, path.join(workspace, 'registry.not-applied-' + randomUUID()));
      }
    }
    const outcome = record.phase === 'committed' ? 'committed' : 'rolled-back';
    saveMarker(marker, { ...record, phase: outcome });
    unlockRegistry({ ...record, phase: outcome });
    fs.renameSync(marker, path.join(workspace, 'result.json'));
    return { ok: true, outcome, recoveryDir: workspace };
  } catch (error) {
    if (error?.code === 'recovery-busy') return failure('voice-model.import-busy', '另一个进程正在恢复该语音模型', '等待当前恢复结束后核对模型状态；不要同时运行多个恢复命令');
    return failure('voice-model.import-recovery-failed', '导入恢复未完成，所有现存目录和标记均保留', '检查导入目标旁的.importing.json及.import-*目录、权限和磁盘空间；不要删除备份或再次强制覆盖');
  } finally {
    if (claim) try { plainPath(claim.lock, false, false); saveMarker(claim.lock, { ...claim.owner, released: true }); }
    catch { /* 无法确认释放时保留锁，下次恢复不能越过存活的所有者。 */ }
  }
}
export function replaceModelDirectory({ source, target, force = false, registry, inspect, commit, execution } = {}) {
  const dest = path.resolve(target); const blocked = pendingModelImport(dest) || (registry && pendingModelImport(registry));
  if (blocked) return blocked;
  if (fs.existsSync(dest) && fs.readdirSync(dest).length && !force) return failure('voice-model.target-exists', '目标目录已存在', '确认替换旧模型后再选择覆盖；旧目录不会先被删除');
  const token = randomUUID(); const workspace = dest + '.import-' + token;
  const marker = markerOf(dest); const stage = path.join(workspace, 'staged');
  const record = { version: 1, token, pid: process.pid, target: dest, workspace, registry: registry ? path.resolve(registry) : '',
    hadTarget: fs.existsSync(dest), hadRegistry: registry ? fs.existsSync(registry) : false, prepared: false, phase: 'preparing' };
  let acquired = false; let registered = false;
  try {
    fs.mkdirSync(workspace, { recursive: true });
    fs.writeFileSync(marker, JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true }); acquired = true;
    if (record.registry) {
      fs.mkdirSync(path.dirname(record.registry), { recursive: true });
      fs.writeFileSync(markerOf(record.registry), JSON.stringify({ token, target: dest }), { flag: 'wx', mode: 0o600, flush: true }); registered = true;
      if (record.hadRegistry) {
        const original = fs.readFileSync(record.registry);
        fs.writeFileSync(path.join(workspace, 'registry.previous'), original, { flag: 'wx', mode: 0o600, flush: true });
        record.registryBeforeSha256 = createHash('sha256').update(original).digest('hex');
      }
    }
    // 目录重命名前后身份不变：能分辨备份丢失与旧目录已经恢复后再次中断。
    if (record.hadTarget) record.previousIdentity = directoryIdentity(dest);
    record.prepared = true; saveMarker(marker, record);
    if (execution) execution.copy(source, stage);
    else fs.cpSync(source, stage, { recursive: true, errorOnExist: true, force: false });
    execution?.stage('verifying');
    const checked = inspect(stage); if (!checked.ok) throw Object.assign(Error('validation'), { result: checked });
    execution?.stage('flushing');
    flushTree(stage, execution);
    execution?.commit();
    if (record.hadTarget) {
      if (!sameDirectory(dest, record.previousIdentity)) throw Error('target-changed');
      fs.renameSync(dest, path.join(workspace, 'previous'));
    }
    fs.renameSync(stage, dest);
    const committed = commit ? commit(checked, token) : { ok: true };
    if (!committed?.ok) throw Object.assign(Error('registration'), { result: committed });
    saveMarker(marker, { ...record, phase: 'committed' }); record.phase = 'committed';
    const finalized = recoverModelImport(dest, { ownedToken: token });
    return { ok: true, checked, committed, recoveryDir: workspace,
      ...(finalized.ok ? {} : { warning: { code: finalized.code, message: '模型已安装并登记，导入标记尚未清理', hint: finalized.hint, retryable: true } }) };
  } catch (error) {
    if (!acquired) return failure('voice-model.import-busy', '无法取得模型导入写入权', '检查目标目录权限及是否有另一项导入');
    if (record.registry && !registered) record.registry = '';
    // 未完成登记锁的准备阶段没有修改目标/登记；保留失败暂存目录。
    try { saveMarker(marker, record); } catch {}
    const restored = recoverModelImport(dest, { ownedToken: token });
    if (!restored.ok) return { ...restored, recoveryDir: workspace };
    if (error?.result?.code) return { ...error.result, hint: (error.result.hint || '检查模型清单与配置后重试') + '；旧模型与登记已回退，恢复目录保留', recoveryDir: workspace };
    return failure('voice-model.import-failed', '模型导入未完成，旧模型及登记已保留', '检查源文件完整性、磁盘空间及目录占用后重试；失败暂存和备份保留在目标旁的.import-*目录');
  }
}
