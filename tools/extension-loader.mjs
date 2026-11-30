/** 既有宿主装配：只加载已安装且确认摘要的入口；不改变冻结运输协议。 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createExtensionSession } from './extension-session.mjs';
import { extensionFailure as fail } from './extension-inspect.mjs';

// 每个摘要使用完整独立目录；该目录内的入口和所有相对依赖共享同一代代码。
const loaded = new Map();
export function createInstalledExtensionSession({installer,installation,assemble,onEvent,timeoutMs}) {
  if(typeof assemble!=='function')throw Error('trusted assembly required');
  const row=structuredClone(installation);let loadIssue=null;
  const reject=(code,message)=>{loadIssue=fail('load.'+code,message,
    '保留安装包并核对摘要、可信装配及加载记录；更新过已加载代码时须重启宿主，不自动重新执行');throw Error(code);};
  function resolve(){
    const checked=installer.materializeCode(row);
    if(!checked.ok){loadIssue=checked;throw Error('installation');}return checked;
  }
  const session=createExtensionSession({installer,installation:row,onEvent,timeoutMs,preparePack:async()=>{
    const before=resolve(),url=pathToFileURL(path.join(before.directory,before.entry)).href;
    // Windows路径大小写归一，拒绝同一安装目录的缓存身份变更。
    const key=process.platform==='win32'?before.directory.toLowerCase():before.directory;
    const prior=loaded.get(key);
    if(prior&&prior.digest!==before.digest)reject('restart-required','此目录已加载另一份代码，当前进程不能混用新旧版本');
    if(prior?.failed)reject('restart-required','此目录前次代码加载失败，当前进程不自动重试');
    if(!prior){
      const record={digest:before.digest,failed:false,promise:null};loaded.set(key,record);
      record.promise=import(url).catch(()=>{record.failed=true;throw Error('import failed');});
    }
    let namespace;
    try{namespace=await loaded.get(key).promise;}catch{reject('import','扩展入口或依赖加载失败');}
    resolve();
    return ports=>assemble(namespace,ports,resolve());
  }});
  return {start:async options=>{const out=await session.start(options);return loadIssue?{...out,...loadIssue}:out;},
    stop:session.stop,deliver:session.deliver,status:()=>({...session.status(),...(loadIssue??{})})};
}
