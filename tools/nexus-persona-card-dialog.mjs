// The helper owns all private text. Neither file paths nor edit drafts traverse HTTP.
export const cardDialogScript = String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$request=[Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName PresentationFramework
if ($request.mode -ne 'edit') {
  $pick=[Microsoft.Win32.OpenFileDialog]::new()
  $pick.Title='选择人格卡文件'
  $pick.Filter='UTF-8 文本 (*.md;*.txt;*.markdown)|*.md;*.txt;*.markdown'
  if ($pick.ShowDialog() -ne $true) {exit}
  try {
    $file=[IO.FileInfo]::new($pick.FileName)
    if ($file.Length -gt 192003 -or $file.Extension -notin @('.md','.markdown','.txt')) {throw 'file'}
    $text=[Text.UTF8Encoding]::new($false,$true).GetString([IO.File]::ReadAllBytes($file.FullName)) -replace '^\uFEFF',''
    $result=@{label=$file.Name;text=$text}
  } catch { $result=@{issue='file'} }
} else {
  [xml]$layout=@"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" Title="编辑当前人格卡" Width="720" Height="530" MinWidth="420" MinHeight="300" WindowStartupLocation="CenterScreen" Background="#101e31" Foreground="#dfedff" FontSize="15" FontFamily="Microsoft YaHei UI">
  <DockPanel Margin="18"><TextBlock DockPanel.Dock="Top" Name="Label" FontWeight="Bold" Margin="0,0,0,12"/><StackPanel DockPanel.Dock="Bottom" Orientation="Horizontal" HorizontalAlignment="Right" Margin="0,12,0,0"><Button IsCancel="True" Padding="14,5" Margin="0,0,8,0">取消</Button><Button Name="Save" Padding="14,5">保存修改</Button></StackPanel><TextBox Name="Draft" AcceptsReturn="True" AcceptsTab="True" VerticalScrollBarVisibility="Auto" TextWrapping="Wrap" Background="#152840" Foreground="#dfedff" CaretBrush="#a0ddff" Padding="10"/></DockPanel>
</Window>
"@
  $win=[Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($layout))
  $win.FindName('Label').Text=$request.label
  $draft=$win.FindName('Draft'); $draft.Text=$request.text
  $original=$draft.Text; $save=$win.FindName('Save')
  $draft.Add_TextChanged({$save.IsEnabled=$draft.Text.Trim().Length -gt 0 -and $draft.Text.Length -le 48000 -and $draft.Text -notmatch '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]'})
  $save.Add_Click({$win.DialogResult=$true})
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class SurfCardEditor { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int command); }'
  [void]$win.Dispatcher.BeginInvoke([Action]{[void][SurfCardEditor]::ShowWindow([Windows.Interop.WindowInteropHelper]::new($win).Handle,5); [void]$win.Activate(); [void]$draft.Focus()})
  if ($win.ShowDialog() -ne $true) {exit}
  $result=@{text=if ($draft.Text -ceq $original) {$request.text} else {$draft.Text}}
}
[Console]::Write(($result | ConvertTo-Json -Compress))`;
