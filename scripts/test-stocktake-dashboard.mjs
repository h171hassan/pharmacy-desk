// (بند ٦ v1.2.8) اللوحة بعد الجرد كانت بتفضل بأرقام ما قبل الجرد (872/109
// مقابل 856/107 على السيرفر) لأن /api/stocktake/apply مكانش بيفضّي كاش
// اللوحة. الاختبار: بياخد اللوحة (فتتحفظ في الكاش)، بيعمل جرد ويطبّقه،
// وبعدها بياخد اللوحة تاني — لازم الأرقام تبقى الجديدة على طول.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

prepareTestEnv('test-stocktake-dashboard', 8798);
const cfg = { ...loadConfig(), port: 8798, host: '127.0.0.1' };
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
const call = async (method, path, payload) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};

let fails = 0;
const ok = (n, c, x = '') => {
  if (!c) fails++;
  console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
};

// ---- صنف + تشغيلة بـ100 شريط بتكلفة 10 ----
const prod = (await call('POST', '/api/products', {
  name: 'صنف جرد ' + Date.now(), price_box: 200, price_strip: 20, strips_per_box: 10,
  cost_strip: 10, category: 'أدوية', form: 'أقراص', active: 1,
})).body;
const pid = prod?.id || prod?.product?.id;
ok('الصنف اتضاف', !!pid, JSON.stringify(prod).slice(0, 140));
const batch = (await call('POST', '/api/batches', {
  product_id: pid, batch_no: 'STK-' + Date.now(), expiry_date: '2028-01-01',
  qty_strips: 100, cost_strip: 10, branch_id: 1,
})).body;
const bid = batch?.id || batch?.batch?.id;
ok('التشغيلة اتضافت', !!bid, JSON.stringify(batch).slice(0, 140));

const stockOf = (d) => {
  const st = d?.dashboard?.stock || d?.stock || {};
  return { value: Number(st.value ?? NaN), batches: Number(st.batches ?? NaN) };
};

// ---- اللوحة قبل الجرد (بتتحفظ في الكاش) ----
const before = await call('GET', '/api/dashboard');
const b0 = stockOf(before.body);
ok('اللوحة قبل الجرد فيها قيمة المخزون', Number.isFinite(b0.value) && b0.value > 0,
  JSON.stringify(before.body?.dashboard?.stock || before.body).slice(0, 200));
// نقراها تاني عشان نتأكد إن الكاش شغال فعلًا (نفس الرقم)
const again = await call('GET', '/api/dashboard');
const b1 = stockOf(again.body);
ok('قراءة تانية من الكاش بنفس الرقم', b1.value === b0.value, `${b1.value} vs ${b0.value}`);

// ---- جرد: نعدّ 50 شريط بدل 100 ----
const started = await call('POST', '/api/stocktake/start');
const stId = started.body?.id;
ok('الجرد اتفتح', started.status === 200 && !!stId, JSON.stringify(started.body).slice(0, 140));
const items = await call('GET', `/api/stocktake/items?id=${stId}`);
const rows = Array.isArray(items.body?.rows) ? items.body.rows : [];
const myRow = rows.find((r) => Number(r.batch_id) === Number(bid));
ok('سطر التشغيلة موجود في الجرد', !!myRow, `rows=${rows.length}`);
const applied = await call('POST', '/api/stocktake/apply', {
  id: stId,
  items: [{ id: myRow?.id, counted_qty: 50 }],
});
ok('الجرد اتطبّق', applied.status === 200 && applied.body?.ok === true,
  `${applied.status} ${JSON.stringify(applied.body).slice(0, 140)}`);

// ---- اللوحة بعد الجرد: لازم تتحدّث فورًا ----
const after = await call('GET', '/api/dashboard');
const a0 = stockOf(after.body);
ok('اللوحة بعد الجرد اتحدّثت (نزلت 50 شريط = 500)',
  Number.isFinite(a0.value) && Math.round(a0.value) === Math.round(b0.value - 50 * 10),
  `قبل=${b0.value} بعد=${a0.value} المتوقع=${b0.value - 500}`);

// ---- المخزون نفسه على السيرفر ----
const inv = await call('GET', '/api/batches');
const invRows = Array.isArray(inv.body?.rows) ? inv.body.rows : [];
const invRow = invRows.find((r) => Number(r.id) === Number(bid));
ok('المخزون على السيرفر 50 شريط',
  !!invRow && Number(invRow.qty_strips) === 50,
  JSON.stringify(invRow || {}).slice(0, 200));

console.log(fails === 0 ? '\nكل الاختبارات عدّت' : `\n${fails} اختبار فشل`);
await new Promise((r) => server.close(r));
try { discovery?.close?.(); } catch {}
process.exit(fails === 0 ? 0 : 1);
