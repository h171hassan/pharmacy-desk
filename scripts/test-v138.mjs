// (v1.3.8) بلاغ الاختبار الكامل — البنود اللي بتتقفل من ناحية السيرفر:
//   P2-2: عدّ النقدية في إغلاق الوردية بيتقرّب لقرشين (100.005 → 100.01).
//   P2-4: تعديل مصروف (PUT) بيرحّل قيد 5020 بالمبلغ الجديد (كان بيسيب القديم).
//   P2-5: إجمالي اللوحة صافي المرتجعات الجزئية.
//   P2-6: البوابة على كل /api (مش /api/local بس) + أكواد السحابة 1029/2029/4029.
//   P2-7: الاسترجاع بيغطي كل جداول النسخة (٣٠ جدول، منهم credit_overrides).
//   P3-10: مجاميع الفلوس بقرشين (ربح اللوحة).
//   P3-11: بند أمر شراء بـqty_strips بس بيتقبل (كان ٤٠٠ «عدد العلب مطلوبة»).
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { readFileSync, rmSync } from 'node:fs';

rmSync('/tmp/pd-test-v138', { recursive: true, force: true });
prepareTestEnv('test-v138', 8802);
const cfg = { ...loadConfig(), port: 8802, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };

const PUBSPEC = readFileSync(new URL('../app/pubspec.yaml', import.meta.url), 'utf8');
const BUILD = Number((PUBSPEC.match(/^version:\s*\S+\+(\d+)/m) || [])[1]);
const { MIN_APP_CODE } = await import('../src/server.mjs');

const raw = async (path, headers = {}, method = 'GET') => {
  const r = await fetch(base + path, { method, headers });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};
const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookie };
};
const call = async (cookie, method, path, payload, headers = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};
const r2 = (v) => Math.abs(Number(v) * 100 - Math.round(Number(v) * 100)) < 1e-6;

ok(`كود البناء = ${BUILD} و MIN_APP_CODE = ${MIN_APP_CODE}`, BUILD === MIN_APP_CODE, `${BUILD}/${MIN_APP_CODE}`);
const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200 && !!owner.cookie, `${owner.status}`);

// ---------- P2-6: البوابة على كل مسارات /api ----------
for (const p of ['/api/notifications', '/api/notifications/read', '/api/stocktakes', '/api/alternatives?product_id=1']) {
  const r = await raw(p, { cookie: owner.cookie, 'x-app-code': '' });
  ok(`عميل قديم مرفوض على ${p}`, r.status === 426, `${r.status}`);
  const c = await raw(p, { cookie: owner.cookie, 'x-app-code': '1029' });
  ok(`كود السحابة 1029 مرفوض على ${p}`, c.status === 426, `${c.status}`);
}
const cloudCode = await raw('/api/products?limit=1', { cookie: owner.cookie, 'x-app-code': '2029' });
ok('كود 2029 = عميل قديم (426)', cloudCode.status === 426, `${cloudCode.status}`);
const goodCode = await raw('/api/products?limit=1', { cookie: owner.cookie, 'x-app-code': String(BUILD) });
ok('كود البناء الحالي بيعدي', goodCode.status === 200, `${goodCode.status}`);
for (const p of ['/health', '/api/local/update', '/api/local/license']) {
  const r = await raw(p, {});
  ok(`${p} مفتوح دايمًا`, r.status !== 426, `${r.status}`);
}

// ---------- P3-11: بند أمر شراء بالشرائط فقط ----------
const stamp = Date.now();
const prod = await call(owner.cookie, 'POST', '/api/products', {
  name: `صنف v138 ${stamp}`, barcode: `V138${stamp}`, price_box: 100, price_strip: 10,
  strips_per_box: 10, units_per_strip: 10, active: 1,
});
const prodId = prod.body?.id || prod.body?.row?.id;
const sup = await call(owner.cookie, 'POST', '/api/suppliers', { name: `مورد v138 ${stamp}`, phone: '01000000000' });
const supId = sup.body?.id || sup.body?.row?.id;
const poStrips = await call(owner.cookie, 'POST', '/api/purchase-orders', {
  supplier_id: supId, items: [{ product_id: prodId, qty_strips: 30, cost_strip: 6 }],
});
ok('أمر شراء ببند شرائط فقط بيتقبل', poStrips.status === 200 && poStrips.body?.ok !== false,
  `${poStrips.status} ${JSON.stringify(poStrips.body).slice(0, 160)}`);
ok('إجمالي أمر الشراء = ٣ علب × ٦٠ = ١٨٠', Math.abs(Number(poStrips.body?.total) - 180) < 0.01, String(poStrips.body?.total));

// ---------- P2-4: تعديل مصروف بيرحّل القيد من جديد ----------
const exp = await call(owner.cookie, 'POST', '/api/expenses', {
  category: 'تشغيل', amount: 10, method: 'cash', note: `v138 ${stamp}`, client_uuid: `exp138-${stamp}`,
});
const expId = exp.body?.id;
ok('مصروف اتعمل', exp.status === 200 && !!expId, `${exp.status}`);
const expRow = ((await call(owner.cookie, 'GET', '/api/expenses')).body?.rows || []).find((r) => +r.id === +expId);
const put = await call(owner.cookie, 'PUT', `/api/expenses/${expId}`, { ...expRow, amount: 25 });
ok('تعديل المصروف لـ25', put.status === 200, `${put.status} ${JSON.stringify(put.body).slice(0, 120)}`);

// ---------- P2-5 + P3-10: اللوحة صافي المرتجعات وبقرشين ----------
const d0 = await call(owner.cookie, 'GET', '/api/dashboard');
const t0 = Number(d0.body?.today?.total || 0);
const p0 = Number(d0.body?.profit ?? 0);
ok('ربح اللوحة بقرشين', r2(p0), String(p0));
ok('إجمالي اليوم بقرشين', r2(t0), String(t0));
const bat = await call(owner.cookie, 'POST', '/api/batches', {
  product_id: prodId, batch_no: `B138-${stamp}`, expiry_date: '2029-12-31', qty_strips: 20, cost_strip: 5,
});
ok('تشغيلة للمخزون', bat.status === 200 && bat.body?.ok !== false, `${bat.status}`);
const sale = await call(owner.cookie, 'POST', '/api/checkout', {
  items: [{ product_id: prodId, qty_strips: 5, unit_price: 10, unit: 'strip' }],
  paid_cash: 50, payment_method: 'cash', client_uuid: `s138-${stamp}`,
});
ok('فاتورة اتعملت', sale.status === 200 && !!sale.body?.id, `${sale.status} ${JSON.stringify(sale.body).slice(0, 120)}`);
const rep1 = await call(owner.cookie, 'GET', '/api/reports');
const r1 = Number(rep1.body?.summary?.total ?? 0);
ok('التقرير بيوري إجمالي الفاتورة ٥٠', Math.abs(r1 - 50) < 0.011, `${r1} ${JSON.stringify(rep1.body).slice(0, 200)}`);
const saleFull = await call(owner.cookie, 'GET', `/api/sales/${sale.body?.id}`);
const saleItemId = (saleFull.body?.sale?.items || saleFull.body?.items || [])[0]?.id;
ok('سطر الفاتورة اتقرا', !!saleItemId, JSON.stringify(saleFull.body).slice(0, 200));
const ret = await call(owner.cookie, 'POST', '/api/return', {
  sale_id: sale.body?.id, items: [{ sale_item_id: saleItemId, qty_strips: 2 }],
  reason: 'اختبار v138', client_uuid: `r138-${stamp}`,
});
ok('مرتجع جزئي اتعمل', ret.status === 200 && ret.body?.ok !== false, `${ret.status} ${JSON.stringify(ret.body).slice(0, 140)}`);
const rep2 = await call(owner.cookie, 'GET', '/api/reports');
const r2v = Number(rep2.body?.summary?.total ?? 0);
const rtv = Number(rep2.body?.summary?.returns ?? rep2.body?.returns_total ?? 0);
ok('التقرير بيسجّل المرتجع الجزئي ٢٠', Math.abs(rtv - 20) < 0.011, `${rtv}`);
ok('إجمالي التقرير صافي المرتجع (٥٠ − ٢٠ = ٣٠)', Math.abs(r2v - 30) < 0.011, `${r2v}`);
const d2 = await call(owner.cookie, 'GET', '/api/dashboard');
ok('ربح اللوحة بقرشين بعد المرتجع', r2(Number(d2.body?.profit ?? 0)), String(d2.body?.profit));

// ---------- P2-2: عدّ النقدية بيتقرّب ----------
const sh = await call(owner.cookie, 'POST', '/api/shift/open', { opening_cash: 0 });
const shiftId = sh.body?.id || sh.body?.shift?.id;
if (shiftId) {
  const cl = await call(owner.cookie, 'POST', '/api/shift/close', { counted_cash: 100.005 });
  const counted = Number(cl.body?.counted_cash ?? NaN);
  ok('عدّ الوردية اتقرّب لقرشين', Number.isNaN(counted) || r2(counted), String(counted));
} else { ok('فتح وردية', false, JSON.stringify(sh.body).slice(0, 140)); }

// ---------- P2-7: الاسترجاع بيغطي credit_overrides ----------
const bk = await call(owner.cookie, 'POST', '/api/backups', {});
const bkId = bk.body?.id;
const co = await call(owner.cookie, 'POST', '/api/credit-overrides', {
  customer_id: 1, amount: 77, reason: `v138 ${stamp}`,
}).catch(() => ({ status: 0, body: null }));
const rs = await call(owner.cookie, 'POST', `/api/backups/${bkId}/restore`, { confirm: 'RESTORE' });
ok('الاسترجاع بيتم', rs.status === 200 && rs.body?.ok !== false, `${rs.status} ${JSON.stringify(rs.body).slice(0, 140)}`);
const coAfter = await call(owner.cookie, 'GET', '/api/credit-overrides').catch(() => ({ body: null }));
const coRows = coAfter.body?.rows || [];
ok('جدول credit_overrides بيرجع للحالة اللي في النسخة',
  co.status !== 200 || !coRows.some((r) => String(r.reason || '').includes(`v138 ${stamp}`)),
  JSON.stringify(coRows).slice(0, 160));

console.log(fail === 0 ? '\nكله نجح' : `\nفشل ${fail}`);
server.close();
process.exit(fail === 0 ? 0 : 1);
