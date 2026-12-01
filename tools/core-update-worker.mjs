import fs from 'node:fs';
import { fork } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { applyCoreInstall, recoverCoreInstall } from './core-release-install.mjs';
import { inspectCoreDirectory, releaseFileHash } from './core-release-content.mjs';

import { readClaim, removeClaimCache, withUpdateGuard, writeRecord } from './core-update-ownership.mjs';

function alive(pid) {
  try { process.kill(pid,0); return true; } catch(error) { if(error.code==='ESRCH')return false; throw error; }
}
// The supervising helper has loaded the recovery code before the writer starts.
// Its only writer exits before the helper verifies or restores any program file.
async function runWriter(params) {
  const child = fork(fileURLToPath(import.meta.url),['--surfcore-update-writer'],{
    windowsHide:true, stdio:['ignore','ignore','ignore','ipc'], execArgv:[]
  });
  let detail;
  child.on('message',message=>{ detail=message; });
  const exited = new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('exit',code=>resolve(code));
  });
  // Observe a spawn failure while ownership is being assigned.
  exited.catch(()=>{});
  try {
    await withUpdateGuard(params.dir,()=>{
      const claim = readClaim(params.dir);
      if (claim?.id !== params.id || claim.pid !== process.pid) throw Error('更新任务已变化');
      writeRecord(params.dir,'pending',{...claim,writerPid:child.pid});
    });
    child.send(params,error=>{ if(error) child.kill(); });
    if (await exited !== 0) throw Object.assign(new Error(detail?.error || '程序文件写入中断'), {code:detail?.code});
  } finally {
    if (child.connected) child.disconnect();
    await exited;
  }
}

async function run({id,work,dir,pid,version,manifestHash,channel,from,originalHash}) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const stage = path.join(work,'stage');
  const result = {id,channel,version,from,root};
  let accepted = false;
  let retainEvidence = false;
  try {
    process.send({ready:true});
    // Handshake first. An abandoned preparation must never turn into an install.
    const commit = await new Promise(resolve=>{process.once('message',resolve);process.once('disconnect',()=>resolve(null));});
    if (commit !== 'commit') return;
    writeRecord(dir,'result.json',{...result,state:'waiting-exit'});
    accepted = true;
    process.send({accepted:true});
    process.disconnect();
    const until = Date.now()+60*60_000;
    while (alive(pid)) { if(Date.now()>until)throw Error('等待 DSH 退出已超时，请重新检查更新'); await sleep(400); }
    if (await releaseFileHash(path.join(stage,'surfcore-release.json')) !== manifestHash) throw Error('暂存清单发生变化，请重新下载');
    const installed = JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
    if (installed !== from) throw Error('本机版本已变化，请重新检查更新');
    try {
      await runWriter({root,stage,version,dir,id,channel,from,originalHash});
    } catch (error) {
      if (error.code === 'update.stale') throw error;
      try {
        const recovered = recoverCoreInstall(root,id,true);
        // The writer may have committed just before exiting without a reply.
        const actual = JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
        await inspectCoreDirectory(root,actual);
        if (actual === from && await releaseFileHash(path.join(root,'surfcore-release.json')) === originalHash) {
          if (recovered !== 'idle') recoverCoreInstall(root,id);
          writeRecord(dir,'result.json',{...result,state:'failed',message:'更新中断，已核对原版本 '+from+'。'+error.message});
          return;
        }
        if (actual !== version || await releaseFileHash(path.join(root,'surfcore-release.json')) !== manifestHash) throw Error('本机发行清单与目标版本不符');
        if (recovered !== 'idle') recoverCoreInstall(root,id);
      } catch (recoveryError) {
        retainEvidence = true;
        writeRecord(dir,'result.json',{...result,state:'unknown',message:'请保留安装目录和更新记录，离线核对。'+recoveryError.message});
        return;
      }
    }
    writeRecord(dir,'result.json',{...result,state:'installed',manifestHash});
  } catch(error) {
    writeRecord(dir,'result.json',{...result,state:'failed',message:error.message});
    process.exitCode=1;
  } finally {
    if (accepted && !retainEvidence) await withUpdateGuard(dir,()=>{
      if (readClaim(dir)?.id!==id) return;
      removeClaimCache(id);
      fs.unlinkSync(path.join(dir,'pending'));
    });
  }
}
if (process.send && process.argv[2] === '--surfcore-update-worker') {
  process.once('message',params=>run(params).catch(()=>{process.exitCode=1;}));
}
if (process.send && process.argv[2] === '--surfcore-update-writer') {
  process.once('message',async ({root,stage,version,id,dir,channel,from,originalHash})=>{
    try {
      await applyCoreInstall({root,stage,version,from,originalHash,transactionId:id,onExclusive:() => {
        writeRecord(dir,'result.json',{id,channel,version,from,root,state:'installing'});
      }});
    } catch (error) {
      if (process.connected) process.send({error:error.message,code:error.code});
      process.exitCode = 1;
    } finally {
      if (process.connected) process.disconnect();
    }
  });
}
