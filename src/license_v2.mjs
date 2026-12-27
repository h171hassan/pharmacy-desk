// PHL2 — تراخيص بمدة (شهري/ربع/نصف/سنوي/دائم) + كود طلب من شاشة القفل.
//
// الفورمات (93 بايت: 29 payload + 64 توقيع Ed25519):
//   [0..2]  'PHL'
//   [3]     key_id
//   [4]     version = 2
//   [5]     flags (1 = دائم)
//   [6]     كود الخطة: 'M' | 'Q' | 'H' | 'Y' | 'P'
//   [7..9]  serial (3 بايت)
//   [10..13] nonce (4 بايت)
//   [14..15] تاريخ الإصدار (أيام من 2020-01-01)
//   [16..18] تاريخ الانتهاء (أيام من 2020-01-01، 0xFFFFFF = دائم)
//   [19..28] هاش الجهاز (10 بايت)
//   [29..92] التوقيع
import { createHash, createPublicKey, verify as edVerify, randomBytes } from 'node:crypto';
import { crockfordDecode, crockfordEncode, deviceHash, PUBLIC_KEY_B64 } from './license.mjs';

export const V2_PAYLOAD_LEN = 29;
export const V2_SIG_LEN = 64;
export const V2_TOTAL_LEN = V2_PAYLOAD_LEN + V2_SIG_LEN; // 93
export const V2_VERSION = 2;
export const EPOCH_MS = Date.UTC(2020, 0, 1);
const DAY = 86400000;

export const PLANS = {
  M: { code: 'M', key: 'monthly', label: 'شهري', days: 30, price: 500 },
  Q: { code: 'Q', key: 'quarterly', label: 'ربع سنوي', days: 90, price: 1500 },
  H: { code: 'H', key: 'half_yearly', label: 'نصف سنوي', days: 180, price: 3000 },
  Y: { code: 'Y', key: 'yearly', label: 'سنوي', days: 365, price: 6000 },
  P: { code: 'P', key: 'perpetual', label: 'دائم', days: 0, price: 15000 },
};

export const V2_RESULT = {
  OK: 'OK',
  BAD_LENGTH: 'BAD_LENGTH',
  INVALID_CHARS: 'INVALID_CHARS',
  BAD_MAGIC: 'BAD_MAGIC',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  UNKNOWN_KEY_ID: 'UNKNOWN_KEY_ID',
  BAD_SIGNATURE: 'BAD_SIGNATURE',
  DEVICE_MISMATCH: 'DEVICE_MISMATCH',
  EXPIRED: 'EXPIRED',
  UNKNOWN_PLAN: 'UNKNOWN_PLAN',
};

export const V2_MESSAGE = {
  OK: '',
  BAD_LENGTH: 'المفتاح ناقص أو فيه حرف زيادة',
  INVALID_CHARS: 'فيه حروف غلط في المفتاح',
  BAD_MAGIC: 'المفتاح ده مش بتاع البرنامج',
  UNSUPPORTED_VERSION: 'حدّث البرنامج الأول',
  UNKNOWN_KEY_ID: 'حدّث البرنامج الأول',
  BAD_SIGNATURE: 'المفتاح غير صالح',
  DEVICE_MISMATCH: 'المفتاح ده لجهاز تاني',
  EXPIRED: 'الترخيص ده منتهي',
  UNKNOWN_PLAN: 'خطة غير معروفة في المفتاح',
};

const dayIndex = (ms) => Math.floor((ms - EPOCH_MS) / DAY);
const dayToIso = (idx) => new Date(EPOCH_MS + idx * DAY).toISOString().slice(0, 10);

/// كود الاشتراك (REQ2): هاش الجهاز (١٠ بايت) + كود الخطة (١) + checksum (١)
/// = ١٢ بايت = ٩٦ بت = ٢٠ حرف.
///
/// مفيش nonce ولا تاريخ جواه: الكود **ثابت** لنفس (الجهاز + الخطة)، فلو العميل
/// قفل الشاشة وفتحها بعد ساعة بيلاقي نفس الكود. منع التكرار في الأداة بقى على
/// المسلسل والسجل، مش على الكود.
export const REQ_PREFIX = 'REQ2';
export const REQ_BYTES = 12;

/// كود الطلب القديم (REQ1) — كان فيه nonce عشوائي ٢ بايت (١٤ بايت / ٢٣ حرف).
/// لسه مقبول في الأداة عشان أي كود قديم اتبعت قبل التحديث يفضل يشتغل.
export const LEGACY_REQ_PREFIX = 'REQ1';
export const LEGACY_REQ_BYTES = 14;

function reqChecksum(bytes, length = REQ_BYTES) {
  const h = createHash('sha256').update(bytes.subarray(0, length - 1)).digest();
  return h[0];
}

export function buildRequest(deviceHashBytes, planCode) {
  const plan = PLANS[planCode];
  if (!plan) throw new Error('خطة غير معروفة: ' + planCode);
  const raw = Buffer.alloc(REQ_BYTES);
  deviceHashBytes.copy(raw, 0, 0, 10);
  raw[10] = planCode.charCodeAt(0);
  raw[11] = reqChecksum(raw);
  const text = crockfordEncode(raw);
  return REQ_PREFIX + '-' + (text.match(/.{1,4}/g) || []).join('-');
}

export function parseRequest(text) {
  const source = String(text || '').toUpperCase().trim();
  const legacy = /^REQ1/.test(source);
  const length = legacy ? LEGACY_REQ_BYTES : REQ_BYTES;
  const body = source.replace(/^REQ[12]-?/, '').replace(/[-\s]/g, '');
  const raw = crockfordDecode(body);
  if (!raw || raw.length < length) return { ok: false, error: 'كود الاشتراك مش مكتمل' };
  const bytes = raw.subarray(0, length);
  if (reqChecksum(bytes, length) !== bytes[length - 1]) return { ok: false, error: 'كود الاشتراك فيه غلط (checksum)' };
  const planCode = String.fromCharCode(bytes[10]);
  const plan = PLANS[planCode];
  if (!plan) return { ok: false, error: 'خطة غير معروفة في كود الاشتراك' };
  return {
    ok: true,
    deviceHash: Buffer.from(bytes.subarray(0, 10)),
    plan,
    legacy,
    nonce: legacy ? Buffer.from([bytes[11], bytes[12]]) : null,
    code: source,
  };
}

// المفتاح العام من license.mjs — مصدر واحد للحقيقة.
function publicKey() {
  const raw = Buffer.from(PUBLIC_KEY_B64, 'base64');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
}

export function buildPayload({ deviceHashBytes, planCode, serial, nonce, issuedAt = Date.now(), expiresAt = null }) {
  const payload = Buffer.alloc(V2_PAYLOAD_LEN);
  payload.write('PHL', 0, 'latin1');
  payload[3] = 1;
  payload[4] = V2_VERSION;
  payload[5] = planCode === 'P' ? 1 : 0;
  payload[6] = planCode.charCodeAt(0);
  payload[7] = (serial >> 16) & 0xff;
  payload[8] = (serial >> 8) & 0xff;
  payload[9] = serial & 0xff;
  nonce.copy(payload, 10, 0, 4);
  const iss = dayIndex(issuedAt);
  payload[14] = (iss >> 8) & 0xff;
  payload[15] = iss & 0xff;
  const exp = expiresAt ? dayIndex(expiresAt) : 0xffffff;
  payload[16] = (exp >> 16) & 0xff;
  payload[17] = (exp >> 8) & 0xff;
  payload[18] = exp & 0xff;
  deviceHashBytes.copy(payload, 19, 0, 10);
  return payload;
}

export function verifyLicenseV2(text, fingerprint, now = Date.now()) {
  const raw = crockfordDecode(text);
  if (!raw || raw.length !== V2_TOTAL_LEN) return { code: V2_RESULT.BAD_LENGTH };
  const payload = raw.subarray(0, V2_PAYLOAD_LEN);
  const sig = raw.subarray(V2_PAYLOAD_LEN);
  if (payload.subarray(0, 3).toString('latin1') !== 'PHL') return { code: V2_RESULT.BAD_MAGIC };
  if (payload[4] !== V2_VERSION) return { code: V2_RESULT.UNSUPPORTED_VERSION };
  if (payload[3] !== 1) return { code: V2_RESULT.UNKNOWN_KEY_ID };
  let ok = false;
  try {
    ok = edVerify(null, payload, publicKey(), sig);
  } catch {
    ok = false;
  }
  if (!ok) return { code: V2_RESULT.BAD_SIGNATURE };
  const want = deviceHash(fingerprint);
  if (!payload.subarray(19, 29).equals(want)) return { code: V2_RESULT.DEVICE_MISMATCH };
  const planCode = String.fromCharCode(payload[6]);
  const plan = PLANS[planCode];
  if (!plan) return { code: V2_RESULT.UNKNOWN_PLAN };
  const expIdx = (payload[16] << 16) | (payload[17] << 8) | payload[18];
  const perpetual = expIdx === 0xffffff;
  const expiresAt = perpetual ? null : dayToIso(expIdx);
  // الانتهاء آخر اليوم: المفتاح صالح طول يوم الانتهاء نفسه.
  const expiresMs = perpetual ? null : EPOCH_MS + (expIdx + 1) * DAY - 1;
  if (!perpetual && now > expiresMs) {
    return { code: V2_RESULT.EXPIRED, plan: plan.key, planLabel: plan.label, expiresAt };
  }
  return {
    code: V2_RESULT.OK,
    version: V2_VERSION,
    plan: plan.key,
    planLabel: plan.label,
    planCode,
    perpetual,
    expiresAt,
    daysLeft: perpetual ? null : Math.max(0, Math.ceil((expiresMs - now) / DAY)),
    serial: (payload[7] << 16) | (payload[8] << 8) | payload[9],
    issuedOn: dayToIso((payload[14] << 8) | payload[15]),
    nonce: payload.subarray(10, 14).toString('hex'),
  };
}
