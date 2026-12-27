// توليد كود اشتراك REQ2 لجهاز اختبار + طريقة التحقق من أي مفتاح يوصله.
//
// التشغيل:
//   node scripts/test-device-request.mjs            # يطبع بيانات الجهاز والكود
//   node scripts/test-device-request.mjs --key XXXX # يتحقق من مفتاح على نفس الجهاز وعلى جهاز تاني
import { buildRequest, PLANS } from '../src/license_v2.mjs';
import { deviceHash, deviceCodeFromFingerprint } from '../src/license.mjs';
import { verifyLicenseV2, V2_RESULT, V2_MESSAGE } from '../src/license_v2.mjs';

// جهاز اختبار ثابت (مش جهاز عميل): البصمة دي هي «هوية» الجهاز في كل الفحوص.
export const TEST_FINGERPRINT = 'PHARMADESK-TESTDEV-TEST-PHARMACY-0001';
const OTHER_FINGERPRINT = 'PHARMADESK-TESTDEV-TEST-PHARMACY-0002';

function requestCode(fingerprint, planCode) {
  const plan = PLANS[planCode];
  if (!plan) throw new Error('خطة غير معروفة: ' + planCode);
  return buildRequest(deviceHash(fingerprint), planCode);
}

const args = process.argv.slice(2);
const keyIdx = args.indexOf('--key');

if (keyIdx === -1) {
  const planCode = (args[args.indexOf('--plan') + 1] || 'Y').toUpperCase();
  const plan = PLANS[planCode];
  const code = requestCode(TEST_FINGERPRINT, planCode);
  const expiry = plan.days > 0
    ? new Date(Date.now() + plan.days * 86400000).toISOString().slice(0, 10)
    : 'دائم';
  console.log(JSON.stringify({
    pharmacy: 'test-pharmacy',
    fingerprint: TEST_FINGERPRINT,
    device_code: deviceCodeFromFingerprint(TEST_FINGERPRINT),
    plan_code: planCode,
    plan_label: plan.label,
    plan_days: plan.days,
    expected_expiry: expiry,
    request_code: code,
  }, null, 2));
} else {
  const key = args[keyIdx + 1] || '';
  const ok = verifyLicenseV2(key, TEST_FINGERPRINT);
  const wrong = verifyLicenseV2(key, OTHER_FINGERPRINT);
  console.log(JSON.stringify({
    same_device: { code: ok.code, ok: ok.code === V2_RESULT.OK, message: V2_MESSAGE[ok.code] || '' },
    other_device: { code: wrong.code, ok: wrong.code === V2_RESULT.OK, message: V2_MESSAGE[wrong.code] || '' },
  }, null, 2));
}
