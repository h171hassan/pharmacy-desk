// توليد مفتاح تفعيل PHL1 محليًا — بدون أي شبكة.
//
// المفتاح الخاص **مش** في الريبو ولا في الحزمة. بيتبعت في متغير بيئة
// (`PHARMADESK_LICENSE_KEY` = 32 بايت base64) أو في ملف بره الريبو
// (`--key-file PATH`). المفتاح العام المدموج في `src/license.mjs` هو اللي
// بيتحقق بيه البرنامج.
//
// الاستخدام:
//   node scripts/make-license.mjs --device-code DC1-4CR0-7KMR-HCV3-9EJX
//   node scripts/make-license.mjs --fingerprint 'WINDOWS|MG=...|local' --serial 1234
//
// بيعرض المفتاح بصيغة مقروءة (٤ حروف في كل مجموعة) وبصيغة متصلة.
import { createPrivateKey, createPublicKey, sign as edSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { crockfordEncode, crockfordDecode, deviceHash, normalizeKey, PUBLIC_KEY_B64 } from '../src/license.mjs';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : null;
};

const PAYLOAD_LEN = 21;
const FORMAT_VERSION = 1;
const KEY_ID = 1;
const FLAG_PERPETUAL = 1;
const FLAG_LOCAL = 2;

function privateKey() {
  const raw = arg('key-file') ? readFileSync(arg('key-file'), 'utf8').trim() : String(process.env.PHARMADESK_LICENSE_KEY || '').trim();
  if (!raw) {
    console.error('مفيش مفتاح خاص. حدّد PHARMADESK_LICENSE_KEY (32 بايت base64) أو --key-file PATH.');
    process.exit(2);
  }
  const seed = Buffer.from(raw, 'base64');
  if (seed.length !== 32) {
    console.error('طول المفتاح الخاص لازم 32 بايت (base64) — اللي وصلني', seed.length);
    process.exit(2);
  }
  return createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', d: seed.toString('base64url'), x: '' }, format: 'jwk' });
}

/// كود الجهاز (DC1-XXXX-XXXX-XXXX-XXXX) هو نفسه الهاش بتاع البصمة
/// (١٦ حرف × ٥ بت = ٨٠ بت = ١٠ بايت)، فبنفكّه وبنبني بيه المفتاح من غير ما
/// نطلب من العميل يبعت البصمة الخام.
function hashFromDeviceCode(text) {
  const body = String(text || '').toUpperCase().replace(/^DC1-?/, '').replace(/[-\s]/g, '');
  const bytes = crockfordDecode(body);
  if (!bytes || bytes.length !== 10) return null;
  return bytes;
}

const deviceCodeArg = arg('device-code');
const installIdArg = arg('install-id');
const serverArg = arg('server');
const fpArg = arg('fingerprint');
let devHash;
if (installIdArg) {
  // معرّف التثبيت (INS) مش مشتق من بصمة الجهاز، فمحتاجين السيرفر يحوّله
  // لكود الجهاز (DC1) من الخريطة اللي بناها من طلبات الأجهزة.
  if (!serverArg) {
    console.error('معرّف التثبيت (INS) مش بيتحول لوحده. هات كود الجهاز (DC1-…) من شاشة الترخيص/القفل،');
    console.error('أو مرّر --server http://<عنوان السيرفر>:8787 عشان السكربت يجيب الكود من السيرفر.');
    process.exit(2);
  }
  const res = await fetch(`${serverArg.replace(/\/$/, '')}/api/local/license/install/${encodeURIComponent(installIdArg)}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.device_code) {
    console.error('السيرفر مش عارف معرّف التثبيت ده:', body?.error || res.status);
    process.exit(2);
  }
  devHash = hashFromDeviceCode(body.device_code);
  if (!devHash) { console.error('السيرفر رجّع كود جهاز مش مظبوط:', body.device_code); process.exit(2); }
} else if (deviceCodeArg) {
  devHash = hashFromDeviceCode(deviceCodeArg);
  if (!devHash) {
    console.error('كود الجهاز مش مظبوط. الصيغة: DC1-XXXX-XXXX-XXXX-XXXX (١٦ حرف).');
    process.exit(2);
  }
} else if (fpArg) {
  devHash = deviceHash(fpArg);
} else {
  console.error('محتاج --device-code DC1-XXXX-XXXX-XXXX-XXXX (اللي على شاشة القفل/الترخيص)، أو --install-id INS-… مع --server، أو --fingerprint للنص الخام.');
  process.exit(2);
}
const serial = Number(arg('serial') || 1);
const issuedOn = new Date(arg('issued') || Date.now());
const daysSinceEpoch = Math.floor((issuedOn.getTime() - Date.UTC(2020, 0, 1)) / 86400000);

const payload = Buffer.alloc(PAYLOAD_LEN);
payload.write('PHL', 0, 'latin1');
payload[3] = KEY_ID;
payload[4] = FORMAT_VERSION;
payload[5] = FLAG_PERPETUAL | FLAG_LOCAL;
payload[6] = (daysSinceEpoch >> 8) & 0xff;
payload[7] = daysSinceEpoch & 0xff;
devHash.copy(payload, 8);
payload[18] = (serial >> 16) & 0xff;
payload[19] = (serial >> 8) & 0xff;
payload[20] = serial & 0xff;

const key = privateKey();
// نتأكد إن المفتاح الخاص يطابق المفتاح العام المدموج — وإلا المفتاح اللي
// هنطلعه هيرفضه البرنامج.
const derived = createPublicKey(key).export({ format: 'jwk' }).x;
const embedded = Buffer.from(PUBLIC_KEY_B64, 'base64').toString('base64url');
if (derived !== embedded) {
  console.error('المفتاح الخاص ده مش بتاع المفتاح العام المدموج في البرنامج. المفتاح اللي هيطلع مش هيتقبل.');
  process.exit(3);
}

const sig = edSign(null, payload, key);
const raw = Buffer.concat([payload, sig]);
const text = crockfordEncode(raw);
console.log('device_code :', 'DC1-' + (crockfordEncode(devHash).match(/.{1,4}/g) || []).join('-'));
console.log('serial      :', serial);
console.log('license     :', text);
console.log('pretty      :', (text.match(/.{1,8}/g) || []).join('-'));
console.log('bytes       :', raw.length, '(expected 85)');
