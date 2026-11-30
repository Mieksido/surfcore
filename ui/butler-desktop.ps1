# Windows presentation for one host-bound interception. stdin/stdout are private pipes to its owner.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$first = [Console]::ReadLine()
if (!$first) { return }
$eventData = $first | ConvertFrom-Json
if ($eventData.type -ne 'show') { return }
Add-Type -AssemblyName PresentationFramework
[xml]$layout = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Title="奥可缇维亚 · 管家提醒" Width="436" SizeToContent="Height" WindowStyle="None" ResizeMode="NoResize" WindowStartupLocation="Manual" ShowInTaskbar="False" ShowActivated="False" Topmost="True" Background="Transparent" AllowsTransparency="True" FontFamily="Microsoft YaHei UI" Foreground="#342A40" UseLayoutRounding="True">
  <Window.Resources>
    <Style TargetType="Button">
      <Setter Property="Background" Value="#5E4874"/>
      <Setter Property="Foreground" Value="#FFF6E8"/>
      <Setter Property="BorderBrush" Value="#45345A"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Padding" Value="18,6"/>
      <Setter Property="Margin" Value="0,4,6,0"/>
      <Setter Property="FontSize" Value="13.5"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Grid>
              <Border x:Name="Ring" CornerRadius="17" BorderBrush="#B9A1DC" BorderThickness="2" Visibility="Collapsed"/>
              <Border x:Name="Face" CornerRadius="15" Margin="2" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}" Padding="{TemplateBinding Padding}">
                <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center" RecognizesAccessKey="True"/>
              </Border>
            </Grid>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="Face" Property="Background" Value="#715A8A"/></Trigger>
              <Trigger Property="IsPressed" Value="True"><Setter TargetName="Face" Property="Background" Value="#45345A"/></Trigger>
              <Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="Ring" Property="Visibility" Value="Visible"/></Trigger>
              <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.5"/><Setter Property="Cursor" Value="Arrow"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>
  <!-- 外圈留白给阴影；阴影单独一层，避免文字跟着变糊 -->
  <Grid Margin="10,8,10,14">
    <Border CornerRadius="14" Background="#FBF3E3">
      <Border.Effect><DropShadowEffect Color="#1A1028" BlurRadius="18" ShadowDepth="3" Direction="270" Opacity="0.38"/></Border.Effect>
    </Border>
    <Border CornerRadius="14" BorderBrush="#5E4874" BorderThickness="2" Padding="1">
      <Border CornerRadius="12" BorderBrush="#E3D3F2" BorderThickness="1" Padding="14,13,16,14">
        <Border.Background>
          <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
            <GradientStop Color="#FDF7EC" Offset="0"/>
            <GradientStop Color="#F7EDD6" Offset="1"/>
          </LinearGradientBrush>
        </Border.Background>
        <Grid>
          <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
          <!-- 章鱼娘小徽记：淡紫圆底 + 一笔卷起的触手 -->
          <Grid Width="40" Height="40" Margin="0,1,13,0" VerticalAlignment="Top">
            <Ellipse Stroke="#CDB7E2" StrokeThickness="1.2">
              <Ellipse.Fill>
                <RadialGradientBrush GradientOrigin="0.35,0.3"><GradientStop Color="#FBF6FF" Offset="0"/><GradientStop Color="#E3D4F1" Offset="1"/></RadialGradientBrush>
              </Ellipse.Fill>
            </Ellipse>
            <Path Data="M 12,29 C 11,16 27,10 29,19 C 30.5,25.5 21.5,27 21,21.5" Stroke="#5E4874" StrokeThickness="2.6" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/>
            <Ellipse Width="2.6" Height="2.6" Fill="#ECD2A4" HorizontalAlignment="Left" VerticalAlignment="Top" Margin="15.5,19.5,0,0"/>
            <Ellipse Width="2.2" Height="2.2" Fill="#ECD2A4" HorizontalAlignment="Left" VerticalAlignment="Top" Margin="20,14.5,0,0"/>
          </Grid>
          <ScrollViewer Grid.Column="1" VerticalScrollBarVisibility="Auto"><StackPanel>
            <TextBlock x:Name="Heading" FontSize="16.5" FontWeight="SemiBold" Foreground="#45345A" TextWrapping="Wrap" Margin="0,1,0,0" Text="奥可缇维亚拦截了一次操作"/>
            <Rectangle Height="1" Margin="0,9,0,1">
              <Rectangle.Fill>
                <LinearGradientBrush StartPoint="0,0" EndPoint="1,0"><GradientStop Color="#C9B3DE" Offset="0"/><GradientStop Color="#ECD2A4" Offset="0.55"/><GradientStop Color="#00ECD2A4" Offset="1"/></LinearGradientBrush>
              </Rectangle.Fill>
            </Rectangle>
            <Button x:Name="Details" Content="查看详情" HorizontalAlignment="Left" Margin="0,7,0,0"/>
            <TextBlock x:Name="Status" Visibility="Collapsed" Margin="0,8,0,0" FontSize="12.5" Foreground="#66556E" TextWrapping="Wrap"/>
          </StackPanel></ScrollViewer>
        </Grid>
      </Border>
    </Border>
  </Grid>
</Window>
"@
$window = [Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($layout))
$details = $window.FindName('Details')
$status = $window.FindName('Status')
function Send-Message($message) { [Console]::WriteLine((ConvertTo-Json -InputObject $message -Compress)); [Console]::Out.Flush() }
function Show-Status([string]$text) {
    $status.Text = $text
    $status.Visibility = if ($text) { 'Visible' } else { 'Collapsed' }
}
function Return-FromCard { Send-Message @{type='fold'}; $window.Close() }
$cardState = @{ Opening = $false; NeedsWindow = $false; Unknown = $false; OpenError = '' }
function Update-DetailsButton {
    $details.IsEnabled = !$cardState.Opening -and !$cardState.Unknown
    $text = if ($cardState.Unknown) { '暂时无法核对提醒。' }
        elseif ($cardState.Opening -and $cardState.NeedsWindow) { '请切回发出提醒的那套 SurfCore 查看详情…' }
        elseif ($cardState.Opening) { '正在打开 SurfCore…' }
        else { $cardState.OpenError }
    Show-Status $text
}
function Update-Card($msg) {
    if ($msg.type -eq 'opened') {
        if ($msg.delivered) { $window.Close(); return }
        $cardState.Opening = $false
        $cardState.OpenError = '还没打开这条详情。请重试，或在 SurfCore 中查看管家提醒。'
    } elseif ($msg.type -eq 'state') {
        if (!$msg.unknown -and !$msg.present) { $window.Close(); return }
        $cardState.Unknown = [bool]$msg.unknown
    } else { return }
    Update-DetailsButton
}
function Resolve-SurfCoreDesktop($owner) {
    if (!$owner -or !$owner.executable) { return }
    [int]$ownerPid = $owner.ownerPid
    [int]$hostPid = $owner.hostPid
    if ($ownerPid -le 0 -or $hostPid -le 0 -or $ownerPid -eq $hostPid) { return }
    $hostProcess = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $hostPid" -OperationTimeoutSec 3
    if (!$hostProcess -or $hostProcess.ParentProcessId -ne $ownerPid -or $hostProcess.ExecutablePath -ne $owner.executable) { return }
    $desktop = [Diagnostics.Process]::GetProcessById($ownerPid)
    try {
        if ($desktop.SessionId -ne $hostProcess.SessionId -or $desktop.Path -ne $owner.executable) { return }
        # A reused PID cannot name a parent that started before this host.
        if ($desktop.StartTime.ToUniversalTime() -gt $hostProcess.CreationDate.ToUniversalTime()) { return }
        $handle = $desktop.MainWindowHandle
        if ($handle -ne [IntPtr]::Zero) { return $handle }
    } finally { $desktop.Dispose() }
}
function Initialize-DesktopWindowApi {
    if ('SurfCoreDesktopWindow' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SurfCoreDesktopWindow {
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
}
'@
}
function Open-SurfCore {
    try {
        if (!$env:SURFCORE_DESKTOP_OWNER) { return $false }
        $owner = ConvertFrom-Json -InputObject $env:SURFCORE_DESKTOP_OWNER
        $handle = Resolve-SurfCoreDesktop $owner
        if (!$handle) { return $false }
        Initialize-DesktopWindowApi
        [uint32]$windowOwner = 0
        $thread = [SurfCoreDesktopWindow]::GetWindowThreadProcessId($handle, [ref]$windowOwner)
        if (!$thread -or $windowOwner -ne $owner.ownerPid) { return $false }
        if ([SurfCoreDesktopWindow]::IsIconic($handle)) {
            $null = [SurfCoreDesktopWindow]::ShowWindowAsync($handle, 9) # SW_RESTORE
        }
        return [SurfCoreDesktopWindow]::SetForegroundWindow($handle)
    } catch { return $false }
}
function Start-Details {
    if ($cardState.Opening -or $cardState.Unknown) { return }
    $cardState.Opening = $true
    $cardState.NeedsWindow = $false
    $cardState.OpenError = ''
    Update-DetailsButton
    try {
        $cardState.NeedsWindow = !(Open-SurfCore)
        Send-Message @{type='details'}
        Update-DetailsButton
    } catch {
        $cardState.Opening = $false
        $cardState.OpenError = '未能打开 SurfCore，请从应用内查看管家提醒。'
        Update-DetailsButton
    }
}
$details.Add_Click({ Start-Details })
$window.Add_PreviewMouseRightButtonUp({ param($s,$e) $e.Handled=$true; Return-FromCard })
$window.Add_PreviewKeyDown({ param($s,$e) if ($e.Key -eq 'Escape') { $e.Handled=$true; Return-FromCard } })
$area = [Windows.SystemParameters]::WorkArea
$window.Width = [Math]::Min(436, $area.Width - 16)
$window.MaxHeight = $area.Height - 24
$window.Left = $area.Right - $window.Width - 12
$window.Add_SizeChanged({ $window.Top = [Math]::Max($area.Top, $area.Bottom - $window.ActualHeight - 12) })
$window.Add_ContentRendered({ Send-Message @{type='ready'} })
# The blocking pipe reader lives off the UI thread. Only the dispatcher touches the window.
$queue = [Collections.Concurrent.ConcurrentQueue[string]]::new()
$reader = [PowerShell]::Create()
$null = $reader.AddScript({ param($q) try { while ($null -ne ($line=[Console]::ReadLine())) { $q.Enqueue($line) } } finally { $q.Enqueue('') } }).AddArgument($queue)
$readTask = $reader.BeginInvoke()
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromMilliseconds(120)
$timer.Add_Tick({
    [string]$line = ''
    while ($queue.TryDequeue([ref]$line)) {
        if (!$line) { $window.Close(); break }
        try { Update-Card ($line | ConvertFrom-Json) } catch { $window.Close(); break }
        if (!$window.IsVisible) { break }
    }
})
# Closing the dispatcher also ends the process and its blocking input reader.
$timer.Start()
try { $null = $window.ShowDialog() } finally { $timer.Stop(); [Environment]::Exit(0) }
