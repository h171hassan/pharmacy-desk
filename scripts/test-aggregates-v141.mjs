// (v1.4.1 — بند حسن الإضافي) جدول مجاميع ثابت.
// بينفّذ خطوات حسن الستة بالترتيب على سيرفر اختبار نظيف، وبعد كل خطوة بيقارن
// الرقم المتوقع بالفعلي في كل سطح (لوحة / تقارير / قائمة الفواتير / API)،
// وبيتأكد إن مجموع وسائل التحصيل = صافي المبيعات، وإن سلسلة آخر ٧ أيام فيها
// النهاردة بنفس الرقم، وإن المصروفات مش بتغيّر المبيعات ولا التحصيل.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

rmSync('/tmp/pd-test-agg', { recursive: true, force: true });
prepareTestEnv('test-agg', 8817);
const cfg = { ...loadConfig(), port: 8817, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const num = (v) => Number(v || 0);
const r2c = (v) => Math.round(num(v) * 100) / 100;
const near = (a, b, eps = 0.011) => Math.abs(num(a) - num(b)) <= eps;
const ok = (n, c, x = '') => {
  console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
  if (!c) fail++;
};

const call = async (cookie, method, path, payload) => {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(base + path, { method, headers, body: payload ? JSON.stringify(payload) : undefined });
  const t = await r.text();
  let b = null;
  try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};
const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
};

const owner = await login('owner@pharmadesk.local', 'admin123');
if (!owner) { console.log('FAIL', 'الدخول فشل'); process.exit(1); }

const p = await call(owner, 'POST', '/api/products', {
  name: 'صنف المجاميع', barcode: 'AGGX1', price_box: 120, price_strip: 12,
  strips_per_box: 10, units_per_strip: 10, active: 1,
});
const pid = p.body?.id || p.body?.row?.id;
await call(owner, 'POST', '/api/batches', {
  product_id: pid, batch_no: 'AGG1', expiry_date: '2029-12-31', qty_strips: 400, cost_strip: 6,
});
// كوبون خصم ٢.٠٠ للخطوة ٤
const cp = await call(owner, 'POST', '/api/coupons', {
  code: 'AGG2', discount_amount: 2, discount_percent: 0, active: 1, min_total: 0, max_uses: 0,
  starts_at: '2026-01-01', expires_at: '2029-12-31',
});
ok('كوبون الخصم اتعمل', cp.status === 200 || cp.status === 201, `${cp.status} ${JSON.stringify(cp.body).slice(0, 120)}`);

/// بيع: `qty` شريط بسعر `price` (السعر الإجمالي للسطر = qty*price).
const sell = async (qty, price, method, paid, uuid, coupon = '') => {
  const body = {
    items: [{ product_id: pid, qty_strips: qty, unit_price: price, unit: 'strip' }],
    payment_method: method,
    client_uuid: uuid,
  };
  body[method === 'card' ? 'paid_card' : 'paid_cash'] = paid;
  if (coupon) body.coupon_code = coupon;
  const r = await call(owner, 'POST', '/api/checkout', body);
  if (r.status !== 200) console.log('   (checkout)', r.status, JSON.stringify(r.body).slice(0, 200));
  return r.body;
};
const itemIdOf = async (saleId) => {
  const full = await call(owner, 'GET', `/api/sales/${saleId}`);
  return (full.body?.sale?.items || full.body?.items || [])[0]?.id;
};
const ret = async (saleId, qty, method, uuid) => {
  const saleItemId = await itemIdOf(saleId);
  const r = await call(owner, 'POST', '/api/return', {
    sale_id: saleId, items: [{ sale_item_id: saleItemId, qty_strips: qty }],
    reason: 'AGG', refund_method: method, client_uuid: uuid,
  });
  if (r.status !== 200) console.log('   (return)', r.status, JSON.stringify(r.body).slice(0, 200));
  return r.body;
};

/// كل الأسطح الستة في لقطة واحدة.
const snapshot = async () => {
  const d = (await call(owner, 'GET', '/api/dashboard')).body?.dashboard || {};
  const rep = (await call(owner, 'GET', '/api/reports')).body || {};
  const sl = (await call(owner, 'GET', '/api/sales-log?limit=500')).body || {};
  const todayKey = new Date().toISOString().slice(0, 10);
  const weekRow = (d.week || []).find((w) => String(w.d).slice(0, 10) === todayKey);
  const sum = (o) => r2c(num(o.cash) + num(o.card) + num(o.wallet) + num(o.credit));
  const s = rep.summary || {};
  // قائمة الفواتير: الرقم الصافي اللي السيرفر بيرجّعه (net_total) — نفس قاعدة
  // التطبيق: صافي كل فاتورة = إجماليها − مرتجعاتها، والمرتجعة بالكامل = صفر.
  const listTotal = r2c(sl.summary?.net_total);
  return {
    dashTotal: r2c(d.today?.total), dashCash: r2c(d.today?.cash), dashCard: r2c(d.today?.card),
    dashSum: sum(d.today || {}),
    repTotal: r2c(s.total), repCash: r2c(s.cash), repCard: r2c(s.card), repSum: sum(s),
    listTotal,
    apiTotal: r2c(d.today?.total),
    weekToday: weekRow ? r2c(weekRow.total) : null,
    degraded: d.degraded === true || !!d.week_error,
    expenses: num(s.expenses?.t ?? s.expenses),
  };
};

const rows = [];
const checkStep = async (step, expect, note = '') => {
  const s = await snapshot();
  const cells = [
    ['لوحة أندرويد/ويندوز', s.dashTotal, expect.total],
    ['تقارير أندرويد/ويندوز', s.repTotal, expect.total],
    ['قائمة الفواتير', s.listTotal, expect.total],
    ['API (dashboard)', s.apiTotal, expect.total],
  ];
  const bad = cells.filter(([, got, want]) => !near(got, want));
  const cashBad = [];
  if (expect.cash !== undefined) {
    cashBad.push(['لوحة', s.dashCash, expect.cash], ['تقارير', s.repCash, expect.cash]);
    if (expect.card !== undefined) cashBad.push(['لوحة/كارت', s.dashCard, expect.card], ['تقارير/كارت', s.repCard, expect.card]);
  }
  const payBad = cashBad.filter(([, got, want]) => !near(got, want));
  const sumOK = near(s.dashSum, s.dashTotal) && near(s.repSum, s.repTotal);
  const weekOK = s.weekToday !== null && near(s.weekToday, expect.total);
  rows.push({
    step, note,
    expected: expect,
    dash: s.dashTotal, rep: s.repTotal, list: s.listTotal, api: s.apiTotal,
    week: s.weekToday, paySum: `${s.dashSum}/${s.dashTotal}`, ok: bad.length === 0 && payBad.length === 0 && sumOK && weekOK,
  });
  ok(`خطوة ${step}: كل الشاشات = ${expect.total.toFixed(2)}`, bad.length === 0,
    JSON.stringify(bad));
  ok(`خطوة ${step}: التحصيل (نقدي ${expect.cash ?? '-'} / كارت ${expect.card ?? '-'})`,
    payBad.length === 0, JSON.stringify(payBad));
  ok(`خطوة ${step}: مجموع وسائل التحصيل = صافي المبيعات`, sumOK, `لوحة ${s.dashSum}/${s.dashTotal} تقارير ${s.repSum}/${s.repTotal}`);
  ok(`خطوة ${step}: سلسلة آخر ٧ أيام فيها النهاردة بنفس الرقم`, weekOK, `${s.weekToday} vs ${expect.total}`);
  ok(`خطوة ${step}: مفيش degraded`, !s.degraded, JSON.stringify({ d: s.degraded }));
  return s;
};

// ---------- الخطوة ١: بيع نقدي ١٠٠ + بيع كارت ٥٠ ----------
const s1a = await sell(10, 10, 'cash', 100, 'agg-1-cash');   // ١٠ شريط × ١٠ = ١٠٠
const s1b = await sell(5, 10, 'card', 50, 'agg-1-card');     // ٥ شرائط × ١٠ = ٥٠
await checkStep(1, { total: 150, cash: 100, card: 50 });

// ---------- الخطوة ٢: مرتجع جزئي ٣٠ نقدي من البيع النقدي ----------
await ret(s1a.id, 3, 'cash', 'agg-2-ret');
await checkStep(2, { total: 120, cash: 70, card: 50 });

// ---------- الخطوة ٣: مرتجع كامل لبيع البطاقة ٥٠ ----------
await ret(s1b.id, 5, 'card', 'agg-3-ret');
await checkStep(3, { total: 70, cash: 70, card: 0 });

// ---------- الخطوة ٤: بيع ٢٠ بكوبون ٢ (مدفوع ١٨ نقدي) ----------
const s4 = await sell(2, 10, 'cash', 18, 'agg-4-coupon', 'AGG2');
const paid4 = await call(owner, 'GET', `/api/sales/${s4.id}`);
const paidShown = num(paid4.body?.sale?.paid_cash ?? paid4.body?.paid_cash);
ok('خطوة ٤: المدفوع بيظهر ١٨.٠٠ كاملة', near(paidShown, 18), String(paidShown));
const st4 = await checkStep(4, { total: 88, cash: 88, card: 0 });

// ---------- الخطوة ٥: بيع أوفلاين ١٢ نقدي اتزامن بعد رجوع الشبكة ----------
// نفس المسار اللي المزامنة بتستخدمه: /api/checkout بنفس client_uuid (idempotent).
const off = await sell(1, 12, 'cash', 12, 'agg-5-offline');
const offAgain = await sell(1, 12, 'cash', 12, 'agg-5-offline'); // إعادة إرسال نفس البيع
ok('خطوة ٥: نفس البيع مااتسجلش مرتين', (offAgain.id || 0) === (off.id || 0), `${off.id} / ${offAgain.id}`);
await checkStep(5, { total: 100, cash: 100, card: 0 });

// ---------- الخطوة ٦: مرتجع كامل للبيع الأوفلاين ----------
await ret(off.id, 1, 'cash', 'agg-6-ret');
const st6 = await checkStep(6, { total: 88, cash: 88, card: 0 });

// ---------- المصروفات ما بتغيّرش المبيعات ولا التحصيل ----------
const beforeExp = await snapshot();
await call(owner, 'POST', '/api/expenses', { category: 'تشغيل', amount: 7, method: 'cash', note: 'AGG expense', client_uuid: 'agg-exp' });
const afterExp = await snapshot();
ok('المصروف مش بيغيّر إجمالي المبيعات', near(afterExp.dashTotal, beforeExp.dashTotal) && near(afterExp.repTotal, beforeExp.repTotal),
  `${beforeExp.dashTotal}/${beforeExp.repTotal} → ${afterExp.dashTotal}/${afterExp.repTotal}`);
ok('المصروف مش بيغيّر التحصيل', near(afterExp.dashCash, beforeExp.dashCash) && near(afterExp.repCash, beforeExp.repCash),
  `${beforeExp.dashCash}/${beforeExp.repCash} → ${afterExp.dashCash}/${afterExp.repCash}`);

// ---------- الجدول ----------
console.log('\n=== جدول القبول: الرقم المتوقع والفعلي لكل خطوة × كل شاشة ===');
console.log('خطوة | المتوقع (إجمالي/نقدي/كارت) | لوحة | تقارير | قائمة الفواتير | API | آخر ٧ أيام | مجموع الوسائل | النتيجة');
for (const r of rows) {
  console.log(
    `${r.step} | ${r.expected.total.toFixed(2)} / ${(r.expected.cash ?? 0).toFixed(2)} / ${(r.expected.card ?? 0).toFixed(2)}` +
    ` | ${r.dash.toFixed(2)} | ${r.rep.toFixed(2)} | ${r.list.toFixed(2)} | ${r.api.toFixed(2)}` +
    ` | ${r.week === null ? 'مفيش صف' : r.week.toFixed(2)} | ${r.paySum} | ${r.ok ? 'مطابق' : 'مختلف'}`,
  );
}
console.log(fail === 0 ? '\nكله نجح' : `\nفشل ${fail}`);
server.close();
process.exit(fail === 0 ? 0 : 1);
