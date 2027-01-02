// PharmaDesk local server: HTTP -> worker bundle (fetch handler) with a D1 shim.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync, createReadStream, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { loadConfig, makeEnv } from './env.mjs';
import { LicenseStore, deviceFingerprint, deviceCodeFromFingerprint } from './license.mjs';
import { setupState, runSetup } from './setup.mjs';
import { makeBackup, listBackups, restoreBackup } from './backup.mjs';
import { startDiscovery, DISCOVERY_PORT } from './discovery.mjs';
import { latestUpdate, listUpdates, localVersionInfo, updatesDir } from './updates.mjs';
import { acquireLock } from './lock.mjs';
import { installLogger, logDir, logFile, listLogs } from './log.mjs';
import { ensureInvoiceSync, pullInvoices } from './invoice_pull.mjs';
import { ensureAccounts } from './accounts.mjs';
import { maintenanceState, createMaintenanceAccount, loginMaintenance, sessionValid, logoutMaintenance, recentLog, logAction } from './maintenance.mjs';
import { validateRequest } from './validate.mjs';

// --- Cloudflare globals the bundle may touch -------------------------------
if (!globalThis.caches) {
  const store = new Map();
  // (بند ٣ v1.3.0) مفتاح الكاش لازم يكون **مستقل عن العنوان**: الجهاز بيسأل
  // السيرفر مرة بـ192.168.x.x ومرة بـ10.0.2.2، وكان كل عنوان بيعمل نسخة كاش
  // لوحده — فالبيع من عنوان بيمسح مفتاحه بس، والقارئ من العنوان التاني بيلاقي
  // نسخة قديمة. بنستخدم المسار بس، وكمان مدة صلاحية قصيرة شبكة أمان لأي
  // مفتاح اتنسى مسحه.
  const TTL_MS = 10 * 60 * 1000;
  const keyOf = (req) => {
    const raw = typeof req === 'string' ? req : req.url;
    try {
      const u = new URL(raw, 'http://local.invalid');
      return u.pathname + u.search;
    } catch {
      return String(raw).replace(/^https?:\/\/[^/]+/, '');
    }
  };
  const cache = {
    async match(req) {
      const key = keyOf(req);
      const hit = store.get(key);
      if (!hit) return undefined;
      if (hit.exp && hit.exp < Date.now()) {
        store.delete(key);
        return undefined;
      }
      return new Response(hit.body, { headers: hit.headers });
    },
    async put(req, res) {
      const key = keyOf(req);
      const body = Buffer.from(await res.arrayBuffer());
      store.set(key, { body, headers: Object.fromEntries(res.headers), exp: Date.now() + TTL_MS });
    },
    async delete(req) {
      return store.delete(keyOf(req));
    },
  };
  globalThis.caches = { default: cache, async open() { return cache; } };
}

// Cloud-only endpoints. The local edition has no cloud, no tenant admin,
// no push, no Telegram and no app store.
const BLOCKED = [
  /^\/api\/tenants(\/|$)/,
  /^\/api\/admin(\/|$)/,
  /^\/api\/licenses?(\/|$)/,
  /^\/api\/license\/(activate|activations|validate)(\/|$)/,
  /^\/api\/app\/(version|releases|upload|plans)(\/|$)/,
  /^\/api\/device-token(\/|$)/,
  /^\/api\/push(\/|$)/,
  /^\/api\/telegram(\/|$)/,
  /^\/api\/online-orders(\/|$)/,
  /^\/api\/complaints(\/|$)/,
  /^\/api\/delivery_agents(\/|$)/,
  // النسخة المحلية بتشتغل على فرع واحد: مفيش تحويلات بين الفروع.
  /^\/api\/transfers(\/|$)/,
  // النسخة المحلية: مفيش تسجيل صيدلية جديدة ولا بحث في دليل الصيدليات.
  /^\/api\/signup(\/|$)/,
  /^\/api\/public(\/|$)/,
  // تليجرام مش موجود في النسخة المحلية — بدل 503 إنجليزي من الحزمة.
  /^\/api\/settings\/telegram(\/|$)/,
  // (بند ٦ v1.3.0) `/api/branches-stock` قراءة بس ومفيدة حتى مع فرع واحد
  // (شاشة الفروع بتقراها) — كانت مقفولة فالشاشة تطلع «مفيش فروع» ورسالة
  // «المسار ده مش موجود». أسعار الفروع لسه مقفولة.
  /^\/api\/branch-prices(\/|$)/,
  // فرع واحد: أي عملية على فرع بعينه (تعطيل/تفعيل/مخزون) مش موجودة.
  /^\/api\/branches\/\d+\//,
];

/// مسارات بتتنفذ بالقراءة بس في النسخة المحلية (الكتابة عليها مقفولة).
const READ_ONLY = [/^\/api\/branches(\/|\d+)?$/];

export const VERSION = '1.4.2';

// كود بناء التطبيق المطلوب (versionCode في app/pubspec.yaml). لازم يفضل متساوي
// معه — scripts/test-v136.mjs بيتأكد.
export const MIN_APP_CODE = 35;

/// بينشئ قاعدة البيانات لو مش موجودة (التثبيت الجديد).
export function ensureDatabase(cfg) {
  if (existsSync(cfg.dbFile)) return false;
  const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const dir = cfg.dbFile.replace(/[\\/][^\\/]+$/, '');
  try { mkdirSync(dir, { recursive: true }); } catch {}
  const db = new DatabaseSync(cfg.dbFile);
  db.exec('PRAGMA journal_mode = WAL');
  for (const name of ['schema.sql', 'sync_changes.sql', 'sync_changes_invoices.sql']) {
    const file = join(decodeURIComponent(root), 'db', name);
    db.exec(readFileSync(file, 'utf8'));
  }
  db.close();
  const files = new DatabaseSync(cfg.filesDbFile);
  files.exec('PRAGMA journal_mode = WAL');
  files.close();
  console.log('db created', cfg.dbFile);
  return true;
}

/// معرّف السيرفر الثابت (بيتولّد أول مرة ويفضل). الكاش منه: النداء بيتكرر مع
/// كل /health، ومفتوح قاعدة لكل نداء مش مقبول.
const _instanceCache = new Map();

export function serverInstance(cfg) {
  const key = cfg && cfg.dbFile ? cfg.dbFile : 'default';
  const cached = _instanceCache.get(key);
  if (cached) return cached;
  let id = '';
  try {
    if (existsSync(cfg.dbFile)) {
      const db = new DatabaseSync(cfg.dbFile);
      try {
        db.exec('CREATE TABLE IF NOT EXISTS server_meta(key TEXT PRIMARY KEY, value TEXT)');
        const row = db.prepare("SELECT value FROM server_meta WHERE key='instance_id'").get();
        id = row && row.value ? String(row.value) : '';
        if (!id) {
          id = randomUUID();
          db.prepare("INSERT INTO server_meta(key,value) VALUES('instance_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(id);
        }
      } finally {
        db.close();
      }
    }
  } catch {
    id = '';
  }
  if (id) _instanceCache.set(key, id);
  return id;
}

/// ترقيات على قاعدة موجودة (التثبيتات القديمة) — كل واحدة آمنة تتكرر.
export function migrateDatabase(cfg) {
  if (!existsSync(cfg.dbFile)) return;
  const db = new DatabaseSync(cfg.dbFile);
  try {
    const cols = db.prepare('PRAGMA table_info(products)').all().map((c) => String(c.name));
    // رقم إصدار الصنف: أساس كشف التعديل المتزامن بين الأجهزة.
    if (!cols.includes('row_version')) {
      db.exec('ALTER TABLE products ADD COLUMN row_version INTEGER DEFAULT 1');
      console.log('migrated: products.row_version');
    }
    // (بند ١/٢/٥ v1.3.0) هوية السيرفر: معرّف ثابت بيتولّد مرة واحدة لكل قاعدة.
    // الأجهزة بتخزنه، ولما يتغير (سيرفر جديد) بتمسح كاش السيرفر القديم بدل ما
    // تخلط صفوف وأكواد من سيرفرين.
    db.exec('CREATE TABLE IF NOT EXISTS server_meta(key TEXT PRIMARY KEY, value TEXT)');
    // خريطة معرّف التثبيت (INS) → كود الجهاز (DC1): العميل بيبعت الـINS في
    // هيدر x-device-id، وبكده نقدر نولّد مفتاح من أي واحد فيهم.
    db.exec(`CREATE TABLE IF NOT EXISTS install_devices(
      install_id TEXT PRIMARY KEY,
      device_code TEXT NOT NULL,
      first_seen TEXT DEFAULT CURRENT_TIMESTAMP,
      last_seen TEXT DEFAULT CURRENT_TIMESTAMP)`);
    // حد الأجهزة: كل تثبيت = جهاز، والسيرفر بيرفض الزيادة عن الحد.
    // blocked=1 للجهاز اللي اتوقف، وname اسم بيبعته العميل (اختياري).
    const devCols = db.prepare('PRAGMA table_info(install_devices)').all().map((c) => String(c.name));
    if (!devCols.includes('blocked')) {
      db.exec('ALTER TABLE install_devices ADD COLUMN blocked INTEGER DEFAULT 0');
      console.log('migrated: install_devices.blocked');
    }
    if (!devCols.includes('name')) {
      db.exec('ALTER TABLE install_devices ADD COLUMN name TEXT');
      console.log('migrated: install_devices.name');
    }
    // (بند ٣ v1.2.5) حماية المرتجع من التكرار: معرّف فريد من العميل، فإعادة
    // إرسال نفس الطلب (شبكة قطعت والعملية اتعادت) بترجع نفس المرتجع بدل ما
    // تنفذ واحد تاني وتحرك المخزون مرتين.
    const retCols = db.prepare('PRAGMA table_info(returns)').all().map((c) => String(c.name));
    if (retCols.length && !retCols.includes('client_uuid')) {
      db.exec('ALTER TABLE returns ADD COLUMN client_uuid TEXT');
      console.log('migrated: returns.client_uuid');
    }
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_returns_client_uuid ON returns(client_uuid) WHERE client_uuid IS NOT NULL AND client_uuid <> ''");
    // (بند ٤ v1.2.7) نفس الحماية لأمر الشراء والمصروف: إعادة إرسال نفس
    // client_uuid (شبكة قطعت) ماينفعش تنشئ نسخة تانية ولا قيود مضاعفة.
    for (const [tbl, idx] of [['purchase_orders', 'idx_po_client_uuid'], ['expenses', 'idx_expenses_client_uuid']]) {
      const cols = db.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => String(c.name));
      if (cols.length && !cols.includes('client_uuid')) {
        db.exec(`ALTER TABLE ${tbl} ADD COLUMN client_uuid TEXT`);
        console.log('migrated:', tbl + '.client_uuid');
      }
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${idx} ON ${tbl}(client_uuid) WHERE client_uuid IS NOT NULL AND client_uuid <> ''`);
    }
    // (بند ٥ v1.2.7) تاريخ بداية الكوبون: عمود جديد، والتواريخ بتتخزن
    // YYYY-MM-DD عشان المقارنة تبقى صحيحة.
    {
      const cCols = db.prepare('PRAGMA table_info(coupons)').all().map((c) => String(c.name));
      if (cCols.length && !cCols.includes('starts_at')) {
        db.exec('ALTER TABLE coupons ADD COLUMN starts_at TEXT');
        console.log('migrated: coupons.starts_at');
      }
    }
    // النسخة المحلية مالهاش «مالك عام»: أي مستخدم متسجل is_super=1 (من إصدار
    // قديم من الإعداد) بيتحوّل مالك صيدلية عادي، وإلا الواجهة ترفض دخوله.
    const fixed = db.prepare('UPDATE users SET is_super=0 WHERE COALESCE(is_super,0)<>0').run();
    if (fixed.changes) console.log('migrated: is_super cleared for', fixed.changes, 'users');
  } catch (e) {
    console.log('migrate failed', String(e && e.message || e));
  } finally {
    db.close();
  }
}

export async function start(cfg = loadConfig()) {
  // مجلد البيانات لازم يكون موجود قبل القفل واللوج — أول تشغيل بعد التثبيت
  // المجلد بيكون لسه ما اتعملش، ولو مقفول هنا السيرفر بيموت قبل ما يعمل حاجة.
  mkdirSync(cfg.dataDir, { recursive: true });
  // One server per database: two writers on the same SQLite file is the
  // fastest way to corrupt a pharmacy's books.
  const lock = acquireLock(join(cfg.dataDir, 'server.lock'));
  if (!lock.ok) {
    const err = new Error(`السيرفر شغال بالفعل على نفس قاعدة البيانات (pid ${lock.pid})`);
    err.code = 'already_running';
    throw err;
  }
  const { default: worker } = await import('../vendor/worker.js');
  // اللوج على الملف: السيرفر بيشتغل كخدمة والكونسول مش موجود.
  installLogger(cfg.dataDir);
  // أول تشغيل بعد التثبيت: القاعدة لسه مش موجودة — بنبنيها من ملفات المخطط
  // بدل ما المثبّت يشغّل أوامر.
  ensureDatabase(cfg);
  migrateDatabase(cfg);
  const env = makeEnv(cfg);
  // (v1.3.6) الوضع الإجباري: أقل كود تطبيق مسموح = كود بناء التطبيق المرفق
  // بالمستودع (1.3.6+29). أي عميل أقدم بيترفض من السيرفر برسالة عربية.
  env.MIN_APP_CODE = String(MIN_APP_CODE);
  // (بند ٨ v1.4.2) نسخة السيرفر نفسه — مرجع appMeta لما مفيش جدول إصدارات.
  env.APP_CODE = String(MIN_APP_CODE);
  env.APP_VERSION = VERSION;
  // دليل الحسابات: من غيره الأرباح والخسائر بتطلع صفر رغم إن القيود موجودة.
  try {
    const accounts = await ensureAccounts(env.DB);
    console.log('chart of accounts', accounts);
  } catch (e) {
    console.log('chart of accounts failed', String(e && e.message || e));
  }
  // Invoices/returns change log: devices pull each other's sales from here.
  try {
    await ensureInvoiceSync(env.DB);
  } catch (e) {
    console.log('invoice sync setup failed', String(e && e.message || e));
  }
  const license = new LicenseStore(env.DB, cfg.dataDir);
  const fingerprint = deviceFingerprint();
  const ctx = { waitUntil: (p) => { Promise.resolve(p).catch(() => {}); }, passThroughOnException() {} };

  // مسارات /api/local/* اللي بتكشف بيانات (تشخيص، نسخ احتياطي، سحب فواتير)
  // محتاجة جلسة دخول حقيقية — قبل كده أي جهاز على الشبكة كان يقراها.
  const requireAuth = async (req, res) => {
    let ok = false;
    try {
      const r = await worker.fetch(new Request('http://127.0.0.1/api/me', {
        method: 'GET',
        headers: {
          cookie: String(req.headers.cookie || ''),
          'x-device-id': String(req.headers['x-device-id'] || ''),
          // (v1.3.7) النداء الداخلي ده مش عميل — لازم يعدّي بوابة الحد الأدنى
          // وإلا الدخول ينجح والجلسة تفضل مرفوضة (401 على كل حاجة).
          'x-app-code': String(MIN_APP_CODE),
        },
      }), env, ctx);
      ok = r.ok;
    } catch {
      ok = false;
    }
    if (ok) return true;
    res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: false, code: 'auth_required', error: 'المسار ده محتاج تسجيل دخول' }));
    return false;
  };

  /// نفس requireAuth بس المالك بس. المسارات المحلية الحساسة (تشخيص، نسخ
  /// احتياطي، سحب فواتير) مالهاش لازمة تتفتح للكاشير.
  // (بند ١ v1.3.2) أي مستخدم داخل (مالك/مدير/كاشير/صيدلي) — مش المالك بس.
  // سحب الفواتير كان محمي بـrequireOwner، فالكاشير والمدير كانوا بياخدوا 403
  // والفواتير عمرها ما بتنزل عندهم، بينما الأصناف وأوامر الشراء مساراتها مفتوحة.
  const requireLogin = async (req, res) => {
    let me = null;
    try {
      const r = await worker.fetch(new Request('http://127.0.0.1/api/me', {
        method: 'GET',
        headers: {
          cookie: String(req.headers.cookie || ''),
          'x-device-id': String(req.headers['x-device-id'] || ''),
          // (v1.3.7) النداء الداخلي ده مش عميل — لازم يعدّي بوابة الحد الأدنى
          // وإلا الدخول ينجح والجلسة تفضل مرفوضة (401 على كل حاجة).
          'x-app-code': String(MIN_APP_CODE),
        },
      }), env, ctx);
      if (r.ok) me = await r.json().catch(() => null);
    } catch {
      me = null;
    }
    const role = String((me && (me.role || (me.user && me.user.role))) || '');
    if (role) return true;
    res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: false, code: 'auth_required', error: 'المسار ده محتاج تسجيل دخول' }));
    return false;
  };

  const requireOwner = async (req, res) => {
    let me = null;
    try {
      const r = await worker.fetch(new Request('http://127.0.0.1/api/me', {
        method: 'GET',
        headers: {
          cookie: String(req.headers.cookie || ''),
          'x-device-id': String(req.headers['x-device-id'] || ''),
          // (v1.3.7) النداء الداخلي ده مش عميل — لازم يعدّي بوابة الحد الأدنى
          // وإلا الدخول ينجح والجلسة تفضل مرفوضة (401 على كل حاجة).
          'x-app-code': String(MIN_APP_CODE),
        },
      }), env, ctx);
      if (r.ok) me = await r.json().catch(() => null);
    } catch {
      me = null;
    }
    const role = String((me && (me.role || (me.user && me.user.role))) || '');
    if (role === 'owner') return true;
    if (role) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: false, code: 'owner_only', error: 'المسار ده للمالك بس' }));
      return false;
    }
    res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: false, code: 'auth_required', error: 'المسار ده محتاج تسجيل دخول' }));
    return false;
  };

  // (بند ٣ v1.3.3) المدير بيشوف ويراجع كل حاجة في فرعه زي المالك بالظبط —
  // النسخ الاحتياطي والتشخيص وإدارة الأجهزة كانت 403 للمدير. القاعدة اللي
  // أكدها المالك: أي بند المدير مش قادر يوصله هو العيب.
  const requireManager = async (req, res) => {
    let me = null;
    try {
      const r = await worker.fetch(new Request('http://127.0.0.1/api/me', {
        method: 'GET',
        headers: {
          cookie: String(req.headers.cookie || ''),
          'x-device-id': String(req.headers['x-device-id'] || ''),
          // (v1.3.7) النداء الداخلي ده مش عميل — لازم يعدّي بوابة الحد الأدنى
          // وإلا الدخول ينجح والجلسة تفضل مرفوضة (401 على كل حاجة).
          'x-app-code': String(MIN_APP_CODE),
        },
      }), env, ctx);
      if (r.ok) me = await r.json().catch(() => null);
    } catch {
      me = null;
    }
    const role = String((me && (me.role || (me.user && me.user.role))) || '');
    if (role === 'owner' || role === 'manager') return true;
    if (role) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: false, code: 'manager_only', error: 'المسار ده للمالك أو المدير' }));
      return false;
    }
    res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: false, code: 'auth_required', error: 'المسار ده محتاج تسجيل دخول' }));
    return false;
  };

  // ---- حد الأجهزة (٣ افتراضيًا) -----------------------------------------
  // السيرفر بيعدّ التثبيتات المتصلة بيه (كل تثبيت = جهاز) ويرفض الجهاز
  // الزيادة برسالة عربي واضحة. العدّ محفوظ في الذاكرة عشان مسار كل طلب يفضل
  // سريع، والقاعدة هي المصدر عند أول طلب وبعد أي تعديل من إعدادات الأجهزة.
  const DEVICE_LIMIT_DEFAULT = 3;
  const deviceState = { loaded: false, limit: DEVICE_LIMIT_DEFAULT, active: new Set(), blocked: new Set(), touched: new Map() };
  // (ميزة ٤) آخر نتيجة نسخة احتياطية — بتتقرا من الواجهة عشان التنبيه.
  let lastBackup = null;
  const loadDeviceState = async () => {
    const rows = (await env.DB.prepare('SELECT install_id, COALESCE(blocked,0) AS blocked FROM install_devices').all().catch(() => ({ results: [] }))).results || [];
    deviceState.active.clear();
    deviceState.blocked.clear();
    for (const r of rows) {
      const id = String(r.install_id || '');
      if (!id) continue;
      if (Number(r.blocked)) deviceState.blocked.add(id);
      else deviceState.active.add(id);
    }
    const limitRow = await env.DB.prepare("SELECT value FROM settings WHERE tenant_id=1 AND key='device_limit'").first().catch(() => null);
    const n = Number(limitRow && limitRow.value);
    deviceState.limit = Number.isInteger(n) && n >= 1 && n <= 50 ? n : DEVICE_LIMIT_DEFAULT;
    deviceState.loaded = true;
  };
  const deviceLimitMessage = (active) =>
    `الحد الأقصى ${deviceState.limit} أجهزة على السيرفر، وده الجهاز رقم ${active + 1}. ` +
    'اقفل جهاز قديم من إعدادات الأجهزة، أو زوّد الحد لو عندك أجهزة أكتر.';

  // حالة الترخيص بتتقرا كتير (كل طلب) — كاش ١٠ ثواني عشان القفل يبقى فوري
  // من غير ما نضرب القاعدة مرتين على كل طلب.
  let licCache = { at: 0, st: null };
  const licenseStatusCached = async () => {
    const now = Date.now();
    if (licCache.st && now - licCache.at < 10000) return licCache.st;
    const st = await license.status(fingerprint);
    licCache = { at: now, st };
    return st;
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      // (بند ٣/٨ v1.3.7) المسارات المحلية (سحب/تشخيص/نسخ/أجهزة) كانت بترد على
      // أي عميل قديم لأنها مش بتعدّي على الوركر. بنفرض نفس بوابة الحد الأدنى
      // هنا: هيدر غايب أو مش رقم = عميل قديم. المستثنى: التحديث والترخيص
      // والصيانة/الإعداد (شاشات بتفتح من المتصفح عشان تصلّح جهاز).
      // (بند ٦ v1.3.8) البوابة على **كل** مسارات /api اللي السيرفر بيردها بنفسه
      // (كانت على /api/local بس، فـnotifications/stocktakes/alternatives بتعدي).
      // (بند ١١ v1.3.9) /api/license/status كان مستثنى قبل v1.3.8 وبقى مقفول
      // بالغلط — رجّعناه مستثنى: العميل القديم لازم يعرف إنه لازم يحدّث.
      const localGateExempt = /^\/api\/local\/(update|license|maintenance|setup)/.test(url.pathname) || /^\/api\/license\/status$/.test(url.pathname);
      const localGateApplies = /^\/api\//.test(url.pathname) && !localGateExempt;
      if (localGateApplies) {
        const rawCode = String(req.headers['x-app-code'] || '').trim();
        const codeNum = /^\d+$/.test(rawCode) ? Number(rawCode) : 0;
        // (بند ١ v1.3.9) أندرويد بيبعت كود البناء مضروب في معمارية الجهاز
        // (1031/2031/4031 لكود 31) لأن Flutter بيحسب versionCode لكل ABI.
        // فبناخد باقي القسمة على 1000 بدل ما نرفضه كأنه عميل قديم.
        // 1029/2029/4029 → 29 = أقدم من الحد الأدنى، فتفضل مرفوضة.
        // (بند ١٠ v1.4.1) نفس تشديد الوركر: أكواد الـABI الحقيقية 1x/2x/4x/8x بس؛
        // أي رقم كبير تاني (9999/10033) كود غير صالح ومرفوض.
        const ABI_MULT = [1, 2, 4, 8];
        const isAbiCode = codeNum >= 1000 && ABI_MULT.includes(Math.floor(codeNum / 1000)) && codeNum % 1000 > 0;
        const appCode = codeNum >= 1000 ? (isAbiCode ? codeNum % 1000 : 0) : codeNum;
        if (appCode < MIN_APP_CODE) {
          // (بند ١٠ v1.4.1) الرد 426 كان من غير latest_code/اسم ولا هيدر حد أدنى،
          // فالتطبيق مايعرفش هو محتاج يحدّث لإيه. بقى زي رد الوركر بالحرف.
          let latestVersion = VERSION;
          let latestName = VERSION;
          try {
            const info = await localVersionInfo({ dataDir: cfg.dataDir, cfg, current: VERSION, settingsVersionDb: 0 });
            latestVersion = String(info.latest_version || VERSION);
            latestName = latestVersion;
          } catch {}
          res.writeHead(426, {
            'content-type': 'application/json; charset=utf-8',
            'x-app-min-code': String(MIN_APP_CODE),
            'x-app-latest-code': String(MIN_APP_CODE),
            'x-app-latest-name': latestName,
          });
          return res.end(JSON.stringify({
            ok: false,
            code: 'update_required',
            error: `لازم تحديث التطبيق — النسخة الحالية ${appCode || 'غير معروفة'} والمطلوب ${MIN_APP_CODE}`,
            latest_code: MIN_APP_CODE,
            latest_name: latestName,
            latest_version: latestVersion,
            min_code: MIN_APP_CODE,
          }));
        }
      }
      if (url.pathname === '/health') {
        // الحد الأدنى: من غير اسم صيدلية ولا أي بيانات. الاكتشاف بيتم بـUDP
        // وبيرد باسم الصيدلية على الشبكة المحلية بس.
        const body = JSON.stringify({
          ok: true,
          app: 'pharmadesk',
          edition: 'local',
          version: VERSION,
          // معرّف عشوائي بحت — مفيش أي بيانات عن الصيدلية.
          instance: serverInstance(cfg),
        });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(body);
      }
      const json = (obj, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(obj));
      };
      // ---- بوابة الأجهزة: أول حاجة بعد الهيلث ----------------------------
      // كل تثبيت = جهاز. لو الجهاز جديد والعدد وصل للحد بيترفض من أول طلب،
      // ولو الجهاز متوقف بيرفض برضه. الرسالة عربي وواضحة للعميل.
      const devHdr = String(req.headers['x-device-id'] || '').trim();
      // اسم الجهاز بييجي من العميل وقد يكون عربي، فبيتبعت percent-encoded
      // (هيدرز HTTP بتقبل ASCII بس).
      const rawDevName = String(req.headers['x-device-name'] || '');
      let devName = '';
      try {
        devName = decodeURIComponent(rawDevName).trim().slice(0, 60);
      } catch {
        devName = rawDevName.trim().slice(0, 60);
      }
      if (devHdr && devHdr.length <= 64) {
        if (!deviceState.loaded) await loadDeviceState();
        if (deviceState.blocked.has(devHdr)) {
          // (بند ٩ v1.2.4) الجهاز المحجوب يدويًا كان بياخد رسالة «تجاوز حد
          // الأجهزة» — رسالة غلط. دلوقتي رسالة مخصوصة برمز مختلف.
          return json({
            ok: false,
            code: 'device_blocked',
            error: 'الجهاز ده متوقف من إعدادات الأجهزة — كلّم المالك يشغّله تاني.',
          }, 403);
        }
        if (!deviceState.active.has(devHdr)) {
          if (deviceState.active.size >= deviceState.limit) {
            // (بند ٢ في تقرير v1.2.1) الجهاز المرفوض **مايتسجلش** كجهاز نشط:
            // قبل كده كان بيتحفظ بـblocked=0، فأول إعادة تشغيل كان بيتحسب ضمن
            // النشطين ويعدّي الحد (وصل 6 والحد 3). دلوقتي بيرفض وخلاص، وأول ما
            // المالك يرفع الحد الجهاز بيحاول تاني ويدخل.
            return json({ ok: false, code: 'device_limit', limit: deviceState.limit, active: deviceState.active.size, error: deviceLimitMessage(deviceState.active.size) }, 403);
          }
          try {
            await env.DB.prepare(`INSERT INTO install_devices(install_id,device_code,name) VALUES(?,?,?)
              ON CONFLICT(install_id) DO UPDATE SET last_seen=CURRENT_TIMESTAMP, name=COALESCE(excluded.name, install_devices.name)`)
              .bind(devHdr, deviceCodeFromFingerprint(fingerprint), devName || null).run();
          } catch {}
          deviceState.active.add(devHdr);
          deviceState.touched.set(devHdr, Date.now());
        } else {
          const last = deviceState.touched.get(devHdr) || 0;
          if (Date.now() - last > 300000) {
            deviceState.touched.set(devHdr, Date.now());
            try {
              await env.DB.prepare('UPDATE install_devices SET last_seen=CURRENT_TIMESTAMP, device_code=?, name=COALESCE(?, name) WHERE install_id=?')
                .bind(deviceCodeFromFingerprint(fingerprint), devName || null, devHdr).run();
            } catch {}
          }
        }
      }

      // ---- حساب الصيانة: التوكن في الهيدر أو الكوكي ----------------------
      const maintToken = String(req.headers['x-maintenance-token'] || '').trim();
      const clientIp = () => String(req.socket?.remoteAddress || '');
      const readJsonBody = async () => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        try {
          return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          return {};
        }
      };
      const requireMaintenance = async () => {
        if (await sessionValid(env.DB, maintToken)) return true;
        json({ ok: false, code: 'maintenance_auth', error: 'سجّل دخول الصيانة الأول' }, 401);
        return false;
      };

      if (url.pathname === '/api/local/setup' && req.method === 'GET') {
        return json(await setupState(env.DB));
      }
      if (url.pathname === '/api/local/setup' && req.method === 'POST') {
        const chunksS = [];
        for await (const c of req) chunksS.push(c);
        let bodyS = {};
        try { bodyS = JSON.parse(Buffer.concat(chunksS).toString('utf8') || '{}'); } catch {}
        const out = await runSetup(env.DB, bodyS);
        return json(out, out.ok ? 200 : 400);
      }
      if (url.pathname === '/api/local/update' && req.method === 'GET') {
        // (وضع إجباري v1.3.5) الأجهزة بتقرا ده عند الفتح: أحدث نسخة، أقل نسخة
        // مسموحة، ورقم شكل الإعدادات اللي بيحدد مسح الكاش القديم.
        let settingsVersionDb = 0;
        try {
          const row = await env.DB.prepare("SELECT value FROM settings WHERE tenant_id=1 AND key='settings_version'").first();
          settingsVersionDb = Number(row?.value) || 0;
        } catch {}
        return json(await localVersionInfo({
          dataDir: cfg.dataDir, cfg, current: VERSION, settingsVersionDb,
        }));
      }
      if (url.pathname === '/api/local/update/file' && req.method === 'GET') {
        const all = listUpdates({ dataDir: cfg.dataDir, cfg });
        if (!all.length) return json({ ok: false, error: 'مفيش نسخة جديدة على السيرفر' }, 404);
        const f = all[0];
        // (بند ٨ v1.3.6) كان بيقدّم أي ملف موجود حتى لو أقدم من السيرفر،
        // فالعميل ينزّل نسخة أقدم ويعلّق في لوب تحديث. لازم يكون أحدث فعلاً.
        const newer = String(f.version || '').localeCompare(String(VERSION), undefined, { numeric: true }) > 0;
        if (!newer) return json({ ok: false, error: 'مفيش نسخة أحدث من السيرفر على الجهاز' }, 404);
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename="${f.name}"`,
          'content-length': String(f.bytes),
        });
        return createReadStream(f.file).pipe(res);
      }
      if (url.pathname === '/api/local/diagnostics' && req.method === 'GET') {
        if (!(await requireManager(req, res))) return;
        const q = async (sql) => { try { return await env.DB.prepare(sql).first(); } catch { return null; } };
        const counts = {
          users: (await q('SELECT count(*) AS n FROM users'))?.n ?? 0,
          branches: (await q('SELECT count(*) AS n FROM branches'))?.n ?? 0,
          products: (await q('SELECT count(*) AS n FROM products'))?.n ?? 0,
          sales: (await q('SELECT count(*) AS n FROM sales'))?.n ?? 0,
          outbox_pending: 0,
        };
        let dbBytes = 0;
        try { dbBytes = statSync(cfg.dbFile).size; } catch {}
        let backups = [];
        try { backups = listBackups({ dataDir: cfg.dataDir, cfg }); } catch {}
        const st = await license.status(fingerprint);
        return json({
          ok: true, edition: 'local', version: VERSION,
          pharmacy: (await q('SELECT name FROM tenants WHERE id=1'))?.name || '',
          db: { file: cfg.dbFile, bytes: dbBytes },
          counts,
          license: { licensed: st.licensed, trial_days_left: st.trial.days_left, locked: st.locked, device_code: st.device_code },
          backups: {
            count: backups.length,
            latest: backups[0]?.file || '',
            latest_bytes: backups[0]?.bytes || 0,
            latest_files_bytes: backups[0]?.files?.bytes || 0,
            keep: 14,
          },
          logs: { dir: logDir(cfg.dataDir), latest: logFile(cfg.dataDir), files: listLogs(cfg.dataDir).length },
          server_time: new Date().toISOString(),
          uptime_seconds: Math.round(process.uptime()),
        });
      }
      if (url.pathname === '/api/local/backups' && req.method === 'GET') {
        if (!(await requireManager(req, res))) return;
        return json({ ok: true, backups: listBackups({ dataDir: cfg.dataDir, cfg }) });
      }
      if (url.pathname === '/api/local/backup-status' && req.method === 'GET') {
        // (بند ٤ في v1.2.4) الحالة كانت بترد بدون دخول وبتكشف مسار الملف على
        // الشبكة. دلوقتي: المالك بس، ومن غير مسار الملف.
        if (!(await requireManager(req, res))) return;
        const list = (() => { try { return listBackups({ dataDir: cfg.dataDir, cfg }); } catch { return []; } })();
        const latest = list[0] || null;
        return json({
          ok: true,
          every_hours: 24,
          last_run: lastBackup ? { at: lastBackup.at, ok: lastBackup.ok, bytes: lastBackup.bytes, error: lastBackup.error } : null,
          latest_at: latest?.at || '',
          latest_bytes: latest?.bytes || 0,
          count: list.length,
          failed: lastBackup ? lastBackup.ok === false : false,
        });
      }
      // (بند ٦ v1.4.1) تنزيل نسخة معيّنة من الواجهة (المالك والمدير).
      const lbDl = url.pathname.match(/^\/api\/local\/backups\/([^/]+)\/download$/);
      if (lbDl && req.method === 'GET') {
        if (!(await requireManager(req, res))) return;
        const name = decodeURIComponent(lbDl[1]);
        const entry = listBackups({ dataDir: cfg.dataDir, cfg }).find((b) => b.name === name);
        if (!entry || !existsSync(entry.file)) return json({ ok: false, error: 'النسخة مش موجودة' }, 404);
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename="${entry.name}"`,
          'content-length': String(statSync(entry.file).size),
        });
        return createReadStream(entry.file).pipe(res);
      }
      // (بند ٦ v1.4.1) استرجاع نسخة من الواجهة: نسخة أمان الأول، بعدين استبدال
      // الملف وإعادة فتح القاعدة — من غير ما السيرفر يقف.
      const lbRs = url.pathname.match(/^\/api\/local\/backups\/([^/]+)\/restore$/);
      if (lbRs && req.method === 'POST') {
        if (!(await requireManager(req, res))) return;
        const chunks = [];
        for await (const c of req) chunks.push(c);
        let body = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
        if (String(body.confirm || '').toUpperCase() !== 'RESTORE') {
          return json({ ok: false, error: 'اكتب RESTORE للتأكيد — الاسترجاع يستبدل بيانات الصيدلية الحالية' }, 400);
        }
        const name = decodeURIComponent(lbRs[1]);
        const entry = listBackups({ dataDir: cfg.dataDir, cfg }).find((b) => b.name === name);
        if (!entry || !existsSync(entry.file)) return json({ ok: false, error: 'النسخة مش موجودة' }, 404);
        // نسخة أمان من الحالة الحالية قبل الاستبدال.
        try {
          makeBackup({ db: env.DB, filesDb: env.FILES, dataDir: cfg.dataDir, cfg, targets: cfg.backupTargets || [], kind: 'manual' });
        } catch {}
        // (بند ٦ v1.4.1) الترتيب مهم: نقفل القاعدتين **قبل** استبدال الملفات.
        // لو استبدلنا والاتصال لسه مفتوح، الـWAL القديم بيتكتب فوق الملف الجديد
        // وبيطلع «database disk image is malformed».
        try { env.DB.close(); } catch {}
        try { env.FILES.close(); } catch {}
        let out;
        try {
          out = restoreBackup({
            dataDir: cfg.dataDir, cfg,
            file: entry.file,
            filesFile: entry.files?.file || '',
            dbFile: cfg.dbFile,
            filesDbFile: cfg.filesDbFile,
          });
        } finally {
          try { env.DB.reopen(cfg.dbFile); } catch {}
          try { env.FILES.reopen(cfg.filesDbFile); } catch {}
        }
        await logAction(env.DB, 'backup_restore', { ok: Boolean(out.ok), ip: clientIp(), note: name });
        return json({ ok: out.ok !== false, ...out }, out.ok === false ? 500 : 200);
      }
      if (url.pathname === '/api/local/backups' && req.method === 'POST') {
        if (!(await requireManager(req, res))) return;
        const out = makeBackup({
          db: env.DB,
          filesDb: env.FILES,
          dataDir: cfg.dataDir,
          cfg,
          targets: cfg.backupTargets || [],
          kind: 'manual',
        });
        return json(out, out.ok ? 200 : 500);
      }
      if (url.pathname === '/api/local/license' && req.method === 'GET') {
        return json(await license.status(fingerprint));
      }
      if (url.pathname === '/api/local/license/plans' && req.method === 'GET') {
        return json({ ok: true, plans: license.plans() });
      }
      if (url.pathname === '/api/local/license/request' && req.method === 'GET') {
        const out = license.requestCode(fingerprint, url.searchParams.get('plan') || 'M');
        return json(out, out.ok ? 200 : 400);
      }
      if (url.pathname === '/api/local/license/device-code' && req.method === 'GET') {
        return json({ ok: true, device_code: deviceCodeFromFingerprint(fingerprint), fingerprint_source: fingerprint.split('|')[0] });
      }
      if (url.pathname === '/api/local/license/activate' && req.method === 'POST') {
        const chunks0 = [];
        for await (const c of req) chunks0.push(c);
        let body0 = {};
        try { body0 = JSON.parse(Buffer.concat(chunks0).toString('utf8') || '{}'); } catch {}
        const out = await license.activate(body0.key || body0.license_key || '', fingerprint);
        return json(out, out.ok ? 200 : 400);
      }
      if (url.pathname === '/api/local/pull/invoices' && req.method === 'GET') {
        // (بند ١ v1.3.2) كل الأدوار بتسحب: الكاشير محتاج يشوف فاتورة الجهاز
        // التاني عشان يعمل عليها مرتجع، والمدير كذلك.
        if (!(await requireLogin(req, res))) return;
        // Differential pull: invoices and returns from every device.
        const out = await pullInvoices(env.DB, {
          since: url.searchParams.get('since') || '',
          limit: url.searchParams.get('limit') || 200,
        });
        return json(out);
      }
      if (url.pathname === '/api/license/status' && req.method === 'GET') {
        // Local edition: the app keeps its own screen, the answer comes from PHL1.
        const st = await license.status(fingerprint);
        // كود الصيدلية من قاعدة البيانات: الفواتير والباركود بيستخدموه، فلازم
        // الترخيص يقول نفس الكود بدل كود ثابت.
        const tenantCode =
          (await env.DB.prepare('SELECT code FROM tenants WHERE id=1').first().catch(() => null))?.code ||
          'PH01';
        return json({
          ok: true,
          license: {
            activated: true,
            valid: !st.locked,
            // مفتاح موجود بس منتهي: الترخيص يبان «منتهي» مش «غير مفعّل».
            expired: !!(st.license && !st.licensed),
            trial_ended: st.locked,
            clock_tampered: !!st.clock_tampered,
            device_activation_required: false,
            device_activated: true,
            grandfather: false,
            // اسم الصيدلية الحقيقي من الإعداد — مش اسم ثابت.
            client_name: (await env.DB.prepare('SELECT name FROM tenants WHERE id=1').first().catch(() => null))?.name || 'صيدلية محلية',
            // الخطة الحقيقية من المفتاح (شهري/ربع/نص/سنوي/دائم) — مش 'local'.
            // المفتاح هو مصدر الخطة حتى لو انتهى (بتظهر «منتهي» مع خطته).
            plan: st.license ? (st.license.plan || 'local') : 'trial',
            // تاريخ انتهاء التجربة الحقيقي — مش «دائم» مع خطة تجريبية.
            expires_at: st.license
              ? (st.license.expiresAt || '')
              : new Date(Date.now() + Math.max(0, Number(st.trial.days_left) || 0) * 86400000)
                  .toISOString().slice(0, 10),
            days_left: st.license ? (st.license.daysLeft ?? 0) : st.trial.days_left,
            max_branches: 0,
            max_users: 0,
            tenant_id: 1,
            slug: 'main',
            // كود الصيدلية الحقيقي (اللي الفواتير والباركود بيستخدموه) — مش كود ثابت.
            code: tenantCode,
            pharmacy_code: tenantCode,
            // كود الجهاز نفسه اللي أداة التوليد بتاخده — يتعرض جنب معرّف التثبيت.
            device_code: st.device_code,
            // خطة الترخيص ومدة الانتهاء (PHL2) — للعرض في شاشة الترخيص.
            plan_label: st.license?.planLabel || '',
            plan_code: st.license?.planCode || '',
            perpetual: st.license?.perpetual ?? false,
            license_expires_at: st.license?.expiresAt || '',
            license_days_left: st.license?.daysLeft ?? (st.license ? 0 : null),
            local: st,
          },
        });
      }
      // الكتابة على الفروع مقفولة: النسخة المحلية بتشتغل على فرع واحد.
      if (req.method !== 'GET' && READ_ONLY.some((re) => re.test(url.pathname))) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, code: 'not_in_local_edition', error: 'إدارة الفروع مش موجودة في النسخة المحلية' }));
      }
      if (BLOCKED.some((re) => re.test(url.pathname))) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, code: 'not_in_local_edition', error: 'المسار ده مش موجود في النسخة المحلية' }));
      }
      // سجّل معرّف التثبيت اللي الجهاز بيبعته مع كل طلب، واربطه بكود الجهاز.
      // (بوابة الأجهزة بقت فوق قبل أي مسار — شوف applyDeviceGate)
      // تحويل معرّف التثبيت (INS) لكود الجهاز (DC1) — عشان توليد المفتاح
      // يقبل أي واحد فيهم من غير ما نطلب من العميل يبعت الاتنين.
      const insM = url.pathname.match(/^\/api\/local\/license\/install\/(.+)$/);
      if (insM && req.method === 'GET') {
        const ins = decodeURIComponent(insM[1]).trim();
        const row = await env.DB.prepare('SELECT device_code FROM install_devices WHERE install_id=?').bind(ins).first().catch(() => null);
        if (!row) return json({ ok: false, error: 'معرّف التثبيت ده لسه ما اتصلش بالسيرفر — افتح البرنامج على الجهاز مرة واحدة وابعت كود الجهاز (DC1) بدلًا منه' }, 404);
        return json({ ok: true, install_id: ins, device_code: row.device_code });
      }
      // ---- الأجهزة المتصلة: عرض، تعديل الحد، إيقاف/تشغيل جهاز --------------
      if (url.pathname === '/api/local/devices' && req.method === 'GET') {
        // (بند 1) إدارة الأجهزة للمالك بس — الكاشير/المدير 403.
        if (!(await requireManager(req, res))) return;
        if (!deviceState.loaded) await loadDeviceState();
        const rows = (await env.DB.prepare(`SELECT install_id, device_code, COALESCE(name,'') AS name,
            first_seen, last_seen, COALESCE(blocked,0) AS blocked
          FROM install_devices ORDER BY COALESCE(blocked,0) ASC, first_seen ASC`).all().catch(() => ({ results: [] }))).results || [];
        return json({ ok: true, limit: deviceState.limit, active: deviceState.active.size, blocked: deviceState.blocked.size, devices: rows });
      }
      if (url.pathname === '/api/local/devices/limit' && req.method === 'POST') {
        // (بند 1) إدارة الأجهزة للمالك بس — الكاشير/المدير 403.
        if (!(await requireManager(req, res))) return;
        const chunksD = [];
        for await (const c of req) chunksD.push(c);
        let bodyD = {};
        try { bodyD = JSON.parse(Buffer.concat(chunksD).toString('utf8') || '{}'); } catch {}
        const limit = Number(bodyD.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
          return json({ ok: false, error: 'الحد لازم رقم صحيح بين 1 و50' }, 400);
        }
        await env.DB.prepare(`INSERT INTO settings(tenant_id,key,value) VALUES(1,'device_limit',?)
          ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value`).bind(String(limit)).run();
        deviceState.limit = limit;
        deviceState.loaded = true;
        return json({ ok: true, limit, active: deviceState.active.size });
      }
      // ---- حساب الصيانة ولوحة الصيانة -------------------------------------
      // مفيش اسم مستخدم ثابت في الكود: الحساب بيتعمل أول تركيب، واللي بيتخزن
      // بصمة كلمة السر بس. الاسترجاع يدوي على جهاز السيرفر (مفيش «نسيت كلمة السر»).
      if (url.pathname === '/api/local/maintenance/status' && req.method === 'GET') {
        return json({ ok: true, ...(await maintenanceState(env.DB)), min_password: 12 });
      }
      if (url.pathname === '/api/local/maintenance/setup' && req.method === 'POST') {
        const body = await readJsonBody();
        const out = await createMaintenanceAccount(env.DB, { username: body.username, password: body.password, ip: clientIp() });
        return json(out, out.ok ? 200 : 400);
      }
      if (url.pathname === '/api/local/maintenance/login' && req.method === 'POST') {
        const body = await readJsonBody();
        const out = await loginMaintenance(env.DB, { username: body.username, password: body.password, ip: clientIp() });
        return json(out, out.ok ? 200 : (out.code === 'too_many_attempts' ? 429 : 401));
      }
      if (url.pathname === '/api/local/maintenance/logout' && req.method === 'POST') {
        const out = await logoutMaintenance(env.DB, maintToken);
        return json(out);
      }
      if (url.pathname === '/api/local/maintenance/overview' && req.method === 'GET') {
        if (!(await requireMaintenance())) return;
        const q = async (sql) => { try { return await env.DB.prepare(sql).first(); } catch { return null; } };
        const st = await license.status(fingerprint);
        let dbBytes = 0;
        try { dbBytes = statSync(cfg.dbFile).size; } catch {}
        let backups = [];
        try { backups = listBackups({ dataDir: cfg.dataDir, cfg }); } catch {}
        return json({
          ok: true,
          version: VERSION,
          edition: 'local',
          pharmacy: (await q('SELECT name FROM tenants WHERE id=1'))?.name || '',
          counts: {
            products: (await q('SELECT count(*) AS n FROM products WHERE active=1'))?.n ?? 0,
            customers: (await q('SELECT count(*) AS n FROM customers'))?.n ?? 0,
            users: (await q('SELECT count(*) AS n FROM users WHERE active=1'))?.n ?? 0,
            sales_today: (await q("SELECT count(*) AS n FROM sales WHERE date(created_at)=date('now')"))?.n ?? 0,
            sales_total: (await q('SELECT count(*) AS n FROM sales'))?.n ?? 0,
          },
          license: { licensed: st.licensed, plan: st.planLabel || st.plan || '', locked: st.locked, trial_days_left: st.trial?.days_left ?? null, expires_at: st.expiresAt || '' },
          devices: { limit: deviceState.limit, active: deviceState.active.size, blocked: deviceState.blocked.size },
          backups: { count: backups.length, latest: backups[0]?.file || '', latest_bytes: backups[0]?.bytes || 0 },
          db: { file: cfg.dbFile, bytes: dbBytes },
          logs: { dir: logDir(cfg.dataDir), latest: logFile(cfg.dataDir), files: listLogs(cfg.dataDir).length },
          server_time: new Date().toISOString(),
          uptime_seconds: Math.round(process.uptime()),
        });
      }
      if (url.pathname === '/api/local/maintenance/backup' && req.method === 'POST') {
        if (!(await requireMaintenance())) return;
        const out = makeBackup({ db: env.DB, filesDb: env.FILES, dataDir: cfg.dataDir, cfg, targets: cfg.backupTargets || [], kind: 'manual' });
        await logAction(env.DB, 'backup', { ok: Boolean(out.ok), ip: clientIp(), note: out.file || '' });
        return json(out, out.ok ? 200 : 500);
      }
      if (url.pathname === '/api/local/maintenance/check' && req.method === 'POST') {
        if (!(await requireMaintenance())) return;
        let integrity = 'unknown';
        try {
          const row = await env.DB.prepare('PRAGMA quick_check').first();
          integrity = String(row?.quick_check || Object.values(row || {})[0] || '');
        } catch (e) {
          integrity = 'error';
        }
        await logAction(env.DB, 'check', { ok: integrity === 'ok', ip: clientIp(), note: integrity });
        return json({ ok: true, integrity, healthy: integrity === 'ok' });
      }
      if (url.pathname === '/api/local/maintenance/log' && req.method === 'GET') {
        if (!(await requireMaintenance())) return;
        const limit = Number(url.searchParams.get('limit') || 100);
        const rows = await recentLog(env.DB, limit);
        let tail = [];
        try {
          const text = readFileSync(logFile(cfg.dataDir), 'utf8');
          tail = text.trim().split('\n').slice(-Math.min(100, Math.max(1, limit)));
        } catch {}
        return json({ ok: true, actions: rows, tail });
      }
      if (url.pathname === '/api/local/devices/rename' && req.method === 'POST') {
        // (بند 1) إدارة الأجهزة للمالك بس — الكاشير/المدير 403.
        if (!(await requireManager(req, res))) return;
        const chunksR = [];
        for await (const c of req) chunksR.push(c);
        let bodyR = {};
        try { bodyR = JSON.parse(Buffer.concat(chunksR).toString('utf8') || '{}'); } catch {}
        const target = String(bodyR.install_id || '').trim();
        const name = String(bodyR.name || '').trim().slice(0, 60);
        if (!target) return json({ ok: false, error: 'محتاج install_id' }, 400);
        if (!name) return json({ ok: false, error: 'اكتب اسم للجهاز' }, 400);
        // (بند ٦) تسمية جهاز وهمي كانت بترجع 200 من غير أي تغيير — 404.
        const exists = await env.DB.prepare('SELECT install_id FROM install_devices WHERE install_id=?').bind(target).first().catch(() => null);
        if (!exists) return json({ ok: false, error: 'الجهاز ده مش موجود في السجل' }, 404);
        await env.DB.prepare('UPDATE install_devices SET name=? WHERE install_id=?').bind(name, target).run();
        return json({ ok: true, install_id: target, name });
      }
      if (url.pathname === '/api/local/devices/block' && req.method === 'POST') {
        // (بند 1) إدارة الأجهزة للمالك بس — الكاشير/المدير 403.
        if (!(await requireManager(req, res))) return;
        const chunksB = [];
        for await (const c of req) chunksB.push(c);
        let bodyB = {};
        try { bodyB = JSON.parse(Buffer.concat(chunksB).toString('utf8') || '{}'); } catch {}
        const target = String(bodyB.install_id || '').trim();
        if (!target) return json({ ok: false, error: 'محتاج install_id' }, 400);
        const wantBlocked = bodyB.blocked !== false;
        if (!deviceState.loaded) await loadDeviceState();
        // (بند ٢) فك الحجب والعدد كامل كان بيعدّي الحد. بنرفض الفك برسالة
        // بتقول الأرقام الصح، وبنسيب المالك يرفع الحد أو يقفل جهاز تاني.
        if (!wantBlocked && !deviceState.active.has(target) && deviceState.active.size >= deviceState.limit) {
          return json({
            ok: false,
            code: 'device_limit',
            limit: deviceState.limit,
            active: deviceState.active.size,
            error: `مش هينفع نفك الحجب: الحد ${deviceState.limit} جهاز و${deviceState.active.size} شغالين بالفعل. ` +
              'زوّد الحد الأول أو اقفل جهاز تاني.',
          }, 409);
        }
        // (بند ٦) حجب جهاز وهمي كان بيرجع 200 — 404.
        const existsB = await env.DB.prepare('SELECT install_id FROM install_devices WHERE install_id=?').bind(target).first().catch(() => null);
        if (!existsB) return json({ ok: false, error: 'الجهاز ده مش موجود في السجل' }, 404);
        await env.DB.prepare('UPDATE install_devices SET blocked=? WHERE install_id=?').bind(wantBlocked ? 1 : 0, target).run();
        deviceState.loaded = false;
        await loadDeviceState();
        return json({
          ok: true,
          install_id: target,
          blocked: wantBlocked,
          active: deviceState.active.size,
          limit: deviceState.limit,
          message: wantBlocked ? 'الجهاز اتوقف — مش هيدخل السيرفر تاني لحد ما تشغّله.' : 'الجهاز اشتغل تاني.',
        });
      }
      // --- مسارات محلية بسيطة مش موجودة في حزمة السحابة -------------------
      // الحضور والانصراف: **مش** بنعمل شيم محلي هنا. الحزمة عندها المسار الصح
      // (/api/attendance/clock) اللي بيسجل للمستخدم اللي داخل بجلسته وبيتحقق من
      // الـPIN بتاعه. الشيم القديم كان بيقبل user_id/email من الجسم، فكان أي حد
      // يسجل حضور غيره، والكاشير (اللي داخل بالـPIN في جلسة مؤقتة) كان ياخد 400.
      // الإشعارات: النسخة المحلية مفيهاش إشعارات دفع، بس الجدول موجود —
      // بنرجّع اللي فيه بدل 404 عشان الشاشة ما تقعش على طريق مسدود.
      if (url.pathname === '/api/notifications' && req.method === 'GET') {
        if (!(await requireAuth(req, res))) return;
        const rows = (await env.DB.prepare(`SELECT * FROM notifications ORDER BY id DESC LIMIT 100`).all()).results || [];
        return json({ ok: true, rows, unread: rows.filter((r) => !r.is_read).length });
      }
      if (url.pathname === '/api/notifications/read' && req.method === 'POST') {
        if (!(await requireAuth(req, res))) return;
        await env.DB.prepare('UPDATE notifications SET is_read=1').run();
        return json({ ok: true });
      }
      // البدائل: أصناف بنفس المادة الفعالة (كانت 404 على شاشة تفاصيل الصنف).
      const altM = url.pathname.match(/^\/api\/products\/(\d+)\/alternatives$/);
      if (altM && req.method === 'GET') {
        if (!(await requireAuth(req, res))) return;
        const pid = Number(altM[1]);
        const prd = await env.DB.prepare('SELECT active_ingredient FROM products WHERE id=?').bind(pid).first().catch(() => null);
        const ing = String(prd?.active_ingredient || '').trim();
        // بنرجّع الرصيد كمان: البديل اللي مش على الجهاز بيتعلّم «في فرع تاني»
        // بدل ما يتشال من القايمة ويبان كأن مفيش بديل.
        const rows = ing
          ? (await env.DB.prepare(`SELECT p.id,p.name,p.active_ingredient,p.price_box,p.price_strip,p.active,
                COALESCE((SELECT SUM(b.qty_strips) FROM batches b WHERE b.product_id=p.id),0) AS stock_strips
              FROM products p
              WHERE p.active_ingredient=? AND p.id<>? AND COALESCE(p.active,1)=1 ORDER BY p.name LIMIT 50`).bind(ing, pid).all()).results || []
          : [];
        return json({ ok: true, alternatives: rows });
      }
      // الجرد: قائمة الجردات. بدء الجرد واعتماده في الحزمة (بيبني البنود من
      // التشغيلات وبيسجل حركة المخزون بالفرق) — الشيم القديم كان بيعمل جرد فاضي
      // للمالك بس، فالمدير كان ياخد 403 والبنود تفضل صفر.
      if (url.pathname === '/api/stocktakes' && req.method === 'GET') {
        if (!(await requireAuth(req, res))) return;
        const rows = (await env.DB.prepare(`SELECT * FROM stocktakes ORDER BY id DESC LIMIT 100`).all()).results || [];
        return json({ ok: true, rows });
      }
      // قفل الترخيص على السيرفر: بعد ما التجربة تخلص (أو لو ساعة السيرفر رجعت
      // لورا) كل مسارات البيانات بترفض — على كل جهاز، حتى لو حد ندى الـAPI
      // على طول من غير الواجهة. المسارات المستثناة (الصحة، الإعداد، الترخيص)
      // اتنفذت فوق قبل النقطة دي. البيانات نفسها ما بتتمسحش.
      if (url.pathname.startsWith('/api/')) {
        const st = await licenseStatusCached();
        if (st.locked) {
          res.writeHead(423, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          return res.end(JSON.stringify({
            ok: false,
            code: 'license_locked',
            reason: st.clock_tampered ? 'clock' : 'trial_ended',
            device_code: st.device_code,
            error: st.clock_tampered
              ? 'تاريخ الجهاز اتغيّر لورا. رجّع التاريخ الصح، أو ابعت كود الجهاز للمالك.'
              : 'التجربة خلصت. ابعت كود الجهاز للمالك عشان يبعتلك مفتاح التفعيل.',
          }));
        }
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = chunks.length ? Buffer.concat(chunks) : undefined;
      // تحقق على المدخلات قبل الحزمة: مدخل غلط = 400 برسالة عربية، مش 500.
      if (body && body.length && body.length < 1024 * 512) {
        const ct = String(req.headers['content-type'] || '');
        if (ct.includes('application/json')) {
          let parsed;
          let parsedOk = true;
          try { parsed = JSON.parse(body.toString('utf8')); } catch { parsedOk = false; }
          if (parsedOk) {
            const problem = await validateRequest(req.method, url.pathname, parsed, env.DB);
            if (problem) {
              res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
              return res.end(JSON.stringify({ ok: false, code: 'invalid_input', error: problem }));
            }
          }
        }
      }
      // A product created without `active` lands with active='' and disappears
      // from the differential pull, so other devices never see it. Default it.
      if (body && req.method === 'POST' && url.pathname === '/api/products') {
        try {
          const j = JSON.parse(body.toString('utf8'));
          if (j && typeof j === 'object' && !Array.isArray(j) && j.active === undefined) {
            j.active = 1;
            body = Buffer.from(JSON.stringify(j));
          }
        } catch {}
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
        else if (v !== undefined) headers.set(k, v);
      }
      const request = new Request(url.toString(), {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      });
      const response = await worker.fetch(request, env, ctx);
      const out = Buffer.from(await response.arrayBuffer());
      const h = {};
      response.headers.forEach((v, k) => { h[k] = v; });
      // (بند ٨ v1.4.2) هيدرز النسخة كانت فاضية على ردود الدخول العادية (كانت
      // بتتحط على 426 بس)، والتطبيق كان بيقراها فاضية. بقت على كل رد /api.
      if (!h['x-app-latest-code']) h['x-app-latest-code'] = String(MIN_APP_CODE);
      if (!h['x-app-latest-name']) h['x-app-latest-name'] = VERSION;
      if (!h['x-app-min-code']) h['x-app-min-code'] = String(MIN_APP_CODE);
      res.writeHead(response.status, h);
      res.end(out);
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: String(e && e.message || e) }));
    }
  });

  // Worker's scheduled handler (cleanup jobs). Run hourly; it self-gates on 22:00 UTC.
  const timer = setInterval(() => {
    if (typeof worker.scheduled === 'function') {
      worker.scheduled({ scheduledTime: Date.now(), cron: '0 * * * *' }, env, ctx);
    }
  }, 60 * 60 * 1000);
  timer.unref?.();

  server.on('close', () => lock.release());
  await new Promise((ok) => server.listen(cfg.port, cfg.host, ok));
  const discovery = startDiscovery({
    port: cfg.discoveryPort || DISCOVERY_PORT,
    info: () => ({ port: cfg.port, version: VERSION, name: 'PharmaDesk' }),
  });

  // Daily local backup; runs at startup too so a shop that never restarts still gets one.
  const backupEvery = 24 * 60 * 60 * 1000;
  const runBackup = () => {
    // (ميزة ٤) بنسجل نتيجة آخر نسخة احتياطية عشان الواجهة تنبّه لو فشلت.
    try {
      const out = makeBackup({
        db: env.DB,
        filesDb: env.FILES,
        dataDir: cfg.dataDir,
        cfg,
        targets: cfg.backupTargets || [],
      });
      lastBackup = {
        at: new Date().toISOString(),
        ok: out.ok !== false,
        file: out.file || '',
        bytes: out.bytes || 0,
        error: out.ok === false ? (out.error || 'فشلت النسخة') : '',
      };
      console.log('backup', out.ok ? 'ok' : 'failed', out.file, out.bytes);
    } catch (e) {
      lastBackup = { at: new Date().toISOString(), ok: false, file: '', bytes: 0, error: String(e.message || e) };
      console.log('backup failed', String(e.message || e));
    }
  };
  const backupTimer = setInterval(runBackup, backupEvery);
  backupTimer.unref?.();
  setTimeout(runBackup, 60 * 1000).unref?.();

  return { server, env, cfg, discovery, runBackup };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = loadConfig();
  // مفيش خروج لو القاعدة مش موجودة: start() بيعملها بنفسه أول تشغيل.
  let started;
  try {
    started = await start(cfg);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const { server } = started;
  console.log(`PharmaDesk local server on http://${cfg.host}:${cfg.port}  (db: ${cfg.dbFile})`);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
}
