/** 语音工件配置的一次提交：两文件共同备份、校验、中断恢复。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { writeVoiceConfig } from './config-file.js';

const MARKER = '.provider-applying.json';
const uuid = (v) => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v);
const digest = (bytes) => bytes === null ? null : createHash('sha256').update(bytes).digest('hex');
const fail = (code, error, hint) => ({ ok: false, code: 'voice-provider.' + code, error, hint, retryable: true });
const recoveryFailure = () => fail('recovery-failed', '语音配置恢复未完成，现有文件与备份已保留',
  '暂勿启动或试合成；保留.provider-applying.json和.provider-backup-*，检查文件完整性、权限和空间后重试恢复');
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } }
function stat(file) { try { return fs.lstatSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }
// 每次访问重新检查组件，不跟随目录链接或工件外的路径。
function inside(root, relative) {
  const file = path.resolve(root, relative); const rel = path.relative(root, file);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('path');
  let cursor = root;
  for (const part of rel.split(path.sep)) { cursor = path.join(cursor, part); if (stat(cursor)?.isSymbolicLink()) throw Error('link'); }
  return file;
}
function readOptional(file) { return stat(file) ? fs.readFileSync(file) : null; }
function readRecord(root) {
  const marker = inside(root, MARKER); if (!stat(marker)) return null;
  const record = JSON.parse(fs.readFileSync(marker, 'utf8'));
  if (record.version !== 1 || record.root !== root || !uuid(record.token) || !Number.isInteger(record.pid) || record.pid <= 0
    || (record.writerDone !== undefined && typeof record.writerDone !== 'boolean')
    || record.workspace !== '.provider-backup-' + record.token || !/^[a-z0-9][a-z0-9_.-]{0,79}$/i.test(record.voiceId)
    || !['preparing', 'prepared', 'committed', 'rolled-back'].includes(record.phase)) throw Error('record');
  if (record.phase !== 'preparing' && (!Array.isArray(record.files) || record.files.length !== 2
    || record.files[0].path !== 'config.toml' || record.files[1].path !== `voices/${record.voiceId}/voice.json`
    || record.files.some((f) => !(f.before === null || /^[a-f0-9]{64}$/.test(f.before)) || !/^[a-f0-9]{64}$/.test(f.after)))) throw Error('files');
  inside(root, record.workspace);
  return record;
}
export function pendingProviderConfig(artifactDir) {
  if (!artifactDir) return null;
  try {
    const marker = path.join(artifactDir, MARKER); if (!stat(marker)) return null;
    return fail('recovery-required', '模型配置尚未完成应用或恢复', '先停止该语音模型，再点启动以恢复配置；也可在配置写入进程退出后使用离线恢复工具');
  } catch { return recoveryFailure(); }
}

// 恢复锁保留历史链，不删除陈旧锁再抢占：并发恢复者争同一个wx文件。
// 恢复进程退出后沿其token继续领取；空锁/坏锁保守拒绝，不猜测所有者。
function claimRecovery(root, record) {
  let parent = record.token;
  for (let n = 0; n < 64; n++) {
    const lock = inside(root, `${record.workspace}/recover-${parent}.json`);
    const owner = { token: randomUUID(), pid: process.pid, released: false };
    try { fs.writeFileSync(lock, JSON.stringify(owner), { flag: 'wx', mode: 0o600, flush: true }); return { lock, owner }; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    const previous = JSON.parse(fs.readFileSync(lock, 'utf8'));
    if (!uuid(previous.token) || !Number.isInteger(previous.pid) || previous.pid <= 0 || typeof previous.released !== 'boolean') throw Error('owner');
    if (!previous.released && alive(previous.pid)) throw Error('busy');
    parent = previous.token;
  }
  throw Error('recovery-depth');
}
function finish(root, record, phase) {
  const marker = inside(root, MARKER);
  writeVoiceConfig(marker, JSON.stringify({ ...record, phase }));
  fs.renameSync(marker, inside(root, `${record.workspace}/result.json`));
}

/** 默认只恢复已经退出的写入者；内部ownedToken用于当前保存失败时回退。 */
export function recoverProviderConfig(artifactDir, { ownedToken } = {}) {
  let claim, stage = '读取恢复记录';
  try {
    const root = fs.realpathSync(artifactDir); const first = readRecord(root);
    if (!first) return { ok: true, outcome: 'none' };
    if (first.token !== ownedToken && !first.writerDone && alive(first.pid)) return fail('apply-busy', '语音配置写入进程仍在运行', '等待配置保存结束后重试；不会停止运行中的进程');
    stage = '取得恢复锁';
    claim = claimRecovery(root, first);
    stage = '复核恢复记录';
    const record = readRecord(root);
    if (!record) return { ok: true, outcome: 'none' };
    if (record.token !== first.token) throw Error('changed-owner');
    if (record.phase === 'preparing') {
      // prepared标记落盘之前没有修改正式配置。
      stage = '保存恢复结果';
      finish(root, record, 'preparing');
      return { ok: true, outcome: 'rolled-back', recoveryDir: path.join(root, record.workspace) };
    }
    const committed = record.phase === 'committed';
    // 先校验全部备份和全部现文件，再恢复任意一个；避免边读边写半途才发现坏备份。
    stage = '校验备份与现有配置';
    const files = record.files.map((f, i) => {
      const file = inside(root, f.path);
      const before = f.before === null ? null : fs.readFileSync(inside(root, `${record.workspace}/${i}.before`));
      const after = fs.readFileSync(inside(root, `${record.workspace}/${i}.after`));
      if (digest(before) !== f.before || digest(after) !== f.after) throw Error('backup-hash');
      const current = digest(readOptional(file));
      if (committed ? current !== f.after : current !== f.before && current !== f.after) throw Error('external-change');
      return { file, before, current, oldHash: f.before, i };
    });
    stage = '恢复配置文件';
    if (!committed) for (const f of files) {
      if (f.current === f.oldHash) continue;
      if (f.before !== null) writeVoiceConfig(f.file, f.before);
      else fs.renameSync(f.file, inside(root, `${record.workspace}/${f.i}.not-applied`));
    }
    stage = '保存恢复结果';
    finish(root, record, committed ? 'committed' : 'rolled-back');
    return { ok: true, outcome: committed ? 'committed' : 'rolled-back', recoveryDir: path.join(root, record.workspace) };
  } catch (error) {
    if (stage === '取得恢复锁' && error?.message === 'busy') return fail('apply-busy', '另一项语音配置恢复仍在进行', '等待该恢复结束后重试；不会抢占恢复锁');
    // 只输出固定类别，不回显路径、配置正文或原始异常消息。
    const reason = ({ EACCES: '访问被拒绝', EPERM: '操作被拒绝或文件被占用', EBUSY: '文件被占用', ENOENT: '文件缺失或发生变化', ENOSPC: '磁盘空间不足' })[error?.code]
      || (error instanceof SyntaxError ? '记录格式损坏或尚未写完' : '校验或写入未通过');
    const result = recoveryFailure(); result.hint += `；失败步骤：${stage}（${reason}）`;
    return result;
  }
  finally {
    if (claim) { try { writeVoiceConfig(claim.lock, JSON.stringify({ ...claim.owner, released: true })); } catch { /* 保留所有权，后续不会闯入 */ } }
  }
}

/** prepare只生成两个新文件的内容；所有正式写入由本函数负责。 */
export function applyProviderFiles(artifactDir, voiceId, prepare) {
  let root, record, acquired = false;
  try {
    root = fs.realpathSync(artifactDir);
    const recovered = recoverProviderConfig(root); if (!recovered.ok) return recovered;
    const token = randomUUID();
    record = { version: 1, root, token, pid: process.pid, voiceId, workspace: '.provider-backup-' + token, phase: 'preparing' };
    fs.mkdirSync(inside(root, record.workspace));
    fs.writeFileSync(inside(root, MARKER), JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true }); acquired = true;
    const paths = ['config.toml', `voices/${voiceId}/voice.json`];
    const originals = paths.map((p) => readOptional(inside(root, p)));
    const values = prepare(originals);
    if (!Array.isArray(values) || values.length !== 2) throw Error('prepared-shape');
    record.files = paths.map((p, i) => {
      const after = Buffer.from(values[i]);
      if (originals[i] !== null) fs.writeFileSync(inside(root, `${record.workspace}/${i}.before`), originals[i], { flag: 'wx', mode: 0o600, flush: true });
      fs.writeFileSync(inside(root, `${record.workspace}/${i}.after`), after, { flag: 'wx', mode: 0o600, flush: true });
      return { path: p, before: digest(originals[i]), after: digest(after) };
    });
    record.phase = 'prepared'; writeVoiceConfig(inside(root, MARKER), JSON.stringify(record));
    for (let i = 0; i < paths.length; i++) writeVoiceConfig(inside(root, paths[i]), values[i]);
    writeVoiceConfig(inside(root, MARKER), JSON.stringify({ ...record, phase: 'committed' }));
    // 不再抛回未提交分支；提交之后的清理失败明确保留待恢复标记。
    const finalized = recoverProviderConfig(root, { ownedToken: record.token });
    if (!finalized.ok) return { ...finalized, code: 'voice-provider.recovery-required', error: '两份配置已写入，尚未完成恢复记录核对', hint: finalized.hint };
    return { ok: true, recoveryDir: path.join(root, record.workspace) };
  } catch {
    if (!acquired) return fail('apply-busy', '无法取得语音配置写入权', '检查模型目录权限及是否有另一项配置操作；保留已有标记');
    const restored = recoverProviderConfig(root, { ownedToken: record.token });
    if (!restored.ok) return restored;
    return fail('apply-failed', '模型配置未应用，旧配置已保留', '检查config.toml和voice.json格式、权限及磁盘空间，修复后重新保存配置');
  } finally {
    // 普通失败的调用已经结束，不要把仍存活的宿主误当成还在写配置。
    // 此标记也写不下时继续保守阻止，只能等原进程退出后恢复。
    if (acquired) try {
      const current = readRecord(root);
      if (current?.token === record.token) writeVoiceConfig(inside(root, MARKER), JSON.stringify({ ...current, writerDone: true }));
    } catch { /* 损坏或不能写的记录仍原样保留 */ }
  }
}
