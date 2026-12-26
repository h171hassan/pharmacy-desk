// A device that loses the connection resends its outbox. The same sale must
// never be recorded twice, and a second device must not reuse another's uuid.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { D1 } from '../src/d1.mjs';

prepareTestEnv('test-idempotency', 8790);
const cfg = { ...loadConfig(), port: 8790, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });

const prod = await (await post('/api/products', { name: 'صنف تكرار ' + Date.now(), price_box: 100, price_strip: 10, strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1 })).json();
await post('/api/batches', { product_id: prod.id, expiry_date: '2029-05-31', qty_strips: 50, cost_strip: 6, branch_id: 1 });

const body = {
  client_uuid: 'idem-' + Date.now(), branch_id: 1, customer_id: null, discount: 0,
  offline_cashier_email: email, paid_cash: 20, paid_card: 0, paid_wallet: 0, paid_credit: 0, paid_insurance: 0,
  insurance_company_id: null, coupon_code: '', loyalty_points: 0,
  items: [{ product_id: prod.id, name: 'صنف', unit: 'strip', qty_units: 2, unit_factor: 1, qty_strips: 2, unit_price: 10, price_box: 100, strips_per_box: 10 }],
  local_invoice_no: 'D1-1', local_total: 20,
};
const first = await (await post('/api/checkout', body)).json();
const second = await (await post('/api/checkout', body)).json();
const db = new D1(cfg.dbFile);
const countSales = async () => Number((await db.prepare('SELECT count(*) AS n FROM sales WHERE id IN (SELECT sale_id FROM sale_items WHERE product_id=?)').bind(prod.id).first()).n);
const stockNow = async () => Number((await db.prepare('SELECT qty_strips FROM batches WHERE product_id=?').bind(prod.id).first()).qty_strips);

const ok = (n, c, x = '') => console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
ok('first send records the sale', first.ok === true && !first.duplicate, JSON.stringify(first).slice(0, 100));
ok('resend is recognised as duplicate', second.ok === true && second.duplicate === true, JSON.stringify(second).slice(0, 100));
ok('resend returns the same invoice code', second.code === first.code, `${second.code} vs ${first.code}`);
ok('only one sale row after the resend', (await countSales()) === 1, String(await countSales()));
ok('stock charged once after the resend (48 left)', (await stockNow()) === 48, String(await stockNow()));

const third = await (await post('/api/checkout', { ...body, client_uuid: body.client_uuid + '-b' })).json();
ok('a different uuid still sells', third.ok === true && !third.duplicate, JSON.stringify(third).slice(0, 100));
ok('two sales and 46 left at the end', (await countSales()) === 2 && (await stockNow()) === 46, `${await countSales()} sales, ${await stockNow()} strips`);
server.close();
discovery.close();
process.exit(0);
