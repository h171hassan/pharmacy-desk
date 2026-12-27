#!/usr/bin/env bash
# المرحلة ج على المحاكي — كل الخطوات في ملف واحد.
#
# ليه ملف؟ لأن `reactivecircus/android-emulator-runner` بينفّذ `script:` سطر
# بسطر (`sh -c <line>`)، فأي حلقة for أو شرط متعدد السطور بيتقطع. الملف ده
# بيتنفّذ مرة واحدة بـbash.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"

echo "== ١) تشغيل السيرفر + الهارنس"
nohup node scripts/emulator-harness.mjs > /tmp/harness.log 2>&1 &
for i in $(seq 1 60); do
  if curl -sf http://127.0.0.1:8788/ping > /dev/null 2>&1; then
    echo "الهارنس رد بعد ${i} ثانية"
    break
  fi
  sleep 1
done
curl -sf http://127.0.0.1:8788/ping
echo
curl -sf http://127.0.0.1:8788/status | head -c 300
echo
tail -5 /tmp/harness.log

PASSWORD="$(cat /tmp/pd-e2e/owner-password.txt)"
DEVICE="${E2E_DEVICE:-emulator-5554}"
SERVER="${E2E_SERVER:-http://10.0.2.2:8787}"

cd "$ROOT/app"

# تثبيت نضيف: أول تشغيل لازم يسأل «الجهاز ده إيه؟».
adb -s "$DEVICE" uninstall com.medicalstore.pharmadesk > /dev/null 2>&1 || true

echo "== ٢) الاختبار الأول: كود الاشتراك → مفتاح → تفعيل → شاشة الترخيص"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/license_activate_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD"

echo "== ٣) تحويل الترخيص لمفتاح منتهي"
curl -sf "http://127.0.0.1:8788/expire?plan=Y" | head -c 300
echo

echo "== ٤) الاختبار التاني: القفل عند انتهاء المدة"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/license_expired_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD"

# تثبيت نضيف تاني عشان اختبار الجهاز الفرعي يشوف شاشة وضع الجهاز.
adb -s "$DEVICE" uninstall com.medicalstore.pharmadesk > /dev/null 2>&1 || true

echo "== ٥) الاختبار التالت: الجهاز الفرعي مالوش كود اشتراك"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/role_sub_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD"

echo "== ٦) اللقطات"
ls -la screenshots || true
