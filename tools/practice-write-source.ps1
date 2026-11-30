# The parent supplies UTF-8 JSON on stdin. No model input is interpreted as PowerShell.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
. (Join-Path $PSScriptRoot 'practice-directory.ps1')
$root = [string]$request.root
$parts = @(([string]$request.file).Split('/'))
if ($root -notmatch '^[A-Za-z]:\\' -or $root -ne [IO.Path]::GetFullPath($root) -or $root -eq [IO.Path]::GetPathRoot($root)) { throw 'root' }
foreach ($part in $parts) {
  if (!$part -or $part.Length -gt 128 -or $part -match '[\x00-\x1f\\/:*?"<>|]|[. ]$|^(?i:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(\.|$)') { throw 'name' }
}
$bytes = [Convert]::FromBase64String($request.content)
$limit = [int64]$request.limitBytes
if ($limit -le 0 -or $bytes.LongLength -gt $limit) { throw 'quota' }
$hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToUpperInvariant()))
$mutex = [Threading.Mutex]::new($false, 'Local\SurfCorePractice-' + [BitConverter]::ToString($hash).Replace('-',''))
$held = $false
$pins = [Collections.Generic.Stack[Microsoft.Win32.SafeHandles.SafeFileHandle]]::new()
try {
  try { $held = $mutex.WaitOne(15000) } catch [Threading.AbandonedMutexException] { $held = $true }
  if (!$held) { throw 'busy' }
  Lock-SurfDirectoryChain $root $pins
  $dirs = [Collections.Generic.Stack[string]]::new(); $dirs.Push($root)
  $used = [int64]0
  while ($dirs.Count) {
    foreach ($entry in [IO.DirectoryInfo]::new($dirs.Pop()).EnumerateFileSystemInfos()) {
      if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'linked' }
      if ($entry -is [IO.DirectoryInfo]) { $pins.Push([SurfPracticeDirectory]::Pin($entry.FullName)); $dirs.Push($entry.FullName) }
      else { $used += $entry.Length }
      if ($bytes.LongLength -gt $limit - $used) { throw 'quota' }
    }
  }
  $parent = $root
  for ($i=0; $i -lt $parts.Count-1; $i++) {
    $parent = [IO.Path]::Combine($parent,$parts[$i]); [void][IO.Directory]::CreateDirectory($parent)
    $pins.Push([SurfPracticeDirectory]::Pin($parent))
  }
  $target = [IO.Path]::Combine($parent,$parts[-1])
  $file = [IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try { $file.Write($bytes,0,$bytes.Length); $file.Flush($true) } finally { $file.Dispose() }
  [Console]::WriteLine('saved')
} finally {
  while ($pins.Count) { $pins.Pop().Dispose() }
  if ($held) { $mutex.ReleaseMutex() }; $mutex.Dispose()
}
