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

# (الترتيب مهم: اختبارات الشراء والميزات لازم تشتغل **قبل** ما نحوّل الترخيص لمفتاح منتهي،
# وإلا التطبيق يقفل على شاشة الانتهاء ومفيش شاشة دخول.)
# (ميزة ٥) فاتورة حقيقية عشان التقارير تطلع بأرقام.
curl -sf "http://127.0.0.1:8788/seed-sales" | head -c 200 || true
echo

# ---- وضع «اللقطات» (v1.2.6) ----
# المحاكي على الرانر بيبطأ جدًا (٤ إطارات/ثانية) والتشغيل الكامل عدّى ٩٠
# دقيقة واتلغى. الوضع ده بيشغّل بس الاختبارين اللي محتاجين لقطاتهم، بعد
# نفس تجهيز السيرفر والبيانات.
if [ "${1:-full}" = "shots" ]; then
  echo "== shots) إيصال الكاشير + شاشة التشخيص"
  flutter drive \
    --driver=test_driver/integration_test.dart \
    --target=integration_test/v124_pos_receipt_test.dart \
    -d "$DEVICE" \
    --dart-define=SERVER_URL="$SERVER" \
    --dart-define=E2E_PASSWORD="$PASSWORD" || echo "إيصال الكاشير: الاختبار فشل (شوف اللوج)"
  flutter drive \
    --driver=test_driver/integration_test.dart \
    --target=integration_test/v126_diagnostics_test.dart \
    -d "$DEVICE" \
    --dart-define=SERVER_URL="$SERVER" \
    --dart-define=E2E_PASSWORD="$PASSWORD" || echo "تشخيص المزامنة: الاختبار فشل (شوف اللوج)"
  flutter drive \
    --driver=test_driver/integration_test.dart \
    --target=integration_test/v126_ui_test.dart \
    -d "$DEVICE" \
    --dart-define=SERVER_URL="$SERVER" \
    --dart-define=E2E_PASSWORD="$PASSWORD" || echo "واجهة v1.2.6: الاختبار فشل (شوف اللوج)"
  flutter drive \
    --driver=test_driver/integration_test.dart \
    --target=integration_test/v126_return_number_test.dart \
    -d "$DEVICE" \
    --dart-define=SERVER_URL="$SERVER" \
    --dart-define=E2E_PASSWORD="$PASSWORD" || echo "رقم المرتجع: الاختبار فشل (شوف اللوج)"
  flutter drive \
    --driver=test_driver/integration_test.dart \
    --target=integration_test/v126_backup_status_test.dart \
    -d "$DEVICE" \
    --dart-define=SERVER_URL="$SERVER" \
    --dart-define=E2E_PASSWORD="$PASSWORD" || echo "حالة النسخة الاحتياطية: الاختبار فشل (شوف اللوج)"
  flutter drive \
    --driver=test_driver/integration_test.dart \
    --target=integration_test/v126_po_restart_a_test.dart \
    -d "$DEVICE" \
    --dart-define=SERVER_URL="$SERVER" \
    --dart-define=E2E_PASSWORD="$PASSWORD" || echo "أمر شراء (قبل): الاختبار فشل (شوف اللوج)"
  flutter drive \
    --driver=test_driver/integration_test.dart \
    --target=integration_test/v126_po_restart_b_test.dart \
    -d "$DEVICE" \
    --dart-define=SERVER_URL="$SERVER" \
    --dart-define=E2E_PASSWORD="$PASSWORD" || echo "أمر شراء (بعد): الاختبار فشل (شوف اللوج)"
  # كوبونان للاختبار: منتهي (بتاريخ بصيغة DD/MM/YYYY) وصالح.
  curl -sf "http://127.0.0.1:8788/seed-coupon" | head -c 200 || true
  echo
  flutter drive \
    --driver=test_driver/integration_test.dart \
    --target=integration_test/v126_coupon_test.dart \
    -d "$DEVICE" \
    --dart-define=SERVER_URL="$SERVER" \
    --dart-define=E2E_PASSWORD="$PASSWORD" || echo "الكوبون: الاختبار فشل (شوف اللوج)"
  exit 0
fi

echo "== ٤ب) ميزات v1.2.3: تنبيهات + بدائل + تقارير"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/features_v123_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" || echo "ميزات v1.2.3: الاختبار فشل (شوف اللوج)"

# أمر الشراء محتاج مورد في القاعدة — بنجهّزه قبل الاختبار.
curl -sf "http://127.0.0.1:8788/seed-supplier" | head -c 200 || true
echo

echo "== ٤ج) أمر شراء ٤ علب من الواجهة (بند ١ في تقرير v1.2.2)"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/purchase_order_flow_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD"

# ---- بنود v1.2.4: فواتير/مرتجع/إيصال (لازم قبل تحويل الترخيص لمفتاح منتهي) ----
echo "== ٤د) قايمة فواتير حديثة + مرتجع من الواجهة + ترويسة الإيصال (بنود ٢/٣/٨/٩)"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/v124_returns_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" || echo "فواتير/مرتجع: الاختبار فشل (شوف اللوج)"

echo "== ٤هـ) إيصال الكاشير باسم الصيدلية (بند ٨)"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/v124_pos_receipt_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" || echo "إيصال الكاشير: الاختبار فشل (شوف اللوج)"

echo "== ٤هـ-٢) شاشة تشخيص المزامنة (بند ١/٢ v1.2.6)"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/v126_diagnostics_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" || echo "تشخيص المزامنة: الاختبار فشل (شوف اللوج)"

# حساب كاشير حقيقي عشان بند ٧.
curl -sf "http://127.0.0.1:8788/seed-cashier" | head -c 200 || true
echo
echo "== ٤و) رسالة رفض المرتجع للكاشير (بند ٧)"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/v124_cashier_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" \
  --dart-define=E2E_CASHIER_PASSWORD="CashierE2E1234" || echo "رفض المرتجع: الاختبار فشل (شوف اللوج)"

echo "== ٣) تحويل الترخيص لمفتاح منتهي"
curl -sf "http://127.0.0.1:8788/expire?plan=Y" | head -c 300
echo

# بيانات التطبيق بتتفضّى قبل اختبار القفل: الجلسة المحفوظة من الاختبارات اللي
# فاتت بتخلّي التطبيق يفتح على الرئيسية بدل شاشة القفل، فبوابة الترخيص مش
# بتتقيّم. تفضية البيانات بترجّع المسار الطبيعي: أول تشغيل → ترخيص → قفل.
adb -s "$DEVICE" shell pm clear com.medicalstore.pharmadesk > /dev/null 2>&1 || true
sleep 3

echo "== ٤) الاختبار التاني: القفل عند انتهاء المدة"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/license_expired_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" || echo "القفل عند الانتهاء: الاختبار فشل (شوف اللوج)"

# تثبيت نضيف تاني عشان اختبار الجهاز الفرعي يشوف شاشة وضع الجهاز.
adb -s "$DEVICE" uninstall com.medicalstore.pharmadesk > /dev/null 2>&1 || true

echo "== ٥) الاختبار التالت: الجهاز الفرعي مالوش كود اشتراك"
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/role_sub_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" || echo "الجهاز الفرعي: الاختبار فشل (شوف اللوج)"

echo "== ٦) أوفلاين: السيرفر مقفول والتطبيق يكمل"
curl -sf "http://127.0.0.1:8788/offline" | head -c 200
echo
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/offline_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" || echo "أوفلاين: الاختبار فشل (شوف اللوج)"

echo "== ٧) رجوع ساعة الجهاز ١٠ أيام لورا + السيرفر لسه مقفول"
adb -s "$DEVICE" root > /dev/null 2>&1 || true
sleep 2
NOW_EPOCH=$(date +%s)
BACK_EPOCH=$((NOW_EPOCH - 10*24*3600))
adb -s "$DEVICE" shell "date @$BACK_EPOCH" 2>&1 | head -2 || true
adb -s "$DEVICE" shell date 2>&1 | head -1
flutter drive \
  --driver=test_driver/integration_test.dart \
  --target=integration_test/clock_rollback_test.dart \
  -d "$DEVICE" \
  --dart-define=SERVER_URL="$SERVER" \
  --dart-define=E2E_PASSWORD="$PASSWORD" || echo "الساعة: الاختبار فشل (شوف اللوج)"

echo "== ٨) رجوع الوقت والشبكة"
adb -s "$DEVICE" shell "date @$NOW_EPOCH" > /dev/null 2>&1 || true
adb -s "$DEVICE" shell settings put global auto_time 1 > /dev/null 2>&1 || true
curl -sf "http://127.0.0.1:8788/online" | head -c 200
echo

echo "== ٩) اللقطات"
ls -la screenshots || true
