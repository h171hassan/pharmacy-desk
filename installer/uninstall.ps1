# PharmaDesk — إلغاء التثبيت.
#
#   powershell -ExecutionPolicy Bypass -File uninstall.ps1
#   powershell -ExecutionPolicy Bypass -File uninstall.ps1 -RemoveData
#
# بيشيل المهمة والبورتات. البيانات (C:\PharmaDeskData) بتفضل زي ما هي إلا لو
# قلت -RemoveData صريح.
param(
  [string]$InstallDir = "C:\PharmaDesk",
  [string]$DataDir = "C:\PharmaDeskData",
  [switch]$RemoveData
)

$ErrorActionPreference = "Stop"
Write-Host "== PharmaDesk: إلغاء التثبيت =="

& powershell -ExecutionPolicy Bypass -File (Join-Path $InstallDir "installer\uninstall-service.ps1")

if (Test-Path $InstallDir) {
  Remove-Item -Recurse -Force $InstallDir
  Write-Host "اتشالت ملفات البرنامج من $InstallDir"
}

if ($RemoveData) {
  if (Test-Path $DataDir) {
    Remove-Item -Recurse -Force $DataDir
    Write-Host "اتشالت البيانات من $DataDir (بما فيها النسخ الاحتياطية)"
  }
} else {
  Write-Host "البيانات زي ما هي في $DataDir — امسحها بإيدك لو مش محتاجها."
}
