// (بند ٤ v1.3.0) مرتجع بيع بكوبون: العرض والرد لازم يكونوا 10.80 مش 12.00،
// وبعد مرتجع كامل مجمل الربح من العملية يبقى صفر (الخصم بيتعكس مع المرتجع).
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

// قاعدة نضيفة كل تشغيل: الأرقام هنا مطلقة (إيراد صفر)، وقاعدة قديمة من تشغيل
// سابق بتخلي الأرقام تتراكم.
rmSync('/tmp/pd-test-coupon-return', { recursive: true, force: true });

prepareTestEnv('test-coupon-return', 8804);
const cfg = { ...loadConfig(), port: 8804, host: '127.0.0.1' };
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
const call = async (method, p, b) => {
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
const postJson = (p, b) => call('POST', p, b);
const getJson = (p) => call('GET', p);

let fails = 0;
const ok = (n, c, x = '') => {
  if (!c) fails++;
  console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
};
const round2 = (v) => Math.round(Number(v) * 100) / 100;

// ---- بيانات ----
const prod = (await postJson('/api/products', {
  name: 'صنف مرتجع كوبون ' + Date.now(),
  price_box: 60, price_strip: 12, strips_per_box: 5, cost_strip: 6,
  category: 'أدوية', form: 'أقراص', active: 1,
})).body;
const pid = prod?.id || prod?.product?.id;
await postJson('/api/batches', {
  product_id: pid, batch_no: 'CR-' + Date.now(), expiry_date: '2028-01-01',
  qty_strips: 50, cost_strip: 6, branch_id: 1,
});
const SFX = String(Date.now()).slice(-6);
await postJson('/api/coupons', {
  code: 'CR10' + SFX, active: 1, discount_percent: 10, min_total: 0,
  starts_at: '2026-01-01', expires_at: '2099-12-31',
});

// ---- ١) بيع 1 شريط × 12 بكوبون 10% ----
const sale = await postJson('/api/checkout', {
  branch_id: 1,
  items: [{ product_id: pid, qty_units: 1, unit: 'strip', price: 12 }],
  paid_cash: 50,
  coupon_code: 'CR10' + SFX,
});
ok('البيع تم', sale.status === 200 && sale.body?.ok === true, `${sale.status} ${JSON.stringify(sale.body).slice(0, 200)}`);
ok('الإجمالي 10.80 بعد خصم 1.20', round2(sale.body?.total) === 10.8,
  `total=${sale.body?.total} discount=${sale.body?.discount}`);
const saleId = sale.body?.id || sale.body?.sale_id;

// ---- ٢) مرتجع كامل ----
// الـcheckout مابيرجّعش سطور الفاتورة، والـreturns بتقبل product_id وتطابق
// السطر جوه الفاتورة (سطر واحد للصنف = مطابقة مباشرة).
const items = [{ product_id: pid, qty_strips: 1 }];
const ret = await postJson('/api/return', {
  sale_id: saleId,
  reason: 'اختبار مرتجع كوبون',
  refund_method: 'cash',
  items,
});
ok('المرتجع تم', ret.status === 200 && ret.body?.ok === true, `${ret.status} ${JSON.stringify(ret.body).slice(0, 200)}`);
ok('قيمة المرتجع 10.80 (مش 12.00)', round2(ret.body?.total) === 10.8, `total=${ret.body?.total}`);
ok('المرتجع له رقم رسمي', typeof ret.body?.code === 'string' && ret.body.code.length > 0, JSON.stringify(ret.body?.code));

// ---- ٣) مجمل الربح من العملية = صفر ----
const rep = (await getJson('/api/reports?from=2020-01-01&to=2099-12-31')).body || {};
const ledger = rep.profit_ledger || {};
const revenue = round2(ledger.revenue ?? NaN);
const cogs = round2(ledger.cogs ?? NaN);
ok('إيراد الدفتر صفر بعد مرتجع كامل', revenue === 0, `revenue=${ledger.revenue}`);
ok('تكلفة البضاعة صفر بعد مرتجع كامل', cogs === 0, `cogs=${ledger.cogs}`);
ok('مجمل الربح صفر', round2(ledger.gross_profit ?? NaN) === 0, `gross=${ledger.gross_profit}`);

console.log(fails === 0 ? 'ALL PASS' : `FAILURES: ${fails}`);
process.exit(fails === 0 ? 0 : 1);
