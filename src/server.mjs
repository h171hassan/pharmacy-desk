// PharmaDesk local server: HTTP -> worker bundle (fetch handler) with a D1 shim.
import { createServer } from 'node:http';
import { existsSync, statSync, createReadStream, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { loadConfig, makeEnv } from './env.mjs';
import { LicenseStore, deviceFingerprint, deviceCodeFromFingerprint } from './license.mjs';
import { setupState, runSetup } from './setup.mjs';
import { makeBackup, listBackups } from './backup.mjs';
import { startDiscovery, DISCOVERY_PORT } from './discovery.mjs';
import { latestUpdate, listUpdates, updatesDir } from './updates.mjs';
import { acquireLock } from './lock.mjs';
import { installLogger, logDir, logFile, listLogs } from './log.mjs';
import { ensureInvoiceSync, pullInvoices } from './invoice_pull.mjs';
import { ensureAccounts } from './accounts.mjs';
import { validateRequest } from './validate.mjs';

// --- Cloudflare globals the bundle may touch -------------------------------
if (!globalThis.caches) {
  const store = new Map();
  const cache = {
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      const hit = store.get(key);
      return hit ? new Response(hit.body, { headers: hit.headers }) : undefined;
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      const body = Buffer.from(await res.arrayBuffer());
      store.set(key, { body, headers: Object.fromEntries(res.headers) });
    },
    async delete(req) {
      const key = typeof req === 'string' ? req : req.url;
      return store.delete(key);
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
  /^\/api\/rx-requests(\/|$)/,
  /^\/api\/complaints(\/|$)/,
  /^\/api\/delivery_agents(\/|$)/,
  // النسخة المحلية بتشتغل على فرع واحد: مفيش تحويلات بين الفروع.
  /^\/api\/transfers(\/|$)/,
  // النسخة المحلية: مفيش تسجيل صيدلية جديدة ولا بحث في دليل الصيدليات.
  /^\/api\/signup(\/|$)/,
  /^\/api\/public(\/|$)/,
  // تليجرام مش موجود في النسخة المحلية — بدل 503 إنجليزي من الحزمة.
  /^\/api\/settings\/telegram(\/|$)/,
  // فرع واحد: مفيش أرصدة فروع ولا أسعار فروع.
  /^\/api\/branches-stock(\/|$)/,
  // فرع واحد: أي عملية على فرع بعينه (تعطيل/تفعيل/مخزون) مش موجودة.
  /^\/api\/branches\/\d+\//,
  /^\/api\/branch-prices(\/|$)/,
];

/// مسارات بتتنفذ بالقراءة بس في النسخة المحلية (الكتابة عليها مقفولة).
const READ_ONLY = [/^\/api\/branches(\/|\d+)?$/];

export const VERSION = '1.0.6';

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
  const requireOwner = async (req, res) => {
    let me = null;
    try {
      const r = await worker.fetch(new Request('http://127.0.0.1/api/me', {
        method: 'GET',
        headers: {
          cookie: String(req.headers.cookie || ''),
          'x-device-id': String(req.headers['x-device-id'] || ''),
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
      if (url.pathname === '/health') {
        // الحد الأدنى: من غير اسم صيدلية ولا أي بيانات. الاكتشاف بيتم بـUDP
        // وبيرد باسم الصيدلية على الشبكة المحلية بس.
        const body = JSON.stringify({ ok: true, app: 'pharmadesk', edition: 'local', version: VERSION });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(body);
      }
      const json = (obj, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(obj));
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
        return json(await latestUpdate({ dataDir: cfg.dataDir, cfg, current: VERSION }));
      }
      if (url.pathname === '/api/local/update/file' && req.method === 'GET') {
        const all = listUpdates({ dataDir: cfg.dataDir, cfg });
        if (!all.length) return json({ ok: false, error: 'مفيش نسخة جديدة على السيرفر' }, 404);
        const f = all[0];
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename="${f.name}"`,
          'content-length': String(f.bytes),
        });
        return createReadStream(f.file).pipe(res);
      }
      if (url.pathname === '/api/local/diagnostics' && req.method === 'GET') {
        if (!(await requireOwner(req, res))) return;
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
        if (!(await requireOwner(req, res))) return;
        return json({ ok: true, backups: listBackups({ dataDir: cfg.dataDir, cfg }) });
      }
      if (url.pathname === '/api/local/backups' && req.method === 'POST') {
        if (!(await requireOwner(req, res))) return;
        const out = makeBackup({
          db: env.DB,
          filesDb: env.FILES,
          dataDir: cfg.dataDir,
          cfg,
          targets: cfg.backupTargets || [],
        });
        return json(out, out.ok ? 200 : 500);
      }
      if (url.pathname === '/api/local/license' && req.method === 'GET') {
        return json(await license.status(fingerprint));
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
        if (!(await requireOwner(req, res))) return;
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
            expired: false,
            trial_ended: st.locked,
            clock_tampered: !!st.clock_tampered,
            device_activation_required: false,
            device_activated: true,
            grandfather: false,
            // اسم الصيدلية الحقيقي من الإعداد — مش اسم ثابت.
            client_name: (await env.DB.prepare('SELECT name FROM tenants WHERE id=1').first().catch(() => null))?.name || 'صيدلية محلية',
            plan: st.licensed ? 'local' : 'trial',
            // تاريخ انتهاء التجربة الحقيقي — مش «دائم» مع خطة تجريبية.
            expires_at: st.licensed
              ? ''
              : new Date(Date.now() + Math.max(0, Number(st.trial.days_left) || 0) * 86400000)
                  .toISOString().slice(0, 10),
            days_left: st.trial.days_left,
            max_branches: 0,
            max_users: 0,
            tenant_id: 1,
            slug: 'main',
            // كود الصيدلية الحقيقي (اللي الفواتير والباركود بيستخدموه) — مش كود ثابت.
            code: tenantCode,
            pharmacy_code: tenantCode,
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
    try {
      const out = makeBackup({
        db: env.DB,
        filesDb: env.FILES,
        dataDir: cfg.dataDir,
        cfg,
        targets: cfg.backupTargets || [],
      });
      console.log('backup', out.ok ? 'ok' : 'failed', out.file, out.bytes);
    } catch (e) {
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
