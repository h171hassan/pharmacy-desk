// (بند ١ v1.3.2) سحب الفواتير لكل الأدوار.
//
// كان `/api/local/pull/invoices` محمي بـrequireOwner، فالكاشير والمدير
// بياخدوا 403 والفواتير عمرها ما بتنزل عندهم — بينما الأصناف وأوامر الشراء
// مساراتها مفتوحة. الاختبار ده بيتأكد إن:
//   ١) كل دور داخل (مالك/مدير/كاشير) بيسحب نفس الفواتير والمرتجعات.
//   ٢) اللي مش داخل بياخد 401.
//   ٣) المؤشر شغال: السحب التفاضلي بعد المؤشر مابيرجّعش نفس الفاتورة تاني،
//      والسحب الكامل (بعد مسح الهوية) بيرجّع كل حاجة مرة واحدة.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

rmSync('/tmp/pd-test-pull-roles', { recursive: true, force: true });
prepareTestEnv('test-pull-roles', 8797);
const cfg = { ...loadConfig(), port: 8797, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) process.exitCode = 1; };

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookie };
};
const call = async (cookie, method, path, payload) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};

const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200 && !!owner.cookie, `${owner.status}`);

// ---- دورين تانيين: مدير وكاشير ----
const stamp = Date.now();
const mgrEmail = `mgr${stamp}@pharmadesk.local`;
const cshEmail = `csh${stamp}@pharmadesk.local`;
const mgrCreated = await call(owner.cookie, 'POST', '/api/users', {
  name: 'مدير سحب', email: mgrEmail, password: 'mgr1234567', role: 'manager', active: 1,
});
ok('إنشاء مدير', mgrCreated.status === 200, JSON.stringify(mgrCreated.body).slice(0, 140));
const cshCreated = await call(owner.cookie, 'POST', '/api/users', {
  name: 'كاشير سحب', email: cshEmail, password: 'csh1234567', role: 'cashier', active: 1,
});
ok('إنشاء كاشير', cshCreated.status === 200, JSON.stringify(cshCreated.body).slice(0, 140));

const mgr = await login(mgrEmail, 'mgr1234567');
const csh = await login(cshEmail, 'csh1234567');
ok('المدير بيدخل', mgr.status === 200 && !!mgr.cookie, `${mgr.status}`);
ok('الكاشير بيدخل', csh.status === 200 && !!csh.cookie, `${csh.status}`);

// ---- فاتورة ومرتجع على السيرفر ----
const product = (await call(owner.cookie, 'POST', '/api/products', {
  name: 'صنف سحب ' + stamp, price_box: 100, price_strip: 10, strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1,
})).body;
await call(owner.cookie, 'POST', '/api/batches', {
  product_id: product.id, expiry_date: '2029-06-30', qty_strips: 50, cost_strip: 6, branch_id: 1, batch_no: 'PR-1',
});
const saleRes = await call(owner.cookie, 'POST', '/api/checkout', {
  client_uuid: `pull-roles-${stamp}`,
  branch_id: null,
  customer_id: null,
  discount: 0,
  offline_cashier_email: 'owner@pharmadesk.local',
  paid_cash: 20, paid_card: 0, paid_wallet: 0, paid_credit: 0, paid_insurance: 0,
  items: [{
    local_product_id: product.id, product_id: product.id, name: product.name,
    unit: 'strip', qty_units: 2, unit_factor: 1, qty_strips: 2,
    unit_price: 10, price_box: 100, strips_per_box: 10,
  }],
});
const sale = saleRes.body || {};
ok('الفاتورة اتعملت', saleRes.status < 300 && (sale.id || sale.sale_id), JSON.stringify(sale).slice(0, 160));

// ---- السحب بكل دور ----
const pullAs = async (who) => call(who.cookie, 'GET', '/api/local/pull/invoices?limit=200');
const ownerPull = await pullAs(owner);
const mgrPull = await pullAs(mgr);
const cshPull = await pullAs(csh);

ok('المالك بيسحب الفواتير', ownerPull.status === 200 && (ownerPull.body.sales || []).length >= 1,
  `${ownerPull.status} ${JSON.stringify(ownerPull.body).slice(0, 160)}`);
ok('المدير بيسحب الفواتير (كان 403)', mgrPull.status === 200 && (mgrPull.body.sales || []).length >= 1,
  `${mgrPull.status} ${JSON.stringify(mgrPull.body).slice(0, 160)}`);
ok('الكاشير بيسحب الفواتير (كان 403)', cshPull.status === 200 && (cshPull.body.sales || []).length >= 1,
  `${cshPull.status} ${JSON.stringify(cshPull.body).slice(0, 160)}`);

const idsOf = (r) => (r.body?.sales || []).map((s) => Number(s.id)).sort((a, b) => a - b);
const sameIds = JSON.stringify(idsOf(ownerPull)) === JSON.stringify(idsOf(mgrPull))
  && JSON.stringify(idsOf(ownerPull)) === JSON.stringify(idsOf(cshPull));
ok('التلات أدوار شايفين نفس الفواتير', sameIds,
  `owner=${idsOf(ownerPull)} mgr=${idsOf(mgrPull)} csh=${idsOf(cshPull)}`);

// ---- اللي مش داخل: 401 ----
const anon = await call('', 'GET', '/api/local/pull/invoices');
ok('من غير تسجيل دخول: 401', anon.status === 401, `${anon.status} ${JSON.stringify(anon.body).slice(0, 120)}`);

// ---- المؤشر: السحب التفاضلي مابيكررش، والسحب الكامل (بعد مسح الهوية) بيرجّع الكل مرة ----
const cursor = String(cshPull.body?.next_since || '');
ok('فيه مؤشر رجع من السحب', cursor.length > 0, JSON.stringify(cshPull.body).slice(0, 160));
const incremental = await call(csh.cookie, 'GET', `/api/local/pull/invoices?limit=200&since=${encodeURIComponent(cursor)}`);
ok('السحب التفاضلي مابيرجّعش نفس الفاتورة', (incremental.body?.sales || []).length === 0,
  JSON.stringify(incremental.body).slice(0, 160));
const fullAgain = await call(csh.cookie, 'GET', '/api/local/pull/invoices?limit=200');
ok('السحب الكامل (اللي بيحصل بعد تبديل السيرفر) بيرجّعها مرة واحدة',
  (fullAgain.body?.sales || []).length === 1, JSON.stringify(fullAgain.body).slice(0, 160));

// ---- المرتجع بيوصل زي الفاتورة ----
// الـcheckout مابيرجّعش سطور الفاتورة: المسار بيطابق السطر بالصنف لما يكون
// للصنف سطر واحد جوه الفاتورة.
const retRes = await call(owner.cookie, 'POST', '/api/return', {
  sale_id: Number(sale.id || sale.sale_id || 0),
  reason: 'اختبار سحب',
  refund_method: 'cash',
  items: [{ product_id: product.id, qty_strips: 1 }],
});
console.log('   return ->', retRes.status, JSON.stringify(retRes.body).slice(0, 160));
const afterReturn = await call(csh.cookie, 'GET', '/api/local/pull/invoices?limit=200');
ok('الكاشير بيسحب المرتجع كمان', (afterReturn.body?.returns || []).length >= 1,
  JSON.stringify(afterReturn.body).slice(0, 200));

server.close();
discovery?.close?.();
console.log('done');
