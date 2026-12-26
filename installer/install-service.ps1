# PharmaDesk local server: install as a startup task + open the LAN ports.
# Run in PowerShell as Administrator on the cashier PC.
#   powershell -ExecutionPolicy Bypass -File install-service.ps1 -InstallDir "C:\PharmaDesk"
param(
  [string]$InstallDir = "C:\PharmaDesk",
  [int]$HttpPort = 8787,
  [int]$DiscoveryPort = 47801,
  [string]$TaskName = "PharmaDesk Server"
)

$ErrorActionPreference = "Stop"
# Node اللي جوه الحزمة الأول (الجهاز مش محتاج Node مثبت)، وبعده node النظام.
$bundled = Join-Path $InstallDir "node\node.exe"
$node = if (Test-Path $bundled) { $bundled } else { (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { throw "مفيش Node في الحزمة ولا مثبت على الجهاز. انسخ مجلد node جوه $InstallDir أو ثبّت Node 22 LTS." }

$server = Join-Path $InstallDir "src\server.mjs"
if (-not (Test-Path $server)) { throw "مش لاقي السيرفر في $server" }

# 1) Firewall: only the two ports the pharmacy needs, private profile only.
foreach ($rule in @(
  @{ Name = "PharmaDesk HTTP"; Port = $HttpPort; Proto = "TCP" },
  @{ Name = "PharmaDesk Discovery"; Port = $DiscoveryPort; Proto = "UDP" }
)) {
  Remove-NetFirewallRule -DisplayName $rule.Name -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName $rule.Name -Direction Inbound -Action Allow `
    -Protocol $rule.Proto -LocalPort $rule.Port -Profile Private,Domain | Out-Null
}

# 2) Startup task: runs before anyone signs in, restarts on failure.
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$server`"" -WorkingDirectory $InstallDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "تم. السيرفر شغال كخدمة عند بدء التشغيل، والبورتات $HttpPort/TCP و $DiscoveryPort/UDP مفتوحة على الشبكة الخاصة بس."
Write-Host "اختبار سريع: curl http://localhost:$HttpPort/health"
