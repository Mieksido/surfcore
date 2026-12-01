import { execFile } from 'node:child_process';
import { join, win32 } from 'node:path';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const dialog = folder => String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()
$owner=New-Object Windows.Forms.Form
$pick=New-Object Windows.Forms.${folder ? 'FolderBrowserDialog' : 'OpenFileDialog'}
try {
  $owner.TopMost=$true
  $owner.ShowInTaskbar=$false
  ${folder ? "$pick.Description='选择模型目录'" : String.raw`$pick.Title='选择模型 ZIP 包'
  $pick.Filter='模型包 (*.zip)|*.zip'
  $pick.CheckFileExists=$true
  $pick.Multiselect=$false`}
  if ($pick.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK) { [Console]::Write($pick.${folder ? 'SelectedPath' : 'FileName'}) }
} finally { $pick.Dispose(); $owner.Dispose() }`;

async function chooseFile(signal, folder) {
  if (process.platform !== 'win32') throw new Error('Windows desktop required');
  const exe = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const { stdout } = await runFile(exe, ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand',
    Buffer.from(dialog(folder), 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, signal });
  return stdout;
}

export function modelPathWindow(folder = false, pick = chooseFile) {
  let busy = false;
  const failure = (status, code, message, hint) => ({ status, body: { ok: false, error: { code, message, hint, retryable: true } } });
  return async function open(_body, signal) {
    if (busy) return failure(409, 'senses.picker.busy', '已有选文件窗口打开。', '请先完成当前选择。');
    busy = true;
    try {
      const path = await pick(signal, folder);
      if (signal.aborted || !path) return { status: 200, body: { ok: true, data: { cancelled: true } } };
      if (!win32.isAbsolute(path) || (!folder && win32.extname(path).toLowerCase() !== '.zip')) {
        return failure(422, 'senses.picker.type', folder ? '请选择本机目录。' : '请选择 ZIP 模型包。', '再次点击「浏览文件」，选择下载好的模型包。');
      }
      return { status: 200, body: { ok: true, data: { path } } };
    } catch {
      if (signal.aborted) return { status: 200, body: { ok: true, data: { cancelled: true } } };
      return failure(503, 'senses.picker.unavailable', '系统文件窗口无法打开。', '请回到 Windows 桌面，再点「浏览文件」。');
    } finally { busy = false; }
  };
}

export function senseZipWindow(pick) { return modelPathWindow(false, pick); }
