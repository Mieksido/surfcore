// Desktop-owned, first-time binding. The HTTP layer may open the window but cannot supply a grant.
import path from 'node:path';
import {execFile} from 'node:child_process';
import {lstat} from 'node:fs/promises';

// The native dialog records the local owner’s consent. The page only receives a receipt.
export const ownerFileFunctions = String.raw`
function Save-FirstBinding($target) {
  if ([IO.Path]::GetFileName($target) -cne 'nexus-owner.json') {throw '授权目标无效。'}
  $doc = [ordered]@{schema='surfcore.nexus-owner/2';run=$true}
  $bytes = [Text.Encoding]::UTF8.GetBytes(($doc | ConvertTo-Json -Depth 5 -Compress))
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
  $parent = [IO.Path]::GetDirectoryName($target)
  $temp = [IO.Path]::Combine($parent, [IO.Path]::GetRandomFileName())
  $owned = $false
  try {
    $stream = [IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    $owned = $true
    try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
    [IO.File]::Move($temp,$target)
  } finally { if ($owned -and [IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}`;

export const ownerWindowScript = String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
$settings=[Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName PresentationFramework
` + ownerFileFunctions + String.raw`
$message='允许自主意识在这台电脑上持续运行？它会使用当前人格卡，并将分析所需的普通记忆交给大脑中选定的会话模型。适用于所有来源，重启或换模型后继续有效。工具执行仍按各自权限处理。'
$answer=[Windows.MessageBox]::Show($message,'SurfCore · 授权自主意识运行','YesNo','Question','No')
if ($answer -eq 'Yes') {Save-FirstBinding $settings.target; [Console]::Write('saved')} else {[Console]::Write('cancelled')}`;

function openWindow(payload,signal) {
  const exe=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const args=['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(ownerWindowScript,'utf16le').toString('base64')];
  return new Promise((resolve,reject)=>{
    const child=execFile(exe,args,{windowsHide:true,signal,encoding:'utf8',maxBuffer:16384},(error,out)=>{
      if (error || !['saved','cancelled'].includes(out)) reject(new Error('owner window unavailable'));
      else resolve(out);
    });
    child.stdin.on('error',()=>{}); // execFile reports early process exit through its callback.
    child.stdin.end(JSON.stringify(payload));
  });
}

export function ownerSetupWindow({file,external,ready,open=openWindow,platform=process.platform}) {
  let active,closed=false;
  const failure=(status,code,message)=>({status,body:{ok:false,error:{code:'nexus.setup.'+code,message,hint:'返回内核首页刷新后核对。',retryable:true}}});
  return {
    async show(body,signal) {
      if (body?.constructor!==Object || Object.keys(body).length) return failure(422,'input','请在本机窗口确认运行授权。');
      if (closed || platform!=='win32') return failure(503,'unavailable','请在 Windows 桌面打开人格设置。');
      if (active) return failure(409,'busy','本机人格窗口已打开。');
      const controller=active=new AbortController();
      const lifetime=AbortSignal.any([signal,controller.signal]);
      try {
        const existing=await lstat(file).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
        if (existing || external()) return failure(409,'existing','本机已有授权资料，请查看现有绑定。');
        lifetime.throwIfAborted();
        const result=await open({target:file},lifetime);
        if (result==='saved') await ready();
        return {status:200,body:{ok:true,data:{result}}};
      } catch {
        if (lifetime.aborted) {
          const fileState=await lstat(file).then(()=> 'present',err=>err.code==='ENOENT'?'absent':'unknown');
          if (fileState==='absent') return {status:200,body:{ok:true,data:{result:'cancelled'}}};
        }
        return failure(503,'unavailable','人格设置窗口已中断或无法打开，请刷新核对绑定状态。');}
      finally {active=undefined;}
    },
    close(){closed=true;active?.abort();},
  };
}
