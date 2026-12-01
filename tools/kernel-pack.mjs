import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execute=promisify(execFile);
const builtin={id:'builtin',name:'SurfCore 内置内核'};
const hash=source=>createHash('sha256').update(source).digest('hex');
async function confirmDesktopInstall(message) {
  const script=`Add-Type -AssemblyName PresentationFramework; $r=[Windows.MessageBox]::Show($env:SURFCORE_KERNEL_PROMPT,'SurfCore 内核安装','YesNo','Warning','No'); if ($r -ne 'Yes') {exit 1}`;
  const win=path.join(process.env.SystemRoot || 'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
  await execute(win,['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:120000,env:{...process.env,SURFCORE_KERNEL_PROMPT:message}});
}

export function kernelPackages(root, {confirmInstall = confirmDesktopInstall} = {}) {
  let switching = false;
  const dir=path.join(root,'kernel-packages'), pointer=path.join(dir,'selected.json');
  function selected() {
    let p;
    try {p=JSON.parse(fs.readFileSync(pointer,'utf8'));} catch(e) {if(e.code==='ENOENT') return builtin;throw e;}
    if(p.id==='builtin') return builtin;
    if(!/^[a-f0-9]{64}$/.test(p.digest)) throw Error('内核选择记录损坏');
    return p;
  }
  function save(p) {
    fs.mkdirSync(dir,{recursive:true});const tmp=path.join(dir,randomUUID()+'.tmp');
    fs.writeFileSync(tmp,JSON.stringify(p),{flag:'wx',mode:0o600,flush:true});fs.renameSync(tmp,pointer);return p;
  }
  function assertIdle() {
    if (switching) throw Error('已有内核切换等待确认');
  }
  async function install(doc,assertStopped) {
    assertIdle();
    switching = true;
    try { return await confirmAndSelect(doc,assertStopped); }
    finally { switching = false; }
  }
  async function confirmAndSelect(doc,assertStopped) {
    if(doc?.schema!=='surfcore.kernel/1' || typeof doc.id !== 'string' || !/^[a-z][a-z0-9.-]{1,79}$/.test(doc.id) || doc.id==='builtin' || typeof doc.name!=='string' || !doc.name.trim() || doc.name.length>80 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(doc.name) || typeof doc.source!=='string' || !doc.source.trim() || Buffer.byteLength(doc.source)>800000) throw Error('内核包声明无效');
    const digest=hash(doc.source);assertStopped();
    // The desktop owner confirms the exact source digest outside the HTTP request.
    const message=`安装此内核后，它会以本机 DSH 的权限执行。仅安装你信任的作者提供的内核。\n\n${doc.name}（${doc.id}）\nSHA-256 ${digest}\n\n切换到此内核？`;
    await confirmInstall(message);
    assertStopped();fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,digest+'.mjs');
    if(!fs.existsSync(file)) fs.writeFileSync(file,doc.source,{flag:'wx',mode:0o600,flush:true});
    if(hash(fs.readFileSync(file))!==digest) throw Error('内核包内容发生变化');
    return save({id:doc.id,name:doc.name,digest});
  }
  async function create(options,defaultFactory) {
    const p=selected();if(p.id==='builtin') return defaultFactory(options);
    const file=path.join(dir,p.digest+'.mjs');if(hash(fs.readFileSync(file))!==p.digest) throw Error('内核文件与安装摘要不符');
    const {createKernel}=await import(pathToFileURL(file).href);
    const instance=await createKernel({...options,stateDir:path.join(dir,'data',hash(p.id))},{defaultFactory});
    if(!instance?.memory || !instance?.voice || ['load','save','snapshot','respond','subscribeMemory'].some(k=>typeof instance[k]!=='function')) throw Error('内核未实现宿主接口');
    return instance;
  }
  return {selected,install,create,restore() { assertIdle(); return save(builtin); }};
}
