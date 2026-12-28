#!/usr/bin/env bash
# لقطات من تطبيق الويندوز شغال تحت Wine + Xvfb.
#
# الفكرة: الحزمة المحمولة فيها PharmaDesk.exe (Flutter Windows) + السيرفر.
# بنشغّل السيرفر (node) على 8787، وبعدين التطبيق تحت Wine، وبعدين بنصوّر
# الشاشة بـ`import`. كل خطوة بتتسجل في /tmp/win.log عشان لو فشلت نعرف ليه.
set -uo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
OUT="$ROOT/app/screenshots/windows"
mkdir -p "$OUT"
LOG=/tmp/win.log
: > "$LOG"

log() { echo "$*" | tee -a "$LOG"; }

PKG=$(find "$ROOT/pkg" -maxdepth 2 -name 'PharmaDesk.exe' -printf '%h\n' 2>/dev/null | head -1)
if [ -z "$PKG" ]; then
  PKG=$(find "$ROOT/pkg" -maxdepth 3 -type d -name 'pharmadesk*' | head -1)
fi
log "package dir: $PKG"
ls -la "$PKG" 2>&1 | tee -a "$LOG" | head -20

# ---- السيرفر (Node) ----
if [ -f "$PKG/src/server.mjs" ]; then
  export PHARMADESK_CONFIG="$PKG/config.json"
  echo '{"dataDir":"/tmp/pd-win/data","port":8787}' > "$PHARMADESK_CONFIG"
  mkdir -p /tmp/pd-win/data
  ( cd "$PKG" && node scripts/init-db.mjs >>"$LOG" 2>&1 || true )
  ( cd "$PKG" && nohup node src/server.mjs >>"$LOG" 2>&1 & )
  for i in $(seq 1 40); do
    if curl -sf http://127.0.0.1:8787/health >/dev/null 2>&1; then log "server up after ${i}s"; break; fi
    sleep 1
  done
  curl -s http://127.0.0.1:8787/health | head -c 200 | tee -a "$LOG"; echo | tee -a "$LOG"
fi

# ---- Xvfb ----
export DISPLAY=:99
Xvfb :99 -screen 0 1272x686x24 >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!
sleep 2
export WINEPREFIX=/tmp/wineprefix
export WINEDEBUG=-all
export LIBGL_ALWAYS_SOFTWARE=1
wineboot -u >>"$LOG" 2>&1 || true
sleep 3

# ---- التطبيق ----
EXE="$PKG/PharmaDesk.exe"
if [ ! -f "$EXE" ]; then
  EXE=$(find "$PKG" -maxdepth 2 -name '*.exe' | head -1)
fi
log "exe: $EXE"
( cd "$PKG" && wine "$EXE" >>"$LOG" 2>&1 & )
sleep 25

shot() {
  local name="$1"
  import -window root "$OUT/$name.png" 2>>"$LOG" || scrot "$OUT/$name.png" 2>>"$LOG" || true
  log "shot $name $( [ -f "$OUT/$name.png" ] && echo ok || echo failed )"
}

shot "W1_launch"

# لو التطبيق فتح على شاشة الوضع/الدخول، بنسجّل اللي ظاهر.
xdotool search --name "PharmaDesk" 2>/dev/null | head -3 | tee -a "$LOG" || true

shot "W2_first_screen"
sleep 5
shot "W3_after_login_wait"

kill $XVFB_PID 2>/dev/null || true
log "done"
