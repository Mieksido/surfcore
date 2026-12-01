import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

// Serialize inspection and replacement of pending across local host processes.
// The operating system releases this short-lived guard when its owner exits.
export async function withUpdateGuard(dir, operation) {
  const real = fs.realpathSync.native(dir);
  const key = createHash('sha256').update(process.platform === 'win32' ? real.toLowerCase() : real).digest('hex');
  const address = process.platform === 'win32' ? {path:`\\\\.\\pipe\\surfcore-update-${key}`} :
    {port:40000 + parseInt(key.slice(0,4),16)%20000, host:'127.0.0.1', exclusive:true};
  for (let i=0; i<30; i++) {
    const server = net.createServer(socket => socket.destroy());
    try {
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(address,resolve);});
    } catch(error) {
      if (error.code !== 'EADDRINUSE') throw error;
      await sleep(20);
      continue;
    }
    try { return await operation(); } finally { await new Promise(resolve=>server.close(resolve)); }
  }
  throw Object.assign(Error('更新记录正在使用，请稍后重试'),{code:'update.busy'});
}

export function writeRecord(dir,name,record) {
  const tmp = path.join(dir,randomUUID()+'.tmp');
  fs.writeFileSync(tmp,JSON.stringify(record),{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(tmp,path.join(dir,name));
}
export function readClaim(dir) {
  const file=path.join(dir,'pending');
  if (!fs.existsSync(file)) return null;
  try {
    const claim=JSON.parse(fs.readFileSync(file,'utf8'));
    if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(claim?.id) &&
      Number.isSafeInteger(claim.pid) && claim.pid>0 && typeof claim.root==='string') return claim;
  } catch {}
  return {legacy:true};
}
// Readers register before inspecting the transaction. The writer creates the
// transaction before enumerating readers, so each race has a visible owner.
export function admitInstalledHost(root) {
  const tx = path.join(root,'.surfcore-core-update');
  if (fs.existsSync(tx)) return false;
  if (!fs.existsSync(path.join(root,'surfcore-release.json'))) return !fs.existsSync(tx);
  const dir = path.join(root,'.surfcore-hosts');
  fs.mkdirSync(dir,{recursive:true});
  if (fs.realpathSync.native(dir) !== path.join(fs.realpathSync.native(root),'.surfcore-hosts')) throw Error('宿主登记目录发生变化');
  const marker = path.join(dir,process.pid+'-'+randomUUID());
  fs.writeFileSync(marker,'',{flag:'wx',mode:0o600});
  const remove = () => { try { fs.unlinkSync(marker); } catch {} };
  if (fs.existsSync(tx)) { remove(); return false; }
  process.once('exit',remove);
  return true;
}

export async function waitForInstalledHosts(root) {
  const dir = path.join(root,'.surfcore-hosts');
  if (!fs.existsSync(dir)) return;
  if (fs.realpathSync.native(dir) !== path.join(fs.realpathSync.native(root),'.surfcore-hosts')) throw Error('宿主登记目录发生变化');
  const until = Date.now()+60*60_000;
  for (;;) {
    let busy = false;
    for (const name of fs.readdirSync(dir)) {
      const match = /^(\d+)-[0-9a-f-]{36}$/.exec(name);
      if (!match) throw Error('宿主登记记录需要核对');
      if (!isExited(Number(match[1]))) { busy = true; continue; }
      try { fs.unlinkSync(path.join(dir,name)); } catch (error) { if(error.code!=='ENOENT') throw error; }
    }
    if (!busy) return;
    if (Date.now()>until) throw Error('等待其他 DSH 退出已超时');
    await sleep(200);
  }
}

export function cachePath(id) {
  let root = os.tmpdir();
  try { root = fs.realpathSync.native(root); } catch {}
  return path.join(root,'surfcore-download-'+id);
}
export function removeClaimCache(id) {
  const target=cachePath(id);
  if (!fs.existsSync(target)) return;
  const real=fs.realpathSync.native(target);
  if (path.dirname(real)!==fs.realpathSync.native(os.tmpdir()) || fs.lstatSync(target).isSymbolicLink() || path.basename(real)!=='surfcore-download-'+id) throw Error('下载缓存目录发生变化');
  const marker=path.join(target,'.owner');
  if (!fs.lstatSync(marker,{throwIfNoEntry:false})?.isFile() || fs.readFileSync(marker,'utf8')!==id) return;
  fs.rmSync(real,{recursive:true});
}
export function isExited(pid) {
  try { process.kill(pid,0); return false; } catch(error) { return error.code==='ESRCH'; }
}
