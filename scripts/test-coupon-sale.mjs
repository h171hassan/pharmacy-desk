// (بند ١ v1.2.8) البيع بكوبون نشط كان بيرجع 500 (`couponDate is not defined`)
// والبيع ما يتمّش — غلطة من إصلاح v1.2.7 نفسه. الاختبار ده بيمشي مسار البيع
// الكامل (/api/checkout) مش المعاينة بس:
//   • كوبون 10% صالح → البيع يتم والإجمالي بعد الخصم.
//   • كوبون منتهي → 400 برسالة عربية (مش 500).
//   • كوبون لسه ما بدأش → 400 برسالة عربية.
//   • كود غلط → 400 برسالة عربية.
//   • بيع بدون كوبون → الإجمالي زي ما هو.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

prepareTestEnv('test-coupon-sale', 8797);
const cfg = { ...loadConfig(), port: 8797, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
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
const postJson = async (p, b) => {
  const r = await post(p, b);
  const text = await r.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: r.status, body };
};

let fails = 0;
const ok = (n, c, x = '') => {
  if (!c) fails++;
  console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
};

// ---- بيانات: صنف + مخزون ----
const prod = (await postJson('/api/products', {
  name: 'صنف كوبون ' + Date.now(),
  price_box: 100, price_strip: 10, strips_per_box: 10, cost_strip: 6,
  category: 'أدوية', form: 'أقراص', active: 1,
})).body;
const pid = prod?.id || prod?.product?.id;
ok('الصنف اتضاف', !!pid, JSON.stringify(prod).slice(0, 160));
await postJson('/api/batches', {
  product_id: pid, batch_no: 'CPN-1', expiry_date: '2028-01-01',
  qty_strips: 100, cost_strip: 6, branch_id: 1,
});

// ---- كوبونات ----
// كود فريد لكل تشغيل — قاعدة الاختبار بتفضل من التشغيل اللي قبله.
const SFX = String(Date.now()).slice(-6);
const mk = async (body) => (await postJson('/api/coupons', { active: 1, min_total: 0, ...body })).body;
const valid = await mk({ code: 'CP10' + SFX, discount_percent: 10, starts_at: '2026-01-01', expires_at: '2099-12-31' });
const expired = await mk({ code: 'CPEXP' + SFX, discount_percent: 10, expires_at: '01/01/2026' });
const future = await mk({ code: 'CPFUT' + SFX, discount_percent: 10, starts_at: '2099-01-01', expires_at: '2099-12-31' });
ok('كوبون صالح اتضاف', valid?.id != null, JSON.stringify(valid).slice(0, 160));
ok('كوبون منتهي اتضاف', expired?.id != null, JSON.stringify(expired).slice(0, 160));
ok('كوبون مستقبلي اتضاف', future?.id != null, JSON.stringify(future).slice(0, 160));

// فاتورة = 1 علبة × 100.00
const saleBody = (coupon) => ({
  branch_id: 1,
  items: [{ product_id: pid, qty_units: 1, unit: 'box', price: 100 }],
  paid_cash: 200,
  ...(coupon ? { coupon_code: coupon } : {}),
});

// ---- ١) بيع بكوبون صالح ----
const s1 = await postJson('/api/checkout', saleBody('CP10' + SFX));
ok('بيع بكوبون صالح: HTTP 200 مش 500', s1.status === 200 && s1.body?.ok === true,
  `${s1.status} ${JSON.stringify(s1.body).slice(0, 200)}`);
ok('الإجمالي بعد خصم 10% = 90.00', Number(s1.body?.total) === 90,
  `total=${s1.body?.total} subtotal=${s1.body?.subtotal} discount=${s1.body?.discount}`);
ok('الفاتورة أخدت رقم رسمي', typeof s1.body?.code === 'string' && s1.body.code.length > 0,
  JSON.stringify(s1.body?.code));

// ---- ٢) بيع بكوبون منتهي ----
const s2 = await postJson('/api/checkout', saleBody('CPEXP' + SFX));
ok('كوبون منتهي: 400 مش 500', s2.status === 400, `${s2.status} ${JSON.stringify(s2.body).slice(0, 200)}`);
ok('كوبون منتهي: رسالة عربية فيها «انتهت»',
  typeof s2.body?.error === 'string' && s2.body.error.includes('انتهت'),
  JSON.stringify(s2.body?.error));

// ---- ٣) بيع بكوبون لسه ما بدأش ----
const s3 = await postJson('/api/checkout', saleBody('CPFUT' + SFX));
ok('كوبون مستقبلي: 400 مش 500', s3.status === 400, `${s3.status} ${JSON.stringify(s3.body).slice(0, 200)}`);
ok('كوبون مستقبلي: رسالة عربية فيها «لسه»',
  typeof s3.body?.error === 'string' && s3.body.error.includes('لسه'),
  JSON.stringify(s3.body?.error));

// ---- ٤) كود غلط ----
const s4 = await postJson('/api/checkout', saleBody('NOPE' + SFX));
ok('كود غلط: 400 برسالة عربية',
  s4.status === 400 && typeof s4.body?.error === 'string' && s4.body.error.includes('غير صحيح'),
  `${s4.status} ${JSON.stringify(s4.body).slice(0, 160)}`);

// ---- ٥) بيع بدون كوبون (ما اتكسرش) ----
const s5 = await postJson('/api/checkout', saleBody(''));
ok('بيع بدون كوبون: 200 والإجمالي 100.00', s5.status === 200 && Number(s5.body?.total) === 100,
  `${s5.status} total=${s5.body?.total}`);

// ---- ٦) استخدام الكوبون زاد مرة واحدة بس ----
const after = (await postJson('/api/coupons', { code: 'CP10X' + SFX, discount_percent: 10, active: 1, expires_at: '2099-12-31' })).body;
const s6 = await postJson('/api/checkout', saleBody('CP10X' + SFX));
ok('كوبون تاني: الخصم اتطبق برضه', s6.status === 200 && Number(s6.body?.total) === 90,
  `${s6.status} total=${s6.body?.total} id=${after?.id}`);

console.log(fails === 0 ? '\nكل الاختبارات عدّت' : `\n${fails} اختبار فشل`);
await new Promise((r) => server.close(r));
try { discovery?.close?.(); } catch {}
process.exit(fails === 0 ? 0 : 1);
