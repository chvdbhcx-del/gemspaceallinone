# «Черновик» of the app at $Exe on a real Windows desktop: opens it by its button, uses it with the mouse and the
# keyboard, saves pictures to $Out. What is checked comes out as notices; a failed check fails the run at the end.
param([string]$Out, [string]$Exe)
$ErrorActionPreference = 'Stop'
trap { "::error::the script stopped at line $($_.InvocationInfo.ScriptLineNumber): $_"; exit 1 }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class W {
  public struct R { public int L, T, Rt, B; }
  delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  static bool Cloaked(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, int d, UIntPtr e);
  public static List<int[]> Of(int pid) {
    var all = new List<int[]>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); R r;
      if (p == pid && IsWindowVisible(h) && !Cloaked(h) && GetWindowRect(h, out r) && r.Rt - r.L > 20) all.Add(new[] { r.L, r.T, r.Rt - r.L, r.B - r.T });
      return true; }, IntPtr.Zero);
    return all;
  }
}
'@
New-Item -ItemType Directory -Force $Out | Out-Null
$script:bad = 0
function Check($ok, $what) { if ($ok) { "::notice::ok: $what" } else { $script:bad++; "::error::failed: $what" } }
function Shot($name, $r) {
  if (-not $r) { $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $r = 0, 0, $s.Width, $s.Height }
  $b = New-Object Drawing.Bitmap $r[2], $r[3]
  $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($r[0], $r[1], 0, 0, $b.Size); $g.Dispose()
  $b.Save("$Out/$name.png"); $b.Dispose()
}
function Move-To($x, $y) { [W]::SetCursorPos($x, $y) | Out-Null; Start-Sleep -Milliseconds 120 }
function Click($x, $y, [switch]$Right) {
  Move-To $x $y
  $d, $u = if ($Right) { 8, 16 } else { 2, 4 }
  [W]::mouse_event($d, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [W]::mouse_event($u, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 700
}
function Drag([int]$x, [int]$y, [int]$dx, [int]$dy) {
  Move-To $x $y; [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 250
  1..12 | ForEach-Object { [W]::SetCursorPos($x + [int]($dx * $_ / 12), $y + [int]($dy * $_ / 12)) | Out-Null; Start-Sleep -Milliseconds 40 }
  [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 900
}
# down and up at once, before Windows can begin to move a window: after it 0.1.329 ignored every drag and resize
function Tap($x, $y) {
  Move-To $x $y; Start-Sleep -Milliseconds 300
  [W]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep 1
}
function Bubble { , ([W]::Of($app.Id) | Where-Object { $_[2] -lt 150 -and $_[3] -lt 150 } | Select-Object -First 1) }
function Panel { , ([W]::Of($app.Id) | Where-Object { $_[2] -ge 330 -and $_[2] -lt 700 -and $_[3] -ge 330 -and $_[3] -lt 760 } | Select-Object -First 1) }
function Menu { , ([W]::Of($app.Id) | Where-Object { $_[2] -eq 362 -and $_[3] -lt 330 } | Select-Object -First 1) }
function Around($r, $m = 14) { , @(($r[0] - $m), ($r[1] - $m), ($r[2] + 2 * $m), ($r[3] + 2 * $m)) }

$data = "$env:APPDATA/app.gemspace.allinone"
New-Item -ItemType Directory -Force "$data/draft-files/f1" | Out-Null
Copy-Item "$PSScriptRoot/draft-notes.json" "$data/draft.json"
[IO.File]::WriteAllBytes("$data/draft-files/f1/Прайс декабрь.pdf", (New-Object byte[] 1258291))
Start-Process notepad
$app = Start-Process $Exe -PassThru
$b = $null
foreach ($i in 1..60) { Start-Sleep 1; $b = Bubble; if ($b) { break } }
"windows: " + (([W]::Of($app.Id) | ForEach-Object { $_ -join ',' }) -join ' | ')
Start-Sleep 5
Shot '1-desktop'
Check ($null -ne $b) 'the round button is on the screen'
if (-not $b) { exit 1 }
Check ($b[2] -eq 68 -and $b[3] -eq 68) "the button's window is 68x68 (it is $($b[2])x$($b[3]))"
Shot '2-button' (Around $b 40)

# its menu
Click ($b[0] + 34) ($b[1] + 34) -Right
Start-Sleep 3 # its window is made now
$n = Menu
Check ($n -and $n[3] -eq 225 -and [Math]::Abs($n[1] + $n[3] - $b[1]) -lt 3) "a right click opens the menu above the button ($($n -join ','))"
Shot '3-button-menu'

Click ($b[0] + 34) ($b[1] + 34); Start-Sleep 2
$p = Panel
Check ($null -eq (Menu)) 'a click elsewhere closes the menu'
Check ($null -ne $p) 'a click on the button opens the notes'
Shot '4-open'
if (-not $p) { exit 1 }
Shot '5-notes' (Around $p)
Check ([Math]::Abs($p[0] + $p[2] - $b[0] - $b[2]) -lt 3 -and [Math]::Abs($p[1] + $p[3] - $b[1]) -lt 3) "the notes open next to the button ($($p -join ',') and $($b -join ','))"
Check ($p[2] -eq 396 -and $p[3] -eq 576) "the window of notes is 396x576 (it is $($p[2])x$($p[3]))"

# the buttons of a note come when the mouse is on it
Move-To ($p[0] + 150) ($p[1] + 460); Start-Sleep -Milliseconds 500
Click ($p[0] + 274) ($p[1] + 448)
$text = [Windows.Forms.Clipboard]::GetText()
Check ($text -like 'Добрый день!*') "a note is copied (the clipboard: $($text.Length) characters)"
Shot '6-copied' (Around $p)
Move-To ($p[0] + 150) ($p[1] + 385); Start-Sleep -Milliseconds 500
Click ($p[0] + 300) ($p[1] + 381)
$files = [Windows.Forms.Clipboard]::GetFileDropList()
Check ($files.Count -eq 1 -and (Test-Path -LiteralPath $files[0]) -and $files[0].EndsWith('Прайс декабрь.pdf')) "a file is copied as a file ($($files.Count))"

Start-Sleep 4
Move-To ($p[0] + 200) ($p[1] + 300)
[W]::mouse_event(0x800, 0, 0, 60, [UIntPtr]::Zero); Start-Sleep 1
Shot '7-scrolled' (Around $p)
Click ($p[0] + 119) ($p[1] + 35) -Right
Shot '8-topic-menu' (Around $p)
[Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep -Milliseconds 500
Check ($null -ne (Panel)) 'Esc in the menu closes only the menu'
# a note's menu: «Аккаунт» is its fourth item
Click ($p[0] + 60) ($p[1] + 460) -Right
Shot '8a-note-menu' (Around $p)
[Windows.Forms.SendKeys]::SendWait('{DOWN}{DOWN}{DOWN}{ENTER}'); Start-Sleep 1
Shot '8b-note-account' (Around $p)
[Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep -Milliseconds 500
Check ($null -ne (Panel)) 'Esc in the menu of a note closes only the menu'

1..3 | ForEach-Object { Tap ($p[0] + 27) ($p[1] + 35); Tap ($p[0] + 10) ($p[1] + 10) }
$t = Panel
Check ($t -and ($t -join ',') -eq ($p -join ',')) "quick clicks on the dots and the corner leave the window as it is ($($t -join ','))"
Drag ($p[0] + 10) ($p[1] + 10) -140 -60
$q = Panel
Check ($q -and $q[2] -gt $p[2] + 60 -and $q[3] -gt $p[3] + 20) "the corner resizes the window after them ($($q -join ','))"
Shot '9-resized' (Around $q)
Drag ($q[0] + 27) ($q[1] + 35) -160 -20
$m = Panel
Check ($m -and [Math]::Abs($m[0] - $q[0] + 160) -lt 12) "the dots drag the window ($($m -join ','))"

Click ($m[0] + 200) ($m[1] + $m[3] - 38)
[Windows.Forms.Clipboard]::SetText('Новая заметка с Windows'); [Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 400
[Windows.Forms.SendKeys]::SendWait('{ENTER}'); Start-Sleep 2
Check ((Get-Content "$data/draft.json" -Raw -Encoding utf8) -match 'Новая заметка с Windows') 'Enter saves a note'
# pictures: a copied one, three files copied in Explorer, and «Paste» of the field's own menu
function Notes { , @((Get-Content "$data/draft.json" -Raw -Encoding utf8 | ConvertFrom-Json).doc.notes) }
function Picture($color) {
  $i = New-Object Drawing.Bitmap 640, 420; $g = [Drawing.Graphics]::FromImage($i); $g.Clear($color)
  $g.FillEllipse([Drawing.Brushes]::White, 220, 110, 200, 200); $g.Dispose(); $i
}
$was = (Notes).Count
[Windows.Forms.Clipboard]::SetImage((Picture 'SteelBlue')); [Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep 3
$n = Notes
Check ($n.Count -eq $was + 1 -and $n[-1].files.Count -eq 1 -and (Test-Path -LiteralPath $n[-1].files[0].path)) "Ctrl+V of a copied picture makes a note ($($n[-1].files[0].name))"
$list = New-Object Collections.Specialized.StringCollection
foreach ($c in 'IndianRed', 'SeaGreen', 'Goldenrod') { $f = "$env:TEMP/$c.png"; (Picture $c).Save($f); $list.Add((Resolve-Path $f).Path) | Out-Null }
[Windows.Forms.Clipboard]::SetFileDropList($list); [Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep 3
$n = Notes
Check ($n.Count -eq $was + 2 -and $n[-1].files.Count -eq 3) "three files pasted together are one note ($($n[-1].files.Count))"
Shot '9a-pasted' (Around $m)
Move-To ($m[0] + 150) ($m[1] + $m[3] - 110); Start-Sleep -Milliseconds 500
Shot '9b-pack' (Around $m)
[Windows.Forms.Clipboard]::SetImage((Picture 'SlateBlue'))
Click ($m[0] + 200) ($m[1] + $m[3] - 38) -Right
Start-Sleep 1; Shot '9c-field-menu'
[Windows.Forms.SendKeys]::SendWait('p'); Start-Sleep 3
Check ((Notes).Count -eq $was + 3) '«Paste» of the menu of the field takes a picture too'
[Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep 1
Check ($null -eq (Panel)) 'Esc closes the window'

Drag ($b[0] + 34) ($b[1] + 34) -300 -250
$c = Bubble
# (the first step of the mouse, 25 pixels here, only tells a drag from a click)
Check ($c -and [Math]::Abs($c[0] - $b[0] + 300) -le 30 -and [Math]::Abs($c[1] - $b[1] + 250) -le 30) "the button is dragged ($($c -join ','))"
Check ($null -eq (Panel)) 'a drag does not open the notes'
Click ($c[0] + 34) ($c[1] + 34); Start-Sleep 1
$r = Panel
Check ($r -and $r[2] -eq $q[2] -and $r[3] -eq $q[3]) "the size is remembered ($($r -join ','))"
Shot '10-reopened'

# «only in Hivo Space»: the second item of the button's menu; then Notepad, whose left edge looks out from behind
# (the notes lie over the button here, so they close first)
[Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep 1
Click ($c[0] + 34) ($c[1] + 34) -Right
[Windows.Forms.SendKeys]::SendWait('{DOWN}{DOWN}{ENTER}'); Start-Sleep 1
Shot '11-menu'
Check ((Get-Content "$data/state.json" -Raw -Encoding utf8) -match '"draft_here":\s*true') 'the menu turns «only in Hivo Space» on'
Click ($c[0] + 34) ($c[1] + 34); Start-Sleep 1
Check ((Bubble) -and (Panel)) 'only in Hivo Space: the button and the notes stay while it is in front'
Click 98 300; Start-Sleep 1
Shot '12-another-program'
Check (-not (Bubble) -and -not (Panel)) 'another program in front: neither is on the screen'
Click 800 830; Start-Sleep 1
Shot '13-back'
Check ((Bubble) -and (Panel)) 'back in Hivo Space: both are there again'

# «Esc always closes the notes»: the third item; then Esc with Hivo Space's own window in front
Check ($null -ne (Panel)) 'the notes are open'
[Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep 1
Check ($null -ne (Panel)) 'without the setting Esc in Hivo Space leaves the notes open'
# (they lie over the button: Esc in them closes them)
$o = Panel
Click ($o[0] + 200) ($o[1] + $o[3] - 38)
[Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep 1
Click ($c[0] + 34) ($c[1] + 34) -Right
[Windows.Forms.SendKeys]::SendWait('{DOWN}{DOWN}{DOWN}{ENTER}'); Start-Sleep 1
[Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep 1
Check ($null -eq (Menu)) 'Esc closes the menu'
Click ($c[0] + 34) ($c[1] + 34); Start-Sleep 1
Click 800 830; Start-Sleep 1
Check ($null -ne (Panel)) 'the notes are open, Hivo Space has the keyboard'
[Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep 1
Check ($null -eq (Panel)) 'with the setting Esc in Hivo Space closes the notes'

# with accounts: the app again, two of them in its file, and one is given to the last note
Stop-Process -Id $app.Id -Force; Start-Sleep 3
$st = Get-Content "$data/state.json" -Raw -Encoding utf8 | ConvertFrom-Json -AsHashtable
$st.accounts = @(@{ id = 'shot1'; name = 'Анна'; color = '#1e88e5' }, @{ id = 'shot2'; name = 'Продажи'; color = '#8e24aa' })
$st.settings.draft_here = $false
[IO.File]::WriteAllText("$data/state.json", ($st | ConvertTo-Json -Depth 20))
$app = Start-Process $Exe -PassThru
$b = $null
foreach ($i in 1..60) { Start-Sleep 1; $b = Bubble; if ($b) { break } }
Start-Sleep 8
if ($b) { Click ($b[0] + 34) ($b[1] + 34); Start-Sleep 3 }
$p = Panel
Check ($null -ne $p) 'the notes open with accounts in the app'
if ($p) {
  # the last note is a picture, its menu has no «Edit»: «Account» is the third item
  Click ($p[0] + 60) ($p[1] + $p[3] - 100) -Right
  [Windows.Forms.SendKeys]::SendWait('{DOWN}{DOWN}{ENTER}'); Start-Sleep 1
  Shot '14-accounts' (Around $p)
  # «back», «no account», the first, the second
  [Windows.Forms.SendKeys]::SendWait('{DOWN}{DOWN}{DOWN}{ENTER}'); Start-Sleep 2
  Shot '15-account-chosen' (Around $p)
  Check (((Get-Content "$data/draft.json" -Raw -Encoding utf8 | ConvertFrom-Json).doc.notes | Where-Object { $_.from.acc -eq 'shot2' }).Count -eq 1) 'the note keeps the account chosen for it'
  # several: «Select» is the fourth item of a note with a file, then «Select all», «Account», the second account
  Start-Sleep 5 # the message with «Undo» lies over the last note
  Click ($p[0] + 60) ($p[1] + $p[3] - 100) -Right
  [Windows.Forms.SendKeys]::SendWait('{DOWN}{DOWN}{DOWN}{ENTER}'); Start-Sleep 1
  Click ($p[0] + $p[2] - 95) ($p[1] + $p[3] - 83)
  Shot '16-selected' (Around $p)
  Click ($p[0] + 80) ($p[1] + $p[3] - 38); Start-Sleep 1
  [Windows.Forms.SendKeys]::SendWait('{DOWN}{DOWN}{DOWN}{ENTER}'); Start-Sleep 2
  Shot '17-all-with-account' (Around $p)
  $n = Notes
  Check ($n.Count -gt 3 -and @($n | Where-Object { $_.from.acc -ne 'shot2' }).Count -eq 0) "one account is given to all $($n.Count) notes"
}
exit [int]($script:bad -gt 0)
