// حساب الصيانة ولوحة الصيانة — النسخة المحلية.
//
// قواعد متفق عليها:
// - **مفيش اسم مستخدم ثابت ولا هاش ثابت في الكود**. الحساب بيتعمل أول تركيب
//   من شاشة «إنشاء حساب الصيانة»: اسم مستخدم يختاره المالك + كلمة سر ١٢ حرف
//   على الأقل.
// - اللي بيتخزن على السيرفر: **بصمة كلمة السر بس** (PBKDF2-SHA256).
// - محاولات الدخول الغلط بتتسجل، والتأخير بيزيد مع كل محاولة فاشلة.
// - **مفيش «نسيت كلمة السر»**: الاسترجاع يدوي على جهاز السيرفر —
//   `node scripts/maintenance-reset.mjs --yes` بيمسح الحساب، وبعدها الشاشة
//   بترجع تطلب إنشاء حساب جديد من نفس المكان. (أو استرجاع نسخة احتياطية.)
import { webcrypto as crypto, randomBytes, timingSafeEqual } from 'node:crypto';
import { hashPassword } from './setup.mjs';

const b64 = (b) => Buffer.from(b).toString('base64');
const USERNAME_RE = /^[A-Za-z0-9._@-]{3,32}$/;
export const MIN_PASSWORD = 12;
const SESSION_HOURS = 8;
const FAIL_WINDOW_MINUTES = 15;

export async function ensureMaintenanceTables(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS maintenance_account(
    id INTEGER PRIMARY KEY CHECK (id = 1),
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  await db.exec(`CREATE TABLE IF NOT EXISTS maintenance_log(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT DEFAULT CURRENT_TIMESTAMP,
    action TEXT NOT NULL,
    ok INTEGER NOT NULL DEFAULT 0,
    ip TEXT,
    note TEXT)`);
  await db.exec(`CREATE TABLE IF NOT EXISTS maintenance_attempts(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT,
    at TEXT DEFAULT CURRENT_TIMESTAMP,
    ok INTEGER NOT NULL DEFAULT 0)`);
  await db.exec(`CREATE TABLE IF NOT EXISTS maintenance_sessions(
    token TEXT PRIMARY KEY,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    last_seen TEXT DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT NOT NULL)`);
}

export async function logAction(db, action, { ok = true, ip = '', note = '' } = {}) {
  try {
    await db.prepare('INSERT INTO maintenance_log(action,ok,ip,note) VALUES(?,?,?,?)')
      .bind(String(action), ok ? 1 : 0, String(ip || ''), String(note || '')).run();
  } catch {}
}

export async function maintenanceState(db) {
  await ensureMaintenanceTables(db);
  const row = await db.prepare('SELECT username, created_at FROM maintenance_account WHERE id=1').first().catch(() => null);
  return { exists: Boolean(row), username: row ? String(row.username) : '', created_at: row?.created_at || null };
}

export function validateUsername(value) {
  const username = String(value || '').trim();
  if (!USERNAME_RE.test(username)) {
    return { ok: false, error: 'اسم المستخدم لازم ٣-٣٢ حرف (حروف إنجليزي أو أرقام أو . _ - @)' };
  }
  return { ok: true, username };
}

export function validatePassword(value) {
  const password = String(value || '');
  if (password.length < MIN_PASSWORD) {
    return { ok: false, error: `كلمة السر لازم ${MIN_PASSWORD} حرف على الأقل` };
  }
  if (password.length > 200) return { ok: false, error: 'كلمة السر طويلة أوي' };
  return { ok: true, password };
}

export async function createMaintenanceAccount(db, { username, password, ip = '' }) {
  await ensureMaintenanceTables(db);
  const state = await maintenanceState(db);
  if (state.exists) {
    return { ok: false, code: 'already_exists', error: 'حساب الصيانة موجود بالفعل على السيرفر ده' };
  }
  const u = validateUsername(username);
  if (!u.ok) return { ok: false, code: 'bad_username', error: u.error };
  const p = validatePassword(password);
  if (!p.ok) return { ok: false, code: 'bad_password', error: p.error };

  const hash = await hashPassword(p.password);
  await db.prepare('INSERT INTO maintenance_account(id,username,password_hash) VALUES(1,?,?)')
    .bind(u.username, hash).run();
  await logAction(db, 'create', { ok: true, ip, note: u.username });
  return { ok: true, username: u.username };
}

async function verifyPassword(stored, password) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]) || 100000;
  const salt = Buffer.from(parts[2], 'base64');
  const want = Buffer.from(parts[3], 'base64');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const got = Buffer.from(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, want.length * 8));
  return got.length === want.length && timingSafeEqual(got, want);
}

/// عدد المحاولات الفاشلة في آخر ١٥ دقيقة لنفس العنوان.
export async function recentFailures(db, ip) {
  const row = await db.prepare(`SELECT count(*) AS n FROM maintenance_attempts
    WHERE ip=? AND ok=0 AND at >= datetime('now', ?)`)
    .bind(String(ip || ''), `-${FAIL_WINDOW_MINUTES} minutes`).first().catch(() => null);
  return Number(row?.n || 0);
}

/// التأخير التصاعدي: أول محاولتين مجانًا، وبعدها ٢ث، ٤ث، ٨ث… لحد ٥ دقايق.
export function delayFor(failures) {
  if (failures <= 2) return 0;
  return Math.min(300, 2 ** (failures - 2));
}

export async function loginMaintenance(db, { username, password, ip = '' }) {
  await ensureMaintenanceTables(db);
  const failures = await recentFailures(db, ip);
  const wait = delayFor(failures);
  if (wait > 0) {
    return {
      ok: false,
      code: 'too_many_attempts',
      retry_after: wait,
      error: `محاولات كتير غلط. استنى ${wait} ثانية وجرّب تاني.`,
    };
  }
  const row = await db.prepare('SELECT username, password_hash FROM maintenance_account WHERE id=1').first().catch(() => null);
  const okUser = row && String(row.username).toLowerCase() === String(username || '').trim().toLowerCase();
  const okPass = row ? await verifyPassword(row.password_hash, String(password || '')) : false;
  if (!okUser || !okPass) {
    await db.prepare('INSERT INTO maintenance_attempts(ip,ok) VALUES(?,0)').bind(String(ip || '')).run().catch(() => {});
    await logAction(db, 'login', { ok: false, ip, note: String(username || '').slice(0, 40) });
    const nextFailures = failures + 1;
    return {
      ok: false,
      code: 'bad_credentials',
      retry_after: delayFor(nextFailures),
      error: 'اسم المستخدم أو كلمة السر غلط',
    };
  }
  await db.prepare('INSERT INTO maintenance_attempts(ip,ok) VALUES(?,1)').bind(String(ip || '')).run().catch(() => {});
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_HOURS * 3600000).toISOString();
  await db.prepare('INSERT INTO maintenance_sessions(token,expires_at) VALUES(?,?)').bind(token, expires).run();
  await logAction(db, 'login', { ok: true, ip, note: row.username });
  return { ok: true, token, expires_at: expires, username: row.username };
}

export async function sessionValid(db, token) {
  if (!token) return false;
  const row = await db.prepare('SELECT token, expires_at FROM maintenance_sessions WHERE token=?').bind(String(token)).first().catch(() => null);
  if (!row) return false;
  if (Date.parse(row.expires_at) < Date.now()) {
    await db.prepare('DELETE FROM maintenance_sessions WHERE token=?').bind(String(token)).run().catch(() => {});
    return false;
  }
  await db.prepare("UPDATE maintenance_sessions SET last_seen=CURRENT_TIMESTAMP WHERE token=?").bind(String(token)).run().catch(() => {});
  return true;
}

export async function logoutMaintenance(db, token) {
  if (!token) return { ok: true };
  await db.prepare('DELETE FROM maintenance_sessions WHERE token=?').bind(String(token)).run().catch(() => {});
  return { ok: true };
}

/// مسح الحساب (للاسترجاع اليدوي على جهاز السيرفر بس).
export async function deleteMaintenanceAccount(db, { ip = '', note = '' } = {}) {
  await ensureMaintenanceTables(db);
  const before = await maintenanceState(db);
  await db.prepare('DELETE FROM maintenance_account WHERE id=1').run();
  await db.prepare('DELETE FROM maintenance_sessions').run().catch(() => {});
  await logAction(db, 'delete', { ok: true, ip, note: note || before.username });
  return { ok: true, deleted: before.exists };
}

export async function recentLog(db, limit = 100) {
  const rows = (await db.prepare('SELECT at, action, ok, ip, note FROM maintenance_log ORDER BY id DESC LIMIT ?')
    .bind(Math.max(1, Math.min(500, Number(limit) || 100))).all().catch(() => ({ results: [] }))).results || [];
  return rows;
}
