import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {practiceIssue} from './practice-workspace.mjs';

const helper=fileURLToPath(new URL('./practice-system-quota.ps1',import.meta.url));
export async function practiceSystemQuota({root,limitBytes},apply=false) {
  if (process.platform!=='win32') return {state:'writer',bytes:limitBytes};
  const failure=()=>practiceIssue('system-quota','请核对系统配额服务和当前账户管理该目录的权限');
  const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,['-NoProfile','-NonInteractive','-File',helper],{windowsHide:true,timeout:15000,stdio:['pipe','pipe','ignore']});
    let output='';
    child.on('error',()=>reject(failure()));child.stdin.on('error',()=>reject(failure()));
    child.stdout.on('data',chunk=>{output+=chunk;if(output.length>4096)child.kill();});
    child.on('close',code=>{
      try {
        const {state,bytes,adjustable}=JSON.parse(output);
        if (code!==0 || !['writer','volume','directory','existing','available'].includes(state) || !Number.isSafeInteger(bytes) || bytes<=0 || bytes>limitBytes) throw failure();
        resolve({state,bytes,...(adjustable===true && {adjustable:true})});
      } catch {reject(failure());}
    });
    child.stdin.end(JSON.stringify({root,limitBytes,apply}));
  });
}

export function isSystemBound(quota,limitBytes) {
  return ['directory','volume'].includes(quota?.state) && Number.isSafeInteger(quota.bytes) && quota.bytes>0 && quota.bytes<=limitBytes;
}
