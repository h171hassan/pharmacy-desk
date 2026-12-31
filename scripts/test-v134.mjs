// (v1.3.4) اختبارات بنود التقرير اللي بتتقفل من ناحية السيرفر:
//   بند ٣: المدير بياخد نسخة JSON كاملة زي المالك (الكاشير لسه ممنوع).
//   بند ٨ب: كود الكوبون مايتخزنش على الفاتورة لو الخصم صفر (كوبون غير صالح/مش مستخدم).
//   بند ٨ج: مصروفات الكاش في إغلاق الوردية بتتقرب لقرشين (كانت 99.69999999999999).
//   بند ٨أ: مرتجع على فاتورة مش موجودة على السيرفر بيرد «فاتورة غير صالحة» —
//           التطبيق بيعتبر الرد ده «استنى» مش «فشل» (scripts مش قادر يشوف الدارت،
//           بس العقد ده هو اللي sync_engine بيعتمد عليه).
//   بند ٢: الإصدار 1.3.4 في /health والتشخيص.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

rmSync('/tmp/pd-test-v134', { recursive: true, force: true });
prepareTestEnv('test-v134', 8797);
const cfg = { ...loadConfig(), port: 8797, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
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
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};
const twoDp = (v) => Math.abs(Number(v) * 100 - Math.round(Number(v) * 100)) < 1e-9;

// ---------- بند ٧: الإصدار واحد في كل مكان ----------
import { readFileSync } from 'node:fs';
const pubVersion = (readFileSync(new URL('../app/pubspec.yaml', import.meta.url), 'utf8')
  .match(/^version:\s*([^+\s]+)/m) || [])[1];
const rootVersion = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const pkgVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const health = await call(null, 'GET', '/health');
ok('الإصدار في /health = 1.3.4', String(health.body?.version || '') === '1.3.4', JSON.stringify(health.body).slice(0, 160));
ok('إصدار الحزمة (VERSION) = إصدار التطبيق', rootVersion === pubVersion, `${rootVersion} != ${pubVersion}`);
ok('إصدار package.json = إصدار التطبيق', pkgVersion === pubVersion, `${pkgVersion} != ${pubVersion}`);
ok('إصدار السيرفر = إصدار التطبيق', String(health.body?.version || '') === pubVersion, `${health.body?.version} != ${pubVersion}`);

const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200 && !!owner.cookie, `${owner.status}`);
const stamp = Date.now();

// ---------- بند ٣: النسخة الكاملة للمدير ----------
const mgrEmail = `mgr134${stamp}@pharmadesk.local`;
const mgrCreated = await call(owner.cookie, 'POST', '/api/users', {
  name: 'مدير v134', email: mgrEmail, password: 'mgr1234567', role: 'manager', active: 1,
});
ok('إنشاء مدير', mgrCreated.status === 200, JSON.stringify(mgrCreated.body).slice(0, 140));
const mgr = await login(mgrEmail, 'mgr1234567');

const cshEmail = `csh134${stamp}@pharmadesk.local`;
await call(owner.cookie, 'POST', '/api/users', {
  name: 'كاشير v134', email: cshEmail, password: 'csh1234567', role: 'cashier', active: 1,
});
const csh = await login(cshEmail, 'csh1234567');

const mgrBackups = await call(mgr.cookie, 'GET', '/api/backups');
ok('المدير بيشوف قايمة النسخ (/api/backups)', mgrBackups.status === 200 && mgrBackups.body?.ok !== false, `${mgrBackups.status} ${JSON.stringify(mgrBackups.body).slice(0, 140)}`);

const mgrExport = await call(mgr.cookie, 'GET', '/api/export/backup.json');
const salesRows = (mgrExport.body?.tables?.sales) || [];
ok('المدير بينزّل نسخة JSON كاملة (/api/export/backup.json)', mgrExport.status === 200 && salesRows.length >= 0 && Array.isArray(salesRows), `${mgrExport.status} rows=${salesRows.length}`);
ok('النسخة فيها جدول الفواتير', Array.isArray(mgrExport.body?.tables?.sales), Object.keys(mgrExport.body?.tables || {}).slice(0, 6).join(','));

const cshExport = await call(csh.cookie, 'GET', '/api/export/backup.json');
ok('الكاشير لسه ممنوع من النسخة الكاملة', cshExport.status === 403, `${cshExport.status}`);
const cshBackups = await call(csh.cookie, 'GET', '/api/backups');
ok('الكاشير لسه ممنوع من قايمة النسخ', cshBackups.status === 403, `${cshBackups.status}`);

// ---------- صنف وتشغيلة وبيع ----------
const prod = await call(owner.cookie, 'POST', '/api/products', {
  name: `صنف v134 ${stamp}`, barcode: `V134${stamp}`, price_box: 100, price_strip: 10,
  strips_per_box: 10, units_per_strip: 10, active: 1,
});
const prodId = prod.body?.id || prod.body?.row?.id;
ok('إنشاء صنف', prod.status === 200 && !!prodId, `${prod.status} ${JSON.stringify(prod.body).slice(0, 140)}`);
const batch = await call(owner.cookie, 'POST', '/api/batches', {
  product_id: prodId, batch_no: `B${stamp}`, expiry_date: '2028-12-31', qty_strips: 100, cost_strip: 5,
});
ok('إضافة تشغيلة', batch.status === 200 && batch.body?.ok !== false, `${batch.status} ${JSON.stringify(batch.body).slice(0, 140)}`);

// ---------- بند ٨ب: الكوبون مايتخزنش ----------
const saleUuid = `v134-${stamp}`;
const badCouponSale = await call(owner.cookie, 'POST', '/api/checkout', {
  items: [{ product_id: prodId, qty_strips: 1, unit_price: 10 }],
  payment_method: 'cash', paid_cash: 20, coupon_code: 'NO-SUCH-COUPON', client_uuid: saleUuid,
});
ok('بيع بكوبون غير صالح بيتم', badCouponSale.status === 200 && badCouponSale.body?.ok === true, `${badCouponSale.status} ${JSON.stringify(badCouponSale.body).slice(0, 160)}`);

const afterSale = await call(mgr.cookie, 'GET', '/api/export/backup.json');
const mine = ((afterSale.body?.tables?.sales) || []).find((r) => String(r.client_uuid || '') === saleUuid);
ok('الفاتورة موجودة في النسخة', !!mine, saleUuid);
ok('كود الكوبون مااتخزنش على الفاتورة (خصم صفر)', mine && String(mine.coupon_code || '') === '', JSON.stringify(mine || {}).slice(0, 200));

// ---------- بند ٨أ: مرتجع على فاتورة مش موجودة ----------
const ghostReturn = await call(owner.cookie, 'POST', '/api/return', {
  sale_id: 999999, items: [{ product_id: prodId, qty_strips: 1 }], reason: 'اختبار', client_uuid: `rt-ghost-${stamp}`,
});
ok('مرتجع على فاتورة مش موجودة = 400 «فاتورة غير صالحة»',
  ghostReturn.status === 400 && String(ghostReturn.body?.error || '').includes('فاتورة غير صالحة'),
  `${ghostReturn.status} ${JSON.stringify(ghostReturn.body).slice(0, 160)}`);
ok('والرد فيه كود ثابت sale_not_synced (التطبيق بيستنى عليه)',
  String(ghostReturn.body?.code || '') === 'sale_not_synced',
  JSON.stringify(ghostReturn.body).slice(0, 160));

const saleId = mine?.id;
const realReturn = await call(owner.cookie, 'POST', '/api/return', {
  sale_id: saleId, items: [{ product_id: prodId, qty_strips: 1 }], reason: 'اختبار', client_uuid: `rt-real-${stamp}`,
});
ok('مرتجع على فاتورة موجودة بيتم', realReturn.status === 200 && realReturn.body?.ok === true, `${realReturn.status} ${JSON.stringify(realReturn.body).slice(0, 160)}`);

// ---------- بند ٨ج: تقريب مصروفات الكاش في الوردية ----------
const openShift = await call(owner.cookie, 'POST', '/api/shift/open', { opening_cash: 100 });
ok('فتح وردية', openShift.status === 200 && openShift.body?.ok !== false, `${openShift.status} ${JSON.stringify(openShift.body).slice(0, 140)}`);
for (const amount of [0.1, 0.2]) {
  const e = await call(owner.cookie, 'POST', '/api/expenses', {
    category: 'تشغيل', amount, method: 'cash', note: `اختبار تقريب ${stamp}`,
    client_uuid: `exp-${amount}-${stamp}`,
  });
  ok(`إضافة مصروف ${amount}`, e.status === 200 && e.body?.ok !== false, `${e.status} ${JSON.stringify(e.body).slice(0, 140)}`);
}
const closed = await call(owner.cookie, 'POST', '/api/shift/close', { counted_cash: 100 });
ok('إغلاق الوردية', closed.status === 200 && closed.body?.ok !== false, `${closed.status} ${JSON.stringify(closed.body).slice(0, 200)}`);
const expTotal = Number(closed.body?.expenses);
ok('مصروفات الوردية = 0.3 بالظبط (مش 0.30000000000000004)', expTotal === 0.3, String(closed.body?.expenses));
ok('النقدية المتوقعة بقرشين بس', twoDp(closed.body?.expected_cash), String(closed.body?.expected_cash));
ok('الفرق بقرشين بس', twoDp(closed.body?.difference), String(closed.body?.difference));

console.log(`\n${fail ? fail + ' فشل' : 'كله نجح'}`);
server.close();
process.exit(fail ? 1 : 0);
