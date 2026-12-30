// (بند ٣ v1.3.0) لوحة التحكم كانت بتتكاش بمفتاح فيه العنوان (origin)، وبيع من
// عنوان بيمسح مفتاحه بس — فقراءة اللوحة من عنوان تاني (10.0.2.2 مقابل
// 192.168.x.x) كانت بترجّع أرقام قديمة. المفتاح بقى بالمسار بس + صلاحية قصيرة.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

rmSync('/tmp/pd-test-dashboard-cache', { recursive: true, force: true });
prepareTestEnv('test-dashboard-cache', 8806);
const cfg = { ...loadConfig(), port: 8806, host: '127.0.0.1' };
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
// قراءة اللوحة من عنوان معيّن — الهيدر `host` هو اللي بيعمل origin مختلف.
const dashFrom = async (host) => {
  const r = await fetch(`${base}/api/dashboard`, { headers: { cookie, host } });
  return (await r.json()).dashboard;
};

let fails = 0;
const ok = (n, c, x = '') => {
  if (!c) fails++;
  console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
};

const prod = await (await post('/api/products', {
  name: 'صنف لوحة ' + Date.now(), price_box: 60, price_strip: 12, strips_per_box: 5,
  category: 'أدوية', form: 'أقراص', active: 1,
})).json();
await post('/api/batches', {
  product_id: prod.id, batch_no: 'D-' + Date.now(), expiry_date: '2028-01-01',
  qty_strips: 40, cost_strip: 6, branch_id: 1,
});

const sell = () => post('/api/checkout', {
  branch_id: 1, items: [{ product_id: prod.id, qty_units: 1, unit: 'strip', price: 12 }], paid_cash: 50,
});

await sell();
const a = await dashFrom('192.168.1.5:8787');
ok('قراءة أولى من العنوان الأول', Number(a?.today?.n) === 1, `n=${a?.today?.n}`);

await sell();
const b = await dashFrom('10.0.2.2:8787');
ok('قراءة من عنوان تاني بعد بيع جديد = رقمين', Number(b?.today?.n) === 2, `n=${b?.today?.n}`);
ok('إجمالي اليوم اتحدّث على العنوان التاني', Number(b?.today?.total) === 24, `total=${b?.today?.total}`);

const c = await dashFrom('192.168.1.5:8787');
ok('العنوان الأول برضه شايف الجديد', Number(c?.today?.n) === 2, `n=${c?.today?.n}`);

console.log(fails === 0 ? 'ALL PASS' : `FAILURES: ${fails}`);
process.exit(fails === 0 ? 0 : 1);
