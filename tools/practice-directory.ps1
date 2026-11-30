Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class SurfPracticeDirectory {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
  [StructLayout(LayoutKind.Sequential)]
  struct HandleInfo {
    public uint attributes;
    public System.Runtime.InteropServices.ComTypes.FILETIME created, accessed, written;
    public uint volume, sizeHigh, sizeLow, links, indexHigh, indexLow;
  }
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool GetFileInformationByHandle(SafeFileHandle file, out HandleInfo info);
  public static SafeFileHandle Pin(string name) {
    var handle = CreateFile(name, 0x80, 3, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero);
    if (handle.IsInvalid) throw new IOException("directory unavailable");
    HandleInfo info;
    if (!GetFileInformationByHandle(handle, out info) || (info.attributes & 0x410) != 0x10) {
      handle.Dispose(); throw new IOException("linked directory");
    }
    return handle;
  }
}
"@

function Lock-SurfDirectoryChain($root, $pins) {
  $chain = [Collections.Generic.Stack[string]]::new()
  for ($d = [IO.DirectoryInfo]::new($root); $null -ne $d; $d = $d.Parent) { $chain.Push($d.FullName) }
  while ($chain.Count) { $pins.Push([SurfPracticeDirectory]::Pin($chain.Pop())) }
}
