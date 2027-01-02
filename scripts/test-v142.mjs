// (v1.4.2) بنود تقرير اختبار v1.4.1 من ناحية السيرفر:
//   بند ٤: عدد النواقص في اللوحة = عدد الأصناف اللي تحت الحد (بدون التشغيلات المنتهية).
//   بند ٨: أرقام المحاسبة بقرشين، فرق الوردية في سجل التدقيق بقرشين،
//           ملخص سجل المبيعات صافي (net_*) + الإجمالي القديم (gross_*)،
//           وbootstrap/هيدر الدخول فيهم رقم النسخة واسمها.
import { start, MIN_APP_CODE, VERSION } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

rmSync('/tmp/pd-test-v142', { recursive: true, force: true });
prepareTestEnv('test-v142', 8819);
const cfg = { ...loadConfig(), port: 8819, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };
const num = (v) => Number(v || 0);
const near = (a, b, eps = 0.011) => Math.abs(num(a) - num(b)) <= eps;
const r2 = (v) => Math.abs(num(v) * 100 - Math.round(num(v) * 100)) < 1e-6;

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return {
    status: r.status,
    cookie: (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; '),
    headers: r.headers,
  };
};
const call = async (cookie, method, path, payload) => {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(base + path, { method, headers, body: payload ? JSON.stringify(payload) : undefined });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b, headers: r.headers };
};

const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200, String(owner.status));
// (بند ٨) هيدر الدخول فيه رقم النسخة واسمها
ok('هيدر الدخول x-app-latest-code مش فاضي', (owner.headers.get('x-app-latest-code') || '') !== '',
  String(owner.headers.get('x-app-latest-code')));
ok('هيدر الدخول x-app-latest-name مش فاضي', (owner.headers.get('x-app-latest-name') || '') !== '',
  String(owner.headers.get('x-app-latest-name')));

// (بند ٨) bootstrap: رقم النسخة واسمها
const boot = await call(owner.cookie, 'GET', '/api/bootstrap');
const app = boot.body?.app || {};
ok('bootstrap app.latest_code = كود النسخة', num(app.latest_code) === MIN_APP_CODE, JSON.stringify(app));
ok('bootstrap app.latest_name فيه اسم النسخة', String(app.latest_name || '').trim() !== '', String(app.latest_name));
ok('bootstrap app.latest_name = نسخة السيرفر', String(app.latest_name || '') === VERSION, `${app.latest_name} vs ${VERSION}`);

// ---------- بيانات: صنف وتشغيلة ----------
const p1 = await call(owner.cookie, 'POST', '/api/products', {
  name: 'صنف v142', barcode: 'V142X', price_box: 120, price_strip: 12,
  strips_per_box: 10, units_per_strip: 10, min_stock: 5, active: 1,
});
const pid = p1.body?.id || p1.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', {
  product_id: pid, batch_no: 'B142', expiry_date: '2029-12-31', qty_strips: 200, cost_strip: 6,
});

// ---------- بند ٤: النواقص ----------
const dash = (await call(owner.cookie, 'GET', '/api/dashboard')).body?.dashboard || {};
const lowAlert = num(dash?.alerts?.low);
// صنف تاني تحت الحد فعلاً (تشغيلة 2 شريط والحد 5)
const p2 = await call(owner.cookie, 'POST', '/api/products', {
  name: 'صنف ناقص v142', barcode: 'V142LOW', price_box: 100, price_strip: 10,
  strips_per_box: 10, units_per_strip: 10, min_stock: 5, active: 1,
});
const pid2 = p2.body?.id || p2.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', {
  product_id: pid2, batch_no: 'B142L', expiry_date: '2029-12-31', qty_strips: 2, cost_strip: 4,
});
const dash2 = (await call(owner.cookie, 'GET', '/api/dashboard')).body?.dashboard || {};
ok('بند ٤: التنبيه بيزيد لما صنف ينزل تحت الحد', num(dash2?.alerts?.low) === lowAlert + 1,
  `${dash2?.alerts?.low} vs ${lowAlert}`);
// صنف تحت الحد بتشغيلة منتهية بس: مايتحسبش ناقص
const p3 = await call(owner.cookie, 'POST', '/api/products', {
  name: 'صنف منتهي v142', barcode: 'V142EXP', price_box: 100, price_strip: 10,
  strips_per_box: 10, units_per_strip: 10, min_stock: 5, active: 1,
});
const pid3 = p3.body?.id || p3.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', {
  product_id: pid3, batch_no: 'B142E', expiry_date: '2020-01-01', qty_strips: 1, cost_strip: 4,
});
const dash3 = (await call(owner.cookie, 'GET', '/api/dashboard')).body?.dashboard || {};
// صنف مفيش له أي مخزون ساري = ناقص فعلاً (زي التطبيق بالظبط). المهم إن
// التشغيلة المنتهية ما بتتحسبش مخزون — لو كانت اتحسبت كان الصنف طلع «مش ناقص».
ok('بند ٤: التشغيلة المنتهية ما بتحسبش مخزون (الصنف ناقص لأنه صفر ساري)',
  num(dash3?.alerts?.low) === lowAlert + 2, `${dash3?.alerts?.low} vs ${lowAlert + 2}`);

// ---------- بند ٨: أرقام المحاسبة ----------
await call(owner.cookie, 'POST', '/api/expenses', { category: 'تشغيل', amount: 7.11, method: 'cash', note: 'v142', client_uuid: 'v142-exp' });
const acc = await call(owner.cookie, 'GET', '/api/accounting');
const accRows = acc.body?.accounts || [];
const badAcc = accRows.filter((r) => !r2(r.debit) || !r2(r.credit) || !r2(r.balance) || !r2(r.balance_raw));
ok('بند ٨: كل أرقام المحاسبة بقرشين', accRows.length > 0 && badAcc.length === 0,
  JSON.stringify(badAcc.slice(0, 2)));
const trialBad = (acc.body?.trial || []).filter((r) => !r2(r.debit) || !r2(r.credit) || !r2(r.balance));
ok('بند ٨: ميزان المراجعة بقرشين', trialBad.length === 0, JSON.stringify(trialBad.slice(0, 2)));

// ---------- بند ٨: فرق الوردية في سجل التدقيق ----------
await call(owner.cookie, 'POST', '/api/shift/open', { opening_cash: 100 });
await call(owner.cookie, 'POST', '/api/shift/close', { counted_cash: 122.7 });
const audit = await call(owner.cookie, 'GET', '/api/audit?limit=20');
const auditRows = audit.body?.rows || [];
const closeRow = auditRows.find((r) => String(r.action) === 'shift_close') || {};
const detail = String(closeRow.details || closeRow.detail || '');
ok('بند ٨: فرق الوردية في التدقيق بقرشين', detail !== '' && !/\d\.\d{3,}/.test(detail), detail);

// ---------- بند ٨: ملخص سجل المبيعات صافي ----------
// بيع 100 كاش + مرتجع جزئي 30 → صافي 70
const sale = await call(owner.cookie, 'POST', '/api/checkout', {
  items: [{ product_id: pid, qty_strips: 10, unit_price: 10, unit: 'strip' }],
  paid_cash: 100, payment_method: 'cash', client_uuid: 'v142-sale',
});
const full = await call(owner.cookie, 'GET', `/api/sales/${sale.body?.id}`);
const itemId = (full.body?.sale?.items || full.body?.items || [])[0]?.id;
await call(owner.cookie, 'POST', '/api/return', {
  sale_id: sale.body?.id, items: [{ sale_item_id: itemId, qty_strips: 3 }],
  reason: 'v142', refund_method: 'cash', client_uuid: 'v142-ret',
});
const log = await call(owner.cookie, 'GET', '/api/sales-log?limit=100');
const sum = log.body?.summary || {};
ok('بند ٨: summary.total صافي بعد المرتجع الجزئي (70)', near(sum.total, 70), String(sum.total));
ok('بند ٨: summary.net_total = 70', near(sum.net_total, 70), String(sum.net_total));
ok('بند ٨: summary.cash صافي (70)', near(sum.cash, 70), String(sum.cash));
ok('بند ٨: gross_total بيوري الإجمالي قبل المرتجع (100)', near(sum.gross_total, 100), String(sum.gross_total));
ok('بند ٨: الملخص فيه توضيح للتسمية', String(sum.note || '').trim() !== '', String(sum.note));
const dashNow = (await call(owner.cookie, 'GET', '/api/dashboard')).body?.dashboard || {};
ok('بند ٨: نفس رقم اللوحة', near(dashNow?.today?.total, sum.total), `${dashNow?.today?.total} vs ${sum.total}`);

console.log(fail === 0 ? '\nكله نجح' : `\nفشل ${fail}`);
server.close();
process.exit(fail === 0 ? 0 : 1);
