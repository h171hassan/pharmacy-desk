# PharmaDesk — تثبيت على جهاز الكاشير (ويندوز).
#
# الاستخدام (PowerShell كمسؤول، من جوّه مجلد الحزمة):
#   powershell -ExecutionPolicy Bypass -File install.ps1
#
# بيعمل إيه: ينسخ الملفات على C:\PharmaDesk، يجهّز قاعدة البيانات في
# C:\PharmaDeskData، يفتح البورتات على الشبكة الخاصة، ويسجّل السيرفر يشتغل
# مع بدء تشغيل الويندوز. مفيش إنترنت مطلوب في أي خطوة.
param(
  [string]$SourceDir = $PSScriptRoot,
  [string]$InstallDir = "C:\PharmaDesk",
  [string]$DataDir = "C:\PharmaDeskData",
  [int]$HttpPort = 8787,
  [int]$DiscoveryPort = 47801
)

$ErrorActionPreference = "Stop"
Write-Host "== PharmaDesk: تثبيت السيرفر المحلي =="

$node = Join-Path $SourceDir "node\node.exe"
if (-not (Test-Path $node)) { throw "مفيش node\node.exe جوه الحزمة ($SourceDir). الحزمة ناقصة." }
$server = Join-Path $SourceDir "src\server.mjs"
if (-not (Test-Path $server)) { throw "مفيش src\server.mjs جوه الحزمة ($SourceDir)." }

# ١) نسخ الملفات (من غير المساس ببيانات موجودة).
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Write-Host "بنسخ الملفات إلى $InstallDir ..."
foreach ($item in @("src", "vendor", "db", "scripts", "public", "installer", "node", "docs")) {
  $from = Join-Path $SourceDir $item
  if (-not (Test-Path $from)) { continue }
  Copy-Item -Recurse -Force -Path $from -Destination (Join-Path $InstallDir $item)
}
foreach ($file in @("package.json", "start.cmd", "VERSION")) {
  $from = Join-Path $SourceDir $file
  if (Test-Path $from) { Copy-Item -Force $from (Join-Path $InstallDir $file) }
}

# ٢) الإعدادات: مسار البيانات على قرص الجهاز (مش على الشبكة — SQLite بيرفض).
New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir "config") | Out-Null
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$cfgFile = Join-Path $InstallDir "config\server.json"
if (-not (Test-Path $cfgFile)) {
  @{
    host = "0.0.0.0"
    port = $HttpPort
    dataDir = $DataDir
    backupTargets = @()
  } | ConvertTo-Json | Set-Content -Encoding UTF8 $cfgFile
}
Write-Host "الإعدادات: $cfgFile (البيانات في $DataDir)"

# ٣) قاعدة البيانات أول مرة.
$env:PHARMADESK_CONFIG = $cfgFile
$dbFile = Join-Path $DataDir "pharmacy.db"
if (-not (Test-Path $dbFile)) {
  Write-Host "بنجهّز قاعدة البيانات ..."
  & $node (Join-Path $InstallDir "scripts\init-db.mjs")
  if ($LASTEXITCODE -ne 0) { throw "فشل تجهيز قاعدة البيانات (exit $LASTEXITCODE)" }
} else {
  Write-Host "قاعدة البيانات موجودة — مش بنلمسها."
}

# ٤) الخدمة + البورتات.
& powershell -ExecutionPolicy Bypass -File (Join-Path $InstallDir "installer\install-service.ps1") `
  -InstallDir $InstallDir -HttpPort $HttpPort -DiscoveryPort $DiscoveryPort

Write-Host ""
Write-Host "تم التثبيت. اختبار سريع:  curl http://localhost:$HttpPort/health"
Write-Host "افتح تطبيق PharmaDesk على الأجهزة التانية، وفي شاشة التفعيل اضغط «ابحث على الشبكة»."
