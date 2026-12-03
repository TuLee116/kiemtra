<# : ---- Phan batch: tu chay lai chinh file nay bang PowerShell ----
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f='%~f0'; iex ((Get-Content -LiteralPath $f -Encoding UTF8) -join [char]10)"
exit /b
: ---- Het phan batch #>

# CHE DO THI TAP TRUNG (Windows)
# 1. Ghi nho Zalo/Viber dang mo, roi tat han (cua so cuoc goi Zalo PC khong bi "Khong lam phien" chan).
# 2. Tat thong bao (toast) cua Windows.
# 3. Cho den khi bam Enter (thi xong) hoac het gio toi da.
# 4. Bat lai thong bao va mo lai dung cac ung dung da tat.

$MaxMinutes = 120   # Tu dong khoi phuc sau so phut nay neu quen bam Enter

$ErrorActionPreference = 'SilentlyContinue'
$Host.UI.RawUI.WindowTitle = 'CHE DO THI - dung dong cua so nay khi dang thi'

# --- 1. Ghi nho va tat Zalo/Viber ---
$known = @{
  'Zalo'  = @("$env:LOCALAPPDATA\Programs\Zalo\Zalo.exe", "$env:LOCALAPPDATA\Zalo\Zalo.exe", "${env:ProgramFiles}\Zalo\Zalo.exe")
  'Viber' = @("$env:LOCALAPPDATA\Viber\Viber.exe", "${env:ProgramFiles}\Viber\Viber.exe")
}
$toReopen = @()
foreach ($name in $known.Keys) {
  $procs = Get-Process | Where-Object { $_.ProcessName -match $name }
  if (-not $procs) { continue }
  $main = $procs | Where-Object { $_.ProcessName -eq $name -and $_.Path } | Select-Object -First 1
  $path = if ($main) { $main.Path } else { $known[$name] | Where-Object { Test-Path $_ } | Select-Object -First 1 }
  if ($path) { $toReopen += $path }
  $procs | Stop-Process -Force
  Write-Host "Da tat $name"
}
if (-not $toReopen) { Write-Host 'Khong thay Zalo/Viber dang chay.' }

# --- 2. Tat thong bao Windows ---
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'
if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
$old = (Get-ItemProperty -Path $key -Name ToastEnabled).ToastEnabled
Set-ItemProperty -Path $key -Name ToastEnabled -Value 0 -Type DWord
Write-Host 'Da tat thong bao Windows.'

# --- 3. Cho thi xong ---
Write-Host ''
Write-Host '=============================================================='
Write-Host '  CHE DO THI DANG BAT. Hay mo trang thi va lam bai.'
Write-Host "  Thi xong: quay lai cua so nay va bam ENTER de khoi phuc."
Write-Host "  (Tu dong khoi phuc sau $MaxMinutes phut neu quen.)"
Write-Host '=============================================================='
$deadline = (Get-Date).AddMinutes($MaxMinutes)
try {
  while ((Get-Date) -lt $deadline) {
    if ([Console]::KeyAvailable) {
      $k = [Console]::ReadKey($true)
      if ($k.Key -eq 'Enter') { break }
    }
    Start-Sleep -Milliseconds 500
  }
} finally {
  # --- 4. Khoi phuc ---
  if ($null -eq $old) { Remove-ItemProperty -Path $key -Name ToastEnabled }
  else { Set-ItemProperty -Path $key -Name ToastEnabled -Value $old -Type DWord }
  Write-Host 'Da bat lai thong bao Windows.'
  foreach ($p in $toReopen) { Start-Process -FilePath $p; Write-Host "Da mo lai $p" }
  Write-Host 'Hoan tat. Cua so se tu dong trong 5 giay.'
  Start-Sleep -Seconds 5
}
