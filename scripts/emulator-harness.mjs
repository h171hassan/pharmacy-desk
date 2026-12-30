// اختبار المحاكي (CI فقط): بيجهّز سيرفر محلي + مساعد اختبار على المنفذ 8788.
//
// ليه مساعد؟ عشان الاختبار اللي بيدوس على الشاشة على المحاكي يحتاج يطلّع مفتاح
// من كود الاشتراك اللي ظهر في التطبيق. الأداة الحقيقية (`make-license.mjs`)
// بتشتغل على جهاز المالك، فالاختبار بينادي المساعد ده (شغال على الرانر) اللي
// بيشغّل نفس الأداة بمفتاح **اختبار** (مش مفتاح الإنتاج) ويرجّع المفتاح.
//
// مفيش أي حاجة هنا بتتبني أو بتتبعت للعميل — ده هارنس اختبار بس.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { start } from '../src/server.mjs';
import { LicenseStore, normalizeKey } from '../src/license.mjs';
import { loadConfig } from '../src/env.mjs';
import { D1 } from '../src/d1.mjs';

const ROOT = process.env.E2E_ROOT || '/tmp/pd-e2e';
const PORT = Number(process.env.E2E_PORT || 8787);
const HELPER_PORT = Number(process.env.E2E_HELPER_PORT || 8788);
const KEY_FILE = process.env.E2E_KEY_FILE || '/tmp/pharmadesk-testkey/private.b64';
const REGISTER_DIR = join(ROOT, 'licenses');
// مجلد التشغيل بيتفضّى الأول — وكل حاجة بتتكتب جواه بعد كده.
rmSync(ROOT, { recursive: true, force: true });
mkdirSync(join(ROOT, 'data'), { recursive: true });

const OWNER_EMAIL = 'owner@e2e.local';
// كلمة مرور عشوائية لكل تشغيل — بتتكتب في ملف عشان الـworkflow يبعتها للتطبيق
// بـ--dart-define، ومفيش أي كلمة سر ثابتة في الريبو.
const OWNER_PASSWORD = process.env.E2E_OWNER_PASSWORD || randomBytes(9).toString('base64url');
writeFileSync(join(ROOT, 'owner-password.txt'), OWNER_PASSWORD + '\n', { mode: 0o600 });
console.log('owner password written to', join(ROOT, 'owner-password.txt'));

const cfgFile = join(ROOT, 'config.json');
writeFileSync(cfgFile, JSON.stringify({ dataDir: join(ROOT, 'data'), port: PORT, host: '0.0.0.0' }));
process.env.PHARMADESK_CONFIG = cfgFile;
execFileSync('node', ['scripts/init-db.mjs'], { env: process.env, stdio: 'inherit' });

let server = null;
let discovery = null;
async function startServer() {
  const cfg = { ...loadConfig(), port: PORT, host: '0.0.0.0' };
  const out = await start(cfg);
  server = out.server;
  discovery = out.discovery;
  return out;
}
await startServer();

const base = `http://127.0.0.1:${PORT}`;

// --- أول تشغيل: إعداد الصيدلية (زي ما التطبيق بيعمل أول مرة) ---
const setup = await fetch(`${base}/api/local/setup`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    pharmacy_name: 'صيدلية الاختبار',
    branch_name: 'الفرع الرئيسي',
    owner_name: 'حسن',
    email: OWNER_EMAIL,
    password: OWNER_PASSWORD,
    phone: '01000000000',
  }),
});
console.log('setup', setup.status, (await setup.text()).slice(0, 120));

// --- حساب الصيانة: بيتعمل على السيرفر قبل ما التطبيق يفتح ---
// التطبيق بيعرض شاشة «إنشاء حساب الصيانة» أول تركيب على الجهاز الرئيسي؛ في
// الاختبار بنعمله من الهارنس عشان الاختبار يبدأ من شاشة القفل زي المستخدم
// اللي خلّص التركيب.
const MAINT_USER = process.env.E2E_MAINT_USER || 'e2e-support';
const MAINT_PASS = process.env.E2E_MAINT_PASS || 'e2e-maintenance-pass-1';
const maintSetup = await fetch(`${base}/api/local/maintenance/setup`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: MAINT_USER, password: MAINT_PASS }),
});
console.log('maintenance account', maintSetup.status, (await maintSetup.text()).slice(0, 120));

// --- التجربة منتهية: تاريخ بداية قديم في القاعدة وفي الملف ---
const cfg = loadConfig();
const db = new D1(cfg.dbFile);
const old = new Date(Date.now() - 20 * 86400000).toISOString();
await db.prepare(`INSERT INTO settings(tenant_id,key,value) VALUES(1,'trial_started_at',?)
  ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value`).bind(old).run();
writeFileSync(join(cfg.dataDir, 'trial.json'), JSON.stringify({ trial_started_at: old }, null, 1));

// --- صنف وتشغيلة عشان /api/products يرجّع بيانات بعد التفعيل ---
await db.prepare(`INSERT INTO products(name,active,strips_per_box,price_box,price_strip) VALUES('أوجمنتين ١ جم',1,30,300,12)`).run();
const prod = await db.prepare(`SELECT id FROM products LIMIT 1`).first();
await db.prepare(`INSERT INTO batches(product_id,batch_no,expiry_date,qty_strips,cost_strip,branch_id) VALUES(?,'E2E-1','2028-01-01',120,8,1)`).bind(prod.id).run();

const status = async () => {
  const res = await fetch(`${base}/api/local/license`);
  return { status: res.status, body: await res.json().catch(() => null) };
};
console.log('license state', JSON.stringify(await status()).slice(0, 200));

// --- تشغيل الأداة الحقيقية بمفتاح الاختبار ---
function issueKey(requestCode, extra = []) {
  const out = execFileSync('node', [
    'scripts/make-license.mjs',
    '--request', requestCode,
    '--pharmacy', 'صيدلية الاختبار',
    '--key-file', KEY_FILE,
    '--register-dir', REGISTER_DIR,
    ...extra,
  ], { env: process.env, encoding: 'utf8' });
  const m = out.match(/المفتاح\s+:\s*([A-Z0-9]+)/);
  if (!m) throw new Error('الأداة ما طلّعتش مفتاح: ' + out.slice(-400));
  return { key: m[1], raw: out };
}

const helper = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
  };
  try {
    if (url.pathname === '/ping') return send(200, { ok: true, email: OWNER_EMAIL });
    if (url.pathname === '/status') return send(200, await status());
    if (url.pathname === '/issue') {
      const code = url.searchParams.get('request') || '';
      const extra = url.searchParams.get('issued') ? ['--issued', url.searchParams.get('issued')] : [];
      const out = issueKey(code, extra);
      return send(200, { ok: true, key: out.key });
    }
    if (url.pathname === '/duplicate') {
      // بيحاول يطلّع مفتاح بنفس المسلسل — لازم الأداة ترفض.
      const code = url.searchParams.get('request') || '';
      const serial = url.searchParams.get('serial') || '1';
      try {
        issueKey(code, ['--serial', serial]);
        return send(200, { ok: false, rejected: false, error: 'المسلسل المكرر اتقبل!' });
      } catch (e) {
        const text = String(e.stdout || e.message || '');
        return send(200, { ok: true, rejected: /مستخدم بالفعل|مكرر/.test(text), error: text.slice(-300) });
      }
    }
    if (url.pathname === '/api') {
      // بروكسي لمسارات السيرفر. مع login=1 بيدخل بحساب المالك الأول وبيستخدم
      // جلسته — كده الاختبار بيتأكد إن البيانات بتفتح بعد التفعيل فعلًا.
      const path = url.searchParams.get('path') || '/api/products';
      let cookie = String(url.searchParams.get('cookie') || '');
      if (url.searchParams.get('login') === '1') {
        const res = await fetch(`${base}/api/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }),
        });
        if (!res.ok) return send(200, { status: res.status, body: 'login failed: ' + (await res.text()).slice(0, 200) });
        cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      }
      const r = await fetch(base + path, { headers: cookie ? { cookie } : {} });
      const text = await r.text();
      return send(200, { status: r.status, body: text.slice(0, 400) });
    }
    if (url.pathname === '/seed-substitute') {
      // (ميزة ٢) بنجهّز صنفين بنفس المادة الفعالة: واحد مخزونه صفر والتاني عليه
      // رصيد — عشان لقطة «بدائل متاحة» تطلع من بيانات حقيقية مش من mock.
      const login = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }),
      });
      if (!login.ok) return send(200, { ok: false, error: 'login failed' });
      const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      const post = async (path, obj) => {
        const r = await fetch(base + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify(obj),
        });
        const t = await r.text();
        try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
      };
      const ing = 'E2E-ING-' + Date.now();
      const a = await post('/api/products', {
        name: 'E2E بديل أ', active_ingredient: ing, price_box: 20, price_strip: 4, form: 'أقراص',
      });
      const b = await post('/api/products', {
        name: 'E2E بديل ب', active_ingredient: ing, price_box: 22, price_strip: 4.5, form: 'أقراص',
      });
      const idA = a.body?.id || a.body?.product?.id || 0;
      const idB = b.body?.id || b.body?.product?.id || 0;
      let batch = null;
      if (idB) {
        batch = await post('/api/batches', {
          product_id: idB, expiry_date: '2029-01-31', qty_strips: 20, cost_strip: 2, branch_id: 1, batch_no: 'E2E-SUB-1',
        });
      }
      return send(200, { ok: !!(idA && idB), a: idA, b: idB, a_res: a, b_res: b, batch });
    }
    if (url.pathname === '/last-sale') {
      // آخر فاتورة اتعملت — الاختبار بيدوّر عليها بالرقم في شاشة الفواتير.
      const row = await db.prepare('SELECT id, code, total FROM sales ORDER BY id DESC LIMIT 1').first().catch(() => null);
      return send(200, { ok: !!row, code: (row && row.code) || '', total: row ? row.total : null });
    }
    if (url.pathname === '/seed-cashier') {
      // (بند ٧ v1.2.4) محتاجين كاشير حقيقي عشان نجرّب رفض المرتجع من الواجهة:
      // بنعمل الحساب بكلمة مرور معروفة، وبنرجّعها للاختبار.
      const login = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }),
      });
      if (!login.ok) return send(200, { ok: false, error: 'login failed' });
      const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      const pw = process.env.E2E_CASHIER_PASSWORD || 'CashierE2E1234';
      const r = await fetch(`${base}/api/users`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          name: 'E2E كاشير', email: 'cashier@e2e.local', password: pw, role: 'cashier',
        }),
      });
      const t = await r.text();
      return send(200, { ok: r.ok, status: r.status, email: 'cashier@e2e.local', body: t.slice(0, 200) });
    }
    if (url.pathname === '/seed-supplier') {
      // أمر الشراء محتاج مورد — الاختبار بيجهّز واحد قبل ما يفتح الشاشة.
      const login = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }),
      });
      if (!login.ok) return send(200, { ok: false, error: 'login failed' });
      const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      const r = await fetch(`${base}/api/suppliers`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ name: 'E2E Supplier', phone: '01000000000' }),
      });
      const t = await r.text();
      return send(200, { ok: r.ok, status: r.status, body: t.slice(0, 200) });
    }
    if (url.pathname === '/seed-opening-stock') {
      // (بند ٨ v1.2.9) مورد + صنف جديد + تشغيلة افتتاحية مربوطة بالمورد.
      // المفروض المستحق يفضل 0.00 لأن الافتتاحي مش دين.
      const login = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }),
      });
      if (!login.ok) return send(200, { ok: false, error: 'login failed' });
      const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      const post = async (path, obj) => {
        const r = await fetch(`${base}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify(obj),
        });
        const t = await r.text();
        let j = null;
        try { j = JSON.parse(t); } catch {}
        return { ok: r.ok, status: r.status, body: j || t.slice(0, 200) };
      };
      const sup = await post('/api/suppliers', { name: 'مورد افتتاحي E2E', phone: '01110000000' });
      const supId = sup.body && (sup.body.id || (sup.body.row && sup.body.row.id));
      const prod = await post('/api/products', {
        name: 'E2E صنف افتتاحي ' + Date.now(), price_box: 60, price_strip: 6,
        strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1,
      });
      const prodId = prod.body && (prod.body.id || (prod.body.row && prod.body.row.id));
      if (!supId || !prodId) return send(200, { ok: false, sup, prod });
      const batch = await post('/api/batches', {
        product_id: prodId, supplier_id: supId, batch_no: 'OPN-' + Date.now(),
        expiry_date: '2027-12-31', qty_strips: 10, cost_strip: 6,
      });
      const list = await (await fetch(`${base}/api/suppliers`, { headers: { cookie } })).json();
      const rows = Array.isArray(list) ? list : (list.rows || list.suppliers || []);
      const mine = rows.find((x) => Number(x.id) === Number(supId));
      return send(200, {
        ok: batch.ok, supplier_id: supId, product_id: prodId,
        supplier_balance: mine ? Number(mine.balance || 0) : null,
        batch: batch.body && batch.body.ok ? 'ok' : batch.body,
      });
    }
    if (url.pathname === '/seed-coupon') {
      // (بند ٦ v1.2.6) كوبونان للاختبار: واحد منتهي بتاريخ متخزّن بصيغة
      // `DD/MM/YYYY` (اللي كانت بتخلي المقارنة النصية تتجاهل الانتهاء) وواحد
      // صالح. بيرجّع الأكواد عشان الاختبار يكتبها في شاشة الدفع.
      const login = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }),
      });
      if (!login.ok) return send(200, { ok: false, error: 'login failed' });
      const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      const post = async (path, obj) => {
        const r = await fetch(base + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify(obj),
        });
        const t = await r.text();
        try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
      };
      const expired = await post('/api/coupons', {
        code: 'EXPIRED26', discount_amount: 5, min_total: 0, active: 1, expires_at: '01/01/2026',
      });
      const valid = await post('/api/coupons', {
        code: 'VALID26', discount_amount: 5, min_total: 0, active: 1, expires_at: '2099-12-31',
      });
      return send(200, {
        ok: true,
        expired: { code: 'EXPIRED26', status: expired.status },
        valid: { code: 'VALID26', status: valid.status },
      });
    }

    if (url.pathname === '/seed-sales') {
      // (ميزة ٥) التقارير لازم يكون فيها بيانات حقيقية: صنف + تشغيلة + فاتورة،
      // عشان لقطة «أعلى الأصناف» و«الربح» تطلع بأرقام مش أصفار.
      const login = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }),
      });
      if (!login.ok) return send(200, { ok: false, error: 'login failed' });
      const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      const post = async (path, obj) => {
        const r = await fetch(base + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify(obj),
        });
        const t = await r.text();
        try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
      };
      const prod = await post('/api/products', {
        name: 'E2E صنف مبيع', price_strip: 12, price_box: 120, strips_per_box: 10, cost_strip: 8,
      });
      const pid = prod.body?.id || prod.body?.product?.id || 0;
      const batch = pid
        ? await post('/api/batches', { product_id: pid, batch_no: 'E2E-SALE-1', expiry_date: '2028-01-01', qty_strips: 50, cost_strip: 8, branch_id: 1 })
        : null;
      const sale = pid
        ? await post('/api/checkout', {
            branch_id: 1,
            items: [{ product_id: pid, qty_units: 2, unit: 'strip', price: 12 }],
            discount: 2,
            paid_cash: 22,
          })
        : null;
      return send(200, {
        ok: !!(pid && sale && sale.status === 200),
        pid,
        // رقم الفاتورة الرسمي (PH01-000001...) — الاختبار بيدوّر بيه على الصف
        // في شاشة الفواتير بدل ما يخمّن أول صف.
        code: (sale && sale.body && sale.body.code) || '',
        product: prod.status,
        batch: batch && batch.status,
        sale: sale && sale.status,
        sale_body: sale && String(JSON.stringify(sale.body)).slice(0, 160),
      });
    }
    if (url.pathname === '/offline') {
      // قطع الاتصال: بنقفل السيرفر فعليًا — التطبيق بيشوف رفض اتصال حقيقي.
      await new Promise((r) => server.close(r));
      try { discovery.close(); } catch {}
      return send(200, { ok: true, state: 'offline' });
    }
    if (url.pathname === '/online') {
      await startServer();
      return send(200, { ok: true, state: 'online' });
    }
    if (url.pathname === '/restart') {
      await new Promise((r) => server.close(r));
      try { discovery.close(); } catch {}
      await startServer();
      return send(200, { ok: true, state: await status() });
    }
    if (url.pathname === '/expire') {
      // مفتاح منتهي: كود الاشتراك بيتجاب من السيرفر نفسه (نفس الجهاز + المدة)،
      // والمفتاح بيتولّد بتاريخ إصدار قديم جدًا فيبقى منتهي.
      let code = url.searchParams.get('request') || '';
      if (!code) {
        const plan = url.searchParams.get('plan') || 'Y';
        const r = await fetch(`${base}/api/local/license/request?plan=${plan}`);
        const j = await r.json().catch(() => null);
        code = (j && j.request_code) || '';
      }
      const out = issueKey(code, ['--issued', new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)]);
      // بنكتب المفتاح المنتهي في المخزن **مباشرة**: مسار التفعيل بيرفض أي
      // مفتاح منتهي (EXPIRED) وبيسيب المفتاح القديم السليم مكانه، فالتطبيق
      // كان بيفضل على الرئيسية والاختبار مايشوفش شاشة القفل.
      const store = new LicenseStore(db, cfg.dataDir);
      await store.saveLicenseKey(normalizeKey(out.key));
      const state = await status();
      return send(200, { ok: true, key: out.key, activate: 'direct-save', locked: state && state.locked, state });
    }
    return send(404, { ok: false, error: 'مسار غير معروف' });
  } catch (e) {
    return send(500, { ok: false, error: String(e && e.stack || e) });
  }
});
helper.listen(HELPER_PORT, '0.0.0.0', () => {
  console.log('helper on', HELPER_PORT, 'key file exists:', existsSync(KEY_FILE));
});
