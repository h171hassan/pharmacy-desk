#!/usr/bin/env node
// أداة إصدار مفاتيح PHL2 (مؤقتة بالمدة) — محلية بالكامل، بدون أي شبكة.
//
// المفتاح الخاص **مش** في الريبو ولا في الحزمة. بيتبعت في متغير بيئة
// (`PHARMADESK_LICENSE_KEY` = 32 بايت base64) أو في ملف بره الريبو
// (`--key-file PATH`). المفتاح العام المدموج في `src/license.mjs` هو اللي
// بيتحقق بيه البرنامج.
//
// الاستخدام:
//   node scripts/make-license.mjs                       # وضع تفاعلي (بيسأل ويطلّع مفتاح)
//   node scripts/make-license.mjs --request REQ2-XXXX-… --pharmacy "صيدلية النور"
//   node scripts/make-license.mjs --device-code DC1-… --plan M --pharmacy "…"
//   node scripts/make-license.mjs --install-id INS-… --server http://127.0.0.1:8787 --plan Y --pharmacy "…"
//   node scripts/make-license.mjs --list                # كل المفاتيح اللي اتطلعت
//   node scripts/make-license.mjs --find "النور"        # بحث في السجل
//   node scripts/make-license.mjs --export licenses/licenses.csv
//
// السجل: `licenses/licenses.json` + `licenses/licenses.csv` جنب الريبو، مستثنيين
// في `.gitignore` (فيهم بيانات عملاء). السجل تراكمي: مفيش حذف ولا تعديل لمفتاح
// اتطلع، والأداة بترفض تطلّع أي مفتاح مطابق لمفتاح موجود.
import { createPrivateKey, createPublicKey, randomBytes, sign as edSign, verify as edVerify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { crockfordEncode, crockfordDecode, deviceHash, PUBLIC_KEY_B64 } from '../src/license.mjs';
import { PLANS, V2_PAYLOAD_LEN, V2_TOTAL_LEN, buildPayload, parseRequest, verifyLicenseV2 } from '../src/license_v2.mjs';
import { carriedDays, priorExpiryMs, renewalExpiryMs } from '../src/license_renewal.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const DAY = 86400000;

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf('--' + name);
  if (i < 0) return null;
  const next = args[i + 1];
  return next && !next.startsWith('--') ? next : '';
};
const has = (name) => args.includes('--' + name);

const REGISTER_DIR = resolve(arg('register-dir') || process.env.PHARMADESK_LICENSE_REGISTER_DIR || join(REPO, 'licenses'));
const REGISTER_JSON = join(REGISTER_DIR, 'licenses.json');
const REGISTER_CSV = join(REGISTER_DIR, 'licenses.csv');

/// مفتاح خاص Ed25519 من 32 بايت بذرة (PKCS#8 DER) — مش JWK، لأن بعض إصدارات
/// Node بترفض JWK ناقص `x` («Invalid JWK OKP key»).
function ed25519FromSeed(seed) {
  const prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  return createPrivateKey({ key: Buffer.concat([prefix, seed]), format: 'der', type: 'pkcs8' });
}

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
  const key = ed25519FromSeed(seed);
  const derived = createPublicKey(key).export({ format: 'jwk' }).x;
  const embedded = Buffer.from(PUBLIC_KEY_B64, 'base64').toString('base64url');
  if (derived !== embedded) {
    console.error('المفتاح الخاص ده مش بتاع المفتاح العام المدموج في البرنامج. المفتاح اللي هيطلع مش هيتقبل.');
    process.exit(3);
  }
  return key;
}

/// كود الجهاز (DC1-XXXX-XXXX-XXXX-XXXX) = هاش البصمة (١٦ حرف × ٥ بت = ١٠ بايت).
function hashFromDeviceCode(text) {
  const body = String(text || '').toUpperCase().replace(/^DC1-?/, '').replace(/[-\s]/g, '');
  const bytes = crockfordDecode(body);
  if (!bytes || bytes.length !== 10) return null;
  return bytes;
}

const deviceCodeOf = (hashBytes) => 'DC1-' + (crockfordEncode(hashBytes).match(/.{1,4}/g) || []).join('-');
const prettyKey = (text) => (text.match(/.{1,8}/g) || []).join('-');
const today = () => new Date();

// ---------------------------------------------------------------- السجل
function loadRegister() {
  if (!existsSync(REGISTER_JSON)) return { version: 1, entries: [] };
  const parsed = JSON.parse(readFileSync(REGISTER_JSON, 'utf8'));
  if (!Array.isArray(parsed.entries)) parsed.entries = [];
  return parsed;
}

function saveRegister(reg) {
  mkdirSync(REGISTER_DIR, { recursive: true });
  const previous = existsSync(REGISTER_JSON) ? loadRegister().entries.length : 0;
  if (reg.entries.length < previous) {
    console.error('السجل تراكمي — مش مسموح يقل عدد المفاتيح فيه. اتلغى الحفظ.');
    process.exit(4);
  }
  const tmp = REGISTER_JSON + '.tmp';
  writeFileSync(tmp, JSON.stringify(reg, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, REGISTER_JSON);
  writeFileSync(REGISTER_CSV, toCsv(reg.entries), { mode: 0o600 });
}

const CSV_HEADERS = [
  'المسلسل', 'الصيدلية', 'الخطة', 'السعر', 'كود الجهاز', 'كود الاشتراك', 'معرّف التثبيت',
  'تاريخ الإصدار', 'تاريخ الانتهاء', 'دائم', 'nonce', 'المفتاح',
];

const csvCell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
};

function toCsv(entries) {
  const lines = [CSV_HEADERS.join(',')];
  for (const e of entries) {
    lines.push([
      e.serial, e.pharmacy, e.planLabel, e.price, e.deviceCode, e.requestCode || '', e.installId || '',
      e.issuedAt, e.expiresAt || 'دائم', e.perpetual ? 'نعم' : 'لا', e.nonce, e.key,
    ].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

const nextSerial = (reg) => reg.entries.reduce((max, e) => Math.max(max, Number(e.serial) || 0), 0) + 1;

// ---------------------------------------------------------------- إصدار مفتاح
function issue({ pharmacy, planCode, hashBytes, installId = null, note = '', requestCode = '' }) {
  const plan = PLANS[planCode];
  if (!plan) {
    console.error('خطة غير معروفة. المتاح:', Object.keys(PLANS).join(' / '));
    process.exit(2);
  }
  const reg = loadRegister();
  const serial = arg('serial') ? Number(arg('serial')) : nextSerial(reg);
  if (!Number.isInteger(serial) || serial < 1 || serial > 0xffffff) {
    console.error('المسلسل لازم رقم صحيح بين 1 و16777215.');
    process.exit(2);
  }
  if (reg.entries.some((e) => Number(e.serial) === serial)) {
    console.error('المسلسل', serial, 'مستخدم بالفعل في السجل. المسلسل لازم يكون جديد.');
    process.exit(4);
  }
  const nonce = arg('nonce') ? Buffer.from(String(arg('nonce')), 'hex') : null;
  if (nonce && nonce.length !== 4) {
    console.error('الـnonce لازم 4 بايت (8 حروف hex).');
    process.exit(2);
  }
  const key = privateKey();
  const issuedAt = arg('issued') ? new Date(arg('issued')) : today();
  // (v1.1.0) التجديد المبكر: لو الجهاز ده ليه مفتاح ساري، المدة بتبدأ من
  // تاريخ انتهائه — الأيام المتبقية بتتضاف.
  const priorMs = priorExpiryMs(reg.entries, hashBytes.toString('hex'), issuedAt.getTime());
  const carried = carriedDays(issuedAt.getTime(), priorMs);
  const expiresMs = renewalExpiryMs(issuedAt.getTime(), plan.days, priorMs);
  const expiresAt = expiresMs ? new Date(expiresMs) : null;
  const payload = buildPayload({
    deviceHashBytes: hashBytes,
    planCode,
    serial,
    nonce: nonce || randomBytes(4),
    issuedAt: issuedAt.getTime(),
    expiresAt: expiresAt ? expiresAt.getTime() : null,
  });
  const raw = Buffer.concat([payload, edSign(null, payload, key)]);
  if (raw.length !== V2_TOTAL_LEN) {
    console.error('طول المفتاح غلط:', raw.length, 'بدل', V2_TOTAL_LEN);
    process.exit(3);
  }
  const text = crockfordEncode(raw);

  // فحص ذاتي قبل ما نسلّمه: التوقيع سليم، والهاش هو هاش الجهاز المطلوب،
  // والصلاحية بتشتغل فعلًا.
  const okSig = edVerify(null, payload, createPublicKey(key), raw.subarray(V2_PAYLOAD_LEN));
  if (!okSig) {
    console.error('فحص ذاتي فشل: التوقيع مش سليم. المفتاح مش هيتسلّم.');
    process.exit(3);
  }
  if (!payload.subarray(19, 29).equals(hashBytes)) {
    console.error('فحص ذاتي فشل: هاش الجهاز مش مطابق.');
    process.exit(3);
  }
  if (reg.entries.some((e) => e.key === text)) {
    console.error('المفتاح ده موجود بالفعل في السجل — مفيش إصدار مكرر.');
    process.exit(4);
  }
  if (reg.entries.some((e) => e.nonce === payload.subarray(10, 14).toString('hex'))) {
    console.error('الـnonce ده مستخدم قبل كده في السجل. جرّب تاني بدون --nonce.');
    process.exit(4);
  }

  const entry = {
    serial,
    pharmacy: pharmacy || '(بدون اسم)',
    plan: plan.key,
    planCode: plan.code,
    planLabel: plan.label,
    price: plan.price,
    deviceCode: deviceCodeOf(hashBytes),
    deviceHash: hashBytes.toString('hex'),
    requestCode: requestCode || buildRequest(hashBytes, planCode),
    installId,
    issuedAt: issuedAt.toISOString().slice(0, 10),
    expiresAt: expiresAt ? expiresAt.toISOString().slice(0, 10) : null,
    expiresAtMs: expiresAt ? expiresAt.getTime() : null,
    perpetual: !expiresAt,
    nonce: payload.subarray(10, 14).toString('hex'),
    key: text,
    note,
    createdAt: new Date().toISOString(),
  };
  reg.entries.push(entry);
  saveRegister(reg);

  // فحص الصلاحية: بنقرأ المفتاح بنفس منطق البرنامج على بصمة وهمية، فبنتوقع
  // DEVICE_MISMATCH (مفيش بصمة خام هنا) أو OK لو الصدفة طلعت مطابقة.
  let check = null;
  try {
    check = verifyLicenseV2(text, 'SELFTEST|' + hashBytes.toString('hex'), issuedAt.getTime() + 1000);
  } catch (e) {
    check = { code: 'SELFTEST_ERROR' };
  }
  if (check.code !== 'OK' && check.code !== 'DEVICE_MISMATCH') {
    console.error('تحذير: المفتاح اللي اتولد مش بيتحقق:', check.code);
  }

  console.log('');
  console.log('  الصيدلية    :', entry.pharmacy);
  console.log('  المسلسل     :', serial);
  console.log('  الخطة       :', plan.label, '—', plan.price, 'جنيه');
  console.log('  كود الاشتراك:', entry.requestCode);
  console.log('  كود الجهاز  :', entry.deviceCode, '(داخلي للسجل)');
  if (installId) console.log('  معرّف التثبيت:', installId);
  console.log('  الإصدار     :', entry.issuedAt);
  if (carried > 0) console.log('  تجديد مبكر  :', 'الجهاز ده كان ليه', carried, 'يوم متبقية — اتضافوا على المدة الجديدة');
  console.log('  الانتهاء    :', entry.perpetual ? 'دائم' : entry.expiresAt + ' (آخر اليوم)');
  console.log('  المفتاح     :', text);
  console.log('  بصيغة مقروءة:', prettyKey(text));
  console.log('');
  console.log('  السجل       :', REGISTER_JSON);
  console.log('  CSV         :', REGISTER_CSV);
  console.log('');
  return entry;
}

// ---------------------------------------------------------------- أوامر
function cmdList() {
  const reg = loadRegister();
  if (!reg.entries.length) {
    console.log('السجل فاضي — مفيش مفاتيح اتطلعت لسه.');
    console.log('المكان:', REGISTER_JSON);
    return;
  }
  console.log('المسلسل | الصيدلية | الخطة | السعر | الانتهاء | كود الاشتراك');
  console.log('-'.repeat(90));
  for (const e of reg.entries) {
    console.log([e.serial, e.pharmacy, e.planLabel, e.price, e.perpetual ? 'دائم' : e.expiresAt, e.requestCode || e.deviceCode].join(' | '));
  }
  console.log('-'.repeat(90));
  console.log('الإجمالي:', reg.entries.length, 'مفتاح —', reg.entries.reduce((s, e) => s + (Number(e.price) || 0), 0), 'جنيه');
}

function cmdFind(query) {
  const q = String(query || '').toLowerCase();
  const reg = loadRegister();
  const hits = reg.entries.filter((e) => [e.pharmacy, e.deviceCode, e.requestCode, e.serial, e.key, e.installId, e.expiresAt]
    .filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
  if (!hits.length) {
    console.log('مفيش نتائج لـ:', query);
    return;
  }
  for (const e of hits) {
    console.log('');
    console.log('  المسلسل     :', e.serial);
    console.log('  الصيدلية    :', e.pharmacy);
    console.log('  الخطة       :', e.planLabel, '—', e.price, 'جنيه');
    console.log('  كود الاشتراك:', e.requestCode || '—');
    console.log('  كود الجهاز  :', e.deviceCode, '(داخلي)');
    console.log('  الإصدار     :', e.issuedAt, '→', e.perpetual ? 'دائم' : e.expiresAt);
    console.log('  المفتاح     :', e.key);
    if (e.note) console.log('  ملاحظة      :', e.note);
  }
  console.log('\nالنتائج:', hits.length);
}

function cmdExport(target) {
  const reg = loadRegister();
  const path = resolve(target || REGISTER_CSV);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, toCsv(reg.entries), { mode: 0o600 });
  console.log('اتصدّر', reg.entries.length, 'مفتاح إلى:', path);
  return path;
}

async function resolveDevice({ deviceCodeArg, installIdArg, serverArg, fpArg }) {
  if (installIdArg) {
    if (!serverArg) {
      console.error('معرّف التثبيت (INS) مش بيتحول لوحده. هات كود الجهاز (DC1-…) من شاشة الترخيص/القفل،');
      console.error('أو مرّر --server http://<عنوان السيرفر>:8787 عشان الأداة تجيب الكود من السيرفر.');
      process.exit(2);
    }
    const res = await fetch(`${serverArg.replace(/\/$/, '')}/api/local/license/install/${encodeURIComponent(installIdArg)}`);
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.device_code) {
      console.error('السيرفر مش عارف معرّف التثبيت ده:', body?.error || res.status);
      process.exit(2);
    }
    const hash = hashFromDeviceCode(body.device_code);
    if (!hash) {
      console.error('السيرفر رجّع كود جهاز مش مظبوط:', body.device_code);
      process.exit(2);
    }
    return hash;
  }
  if (deviceCodeArg) {
    const hash = hashFromDeviceCode(deviceCodeArg);
    if (!hash) {
      console.error('كود الجهاز مش مظبوط. الصيغة: DC1-XXXX-XXXX-XXXX-XXXX (١٦ حرف).');
      process.exit(2);
    }
    return hash;
  }
  if (fpArg) return deviceHash(fpArg);
  return null;
}

async function interactive() {
  const isTTY = Boolean(process.stdin.isTTY);
  let rl = null;
  let lines = [];
  let cursor = 0;
  if (isTTY) {
    rl = createInterface({ input: process.stdin, output: process.stdout });
  } else {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    lines = Buffer.concat(chunks).toString('utf8').split(/\r?\n/);
  }
  // نفس التسلسل بيشتغل بالكيبورد وبملف مدخلات (الاختبارات بتبعت سطور).
  const ask = async (q) => {
    if (rl) return rl.question(q);
    const value = lines[cursor++] ?? '';
    process.stdout.write(q + value + '\n');
    return value;
  };
  try {
    console.log('');
    console.log('  إصدار مفتاح PharmaDesk — PHL2');
    console.log('  ─────────────────────────────');
    const pharmacy = (await ask('  اسم الصيدلية: ')).trim();
    let planCode = null;
    let hash = null;
    let deviceText = '';
    let usedRequest = '';
    while (!hash) {
      deviceText = (await ask('  كود الاشتراك (REQ2-…) أو كود الجهاز (DC1-…): ')).trim();
      if (/^REQ[12]/i.test(deviceText)) {
        const req = parseRequest(deviceText);
        if (!req.ok) {
          console.log('  ✗', req.error);
          continue;
        }
        hash = req.deviceHash;
        planCode = req.plan.code;
        usedRequest = req.code;
        console.log('  ✓ كود الاشتراك سليم — الخطة المطلوبة:', req.plan.label, '—', req.plan.price, 'جنيه');
      } else {
        hash = hashFromDeviceCode(deviceText);
        if (!hash) console.log('  ✗ الكود مش مظبوط. لازم يبدأ بـREQ2 (أو REQ1 القديم) أو DC1.');
      }
    }
    if (!planCode) {
      console.log('');
      for (const p of Object.values(PLANS)) {
        console.log('   ', p.code, '-', p.label, '—', p.price, 'جنيه', p.days ? `(${p.days} يوم)` : '(دائم)');
      }
      while (!planCode) {
        const pick = (await ask('  الخطة (M/Q/H/Y/P أو 1-5): ')).trim().toUpperCase();
        const byIndex = Object.values(PLANS)[Number(pick) - 1];
        const code = PLANS[pick] ? pick : byIndex ? byIndex.code : null;
        if (!code) console.log('  ✗ اختيار غير معروف.');
        else planCode = code;
      }
    }
    const note = (await ask('  ملاحظة (اختياري): ')).trim();
    rl?.close();
    issue({ pharmacy, planCode, hashBytes: hash, installId: arg('install-id') || null, note, requestCode: usedRequest });
  } finally {
    rl?.close();
  }
}

// ---------------------------------------------------------------- main
const requestArg = arg('request');
const deviceCodeArg = arg('device-code');
const installIdArg = arg('install-id');
const fpArg = arg('fingerprint');

if (has('help') || has('h')) {
  console.log('node scripts/make-license.mjs                # وضع تفاعلي');
  console.log('  --request REQ2-…            إصدار مفتاح من كود الاشتراك (الخطة جواه)');
  console.log('  --device-code DC1-…         كود الجهاز (للطوارئ — الكود الداخلي مش معروض للعميل)');
  console.log('  --install-id INS-… --server http://host:8787');
  console.log('  --fingerprint "WINDOWS|…"   البصمة الخام');
  console.log('  --plan M|Q|H|Y|P            الخطة (لو مفيش كود طلب)');
  console.log('  --pharmacy "اسم الصيدلية"   للاسم في السجل');
  console.log('  --serial N                  مسلسل يدوي (افتراضي: اللي بعده)');
  console.log('  --list / --find نص / --export PATH');
  console.log('  --register-dir PATH         مكان السجل (افتراضي: licenses/ جنب الريبو)');
  process.exit(0);
}

if (has('list')) {
  cmdList();
  process.exit(0);
}
if (has('find')) {
  cmdFind(arg('find'));
  process.exit(0);
}
if (has('export')) {
  cmdExport(arg('export') || REGISTER_CSV);
  process.exit(0);
}

// الوضع التفاعلي لما مفيش أي أمر فعلي — حتى لو فيه --register-dir أو --key-file بس.
const ACTION_FLAGS = ['request', 'device-code', 'install-id', 'fingerprint', 'plan', 'list', 'find', 'export', 'serial', 'nonce', 'issued', 'interactive'];
const anyAction = ACTION_FLAGS.some((f) => args.includes('--' + f));
if (!anyAction || has('interactive')) {
  await interactive();
  process.exit(0);
}

let hashBytes = await resolveDevice({ deviceCodeArg, installIdArg, serverArg: arg('server'), fpArg });
let usedRequestCli = '';
let planCode = arg('plan') ? String(arg('plan')).toUpperCase() : null;

if (requestArg) {
  const req = parseRequest(requestArg);
  if (!req.ok) {
    console.error('كود الاشتراك مش مظبوط:', req.error);
    process.exit(2);
  }
  hashBytes = req.deviceHash;
  planCode = planCode || req.plan.code;
  usedRequestCli = req.code;
} else if (!hashBytes) {
  console.error('محتاج --request REQ2-… (كود الاشتراك اللي على شاشة القفل/الترخيص) أو --device-code DC1-… (طوارئ)،');
  console.error('أو --install-id INS-… مع --server، أو --fingerprint للنص الخام. أو شغّل الأداة بدون وسائط للوضع التفاعلي.');
  process.exit(2);
}

if (!planCode) {
  console.error('محتاج --plan M|Q|H|Y|P (أو استخدم --request لأن الخطة جوه الكود).');
  process.exit(2);
}

issue({
  pharmacy: arg('pharmacy'),
  planCode,
  hashBytes,
  installId: installIdArg || null,
  note: arg('note') || '',
  requestCode: usedRequestCli,
});
