/** Only used when opening a local store left by an installer predating OS leases. */
import {execFileSync} from 'node:child_process';
import path from 'node:path';
export function legacyWriterExited(root, pid, writtenAt) {
  if (process.platform !== 'win32' || !/^[A-Za-z]:[\\/]/.test(root) || !Number.isSafeInteger(pid) || pid <= 0) return false;
  // Accept only local fixed disks. A PID from a shared volume cannot identify a writer on this host.
  const drive = root[0].toUpperCase();
  const probe = `$ErrorActionPreference='Stop'; if ([IO.DriveInfo]::new('${drive}').DriveType -ne 'Fixed') { exit 2 }; ` +
    `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($null -eq $p) { 'exited' } else { ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() }`;
  try {
    const exe = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const answer = execFileSync(exe,['-NoProfile','-NonInteractive','-Command',probe],{encoding:'utf8',windowsHide:true,timeout:5000}).trim();
    return answer === 'exited' || (/^\d+$/.test(answer) && Number(answer) > writtenAt + 2000);
  } catch { return false; }
}
