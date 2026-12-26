// Money path: sell two strips and check stock, invoice and accounting postings.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { D1 } from '../src/d1.mjs';

prepareTestEnv('smoke-checkout', 8796);
const cfg = { ...loadConfig(), port: 8796, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
const get = (p) => fetch(base + p, { headers: { cookie } });

const p = await (await post('/api/products', { name: 'باراسيتامول ٥٠٠', price_box: 120, price_strip: 12, strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1 })).json();
const pid = p.id;
const b = await post('/api/batches', { product_id: pid, expiry_date: '2028-06-30', qty_strips: 10, cost_strip: 8, branch_id: 1, batch_no: 'B-1' });
console.log('batch', b.status, (await b.text()).slice(0, 160));

const checkout = await post('/api/checkout', {
  client_uuid: 'smoke-' + Date.now(),
  branch_id: 1,
  customer_id: null,
  discount: 0,
  offline_cashier_email: email,
  paid_cash: 24, paid_card: 0, paid_wallet: 0, paid_credit: 0, paid_insurance: 0,
  insurance_company_id: null,
  coupon_code: '',
  loyalty_points: 0,
  items: [{ product_id: pid, name: 'باراسيتامول ٥٠٠', unit: 'strip', qty_units: 2, unit_factor: 1, qty_strips: 2, unit_price: 12, price_box: 120, strips_per_box: 10 }],
  local_invoice_no: 'LOCAL-1', local_total: 24,
});
const ctext = await checkout.text();
console.log('checkout', checkout.status, ctext.slice(0, 260));

const db = new D1(cfg.dbFile);
console.log('batch stock', JSON.stringify(await db.prepare('SELECT id, qty_strips FROM batches WHERE product_id=?').bind(pid).all()));
console.log('sale', JSON.stringify(await db.prepare('SELECT id, code, total, paid_cash FROM sales ORDER BY id DESC LIMIT 1').all()));
console.log('journal', JSON.stringify(await db.prepare('SELECT je.code, jl.account_code, jl.debit, jl.credit FROM journal_entries je JOIN journal_lines jl ON jl.entry_id=je.id ORDER BY je.id DESC LIMIT 6').all()));
server.close();
discovery.close();
process.exit(0);
