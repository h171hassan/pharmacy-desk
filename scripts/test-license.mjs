// PHL1 conformance against the license team's vectors + trial/lock behaviour.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deviceCodeFromFingerprint, verifyLicense, deviceHash, crockfordEncode, RESULT, LicenseStore } from '../src/license.mjs';
import { buildRequest, parseRequest } from '../src/license_v2.mjs';
import { carriedDays, priorExpiryMs, renewalBaseMs, renewalExpiryMs, DAY_MS } from '../src/license_renewal.mjs';
import { D1 } from '../src/d1.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

const vectors = JSON.parse(readFileSync(new URL('../test/fixtures/phl1-vectors.json', import.meta.url), 'utf8'));
let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
};

for (const v of vectors.vectors) {
  if (v.fingerprint_string) {
    const code = deviceCodeFromFingerprint(v.fingerprint_string);
    ok(`device code ${v.name}`, code === v.device_code, `${code} != ${v.device_code}`);
  }
  // مفتاح «جهاز تاني» لازم يتجرّب على بصمة مش بصمته، وإلا هيعدّي صح.
  const refFp = vectors.vectors[0].fingerprint_string;
  const fpToUse = v.expected_reason === 'DEVICE_MISMATCH' ? refFp : (v.fingerprint_string || refFp);
  const check = verifyLicense(v.license, fpToUse);
  if (v.expected === 'VALID') ok(`verify ${v.name}`, check.code === RESULT.OK, check.code);
  else ok(`reject ${v.name} (${v.expected_reason})`, check.code === (v.expected_reason || RESULT.DEVICE_MISMATCH), check.code);
}

// tampered key: flip one character
const good = vectors.vectors[0];
const tampered = good.license.slice(0, 20) + (good.license[20] === 'A' ? 'B' : 'A') + good.license.slice(21);
ok('tampered key rejected', verifyLicense(tampered, good.fingerprint_string).code !== RESULT.OK, 'accepted a tampered key');

// --- كود الاشتراك REQ2: كود واحد ثابت لكل (جهاز + مدة) ----------------------
const reqFp = 'WINDOWS|MG=11111111-2222-3333-4444-555555555555|local';
const reqHash = deviceHash(reqFp);
const reqM1 = buildRequest(reqHash, 'M');
const reqM2 = buildRequest(reqHash, 'M');
ok('REQ2 بادئة وطول ٢٠ حرف', /^REQ2-([0-9A-Z]{4}-){4}[0-9A-Z]{4}$/.test(reqM1), reqM1);
ok('REQ2 ثابت لنفس (الجهاز + المدة)', reqM1 === reqM2, `${reqM1} != ${reqM2}`);
ok('REQ2 بيختلف مع المدة', reqM1 !== buildRequest(reqHash, 'Y'));
ok('REQ2 بيختلف مع الجهاز', reqM1 !== buildRequest(deviceHash(reqFp + 'x'), 'M'));
const parsedReq = parseRequest(reqM1);
ok('REQ2 بيتقرا والخطة جواه', parsedReq.ok === true && parsedReq.plan.code === 'M', JSON.stringify(parsedReq).slice(0, 120));
ok('REQ2 بيرجّع نفس هاش الجهاز', parsedReq.ok && parsedReq.deviceHash.equals(reqHash));
// نعدّل حرف في وسط الكود (مش آخر حرف — آخر حرف فيه بتات حشو).
const flipAt = 8;
const badReq = reqM1.slice(0, flipAt) + (reqM1[flipAt] === 'A' ? 'B' : 'A') + reqM1.slice(flipAt + 1);
ok('REQ2 متلاعب فيه مرفوض', parseRequest(badReq).ok === false, badReq);

// كود قديم REQ1 (فيه nonce) لازم يفضل مقبول في الأداة.
const legacy = Buffer.alloc(14);
reqHash.copy(legacy, 0, 0, 10);
legacy[10] = 'Q'.charCodeAt(0);
legacy[11] = 0x12;
legacy[12] = 0x34;
const legacySum = createHash('sha256').update(legacy.subarray(0, 13)).digest()[0];
legacy[13] = legacySum;
const legacyCode = 'REQ1-' + (crockfordEncode(legacy).match(/.{1,4}/g) || []).join('-');
const legacyParsed = parseRequest(legacyCode);
ok('كود REQ1 القديم لسه مقبول', legacyParsed.ok === true && legacyParsed.plan.code === 'Q' && legacyParsed.legacy === true, JSON.stringify(legacyParsed).slice(0, 120));

// (v1.1.0) التجديد المبكر: الأيام المتبقية بتتضاف على المدة الجديدة.
{
  const at = Date.parse('2026-12-30T10:00:00.000Z');
  const hex = 'aabbccddeeff00112233';
  const other = 'ffeeddccbbaa33221100';
  const entries = [
    { deviceHash: hex, expiresAtMs: at + 10 * DAY_MS, perpetual: false },
    { deviceHash: other, expiresAtMs: at + 99 * DAY_MS, perpetual: false },
    { deviceHash: hex, expiresAtMs: at + 4 * DAY_MS, perpetual: false },
  ];
  ok('renewal: no prior key starts today', renewalBaseMs(at, priorExpiryMs([], hex, at)) === at);
  ok('renewal: prior active key found for the same device only', priorExpiryMs(entries, hex, at) === at + 10 * DAY_MS, String(priorExpiryMs(entries, hex, at)));
  ok('renewal: other device expiry ignored', priorExpiryMs(entries, other, at) === at + 99 * DAY_MS);
  ok('renewal: expired prior key does not extend', priorExpiryMs([{ deviceHash: hex, expiresAtMs: at - DAY_MS }], hex, at) === null);
  ok('renewal: perpetual prior key does not extend', priorExpiryMs([{ deviceHash: hex, perpetual: true, expiresAtMs: at + 30 * DAY_MS }], hex, at) === null);
  ok('renewal: 30-day renewal on 10 remaining = 40 days total', renewalExpiryMs(at, 30, priorExpiryMs(entries, hex, at)) === at + 40 * DAY_MS);
  ok('renewal: carried days reported', carriedDays(at, priorExpiryMs(entries, hex, at)) === 10);
  ok('renewal: expired license restarts from today', renewalExpiryMs(at, 90, null) === at + 90 * DAY_MS);
  ok('renewal: perpetual plan has no expiry', renewalExpiryMs(at, 0, priorExpiryMs(entries, hex, at)) === null);
  // السجلات القديمة مخزّنة تاريخ بس: بنحسبها من أول اليوم (مش آخره) عشان ما
  // ندّيش أيام زيادة عن المدفوع.
  const legacy = [{ deviceHash: hex, expiresAt: '2027-01-09' }];
  ok('renewal: legacy date-only entry parsed at start of day', priorExpiryMs(legacy, hex, at) === Date.parse('2027-01-09T00:00:00.000Z'), String(priorExpiryMs(legacy, hex, at)));
  ok('renewal: legacy entry inside the same day is not counted', priorExpiryMs([{ deviceHash: hex, expiresAt: '2026-12-30' }], hex, at) === null);
}

// trial + lock
// (v1.1.0) الاختبار ده بيشتغل من نسخة نظيفة: بيبني قاعدة مؤقتة في /tmp بدل ما
// يفترض إن فيه data/pharmacy.db جاهز في مجلد الشغل.
const testEnv = prepareTestEnv('test-license', 8799);
const cfg = { ...loadConfig(), dbFile: testEnv.db, dataDir: testEnv.dataDir };
const db = new D1(cfg.dbFile);
const store = new LicenseStore(db, cfg.dataDir);
const fp = vectors.vectors[0].fingerprint_string;
const fresh = await store.status(fp);
ok('trial starts at 14 days', fresh.trial.days_left === 14, String(fresh.trial.days_left));
ok('fresh install is not locked', fresh.locked === false);

const old = new Date(Date.now() - 20 * 86400000).toISOString();
await store.setSetting('trial_started_at', old);
store.writeFileState({ ...store.readFileState(), trial_started_at: old });
const expired = await store.status(fp);
ok('trial expires and locks', expired.locked === true && expired.trial.days_left === 0, JSON.stringify(expired.trial));

const act = await store.activate(good.license, good.fingerprint_string);
ok('activate with a valid key', act.ok === true && act.licensed === true, JSON.stringify(act).slice(0, 120));
ok('locked clears after activation', act.locked === false);
const wrongDevice = await store.activate(vectors.vectors[2].license, good.fingerprint_string);
ok('key for another device refused', wrongDevice.ok === false && wrongDevice.code === RESULT.DEVICE_MISMATCH, JSON.stringify(wrongDevice));

// restore dev state
await store.setSetting('trial_started_at', new Date().toISOString());
store.writeFileState({ trial_started_at: new Date().toISOString(), license_key: null });
await db.prepare("DELETE FROM settings WHERE tenant_id=1 AND key='license_key'").run();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
