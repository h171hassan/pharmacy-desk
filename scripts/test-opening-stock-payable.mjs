// (بند ٨ v1.2.9) قرار حسن: المخزون الافتتاحي مش دين على الصيدلية.
// أول إضافة لأي صنف = رصيد افتتاحي (3010) حتى لو اتحدد مورد، فمستحق المورد
// لازم يفضل 0.00. والمستحق بيتكوّن من أمر شراء مستلم بس.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

prepareTestEnv('test-opening-stock-payable', 8799);
const cfg = { ...loadConfig(), port: 8799, host: '127.0.0.1' };
await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';

const login = async () => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
};
const cookie = await login();
const post = (p, b) =>
  fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(b),
  });
const get = (p) => fetch(base + p, { headers: { cookie } });
const ok = (n, c, x = '') => {
  console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
  if (!c) process.exitCode = 1;
};
const round2 = (v) => Math.round(v * 100) / 100;

// رصيد مورد الاختبار نفسه — القاعدة المزروعة فيها موردين بأرصدة، فالجمع
// الكلي بيخلط أرقام مش بتاعتنا.
const supplierBalance = async (id) => {
  const r = await (await get('/api/suppliers')).json();
  const rows = Array.isArray(r) ? r : r.rows || r.suppliers || [];
  const row = rows.find((s) => Number(s.id) === Number(id));
  return round2(Number(row?.balance || 0));
};

// ---- ١) صيدلية جديدة: صنف جديد بتشغيلة افتتاحية مربوطة بمورد ----
const sup = await (await post('/api/suppliers', { name: 'مورد افتتاحي ' + Date.now() })).json();
const prod = await (await post('/api/products', {
  name: 'صنف افتتاحي ' + Date.now(), price_box: 60, price_strip: 6,
  strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1,
})).json();
const batch = await (await post('/api/batches', {
  product_id: prod.id,
  supplier_id: sup.id,
  batch_no: 'OPN-' + Date.now(),
  expiry_date: '2027-12-31',
  qty_strips: 10,
  cost_strip: 6,
})).json();
ok('التشغيلة الافتتاحية اتسجلت', batch.ok === true || !!batch.id, JSON.stringify(batch).slice(0, 160));

const afterOpening = await supplierBalance(sup.id);
ok('المستحق بعد المخزون الافتتاحي = 0.00', afterOpening === 0, `طلع ${afterOpening}`);

// ---- ٢) أمر شراء مستلم: المفروض يكوّن المستحق ----
const po = await (await post('/api/purchase-orders', {
  client_uuid: 'po-opening-' + Date.now(),
  supplier_id: sup.id,
  items: [{ product_id: prod.id, qty_boxes: 5, bonus_boxes: 0, cost_box: 100 }],
})).json();
ok('أمر الشراء اتسجل', po.ok === true && !!po.id, JSON.stringify(po).slice(0, 160));
const rec = await (await post(`/api/purchase-orders/${po.id}/receive`, {})).json();
ok('أمر الشراء اتستلم', rec.ok === true, JSON.stringify(rec).slice(0, 160));

const afterPo = await supplierBalance(sup.id);
ok('المستحق بعد أمر شراء مستلم = قيمة الأمر (500)', afterPo === 500, `طلع ${afterPo}`);
