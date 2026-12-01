import fs from 'node:fs';
import path from 'node:path';
import { inspectCoreDirectory, ownedReleaseName, releaseFileHash } from './core-release-content.mjs';

import { fileURLToPath } from 'node:url';
import { isExited, readClaim, removeClaimCache, waitForInstalledHosts, withUpdateGuard, writeRecord } from './core-update-ownership.mjs';

const receipt = 'surfcore-release.json';
const transaction = '.surfcore-core-update';
function fail(message) { throw Object.assign(new Error(message), {code:'update.install'}); }
function exactPath(file) {
  if (fs.realpathSync.native(file).toLowerCase() !== path.resolve(file).toLowerCase() || fs.lstatSync(file).isSymbolicLink()) fail('更新目录含重定向路径');
}
function safeSlot(root, name) {
  if (name !== receipt && !ownedReleaseName(name)) fail('主程序写入范围无效');
  exactPath(root);
  const file = path.join(root, name);
  let current = root;
  for (const part of name.split('/')) {
    current = path.join(current,part);
    if (fs.lstatSync(current,{throwIfNoEntry:false})) exactPath(current);
  }
  return file;
}
function createSlot(root, name) {
  const target = safeSlot(root,name);
  fs.mkdirSync(path.dirname(target), {recursive:true});
  return target;
}
function finish(root) {
  const tx = path.join(root, transaction);
  exactPath(root); exactPath(tx);
  if (path.dirname(fs.realpathSync.native(tx)).toLowerCase() !== fs.realpathSync.native(root).toLowerCase()) fail('事务目录位置发生变化');
  fs.rmSync(tx,{recursive:true});
}
// Called by the sole offline update helper, after the previous host has exited.
export function recoverCoreInstall(root, transactionId, keepEvidence = false) {
  exactPath(root);
  const tx = path.join(root,transaction);
  if (!fs.existsSync(tx)) return 'idle';
  exactPath(tx);
  if (!fs.existsSync(path.join(tx,'owner')) || fs.readFileSync(path.join(tx,'owner'),'utf8') !== 'surfcore.core-update/1') fail('事务身份未知，请检查安装目录');
  if (transactionId !== undefined && fs.readFileSync(path.join(tx,'update-id'),'utf8') !== transactionId) fail('安装事务与更新记录不匹配');
  if (fs.existsSync(path.join(tx,'done'))) {
    const state = fs.readFileSync(path.join(tx,'done'),'utf8') === 'installed' ? 'committed' : 'restored';
    if (!keepEvidence) finish(root);
    return state;
  }
  const journal = path.join(tx,'journal.json');
  if (!fs.existsSync(journal)) { if (!keepEvidence) finish(root); return 'unchanged'; }
  const entries = JSON.parse(fs.readFileSync(journal,'utf8'));
  for (const {name, hadFile} of entries.reverse()) {
    const target = safeSlot(root,name), backup = safeSlot(path.join(tx,'old'),name);
    if (fs.existsSync(backup)) {
      // Keep the backup through restoration so interruption is retryable.
      fs.copyFileSync(backup,target);
    } else if (!hadFile && fs.existsSync(target)) {
      // A crash can happen before this entry was reached. Only remove our own link.
      const prepared = safeSlot(path.join(tx,'new'),name);
      const source = fs.lstatSync(prepared,{bigint:true,throwIfNoEntry:false});
      const actual = fs.lstatSync(target,{bigint:true});
      if (source && source.dev === actual.dev && source.ino === actual.ino) fs.unlinkSync(target);
    }
  }
  fs.writeFileSync(path.join(tx,'done'),'rolled-back',{flag:'wx',flush:true});
  if (!keepEvidence) finish(root);
  return 'restored';
}
export async function applyCoreInstall({root, stage, version, from, originalHash, transactionId, checkpoint = () => {}, onExclusive = () => {}}) {
  root = path.resolve(root); stage = path.resolve(stage);
  exactPath(root); exactPath(stage);
  const overlaps = (a,b) => {
    const relative = path.relative(a,b);
    return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..'+path.sep));
  };
  if (overlaps(root,stage) || overlaps(stage,root) || fs.existsSync(path.join(root,'.git')) || !fs.existsSync(path.join(root,receipt))) fail('需要已安装的干净主程序目录');
  const tx = path.join(root,transaction);
  fs.mkdirSync(tx); // Exclusive acquisition. Existing work is recovered separately while offline.
  fs.writeFileSync(path.join(tx,'owner'),'surfcore.core-update/1',{flag:'wx',flush:true});
  let journalReady = false;
  try {
    if (transactionId !== undefined) fs.writeFileSync(path.join(tx,'update-id'),transactionId,{flag:'wx',flush:true});
    await waitForInstalledHosts(root);
    const previousVersion = JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
    if (previousVersion !== from || await releaseFileHash(path.join(root,receipt)) !== originalHash) {
      throw Object.assign(new Error('本机安装已变化，请重新检查更新'), {code:'update.stale'});
    }
    await onExclusive();
    const old = await inspectCoreDirectory(root, from);
    const next = await inspectCoreDirectory(stage, version);
    const entries = [];
    for (const name of new Set([...Object.keys(old.files),...Object.keys(next.files),receipt])) {
      if (name !== receipt && old.files[name] === next.files[name]) continue;
      const hadFile = name === receipt || Object.hasOwn(old.files,name);
      const target = safeSlot(root,name);
      if (!hadFile && fs.existsSync(target)) fail('新文件与本机已有文件重名 '+name);
      entries.push({name,hadFile});
    }
    fs.mkdirSync(path.join(tx,'old'));
    fs.mkdirSync(path.join(tx,'new'));
    fs.writeFileSync(path.join(tx,'plan'),JSON.stringify(entries),{flag:'wx',flush:true});
    fs.renameSync(path.join(tx,'plan'),path.join(tx,'journal.json'));
    journalReady = true;
    for (const {name,hadFile} of entries) {
      const target = createSlot(root,name);
      if (hadFile) fs.renameSync(target,createSlot(path.join(tx,'old'),name));
      if (name === receipt || Object.hasOwn(next.files,name)) {
        const destination = hadFile ? target : createSlot(path.join(tx,'new'),name);
        fs.copyFileSync(safeSlot(stage,name),destination,fs.constants.COPYFILE_EXCL);
        if (!hadFile) fs.linkSync(destination,target);
        if (name !== receipt && await releaseFileHash(target) !== next.files[name]) fail('写入后校验失败 '+name);
      }
      checkpoint(name);
    }
    await inspectCoreDirectory(root,version);
    fs.writeFileSync(path.join(tx,'done'),'installed',{flag:'wx',flush:true});
  } catch (cause) {
    // Once program files may have changed, the supervisor owns recovery for
    // a managed update. It can verify the restored release after this writer exits.
    if (transactionId !== undefined && journalReady) throw cause;
    try {
      const recovered = recoverCoreInstall(root,transactionId,true);
      if (recovered === 'restored') {
        if (await releaseFileHash(path.join(root,receipt)) !== originalHash) fail('恢复后的发行清单与更新记录不符');
        await inspectCoreDirectory(root,from);
      }
      if (recovered === 'restored' || recovered === 'unchanged') finish(root);
    } catch (recovery) {
      throw new AggregateError([cause,recovery],'更新恢复待重试');
    }
    throw cause;
  }
  finish(root);
  return {state:'installed',version};
}

// Run from a separate intact release, so recovery never imports a partially
// replaced module from the installation being repaired.
async function repairOffline(installDir, recordDir) {
  const root = fs.realpathSync.native(installDir), dir = fs.realpathSync.native(recordDir);
  const ownRoot = fs.realpathSync.native(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
  if (root === ownRoot) fail('请从另一份完整的 SurfCore 运行恢复工具');
  return withUpdateGuard(dir,async () => {
    const claim = readClaim(dir);
    if (!claim || claim.legacy || fs.realpathSync.native(claim.root) !== root ||
        !Number.isSafeInteger(claim.writerPid) || claim.writerPid < 1 ||
        !isExited(claim.pid) || !isExited(claim.writerPid)) fail('需要核对安装位置和已退出的更新进程');
    const tx = path.join(root,transaction);
    exactPath(tx);
    if (fs.readFileSync(path.join(tx,'update-id'),'utf8') !== claim.id ||
        ![claim.manifestHash,claim.originalHash].every(value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value))) fail('缺少匹配的更新记录或发行摘要');
    await waitForInstalledHosts(root);
    const recovered = recoverCoreInstall(root,claim.id,true);
    const installed = recovered === 'committed';
    const version = installed ? claim.version : claim.from;
    if (await releaseFileHash(path.join(root,receipt)) !== (installed ? claim.manifestHash : claim.originalHash)) fail('恢复后的发行清单与更新记录不符，请保留现场');
    await inspectCoreDirectory(root,version,installed ? claim.manifestHash : claim.originalHash);
    const {id,channel,from} = claim;
    const result = {id,channel,from,root,version:claim.version,state:installed?'installed':'failed',
      ...(installed ? {manifestHash:claim.manifestHash} : {}),
      message:installed?'已核对目标版本 '+version:'更新中断，已核对原版本 '+version+'。可重新检查更新。'};
    writeRecord(dir,'result.json',result);
    finish(root);
    removeClaimCache(id);
    fs.unlinkSync(path.join(dir,'pending'));
    return result;
  });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2]==='--recover') {
  try {
    if(process.argv.length!==5) fail('需要安装目录和 core-updates 记录目录');
    const result = await repairOffline(process.argv[3],process.argv[4]);
    console.log(result.message);
  } catch (error) { console.error(error.message); process.exitCode=1; }
}
