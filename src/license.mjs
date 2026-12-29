// PHL1 offline license for the local edition.
// Format spec: LICENSE-FORMAT-PHL1.md (license team). The app-side Dart verifier
// lives in app-reference/license_verifier.dart; this is the server-side twin.
import { createHash, createPublicKey, verify as edVerify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { verifyLicenseV2, V2_RESULT, V2_MESSAGE, PLANS as V2_PLANS, buildRequest } from './license_v2.mjs';
import { join } from 'node:path';

export const PUBLIC_KEY_B64 = '17fOhqx5Tz5U95DXMglSD7+2G/bYgnZriDqYYiD+25U=';
const PAYLOAD_LEN = 21;
const SIG_LEN = 64;
const TOTAL_LEN = 85;
const FORMAT_VERSION = 1;
const KEY_ID = 1;
const FLAG_PERPETUAL = 1;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const RESULT = {
  OK: 'OK',
  BAD_LENGTH: 'BAD_LENGTH',
  INVALID_CHARS: 'INVALID_CHARS',
  BAD_MAGIC: 'BAD_MAGIC',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  UNKNOWN_KEY_ID: 'UNKNOWN_KEY_ID',
  BAD_SIGNATURE: 'BAD_SIGNATURE',
  DEVICE_MISMATCH: 'DEVICE_MISMATCH',
  NOT_PERPETUAL: 'NOT_PERPETUAL',
};

export const RESULT_MESSAGE = {
  OK: '',
  BAD_LENGTH: 'المفتاح ناقص أو فيه حرف زيادة',
  INVALID_CHARS: 'فيه حروف غلط في المفتاح',
  BAD_MAGIC: 'المفتاح ده مش بتاع البرنامج',
  UNSUPPORTED_VERSION: 'حدّث البرنامج الأول',
  UNKNOWN_KEY_ID: 'حدّث البرنامج الأول',
  BAD_SIGNATURE: 'المفتاح غير صالح',
  DEVICE_MISMATCH: 'المفتاح ده لجهاز تاني',
  NOT_PERPETUAL: 'الترخيص ده منتهي',
};

export function normalizeKey(text) {
  return String(text || '')
    .replace(/[-_.\s]/g, '')
    .toUpperCase()
    .replace(/I/g, '1')
    .replace(/L/g, '1')
    .replace(/O/g, '0');
}

export function crockfordDecode(text) {
  const t = normalizeKey(text);
  let bits = 0;
  let val = 0;
  const out = [];
  for (const ch of t) {
    const i = CROCKFORD.indexOf(ch);
    if (i < 0) return null;
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((val >> bits) & 0xff);
    }
  }
  return Buffer.from(out);
}

export function crockfordEncode(bytes) {
  let bits = 0;
  let val = 0;
  let out = '';
  for (const b of bytes) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD[(val >> bits) & 31];
    }
  }
  if (bits > 0) out += CROCKFORD[(val << (5 - bits)) & 31];
  return out;
}

export function deviceHash(fingerprint) {
  return createHash('sha256').update(String(fingerprint), 'utf8').digest().subarray(0, 10);
}

export function deviceCodeFromFingerprint(fingerprint) {
  const code = crockfordEncode(deviceHash(fingerprint));
  return 'DC1-' + (code.match(/.{1,4}/g) || []).join('-');
}

function publicKey() {
  const raw = Buffer.from(PUBLIC_KEY_B64, 'base64');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
}

export function verifyLicense(text, fingerprint) {
  const raw = crockfordDecode(text);
  if (!raw || raw.length !== TOTAL_LEN) return { code: RESULT.BAD_LENGTH };
  const payload = raw.subarray(0, PAYLOAD_LEN);
  const sig = raw.subarray(PAYLOAD_LEN);
  if (payload.subarray(0, 3).toString('latin1') !== 'PHL') return { code: RESULT.BAD_MAGIC };
  if (payload[4] !== FORMAT_VERSION) return { code: RESULT.UNSUPPORTED_VERSION };
  if (payload[3] !== KEY_ID) return { code: RESULT.UNKNOWN_KEY_ID };
  let ok = false;
  try {
    ok = edVerify(null, payload, publicKey(), sig);
  } catch {
    ok = false;
  }
  if (!ok) return { code: RESULT.BAD_SIGNATURE };
  const want = deviceHash(fingerprint);
  if (!payload.subarray(8, 18).equals(want)) return { code: RESULT.DEVICE_MISMATCH };
  const flags = payload[5];
  if (!(flags & FLAG_PERPETUAL)) return { code: RESULT.NOT_PERPETUAL };
  return {
    code: RESULT.OK,
    keyId: payload[3],
    formatVersion: payload[4],
    flags,
    perpetual: !!(flags & FLAG_PERPETUAL),
    localEdition: !!(flags & 2),
    issuedOn: new Date(Date.UTC(2020, 0, 1) + ((payload[6] << 8) | payload[7]) * 86400000),
    serial: (payload[18] << 16) | (payload[19] << 8) | payload[20],
  };
}

// --- device fingerprint ----------------------------------------------------
export function deviceFingerprint() {
  if (process.env.PHARMADESK_FINGERPRINT) return process.env.PHARMADESK_FINGERPRINT;
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8' });
      const m = out.match(/MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/);
      if (m) return `WINDOWS|MG=${m[1].toLowerCase()}|local`;
    } catch {}
    return `WINDOWS|MG=unknown-${hostname()}|local`;
  }
  // dev / linux: stable machine id, clearly marked so it never collides with Windows
  try {
    const id = readFileSync('/etc/machine-id', 'utf8').trim();
    return `LINUX|MG=${id}|local`;
  } catch {
    return `LINUX|MG=${hostname()}|local`;
  }
}

// --- trial + key storage ---------------------------------------------------
const TRIAL_DAYS = 14;
const DAY = 86400000;
/// سماحية رجوع الساعة: أقل من كده ممكن يكون فرق توقيت/NTP، أكتر منه تلاعب.
const CLOCK_TOLERANCE_MS = 6 * 60 * 60 * 1000;

export function todayStr(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function olderIso(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

export class LicenseStore {
  constructor(db, dataDir) {
    this.db = db;
    this.file = join(dataDir, 'trial.json');
  }
  async setting(key) {
    const row = await this.db.prepare('SELECT value FROM settings WHERE tenant_id=1 AND key=?').bind(key).first();
    return row ? row.value : null;
  }
  async setSetting(key, value) {
    await this.db.prepare('INSERT INTO settings(tenant_id,key,value) VALUES(1,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value').bind(key, value).run();
  }
  readFileState() {
    try {
      return existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : {};
    } catch {
      return {};
    }
  }
  writeFileState(state) {
    writeFileSync(this.file, JSON.stringify(state, null, 1));
  }
  // trial start is the oldest of DB value and file value, so moving the clock
  // back or deleting one copy cannot restart the trial.
  async trialStart() {
    const fromDb = await this.setting('trial_started_at');
    const fromFile = this.readFileState().trial_started_at || null;
    const start = olderIso(fromDb || null, fromFile);
    if (start) {
      if (start !== fromDb) await this.setSetting('trial_started_at', start);
      if (start !== fromFile) this.writeFileState({ ...this.readFileState(), trial_started_at: start });
    }
    return start;
  }
  async ensureTrial() {
    const start = await this.trialStart();
    if (start) return start;
    const now = new Date().toISOString();
    await this.setSetting('trial_started_at', now);
    this.writeFileState({ ...this.readFileState(), trial_started_at: now });
    return now;
  }
  async licenseKey() {
    const fromDb = await this.setting('license_key');
    const fromFile = this.readFileState().license_key || null;
    return fromDb || fromFile || null;
  }
  async saveLicenseKey(key) {
    await this.setSetting('license_key', key);
    this.writeFileState({ ...this.readFileState(), license_key: key, activated_at: new Date().toISOString() });
  }
  /// آخر وقت شافه السيرفر (أكبر قيمة، في القاعدة وفي الملف). رجوع ساعة
  /// السيرفر أو الجهاز لورا بيبان بمقارنة الوقت الحالي بالوقت ده.
  async lastSeen() {
    const fromDb = await this.setting('last_seen_at');
    const fromFile = this.readFileState().last_seen_at || null;
    if (!fromDb) return fromFile;
    if (!fromFile) return fromDb;
    return Date.parse(fromDb) >= Date.parse(fromFile) ? fromDb : fromFile;
  }
  async saveLastSeen(iso) {
    await this.setSetting('last_seen_at', iso);
    this.writeFileState({ ...this.readFileState(), last_seen_at: iso });
  }
  async status(fingerprint) {
    const start = await this.ensureTrial();
    const now = Date.now();
    const seenRaw = await this.lastSeen();
    const seenMs = seenRaw ? Date.parse(seenRaw) : 0;
    // ساعة رجعت لورا أكتر من ٦ ساعات = تلاعب (٦ ساعات سماحية لفرق التوقيت
    // والتوقيت الصيفي وضبط NTP، مش أكتر).
    const tampered = !!seenMs && now < seenMs - CLOCK_TOLERANCE_MS;
    if (!seenMs || now > seenMs) await this.saveLastSeen(new Date(now).toISOString());
    // التوقيت اللي بيتحسب بيه دايمًا هو الأكبر بين ساعة السيرفر وآخر وقت
    // متسجل، فإرجاع الساعة لورا مش بيرجّع التجربة.
    const effectiveNow = Math.max(now, seenMs || 0);
    const startedMs = Date.parse(start);
    const daysUsed = Math.floor((effectiveNow - startedMs) / DAY);
    const trialDaysLeft = Math.max(0, TRIAL_DAYS - daysUsed);
    const trialExpired = trialDaysLeft <= 0;
    const key = await this.licenseKey();
    let license = null;
    if (key) {
      // PHL2 الأول (فيه مدة وخطة)، وبعده PHL1 (المفتاح الدائم القديم).
      const v2 = verifyLicenseV2(key, fingerprint);
      if (v2.code === V2_RESULT.OK || v2.code === V2_RESULT.EXPIRED) {
        license = {
          ...v2,
          format: 'PHL2',
          valid: v2.code === V2_RESULT.OK,
          message: V2_MESSAGE[v2.code] || '',
        };
      } else {
        const check = verifyLicense(key, fingerprint);
        license = {
          ...check,
          format: 'PHL1',
          valid: check.code === RESULT.OK,
          message: RESULT_MESSAGE[check.code] || '',
        };
      }
    }
    const licensed = !!(license && license.valid);
    return {
      ok: true,
      edition: 'local',
      licensed,
      trial: { started_at: start, days_total: TRIAL_DAYS, days_left: trialDaysLeft, expired: trialExpired },
      device_code: deviceCodeFromFingerprint(fingerprint),
      license,
      // مقفول: التجربة خلصت ومفيش مفتاح سليم، أو الساعة رجعت لورا (تلاعب).
      locked: (!licensed && trialExpired) || tampered,
      clock_tampered: tampered,
      server_time: new Date(now).toISOString(),
      support_phone: '01206705729',
      verified_at: new Date().toISOString(),
    };
  }
  /// كود الطلب اللي العميل بيبعته للمالك (REQ1-…): هاش الجهاز + الخطة + nonce.
  /// المالك بيحطه في الأداة زي ما هو، فمش محتاج يقرأ كود الجهاز ولا يختار خطة.
  requestCode(fingerprint, planCode) {
    const plan = V2_PLANS[String(planCode || '').toUpperCase()];
    if (!plan) return { ok: false, error: 'خطة غير معروفة' };
    return {
      ok: true,
      request_code: buildRequest(deviceHash(fingerprint), plan.code),
      plan: { code: plan.code, key: plan.key, label: plan.label, days: plan.days, price: plan.price },
    };
  }
  /// خطط الأسعار اللي بتتعرض على شاشة القفل.
  plans() {
    return Object.values(V2_PLANS).map((p) => ({ code: p.code, key: p.key, label: p.label, days: p.days, price: p.price }));
  }
  async activate(text, fingerprint) {
    // PHL2 (بمدة) الأول، وبعده PHL1 (دائم).
    const v2 = verifyLicenseV2(text, fingerprint);
    if (v2.code === V2_RESULT.OK) {
      await this.saveLicenseKey(normalizeKey(text));
      return { ok: true, ...(await this.status(fingerprint)) };
    }
    const check = verifyLicense(text, fingerprint);
    if (check.code !== RESULT.OK) {
      // لو المفتاح شكله PHL2 بس منتهي، الرسالة تقول كده بوضوح.
      if (v2.code === V2_RESULT.EXPIRED) {
        return { ok: false, code: v2.code, error: V2_MESSAGE[v2.code] };
      }
      const v2IsKey = v2.code && v2.code !== V2_RESULT.BAD_MAGIC && v2.code !== V2_RESULT.BAD_LENGTH;
      return v2IsKey
        ? { ok: false, code: v2.code, error: V2_MESSAGE[v2.code] || RESULT_MESSAGE[check.code] }
        : { ok: false, code: check.code, error: RESULT_MESSAGE[check.code] };
    }
    await this.saveLicenseKey(normalizeKey(text));
    return { ok: true, ...(await this.status(fingerprint)) };
  }
}
