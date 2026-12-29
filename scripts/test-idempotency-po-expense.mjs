// v1.2.7 بند ٤: نفس حماية التكرار للبيع لازم تبقى موجودة في أمر الشراء
// والمصروف. الجهاز اللي الشبكة قطعت عنده بيعيد إرسال نفس الطلب — لازم يرجع
// نفس الصف (duplicate) مش نسخة تانية، وحتى بعد إعادة تشغيل السيرفر.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { D1 } from '../src/d1.mjs';

prepareTestEnv('test-idempotency-po-expense', 8794);
const cfg = { ...loadConfig(), port: 8794, host: '127.0.0.1' };
let { server, discovery } = await start(cfg);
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
let cookie = await login();
const post = (p, b) =>
  fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(b),
  });

const ok = (n, c, x = '') => console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);

// ---- أمر شراء ----
const prod = await (await post('/api/products', {
  name: 'صنف تكرار أمر ' + Date.now(), price_box: 100, price_strip: 10,
  strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1,
})).json();
const sup = await (await post('/api/suppliers', { name: 'مورد تكرار ' + Date.now() })).json();

const poBody = {
  client_uuid: 'po-idem-' + Date.now(),
  supplier_id: sup.id,
  items: [{ product_id: prod.id, qty_boxes: 4, bonus_boxes: 0, cost_box: 80 }],
};
const po1 = await (await post('/api/purchase-orders', poBody)).json();
const po2 = await (await post('/api/purchase-orders', poBody)).json();
ok('أمر الشراء الأول اتسجل', po1.ok === true && !po1.duplicate, JSON.stringify(po1).slice(0, 120));
ok('إعادة الإرسال duplicate', po2.ok === true && po2.duplicate === true, JSON.stringify(po2).slice(0, 120));
ok('نفس رقم الأمر', po2.code === po1.code && po2.id === po1.id, `${po2.code}/${po2.id} vs ${po1.code}/${po1.id}`);

// ---- مصروف ----
const expBody = { client_uuid: 'exp-idem-' + Date.now(), category: 'كهرباء', amount: 7, method: 'cash', note: 'اختبار تكرار' };
const ex1 = await (await post('/api/expenses', expBody)).json();
const ex2 = await (await post('/api/expenses', expBody)).json();
ok('المصروف الأول اتسجل', ex1.ok === true && !ex1.duplicate, JSON.stringify(ex1).slice(0, 120));
ok('إعادة إرسال المصروف duplicate', ex2.ok === true && ex2.duplicate === true, JSON.stringify(ex2).slice(0, 120));
ok('نفس رقم المصروف', ex2.id === ex1.id, `${ex2.id} vs ${ex1.id}`);

// ---- إعادة تشغيل السيرفر ثم إعادة نفس الطلبين ----
await new Promise((r) => server.close(r));
try { discovery?.close?.(); } catch (_) {}
await new Promise((r) => setTimeout(r, 150));
({ server, discovery } = await start(cfg));
cookie = await login();
const po3 = await (await post('/api/purchase-orders', poBody)).json();
const ex3 = await (await post('/api/expenses', expBody)).json();
ok('بعد إعادة تشغيل السيرفر: أمر الشراء duplicate', po3.duplicate === true && po3.id === po1.id, JSON.stringify(po3).slice(0, 120));
ok('بعد إعادة تشغيل السيرفر: المصروف duplicate', ex3.duplicate === true && ex3.id === ex1.id, JSON.stringify(ex3).slice(0, 120));

const db = new D1(cfg.dbFile);
const poRows = Number((await db.prepare('SELECT count(*) n FROM purchase_orders WHERE client_uuid=?').bind(poBody.client_uuid).first()).n);
const exRows = Number((await db.prepare('SELECT count(*) n FROM expenses WHERE client_uuid=?').bind(expBody.client_uuid).first()).n);
ok('صف أمر شراء واحد بس في القاعدة', poRows === 1, String(poRows));
ok('صف مصروف واحد بس في القاعدة', exRows === 1, String(exRows));

await new Promise((r) => server.close(r));
try { discovery?.close?.(); } catch (_) {}
process.exit(0);
