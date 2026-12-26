param([string]$TaskName = "PharmaDesk Server")
$ErrorActionPreference = "SilentlyContinue"
Stop-ScheduledTask -TaskName $TaskName
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
foreach ($n in @("PharmaDesk HTTP", "PharmaDesk Discovery")) { Remove-NetFirewallRule -DisplayName $n }
Write-Host "اتشال. قاعدة البيانات والنسخ الاحتياطية زي ما هي في مجلد البيانات."
