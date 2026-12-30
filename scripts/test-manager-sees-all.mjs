// (قرار حسن ٣٠ ديسمبر ٢٠٢٦) المدير بيشوف كل حاجة زي المالك بالظبط.
//
// قبل القرار ده كانت مسارات كتير بتمر على see_profit_min_role (الافتراضي owner)
// فالمدير كان بياخد 403 أو أرقام مخفية/أصفار. الاختبار ده بيتأكد إن:
//   ١) المدير بياخد 200 على كل مسار مالي، وأرقامه **مطابقة** لأرقام المالك.
//   ٢) مفيش عنصر مخفي: مفيش profit_hidden ولا money_hidden ولا null مكان رقم.
//   ٣) الكاشير لسه مقفول (القرار عن المدير بس).
//   ٤) سجل التدقيق لسه بيسجل كل عملية (بس الرؤية مفتوحة للمدير).
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

rmSync('/tmp/pd-test-manager-sees-all', { recursive: true, force: true });
prepareTestEnv('test-manager-sees-all', 8798);
const cfg = { ...loadConfig(), port: 8798, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) process.exitCode = 1; };

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookie };
};
const call = async (who, method, path, payload) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', cookie: who.cookie },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};

const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200 && !!owner.cookie);

const stamp = Date.now();
const mgrEmail = `mgr${stamp}@pharmadesk.local`;
const cshEmail = `csh${stamp}@pharmadesk.local`;
await call(owner, 'POST', '/api/users', { name: 'مدير رؤية', email: mgrEmail, password: 'mgr1234567', role: 'manager', active: 1 });
await call(owner, 'POST', '/api/users', { name: 'كاشير رؤية', email: cshEmail, password: 'csh1234567', role: 'cashier', active: 1 });
const mgr = await login(mgrEmail, 'mgr1234567');
const csh = await login(cshEmail, 'csh1234567');
ok('المدير بيدخل', mgr.status === 200 && !!mgr.cookie);
ok('الكاشير بيدخل', csh.status === 200 && !!csh.cookie);

// ---- بيانات: صنف + تشغيلة + فاتورة + مصروف ----
const product = (await call(owner, 'POST', '/api/products', {
  name: 'صنف رؤية ' + stamp, price_box: 100, price_strip: 10, strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1,
})).body;
await call(owner, 'POST', '/api/batches', {
  product_id: product.id, expiry_date: '2029-09-30', qty_strips: 100, cost_strip: 6, branch_id: 1, batch_no: 'VIS-1',
});
await call(owner, 'POST', '/api/checkout', {
  client_uuid: `vis-${stamp}`, branch_id: null, customer_id: null, discount: 0,
  offline_cashier_email: 'owner@pharmadesk.local',
  paid_cash: 40, paid_card: 0, paid_wallet: 0, paid_credit: 0, paid_insurance: 0,
  items: [{
    local_product_id: product.id, product_id: product.id, name: product.name,
    unit: 'strip', qty_units: 4, unit_factor: 1, qty_strips: 4,
    unit_price: 10, price_box: 100, strips_per_box: 10,
  }],
});
const expRes = await call(owner, 'POST', '/api/expenses', { category: 'كهرباء', amount: 8, method: 'cash' });
ok('المالك بيضيف مصروف', expRes.status === 200, JSON.stringify(expRes.body).slice(0, 120));

// ---- المسارات المالية: المدير لازم ياخد نفس أرقام المالك ----
const paths = [
  '/api/accounting',
  '/api/accounting/entries',
  '/api/accounting/pnl',
  '/api/accounting/balance-sheet',
  '/api/accounting/cashbook',
  '/api/accounting/aging',
  '/api/accounting/opening',
  '/api/accounting/ledger?account_code=5020',
  '/api/accounting/check',
  '/api/expenses',
  '/api/reports',
  '/api/dashboard',
  '/api/branches/central',
  '/api/audit?limit=50',
];
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
for (const path of paths) {
  const o = await call(owner, 'GET', path);
  const m = await call(mgr, 'GET', path);
  ok(`المدير 200 على ${path}`, m.status === 200, `${m.status} ${JSON.stringify(m.body).slice(0, 120)}`);
  // مقارنة الأرقام الأساسية: نفس الرد بالحرف (المفاتيح المالية على الأقل)
  const pick = (b) => {
    if (!b || typeof b !== 'object') return {};
    const keys = ['total_expense', 'net_profit', 'profit', 'total_revenue', 'total', 'balance', 'total_assets', 'money_hidden', 'profit_hidden'];
    const out = {};
    for (const k of keys) if (k in b) out[k] = b[k] === null ? null : num(b[k]);
    if (b.dashboard) for (const k of ['profit', 'stock', 'expenses']) out['dash_' + k] = JSON.stringify(b.dashboard[k] ?? null);
    return out;
  };
  const po = pick(o.body), pm = pick(m.body);
  ok(`أرقام ${path} مطابقة للمالك`, JSON.stringify(po) === JSON.stringify(pm), `owner=${JSON.stringify(po)} mgr=${JSON.stringify(pm)}`);
}

// ---- مفيش إخفاء للمدير ----
const mgrReports = await call(mgr, 'GET', '/api/reports');
ok('تقارير المدير مافيهاش profit_hidden', mgrReports.body?.profit_hidden !== true, JSON.stringify(mgrReports.body?.profit_hidden));
ok('تقارير المدير فيها إجمالي المصروفات', mgrReports.body?.expenses_ledger?.total !== null && mgrReports.body?.expenses_ledger !== null,
  JSON.stringify(mgrReports.body?.expenses_ledger).slice(0, 120));
const mgrCentral = await call(mgr, 'GET', '/api/branches/central');
ok('الفروع: المدير بيشوف الأرقام المالية', mgrCentral.body?.money_hidden !== true,
  JSON.stringify({ hidden: mgrCentral.body?.money_hidden, rows: mgrCentral.body?.rows?.length }));
const mgrPnl = await call(mgr, 'GET', '/api/accounting/pnl');
ok('pnl: المدير بيشوف المصروفات وصافي الربح', typeof mgrPnl.body?.total_expense === 'number' && typeof mgrPnl.body?.net_profit === 'number',
  JSON.stringify(mgrPnl.body).slice(0, 160));
const mgrExp = await call(mgr, 'GET', '/api/expenses');
ok('المدير بيشوف سطور المصروفات', mgrExp.status === 200 && Array.isArray(mgrExp.body?.rows) && mgrExp.body.rows.length > 0);
const mgrAudit = await call(mgr, 'GET', '/api/audit?limit=200');
const auditRows = Array.isArray(mgrAudit.body?.rows) ? mgrAudit.body.rows : [];
ok('سجل التدقيق: المدير بيشوف سطور المصروفات',
  auditRows.some((r) => String(r.entity || '') === 'expenses' || /expense/i.test(String(r.action || ''))),
  `rows=${auditRows.length}`);
ok('سجل التدقيق لسه بيسجل العمليات', auditRows.length > 0, `rows=${auditRows.length}`);

// ---- الكاشير لسه مقفول ----
for (const path of ['/api/accounting', '/api/expenses', '/api/accounting/cashbook']) {
  const c = await call(csh, 'GET', path);
  ok(`الكاشير لسه مقفول على ${path}`, c.status === 403, `${c.status}`);
}

// ---- expenses_period للمالك في الفروع: باج حساب مش صلاحية ----
const central = await call(owner, 'GET', '/api/branches/central?days=30');
const branch = (central.body?.rows || [])[0] || {};
ok('مصروفات الفرع للمالك مش صفر بعد مصروف حقيقي', Number(branch.expenses_period) >= 8,
  JSON.stringify({ expenses_period: branch.expenses_period, sales_today: branch.sales_today }));

server.close();
discovery?.close?.();
console.log('done');
