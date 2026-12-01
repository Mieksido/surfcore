import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkCoreUpdates } from './core-updates.mjs';
import { downloadCoreRelease } from './core-update-download.mjs';
import { inspectCoreDirectory, releaseFileHash } from './core-release-content.mjs';
import { cachePath, isExited, readClaim, removeClaimCache, withUpdateGuard, writeRecord } from './core-update-ownership.mjs';

const fail = (code,message,hint,retryable=true) => ({ok:false,error:{code,message,hint,retryable}});
function layoutError(root) {
  const dirs = [root];
  const parent = path.dirname(root);
  if (path.basename(root).toLowerCase() === 'surfcore' && path.basename(parent).toLowerCase() === 'plugins') dirs.push(path.dirname(parent));
  for (const dir of dirs) {
    const file = path.join(dir,'.installed-manifest.json');
    if (!fs.lstatSync(file,{throwIfNoEntry:false})) continue;
    try {
      const old = JSON.parse(fs.readFileSync(file,'utf8'));
      if (old.schemaVersion === 1 && old.files?.['plugins/surfcore/lib/index.js']) {
        return fail('update.layout','这是主程序与模块一起分发的旧安装','请保留原安装和 DSH 个人数据目录。此版本需单独安装，旧模块需使用对应的兼容扩展包。',false);
      }
    } catch {}
    return fail('update.layout','需要核对本机安装清单','请保留当前文件并核对安装来源',false);
  }
  if (fs.existsSync(path.join(root,'.git'))) return fail('update.layout','当前运行开发工作树','请在独立的 SurfCore 发行安装中更新',false);
  if (!fs.existsSync(path.join(root,'surfcore-release.json'))) return fail('update.layout','当前安装缺少程序文件清单','请核对 SurfCore 的安装来源，保留当前文件',false);
  return null;
}
function startWorker(params) {
  return new Promise((resolve,reject)=>{
    const child = fork(fileURLToPath(new URL('./core-update-worker.mjs',import.meta.url)),['--surfcore-update-worker'],{
      detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],execArgv:[],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
    let confirmed = false;
    const timeout = setTimeout(()=>{ if (!confirmed) child.kill(); },15000);
    child.once('error',e=>{clearTimeout(timeout);reject(e);});
    child.once('exit',()=>{clearTimeout(timeout);if(!confirmed)reject(Error('更新助手启动失败'));});
    child.on('message',async message=>{
      if (message?.ready) {
        try {
          await withUpdateGuard(params.dir,()=>{
            const claim = readClaim(params.dir);
            if (claim?.id !== params.id || claim.pid !== process.pid || !child.connected) {
              throw Error('更新任务已变化');
            }
            writeRecord(params.dir,'pending',{...claim,pid:child.pid,manifestHash:params.manifestHash,originalHash:params.originalHash});
            child.send('commit',error=>{ if (error) child.kill(); });
          });
        } catch { child.kill(); }
      }
      if(message?.accepted){confirmed=true;clearTimeout(timeout);child.unref();resolve();}
    });
    child.send(params);
  });
}
export function createCoreUpdateService({root,dir}) {
  const candidates = new Map();
  const manifest = () => JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  const localVersion = () => manifest().version;
  const matchesRoot = recorded => typeof recorded === 'string' && path.isAbsolute(recorded) && path.relative(root, recorded) === '';
  function readResult() {
    try {
      const record = JSON.parse(fs.readFileSync(path.join(dir,'result.json'),'utf8'));
      if (record && typeof record.state === 'string') return record;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
    }
    return {state:'unreadable'};
  }
  async function reconcile() {
    const claim=readClaim(dir);
    if (!claim) return null;
    if (!matchesRoot(claim.root) || !isExited(claim.pid) || (claim.writerPid && !isExited(claim.writerPid))) return claim;
    if (fs.existsSync(path.join(root,'.surfcore-core-update'))) return {...claim,offline:true};
    const previous = readResult();
    if (previous?.state === 'unreadable' || (previous?.id === claim.id && previous.root && !matchesRoot(previous.root))) return {...claim,offline:true};
    if (previous?.id === claim.id && previous.state === 'unknown') return {...claim,offline:true};
    if (previous?.id!==claim.id || !['installed','failed'].includes(previous.state)) {
      const result = {root,id:claim.id,channel:claim.channel,version:claim.version,from:claim.from,state:'failed',message:'上次更新中断，请重新检查更新'};
      if (claim.writerPid) {
        try {
          const actual = localVersion();
          const hash = await releaseFileHash(path.join(root,'surfcore-release.json'));
          if (actual === claim.version && hash === claim.manifestHash) {
            result.state = 'installed';
            result.manifestHash = hash;
            result.message = '已核对目标版本 '+actual;
          } else if (actual === claim.from && hash === claim.originalHash) {
            result.message = '更新中断，已核对原版本 '+actual;
          } else return {...claim,offline:true};
          await inspectCoreDirectory(root,actual,hash);
        } catch { return {...claim,offline:true}; }
      }
      writeRecord(dir,'result.json',result);
    }
    // A matching claim ties an earlier helper's final receipt to this installation.
    if (previous?.id === claim.id && !previous.root && ['installed','failed'].includes(previous.state)) {
      writeRecord(dir,'result.json',{...previous,root});
    }
    removeClaimCache(claim.id);
    fs.unlinkSync(path.join(dir,'pending'));
    return null;
  }
  async function status() {
    const tx = path.join(root,'.surfcore-core-update');
    const unresolved = {ok:true,state:'unknown',message:'请保留安装目录和更新记录，联系维护者核对后再更新。'};
    if (!fs.existsSync(dir)) return fs.existsSync(tx) ? unresolved : {ok:true,state:'idle'};
    return withUpdateGuard(dir,async ()=>{
      const claim = await reconcile();
      if (claim?.offline || claim?.legacy || (claim && !matchesRoot(claim.root))) {
        return unresolved;
      }
      if (fs.existsSync(tx)) {
        let owner;
        try { owner = fs.readFileSync(path.join(tx,'update-id'),'utf8'); } catch { return unresolved; }
        if (!claim || owner !== claim.id) return unresolved;
      }
      const result = readResult();
      if (result?.state === 'unreadable') return unresolved;
      if (claim && result?.id !== claim.id) {
        return {ok:true,state:'preparing',id:claim.id,version:claim.version,channel:claim.channel};
      }
      if (!result) return {ok:true,state:'idle'};
      const {id,channel,version,from,state,message} = result;
      const terminal = state === 'installed' || state === 'failed';
      const sameInstall = matchesRoot(result.root) || (!result.root && !!claim && claim.id === id);
      if (claim && !sameInstall) return unresolved;
      if (!terminal && !claim) return unresolved;
      if ((terminal && !sameInstall) || state === 'installed') {
        let actual;
        try { actual = localVersion(); } catch { return unresolved; }
        if (typeof actual !== 'string' || !actual.trim()) return unresolved;
        if (!sameInstall || (state === 'installed' && actual !== version)) {
          if (claim || fs.existsSync(tx)) return unresolved;
          const reason = sameInstall ? '当前版本与上次更新记录不符。' : '无法确认上次更新记录属于这份安装。';
          return {ok:true,state:'unknown',canCheck:true,message:reason+'当前版本为 '+actual+'，可以重新检查更新。'};
        }
      }
      if (state === 'installed' && Object.hasOwn(result,'manifestHash')) {
        try {
          await inspectCoreDirectory(root,version,result.manifestHash);
        } catch {
          if (claim || fs.existsSync(tx)) return unresolved;
          return {ok:true,state:'unknown',canCheck:true,message:'当前安装文件与上次更新记录不符。版本号为 '+version+'，可以重新检查更新。'};
        }
      }
      if (!['installed','failed','preparing','downloading','verifying','waiting-exit','installing','unknown'].includes(state)) return unresolved;
      const progress = state === 'downloading' ? {received:result.received,total:result.total} : {};
      return {ok:true,id,channel,version,from,state,...progress,...(message ? {message} : {})};
    });
  }
  async function check(channel) {
    if (!['main','pre-release','dev'].includes(channel)) return fail('update.input','请核对更新通道','请选择列表中的通道',false);
    const checkId = Symbol();
    candidates.set(channel,{checkId});
    let candidate;
    const from = localVersion();
    const result = await checkCoreUpdates({channel,installed:from,repository:manifest().surfcoreReleaseRepository,onAvailable:item=>{candidate=item;}});
    if (candidates.get(channel)?.checkId !== checkId) return fail('update.stale','已有更新的检查结果','请使用最近一次检查的结果');
    if (!candidate) return result;
    if (!Number.isSafeInteger(candidate.id) || candidate.id <= 0 || !Number.isSafeInteger(candidate.size) || candidate.size <= 0) {
      return fail('update.source','发行包的下载信息不完整','请稍后重新检查');
    }
    const receipt = randomUUID(); candidates.set(channel,{receipt,candidate,from});
    return {...result,receipt};
  }
  async function install({channel,version,receipt}) {
    const checked = candidates.get(channel);
    if (!checked?.candidate || checked.receipt !== receipt || checked.candidate.version !== version) return fail('update.stale','检查结果已变化','请重新检查更新');
    const layout = layoutError(root);
    if (layout) return layout;
    const {from} = checked;
    if (localVersion() !== from) return fail('update.stale','本机版本已变化','请重新检查更新');
    fs.mkdirSync(dir,{recursive:true});
    const lock = path.join(dir,'pending');
    const id=randomUUID(), result={id,channel,version,from};
    const work=cachePath(id);
    const rejection = await withUpdateGuard(dir, async () => {
      if (await reconcile()) return fail('update.busy','已有更新记录','请查看更新状态');
      // A newer check can arrive while this request waits for the guard.
      if (candidates.get(channel) !== checked || localVersion() !== from) {
        return fail('update.stale','检查结果或本机版本已变化','请重新检查更新');
      }
      writeRecord(dir,'pending',{...result,root,pid:process.pid});
      return null;
    });
    if (rejection) return rejection;
    // The job belongs to the host. Closing the page only stops status polling.
    const record = (state,fields={}) => writeRecord(dir,'result.json',{...result,root,state,...fields});
    async function prepare() {
      let lastProgress = 0;
      const onProgress = (received,total) => {
        const now = Date.now();
        if (received !== 0 && received !== total && now - lastProgress < 250) return;
        lastProgress = now;
        record('downloading',{received,total});
      };
      record('preparing');
      const originalHash = await releaseFileHash(path.join(root,'surfcore-release.json'));
      await inspectCoreDirectory(root,from);
      fs.mkdirSync(work,{mode:0o700});
      fs.writeFileSync(path.join(work,'.owner'),id,{flag:'wx',mode:0o600});
      const stage = await downloadCoreRelease({candidate:checked.candidate,work,onProgress,onVerify:()=>record('verifying')});
      const manifestHash = await releaseFileHash(path.join(stage,'surfcore-release.json'));
      await startWorker({id,dir,work,pid:process.pid,channel,version,from,manifestHash,originalHash});
      if (candidates.get(channel) === checked) candidates.delete(channel);

    }
    void prepare().catch(async error => {
      const message = ['update.content','update.download'].includes(error.code) ? error.message : '更新准备失败，请检查网络、安装目录和可用磁盘空间后重试。';
      await withUpdateGuard(dir,()=>{
        if (readClaim(dir)?.id!==id) return;
        record('failed',{message});
        removeClaimCache(id);
        fs.unlinkSync(lock);
      });
    }).catch(() => { /* Keep the claim for reconciliation if recording failure was interrupted. */ });
    return {ok:true,...result,state:'preparing'};
  }
  return {check,install,status};
}