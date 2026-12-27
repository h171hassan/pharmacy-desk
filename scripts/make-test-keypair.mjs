// زوج مفاتيح **اختبار** للـCI فقط.
//
// بيولّد Ed25519 جديد، بيحفظ المفتاح الخاص في /tmp (بره الريبو)، وبيبدّل
// المفتاح العام المدموج في `src/license.mjs` **في نسخة العمل بس** عشان السيرفر
// اللي بيشتغل في الاختبار يثق في مفاتيح الاختبار.
//
// ⚠️ ممنوع يتشغّل على نسخة بتتسلّم: لازم PHARMADESK_ALLOW_TEST_KEY=1، وبعد
// التعديل ده نسخة العمل مش صالحة للتوزيع — أي بناء للتسليم لازم يطلع من main
// من غير التعديل ده.
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

if (process.env.PHARMADESK_ALLOW_TEST_KEY !== '1') {
  console.error('مرفوض: ده زوج مفاتيح اختبار. شغّله بـPHARMADESK_ALLOW_TEST_KEY=1 وفي CI بس.');
  process.exit(2);
}

const dir = process.env.E2E_KEY_DIR || '/tmp/pharmadesk-testkey';
mkdirSync(dir, { recursive: true });
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url').toString('base64');
writeFileSync(`${dir}/public.b64`, pub + '\n', { mode: 0o600 });
writeFileSync(`${dir}/private.b64`, seed + '\n', { mode: 0o600 });

// (بند ٨) التحقق الفعلي للمفاتيح الجديدة (PHL2) في `src/license_v2.mjs`، فلازم
// المفتاح التجريبي يتحقن هناك كمان، وإلا التفعيل بيرجع BAD_SIGNATURE.
for (const kpTarget of ['src/license.mjs', 'src/license_v2.mjs']) {
  try {
    const before = readFileSync(kpTarget, 'utf8');
    const after = before.replace(/export const PUBLIC_KEY_B64 = '[^']+';/, `export const PUBLIC_KEY_B64 = '${pub}';`);
    if (after !== before) writeFileSync(kpTarget, after);
  } catch (_) {
    // الملف مش موجود في نسخة أقدم — بنكمل.
  }
}
// فحص: المفتاح الخاص بيطابق اللي اتحط.
const prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
const derived = createPublicKey(createPrivateKey({ key: Buffer.concat([prefix, Buffer.from(seed, 'base64')]), format: 'der', type: 'pkcs8' }))
  .export({ format: 'jwk' }).x;
if (Buffer.from(derived, 'base64url').toString('base64') !== pub) {
  console.error('المفتاح الخاص ما بيطابقش العام');
  process.exit(3);
}
console.log(JSON.stringify({ ok: true, public_key: pub, key_dir: dir, warning: 'TEST KEY ONLY — do not ship this tree' }));
