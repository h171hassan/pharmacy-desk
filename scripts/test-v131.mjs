// (v1.3.1) اختبارات السيرفر للبنود ٤ و٥ و٦.
//  ٤) اللوحة بتتحدّث بعد استلام أمر شراء.
//  ٥) سطر فاتورة كوبون: السعر الأصلي + الخصم = الصافي (مش خصم مزدوج).
//  ٦) أرقام الفروع المالية مقفولة لغير المسموح، وإضافة مصروف بنفس دور الرؤية.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

rmSync('/tmp/pd-test-v131', { recursive: true, force: true });
prepareTestEnv('test-v131', 8807);
const cfg = { ...loadConfig(), port: 8807, host: '127.0.0.1' };
await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { ok: r.ok, cookie, body: await r.text() };
};
const owner = await login(process.env.SEED_EMAIL || 'owner@pharmadesk.local', process.env.SEED_PASSWORD || 'admin123');
const call = async (method, p, b, cookie = owner.cookie) => {
  const r = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(b ? { body: JSON.stringify(b) } : {}),
  });
  const t = await r.text();
  let body = null;
  try { body = t ? JSON.parse(t) : null; } catch { body = t; }
  return { status: r.status, body };
};

let fails = 0;
const ok = (n, c, x = '') => {
  if (!c) fails++;
  console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
};
const round2 = (v) => Math.round(Number(v) * 100) / 100;

// ---- بند ٤: اللوحة بعد استلام أمر شراء ----
const sup = (await call('POST', '/api/suppliers', { name: 'مورد v131 ' + Date.now() })).body;
const prod = (await call('POST', '/api/products', {
  name: 'صنف v131 ' + Date.now(), price_box: 100, price_strip: 10, strips_per_box: 10,
  category: 'أدوية', form: 'أقراص', active: 1,
})).body;
const before = (await call('GET', '/api/dashboard')).body.dashboard;
const po = (await call('POST', '/api/purchase-orders', {
  client_uuid: 'v131-' + Date.now(), supplier_id: sup.id,
  items: [{ product_id: prod.id, qty_boxes: 3, bonus_boxes: 0, cost_box: 80 }],
})).body;
await call('POST', `/api/purchase-orders/${po.id}/receive`, {});
const after = (await call('GET', '/api/dashboard')).body.dashboard;
ok('اللوحة زادت تشغيلات بعد الاستلام',
  Number(after?.stock?.batches) === Number(before?.stock?.batches) + 1,
  `before=${before?.stock?.batches} after=${after?.stock?.batches}`);
ok('قيمة المخزون زادت بعد الاستلام',
  Number(after?.stock?.value) > Number(before?.stock?.value),
  `before=${before?.stock?.value} after=${after?.stock?.value}`);

// ---- بند ٥: سطر فاتورة كوبون ----
const SFX = String(Date.now()).slice(-6);
// صنف سعره 12.00 للشريط — السيرفر بياخد سعر الصنف مش السعر المبعوت.
const prod12 = (await call('POST', '/api/products', {
  name: 'صنف كوبون 12 ' + Date.now(), price_box: 60, price_strip: 12, strips_per_box: 5,
  category: 'أدوية', form: 'أقراص', active: 1,
})).body;
await call('POST', '/api/batches', {
  product_id: prod12.id, batch_no: 'C5-' + SFX, expiry_date: '2028-01-01', qty_strips: 40, cost_strip: 6, branch_id: 1,
});
await call('POST', '/api/coupons', {
  code: 'V131C' + SFX, active: 1, discount_percent: 10, min_total: 0,
  starts_at: '2026-01-01', expires_at: '2099-12-31',
});
const sale = (await call('POST', '/api/checkout', {
  branch_id: 1, items: [{ product_id: prod12.id, qty_units: 1, unit: 'strip', price: 12 }],
  paid_cash: 50, coupon_code: 'V131C' + SFX,
})).body;
const saleId = sale.id;
const detail = (await call('GET', `/api/sales/${saleId}`)).body.sale;
const line = (detail.items || [])[0] || {};
ok('سعر السطر الأصلي 12.00', round2(line.unit_price) === 12, `unit_price=${line.unit_price}`);
ok('خصم السطر 1.20', round2(line.discount_amount) === 1.2, `discount=${line.discount_amount}`);
ok('صافي السطر 10.80 (مش 9.60)',
  round2(round2(line.qty_strips) * round2(line.unit_price) - round2(line.discount_amount)) === 10.8,
  `qty=${line.qty_strips} price=${line.unit_price} disc=${line.discount_amount}`);
ok('إجمالي الفاتورة 10.80', round2(detail.total) === 10.8, `total=${detail.total}`);

// ---- بند ٦: أرقام الفروع المالية + إضافة مصروف ----
// مدير بكلمة سر معروفة + إعداد الرؤية للمالك بس.
const mgrEmail = 'mgr131@e2e.local';
await call('POST', '/api/users', {
  name: 'مدير v131', email: mgrEmail, password: 'Manager131!', role: 'manager', branch_id: 1,
});
await call('POST', '/api/settings', { see_profit_min_role: 'owner' });
const mgr = await login(mgrEmail, 'Manager131!');
ok('دخول المدير نجح', mgr.ok, mgr.body.slice(0, 120));
const central = await call('GET', '/api/branches/central', null, mgr.cookie);
ok('الفروع المركزية بترد للمدير', central.status === 200, `${central.status}`);
const row0 = (central.body.rows || [])[0] || {};
ok('قيمة المخزون مقفولة للمدير', row0.stock_value === null, `stock_value=${row0.stock_value}`);
ok('مبيعات الفترة مقفولة للمدير', row0.sales_period === null, `sales_period=${row0.sales_period}`);
const postExp = await call('POST', '/api/expenses', { category: 'كهرباء', amount: 25, method: 'cash' }, mgr.cookie);
const getExp = await call('GET', '/api/expenses', null, mgr.cookie);
ok('إضافة المصروف بنفس دور الرؤية (مرفوضة للمدير)',
  postExp.status === 403 && getExp.status === 403,
  `post=${postExp.status} get=${getExp.status} ${JSON.stringify(postExp.body).slice(0, 120)}`);

console.log(fails === 0 ? 'ALL PASS' : `FAILURES: ${fails}`);
process.exit(fails === 0 ? 0 : 1);
