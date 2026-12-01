# No shell expansion of the owner-selected directory. Invoked through fixed stdin JSON.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$root = [string]$request.root
$limit = [int64]$request.limitBytes
if ($root -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($root) -ne $root -or $limit -le 0) { throw 'invalid settings' }
. (Join-Path $PSScriptRoot 'practice-directory.ps1')
$pins = [Collections.Generic.Stack[Microsoft.Win32.SafeHandles.SafeFileHandle]]::new()
try {
  Lock-SurfDirectoryChain $root $pins
  $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($root))
  $capacity = [int64]$drive.TotalSize
  function Report($state, $size, $adjustable=$false) {
    [Console]::WriteLine((@{ state=$state; bytes=$size; adjustable=$adjustable } | ConvertTo-Json -Compress))
  }
  $module = Join-Path $PSHOME 'Modules\FileServerResourceManager\FileServerResourceManager.psd1'
  if (!(Test-Path -LiteralPath $module -PathType Leaf)) {
    if ($capacity -le $limit) { Report 'volume' $capacity } else { Report 'writer' $limit }; return
  }
  Import-Module -Name $module -ErrorAction Stop
  # FSRM paths can contain wildcards. Always compare the returned path literally, and
  # decline mutation of a wildcard path rather than allowing a cmdlet to expand it.
  if ([Management.Automation.WildcardPattern]::ContainsWildcardCharacters($root)) { Report 'writer' $limit; return }
  $quota = @(Get-FsrmQuota -Path $root -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $root }) | Select-Object -First 1
  $managed = 'SurfCore practice directory quota'
  if ($request.apply -eq $true) {
    if (!$quota) { New-FsrmQuota -Path $root -Size $limit -Description $managed -ErrorAction Stop | Out-Null }
    elseif ($quota.Description -ceq $managed -and !$quota.Disabled -and !$quota.SoftLimit -and $quota.Size -ne $limit) {
      Set-FsrmQuota -Path $root -Size $limit -ErrorAction Stop | Out-Null
    }
    $quota = @(Get-FsrmQuota -Path $root -ErrorAction Stop | Where-Object { $_.Path -eq $root }) | Select-Object -First 1
  }
  if ($quota -and !$quota.Disabled -and !$quota.SoftLimit -and $quota.Size -gt 0 -and $quota.Size -le $limit) { Report 'directory' ([int64]$quota.Size) ($quota.Description -ceq $managed -and $quota.Size -ne $limit) }
  elseif ($capacity -le $limit) { Report 'volume' $capacity }
  elseif ($quota -and ($quota.Description -cne $managed -or $quota.Disabled -or $quota.SoftLimit)) { Report 'existing' $limit }
  else { Report 'available' $limit }
} finally {
  while ($pins.Count) { $pins.Pop().Dispose() }
}
