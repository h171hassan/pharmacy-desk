#!/usr/bin/env bash
# لقطات من تطبيق الويندوز شغال فعلًا تحت Wine + Xvfb.
#
# الحزمة اللي بتيجي من release-trial فيها: dist/PharmaDesk-Setup-X.exe
# و/أو pharmadesk-windows-portable.zip (فولدر محمول فيه PharmaDesk.exe + السيرفر).
# بنفضّ الـzip، بنشغّل السيرفر (node) على 8787، بنفتح التطبيق تحت Wine، وبنصوّر.
# لو مفيش exe أو اللقطة طلعت فاضية، السكربت بيفشل (exit 1) — مفيش «نجاح» كداب.
set -uo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
OUT="$ROOT/app/screenshots/windows"
mkdir -p "$OUT"
rm -f "$OUT"/W*.png
LOG=/tmp/win.log
: > "$LOG"
log() { echo "$*" | tee -a "$LOG"; }
fail() { log "FAILED: $*"; exit 1; }

export WINEPREFIX="${HOME}/.wine-pd"
export WINEDEBUG=-all
export LIBGL_ALWAYS_SOFTWARE=1
export DISPLAY=:99

# ---- ١) نفك الحزمة ----
if [ -f pkg/pharmadesk-windows-portable.zip ]; then
  mkdir -p pkg/portable
  unzip -q -o pkg/pharmadesk-windows-portable.zip -d pkg/portable || fail "unzip portable"
fi
find pkg -maxdepth 4 -type f \( -name '*.exe' -o -name 'server.mjs' \) | head -20 | tee -a "$LOG"

# اسم التطبيق في الحزمة المحمولة هو app/pharmacy_native.exe (مش PharmaDesk.exe).
EXE=$(find pkg -type f \( -name 'PharmaDesk.exe' -o -name 'pharmacy_native.exe' \) | head -1)
SETUP=$(find pkg -type f -iname '*Setup*.exe' | head -1)
log "exe=$EXE setup=$SETUP"

# ---- ٢) Xvfb ----
Xvfb :99 -screen 0 1280x800x24 >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!
sleep 2
wineboot -u >>"$LOG" 2>&1 || true
sleep 2

# ---- ٣) لو مفيش exe محمول، نسطّب الحزمة تحت Wine ----
if [ -z "$EXE" ] && [ -n "$SETUP" ]; then
  log "installing $SETUP"
  wine "$SETUP" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR='C:\PharmaDesk' >>"$LOG" 2>&1 || true
  sleep 25
  EXE=$(find "$WINEPREFIX/drive_c" -maxdepth 4 -name 'PharmaDesk.exe' 2>/dev/null | head -1)
  log "installed exe=$EXE"
fi
[ -n "$EXE" ] || fail "مفيش exe في الحزمة (المحتوى: $(ls pkg 2>/dev/null | tr '\n' ' '))"
APPDIR=$(dirname "$EXE")
PKG="$APPDIR"
# الحزمة المحمولة بتحط الـexe في app/ والسيرفر في الجذر — بنشغّل السيرفر من الجذر.
if [ ! -f "$PKG/src/server.mjs" ] && [ -f "$APPDIR/../src/server.mjs" ]; then
  PKG=$(cd "$APPDIR/.." && pwd)
fi
log "appdir=$APPDIR pkg=$PKG" 

# ---- ٤) السيرفر ----
if [ -f "$PKG/src/server.mjs" ]; then
  export PHARMADESK_CONFIG=/tmp/pd-win-config.json
  echo '{"dataDir":"/tmp/pd-win/data","port":8787}' > "$PHARMADESK_CONFIG"
  mkdir -p /tmp/pd-win/data
  NODE_BIN=node
  [ -x "$PKG/node/node.exe" ] && command -v wine >/dev/null && NODE_BIN="node"
  ( cd "$PKG" && $NODE_BIN scripts/init-db.mjs >>"$LOG" 2>&1 || true )
  ( cd "$PKG" && nohup $NODE_BIN src/server.mjs >>"$LOG" 2>&1 & )
  for i in $(seq 1 40); do
    if curl -sf http://127.0.0.1:8787/health >/dev/null 2>&1; then log "server up after ${i}s"; break; fi
    sleep 1
  done
  curl -s http://127.0.0.1:8787/health | head -c 200 | tee -a "$LOG"; echo | tee -a "$LOG"
else
  log "warn: server.mjs مش جوه الحزمة — التطبيق هيحاول يتصل بسيرفر خارجي"
fi

# ---- ٥) التطبيق + اللقطات ----
# مسار مطلق: wine بيشغّل من داخل فولدر التطبيق، فالمسار النسبي بيتلخبط.
EXE_ABS="$(cd "$APPDIR" && pwd)/$(basename "$EXE")"
log "exe_abs=$EXE_ABS"
( cd "$APPDIR" && wine "$EXE_ABS" >>"$LOG" 2>&1 & )
sleep 30

shot() {
  local name="$1"
  import -window root "$OUT/$name.png" 2>>"$LOG" || true
  [ -f "$OUT/$name.png" ] || { log "shot $name FAILED (no file)"; return 1; }
  # فحص إن اللقطة مش سودة/فاضية: المتوسط لازم يبقى > 1%
  local mean
  mean=$(identify -format '%[fx:mean*100]' "$OUT/$name.png" 2>/dev/null || echo 0)
  log "shot $name mean=${mean}"
  awk -v m="$mean" 'BEGIN{exit (m+0 > 1.0) ? 0 : 1}' || { log "shot $name BLANK"; return 1; }
}

shot "W1_launch" || fail "الشاشة الأولى طلعت فاضية — التطبيق مكتبش على Xvfb"
sleep 6
shot "W2_first_screen" || log "warn: W2 فاضية"

# ---- ننقر «جهاز رئيسي (السيرفر)» عشان نوصل لشاشة الدخول ونصوّرها ----
# الإحداثيات من قياس لقطة الشاشة الأولى (نافذة التطبيق جوه Xvfb ١٢٨٠×٨٠٠).
if command -v xdotool >/dev/null; then
  xdotool mousemove 650 362 click 1 >>"$LOG" 2>&1 || true
  sleep 4
  shot "W3_after_main_device_click" || log "warn: W3 فاضية"
  # إعداد أول مرة على ويندوز: بنعمل صيدلية اختبار بكلمة مرور معروفة
  # (مش محتاجين ملف باسورد المحاكي — ويندوز بيعمل قاعدته بنفسه).
  if true; then
    xdotool mousemove 640 330 click 1 >>"$LOG" 2>&1 || true
    sleep 1
    xdotool type --delay 40 'owner@e2e.local' >>"$LOG" 2>&1 || true
    sleep 1
    xdotool key Tab >>"$LOG" 2>&1 || true
    xdotool type --delay 40 "$(cat /tmp/pd-e2e/owner-password.txt)" >>"$LOG" 2>&1 || true
    sleep 1
    xdotool key Return >>"$LOG" 2>&1 || true
    sleep 8
    shot "W4_after_login" || log "warn: W4 فاضية"
    # أول تشغيل بيطلب إعداد الصيدلية — نملاه بقيم إنجليزي (xdotool مش بيكتب عربي).
    PW="${WINE_TEST_PW:-WineTest1234}"
    fill() { # fill X Y TEXT
      xdotool mousemove "$1" "$2" click 1 >>"$LOG" 2>&1 || true
      sleep 1
      xdotool type --delay 35 "$3" >>"$LOG" 2>&1 || true
      sleep 1
    }
    fill 650 216 'E2E Pharmacy'
    fill 650 392 'E2E Owner'
    fill 650 480 'owner@e2e.local'
    fill 650 568 "$PW"
    sleep 1
    xdotool mousemove 650 708 click 1 >>"$LOG" 2>&1 || true
    sleep 12
    shot "W5_after_setup" || log "warn: W5 فاضية"
    sleep 6
    shot "W6_home_or_login" || log "warn: W6 فاضية"
    # خطوة تانية في أول تشغيل: حساب الصيانة (اسم مستخدم + كلمة سر ١٢ حرف على الأقل).
    xdotool mousemove 650 333 click 1 >>"$LOG" 2>&1 || true; sleep 1
    xdotool type --delay 35 'e2eowner' >>"$LOG" 2>&1 || true; sleep 1
    xdotool mousemove 650 393 click 1 >>"$LOG" 2>&1 || true; sleep 1
    xdotool type --delay 35 'WineTest12345' >>"$LOG" 2>&1 || true; sleep 1
    xdotool mousemove 650 470 click 1 >>"$LOG" 2>&1 || true; sleep 1
    xdotool type --delay 35 'WineTest12345' >>"$LOG" 2>&1 || true; sleep 1
    xdotool mousemove 650 529 click 1 >>"$LOG" 2>&1 || true
    sleep 15
    shot "W7_after_maintenance_account" || log "warn: W7 فاضية"
    sleep 8
    shot "W8_final_screen" || log "warn: W8 فاضية"
    # دخول المالك بالحساب اللي اتعمل فوق → الرئيسية.
    xdotool mousemove 650 374 click 1 >>"$LOG" 2>&1 || true; sleep 1
    xdotool type --delay 35 'owner@e2e.local' >>"$LOG" 2>&1 || true; sleep 1
    xdotool mousemove 650 467 click 1 >>"$LOG" 2>&1 || true; sleep 1
    xdotool type --delay 35 "$PW" >>"$LOG" 2>&1 || true; sleep 1
    xdotool mousemove 650 531 click 1 >>"$LOG" 2>&1 || true
    sleep 15
    shot "W9_owner_home" || log "warn: W9 فاضية"
    sleep 6
    shot "W10_owner_home_ready" || log "warn: W10 فاضية"
    # (v1.2.7) نمرّر لتحت عشان بلاطات «أقسام النظام» تبان — كانت الشاشة
    # بتقطع عند العنوان على نافذة ١٢٨٠×٨٠٠.
    if command -v xdotool >/dev/null; then
      xdotool mousemove 640 600 >>"$LOG" 2>&1 || true
      for i in 1 2 3 4 5 6; do
        xdotool click 5 >>"$LOG" 2>&1 || true
        sleep 0.4
      done
      sleep 3
      shot "W11_home_modules" || log "warn: W11 فاضية"
    fi
  fi
else
  log "warn: xdotool مش موجود — وقفنا عند الشاشة الأولى"
fi

kill $XVFB_PID 2>/dev/null || true
log "done — $(ls -1 "$OUT"/W*.png 2>/dev/null | wc -l) shots"
