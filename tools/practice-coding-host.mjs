import {launchCodexTurn} from './practice-codex-session.mjs';
import {dshTurnReceipt} from './practice-coding-receipt.mjs';
import path from 'node:path';
import {access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {practiceIssue,samePracticeRoot} from './practice-workspace.mjs';

const runPicker = promisify(execFile);
const folderDialog = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$owner = New-Object System.Windows.Forms.Form
try {
  $owner.TopMost = $true
  $owner.ShowInTaskbar = $false
  $dialog.Description = '选择自主实践文件夹'
  $dialog.ShowNewFolderButton = $true
  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    [Console]::Write($dialog.SelectedPath)
  }
} finally { $dialog.Dispose(); $owner.Dispose() }`;

export async function pickPracticeFolder(signal) {
  if (process.platform !== 'win32') throw practiceIssue('picker.unavailable','请在 Windows 桌面宿主中选择文件夹');
  const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const args = ['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(folderDialog,'utf16le').toString('base64')];
  const {stdout} = await runPicker(exe, args, {signal,windowsHide:true,encoding:'utf8',timeout:300000});
  return stdout ? {path:stdout} : {cancelled:true};
}

export async function inspectDshSession(controller,cwd,sessionId,signal) {
  let projection;
  try { projection=await controller?.projections?.({sessionId},signal); } catch { return false; }
  const values=projection?.values;
  // DSH's approved permission mode takes precedence over a session sandbox/mode event.
  return projection?.kind==='sequenced' && values?.permissions?.currentValue==='danger-full-access' &&
    samePracticeRoot(cwd,values.workingDirectory);
}

async function findCodex() {
  const file=process.platform==='win32'?'codex.exe':'codex';
  for (const folder of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(folder) || path.resolve(folder)===process.cwd()) continue;
    const candidate=path.join(folder,file);
    try { await access(candidate,constants.X_OK); return candidate; } catch {}
  }
}
export function codingEngines(getSessionController, locate=findCodex, start=spawn, bindWriter=()=>{throw practiceIssue('boundary','宿主缺少受限写入入口');}) {
  return {
    dsh() {
      const controller=getSessionController();
      if (!controller?.create || !controller.prompt || typeof controller.follow !== 'function') return null;
      return async ({cwd,limitBytes,requireSystemQuota,existingSession,id,prompt,onSaved,assertCurrent,record,signal}) => {
        assertCurrent();
        const sessionId=existingSession ?? (await controller.create({cwd})).sessionId;
        if (typeof sessionId!=='string' || !sessionId) throw practiceIssue('receipt','会话编号未知，请在 DSH 核对');
        record('created',sessionId);
        const checkPermission=()=>inspectDshSession(controller,cwd,sessionId,AbortSignal.any([signal,AbortSignal.timeout(5000)]));
        const permitted=await checkPermission();
        assertCurrent();
        if (!permitted) {
          record('permission',sessionId);
          return;
        }
        assertCurrent();
        const instruction=await bindWriter({sessionId,cwd,limitBytes,requireSystemQuota,onSaved,assertCurrent,checkPermission,signal});
        assertCurrent();
        const accepted=await controller.prompt({sessionId,requestId:id,mode:'followup',content:[{type:'text',text:prompt+'\n'+instruction}]},AbortSignal.any([signal,AbortSignal.timeout(25000)]));
        record(accepted?.accepted===true?'submitted':'unknown',sessionId);
        if (accepted?.accepted===true)
          return {checkPermission,completion:dshTurnReceipt(controller,sessionId,id,signal)};
      };
    },
    async codex() {
      const executable=await locate();
      if (!executable) return null;
      return request => launchCodexTurn(start,executable,request);
    },
  };
}
