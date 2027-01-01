// (v1.4.0) البنود اللي بتتقفل من ناحية السيرفر:
//   بند ٣: النسخة والاسترجاع بيغطوا كل جداول المستأجر — جرد ووردية بعد
//          النسخة بيتشالوا، وكلمات المرور الحالية شغالة بعد الاسترجاع.
//   بند ٨أ: كسور فلوس طويلة (فرق الوردية، تقرير الأصناف) بقت بقرشين.
//   بند ٨ب: /api/return بيقبل sale_client_uuid ويحلّه لرقم الفاتورة.
//   بند ٨ج: تعديل مصروف جزئي (مبلغ بس) مايمسحش التصنيف/طريقة الدفع.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { readFileSync, rmSync } from 'node:fs';

rmSync('/tmp/pd-test-v140', { recursive: true, force: true });
prepareTestEnv('test-v140', 8804);
const cfg = { ...loadConfig(), port: 8804, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };
const PUBSPEC = readFileSync(new URL('../app/pubspec.yaml', import.meta.url), 'utf8');
const BUILD = Number((PUBSPEC.match(/^version:\s*\S+\+(\d+)/m) || [])[1]);
const { MIN_APP_CODE } = await import('../src/server.mjs');
const r2 = (v) => Math.abs(Number(v) * 100 - Math.round(Number(v) * 100)) < 1e-6;

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return { status: r.status, cookie: (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ') };
};
const call = async (cookie, method, path, payload) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: payload ? JSON.stringify(payload) : undefined });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};

ok(`كود البناء ${BUILD} = MIN_APP_CODE ${MIN_APP_CODE}`, BUILD === MIN_APP_CODE, `${BUILD}/${MIN_APP_CODE}`);
const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200, String(owner.status));

// ---------- بند ٣: الاسترجاع بيغطي الجرد والوردية ----------
const prod = await call(owner.cookie, 'POST', '/api/products', { name: 'صنف v140', barcode: 'V140X', price_box: 100, price_strip: 10, strips_per_box: 10, units_per_strip: 10, active: 1 });
const pid = prod.body?.id || prod.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', { product_id: pid, batch_no: 'B140', expiry_date: '2029-12-31', qty_strips: 20, cost_strip: 5 });
const bk = await call(owner.cookie, 'POST', '/api/backups', {});
const bkId = bk.body?.id;
ok('نسخة اتعملت', !!bkId, JSON.stringify(bk.body).slice(0, 100));
// بعد النسخة: جرد جديد + وردية مفتوحة + مصروف
const stk = await call(owner.cookie, 'POST', '/api/stocktake/start', {});
ok('جرد اتعمل بعد النسخة', stk.status === 200, `${stk.status}`);
const shift = await call(owner.cookie, 'POST', '/api/shift/open', { opening_cash: 100 });
ok('وردية اتفتحت بعد النسخة', shift.status === 200, `${shift.status}`);
const rs = await call(owner.cookie, 'POST', `/api/backups/${bkId}/restore`, { confirm: 'RESTORE' });
ok('الاسترجاع بيتم', rs.status === 200 && rs.body?.ok !== false, `${rs.status} ${JSON.stringify(rs.body).slice(0, 120)}`);
const stkAfter = await call(owner.cookie, 'GET', '/api/stocktakes');
const stkRows = stkAfter.body?.rows || stkAfter.body?.stocktakes || [];
ok('الجرد اللي بعد النسخة اتشال', stkRows.length === 0, `rows=${stkRows.length}`);
const shAfter = await call(owner.cookie, 'GET', '/api/shifts');
const shRows = shAfter.body?.rows || [];
ok('الوردية اللي بعد النسخة اتشالت', shRows.length === 0, `rows=${shRows.length}`);
const ownerAgain = await login('owner@pharmadesk.local', 'admin123');
ok('كلمة المرور الحالية شغالة بعد الاسترجاع', ownerAgain.status === 200, String(ownerAgain.status));

// ---------- بند ٨أ: تقريب الفلوس ----------
const p2 = await call(owner.cookie, 'POST', '/api/products', { name: 'صنف v140b', barcode: 'V140Y', price_box: 33.33, price_strip: 3.333, strips_per_box: 10, units_per_strip: 10, active: 1 });
const pid2 = p2.body?.id || p2.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', { product_id: pid2, batch_no: 'B140b', expiry_date: '2029-12-31', qty_strips: 30, cost_strip: 1.111 });
const sale = await call(owner.cookie, 'POST', '/api/checkout', { items: [{ product_id: pid2, qty_strips: 3, unit_price: 3.333, unit: 'strip' }], paid_cash: 9.999, payment_method: 'cash', client_uuid: 'v140-sale' });
ok('فاتورة بكسر اتتعملت', sale.status === 200, `${sale.status} ${JSON.stringify(sale.body).slice(0, 120)}`);
const rep = await call(owner.cookie, 'GET', '/api/reports');
const top = (rep.body?.top || [])[0] || {};
ok('تقرير الأصناف: revenue بقرشين', r2(top.revenue ?? 0), String(top.revenue));
ok('تقرير الأصناف: profit بقرشين', r2(top.profit ?? 0), String(top.profit));
const sh = await call(owner.cookie, 'POST', '/api/shift/open', { opening_cash: 0 });
ok('وردية للتسوية', sh.status === 200, `${sh.status}`);
const cl = await call(owner.cookie, 'POST', '/api/shift/close', { counted_cash: 9.999 });
const diff = cl.body?.difference;
ok('فرق الوردية بقرشين', r2(diff ?? 0), String(diff));

// ---------- بند ٨ب: sale_client_uuid في المرتجع ----------
const saleUuid = 'v140-sale';
const saleId = sale.body?.id;
const saleFull = await call(owner.cookie, 'GET', `/api/sales/${saleId}`);
const itemId = (saleFull.body?.sale?.items || [])[0]?.id;
const ret = await call(owner.cookie, 'POST', '/api/return', { sale_client_uuid: saleUuid, items: [{ sale_item_id: itemId, qty_strips: 1 }], reason: 'v140', client_uuid: 'v140-ret' });
ok('مرتجع بـsale_client_uuid بس نجح', ret.status === 200 && ret.body?.ok !== false && Number(ret.body?.sale_id) === Number(saleId),
  `${ret.status} ${JSON.stringify(ret.body).slice(0, 160)}`);

// ---------- بند ٨ج: تعديل مصروف جزئي ----------
const ex = await call(owner.cookie, 'POST', '/api/expenses', { category: 'كهرباء', amount: 10, method: 'bank', note: 'v140', client_uuid: 'v140-exp' });
const exId = ex.body?.id;
const put = await call(owner.cookie, 'PUT', `/api/expenses/${exId}`, { amount: 12.5 });
ok('تعديل جزئي نجح', put.status === 200, `${put.status} ${JSON.stringify(put.body).slice(0, 120)}`);
const exRow = ((await call(owner.cookie, 'GET', '/api/expenses')).body?.rows || []).find((r) => +r.id === +exId) || {};
ok('المبلغ اتحدّث لـ12.5', Math.abs(Number(exRow.amount) - 12.5) < 0.001, String(exRow.amount));
ok('التصنيف لسه «كهرباء»', String(exRow.category) === 'كهرباء', String(exRow.category));
ok('طريقة الدفع لسه bank', String(exRow.method) === 'bank', String(exRow.method));

console.log(fail === 0 ? '\nكله نجح' : `\nفشل ${fail}`);
server.close();
process.exit(fail === 0 ? 0 : 1);
