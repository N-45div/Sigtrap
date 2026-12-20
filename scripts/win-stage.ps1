param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('position', 'drag-wire', 'close-explorer')]
  [string]$Action,
  [string]$TitleMatch = '',
  [int]$TargetPid = 0,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 920,
  [int]$H = 980,
  [string]$WireMatch = '',
  [string]$HoverMatches = '',
  [int]$TimeoutSec = 10
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class WinStage {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int X, int Y);

  [DllImport("user32.dll")]
  public static extern bool GetCursorPos(out POINT lpPoint);

  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();

  [DllImport("user32.dll")]
  public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  public class WinInfo {
    public long Hwnd;
    public string Title;
    public string ClassName;
    public uint Pid;
  }

  public static void EnableDpiAwareness() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
    catch {
      try { SetProcessDPIAware(); } catch {}
    }
  }

  public static List<WinInfo> ListVisibleWindows() {
    var list = new List<WinInfo>();
    EnumWindows((hwnd, lParam) => {
      if (!IsWindowVisible(hwnd)) return true;
      var sb = new StringBuilder(512);
      GetWindowText(hwnd, sb, sb.Capacity);
      string title = sb.ToString();
      if (string.IsNullOrWhiteSpace(title)) return true;
      var cls = new StringBuilder(256);
      GetClassName(hwnd, cls, cls.Capacity);
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      list.Add(new WinInfo { Hwnd = hwnd.ToInt64(), Title = title, ClassName = cls.ToString(), Pid = pid });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@

[WinStage]::EnableDpiAwareness()

function Move-CursorSmooth([int]$ToX, [int]$ToY, [int]$Steps = 22, [int]$DelayMs = 14) {
  $pt = New-Object WinStage+POINT
  [void][WinStage]::GetCursorPos([ref]$pt)
  $fromX = $pt.X
  $fromY = $pt.Y
  for ($i = 1; $i -le $Steps; $i++) {
    $t = $i / [double]$Steps
    # Cubic ease-in-out
    $e = if ($t -lt 0.5) { 4 * $t * $t * $t } else { 1 - [Math]::Pow(-2 * $t + 2, 3) / 2 }
    $nx = [int][Math]::Round($fromX + ($ToX - $fromX) * $e)
    $ny = [int][Math]::Round($fromY + ($ToY - $fromY) * $e)
    [void][WinStage]::SetCursorPos($nx, $ny)
    Start-Sleep -Milliseconds $DelayMs
  }
}

if ($Action -eq 'position') {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  $found = $null
  while ((Get-Date) -lt $deadline) {
    $wins = [WinStage]::ListVisibleWindows()
    $found = $wins | Where-Object {
      ($TargetPid -gt 0 -and $_.Pid -eq $TargetPid) -or
      ($TitleMatch -and $_.Title.IndexOf($TitleMatch, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)
    } | Select-Object -First 1
    if ($found) { break }
    Start-Sleep -Milliseconds 150
  }
  if (-not $found) {
    @{ ok = $false; error = "Window not found: $TitleMatch" } | ConvertTo-Json -Compress
    exit 0
  }
  $hwnd = [IntPtr]$found.Hwnd
  [void][WinStage]::ShowWindow($hwnd, 9)
  [void][WinStage]::SetWindowPos($hwnd, [IntPtr]::Zero, $X, $Y, $W, $H, 0x0040)
  [void][WinStage]::SetForegroundWindow($hwnd)
  @{ ok = $true; hwnd = $found.Hwnd; title = $found.Title; className = $found.ClassName } | ConvertTo-Json -Compress
  exit 0
}

if ($Action -eq 'close-explorer') {
  $closed = 0
  try {
    $shell = New-Object -ComObject Shell.Application
    foreach ($win in @($shell.Windows())) {
      try {
        $url = [string]$win.LocationURL
        $name = [string]$win.LocationName
        if ($url -match 'sigtrap-bomb' -or $name -match 'DEFUSE ME|DEFUSED|BOOM') {
          $win.Quit()
          $closed++
        }
      } catch {}
    }
  } catch {}
  $wins = [WinStage]::ListVisibleWindows()
  foreach ($w in $wins) {
    if ($w.ClassName -eq 'CabinetWClass' -and (
      $w.Title -match 'DEFUSE ME|DEFUSED|BOOM|sigtrap-bomb'
    )) {
      [void][WinStage]::PostMessage([IntPtr]$w.Hwnd, 0x0112, [IntPtr]0xF060, [IntPtr]::Zero)
      $closed++
    }
  }
  @{ ok = $true; closed = $closed } | ConvertTo-Json -Compress
  exit 0
}

if ($Action -eq 'drag-wire') {
  try {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes

    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    $explorerWin = $null
    while ((Get-Date) -lt $deadline) {
      $wins = [WinStage]::ListVisibleWindows()
      $explorerWin = $wins | Where-Object {
        $_.ClassName -eq 'CabinetWClass' -and $_.Title -match 'DEFUSE ME'
      } | Select-Object -First 1
      if ($explorerWin) { break }
      Start-Sleep -Milliseconds 150
    }
    if (-not $explorerWin) {
      @{ ok = $false; error = 'Explorer DEFUSE ME window not found' } | ConvertTo-Json -Compress
      exit 0
    }

    $hwnd = [IntPtr]$explorerWin.Hwnd
    [void][WinStage]::SetForegroundWindow($hwnd)
    Start-Sleep -Milliseconds 220

    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    $itemCond = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::ListItem
    )

    $items = @()
    $lookupDeadline = (Get-Date).AddSeconds(4)
    while ((Get-Date) -lt $lookupDeadline) {
      $found = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $itemCond)
      if ($found -and $found.Count -ge 4) {
        $items = @()
        for ($i = 0; $i -lt $found.Count; $i++) {
          $el = $found.Item($i)
          $rect = $el.Current.BoundingRectangle
          if (-not $rect.IsEmpty -and $rect.Width -gt 20 -and $rect.Height -gt 10) {
            $items += [pscustomobject]@{
              Name = $el.Current.Name
              Cx   = [int][Math]::Round($rect.X + [Math]::Min(140, $rect.Width * 0.35))
              Cy   = [int][Math]::Round($rect.Y + ($rect.Height * 0.5))
            }
          }
        }
        if ($items.Count -ge 4) { break }
      }
      Start-Sleep -Milliseconds 200
    }

    $cutItem = $items | Where-Object { $_.Name -match 'CUT HERE' } | Select-Object -First 1
    $wireItem = $items | Where-Object { $_.Name.IndexOf($WireMatch, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 1

    if (-not $cutItem -or -not $wireItem) {
      @{
        ok = $false
        error = 'Could not locate wire or CUT HERE item via UIA'
        seen = ($items | ForEach-Object { $_.Name })
      } | ConvertTo-Json -Compress
      exit 0
    }

    # Hover over all wires briefly so viewers inspect them
    if ($HoverMatches) {
      foreach ($token in ($HoverMatches -split ',')) {
        $tok = $token.Trim()
        if (-not $tok) { continue }
        $hoverItem = $items | Where-Object { $_.Name.IndexOf($tok, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 1
        if ($hoverItem) {
          Move-CursorSmooth -ToX $hoverItem.Cx -ToY $hoverItem.Cy -Steps 18 -DelayMs 14
          Start-Sleep -Milliseconds 420
        }
      }
    }

    # Move onto offending wire, grab, drag smoothly to CUT HERE, release!
    Move-CursorSmooth -ToX $wireItem.Cx -ToY $wireItem.Cy -Steps 20 -DelayMs 14
    Start-Sleep -Milliseconds 180
    [WinStage]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero) # LEFTDOWN
    Start-Sleep -Milliseconds 160
    Move-CursorSmooth -ToX $cutItem.Cx -ToY $cutItem.Cy -Steps 32 -DelayMs 16
    Start-Sleep -Milliseconds 200
    [WinStage]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero) # LEFTUP

    @{
      ok = $true
      method = 'uia-drag'
      wireName = $wireItem.Name
      cutName = $cutItem.Name
      wirePoint = @($wireItem.Cx, $wireItem.Cy)
      cutPoint = @($cutItem.Cx, $cutItem.Cy)
    } | ConvertTo-Json -Compress
    exit 0
  } catch {
    @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
    exit 0
  }
}
