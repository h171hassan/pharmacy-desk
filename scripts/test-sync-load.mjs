// Concurrency: three devices selling at the same time against one server.
// Proves invoice codes stay unique, stock stays exact and the ledger balances.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { D1 } from '../src/d1.mjs';

prepareTestEnv('test-sync-load', 8794);
const cfg = { ...loadConfig(), port: 8794, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });

const prod = await (await post('/api/products', { name: 'صنف تحميل ' + Date.now(), price_box: 100, price_strip: 10, strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1 })).json();
const pid = prod.id;
const batchRes = await post('/api/batches', { product_id: pid, expiry_date: '2029-01-31', qty_strips: 100, cost_strip: 6, branch_id: 1, batch_no: 'LOAD-1' });
console.log('product', JSON.stringify(prod), 'batch', batchRes.status, (await batchRes.text()).slice(0, 160));

const devices = ['desk-1', 'desk-2', 'tab-3'];
const jobs = [];
for (let i = 0; i < 30; i++) {
  const d = devices[i % 3];
  jobs.push(post('/api/checkout', {
    client_uuid: `${d}-${Date.now()}-${i}`,
    branch_id: 1, customer_id: null, discount: 0, offline_cashier_email: email,
    paid_cash: 10, paid_card: 0, paid_wallet: 0, paid_credit: 0, paid_insurance: 0,
    insurance_company_id: null, coupon_code: '', loyalty_points: 0,
    items: [{ product_id: pid, name: 'صنف تحميل', unit: 'strip', qty_units: 1, unit_factor: 1, qty_strips: 1, unit_price: 10, price_box: 100, strips_per_box: 10 }],
    local_invoice_no: `${d}-${i}`, local_total: 10,
  }));
}
const results = await Promise.all(jobs);
const bodies = await Promise.all(results.map((r) => r.json()));
const okCount = bodies.filter((b) => b.ok).length;
const codes = bodies.filter((b) => b.ok).map((b) => b.code);
const unique = new Set(codes).size;

const db = new D1(cfg.dbFile);
const stock = await db.prepare('SELECT qty_strips FROM batches WHERE product_id=?').bind(pid).first();
if (!stock) console.log('sample bodies', JSON.stringify(bodies.slice(0, 3)).slice(0, 400));
const sales = await db.prepare('SELECT count(*) AS n, sum(total) AS total FROM sales WHERE id IN (SELECT sale_id FROM sale_items WHERE product_id=?)').bind(pid).first();
const jl = await db.prepare('SELECT sum(debit) AS d, sum(credit) AS c FROM journal_lines').first();

const ok = (n, c, x = '') => console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);
ok('all 30 sales accepted', okCount === 30, String(okCount));
ok('invoice codes unique', unique === 30, `${unique} unique of ${codes.length}`);
ok('stock is exactly 70', Number(stock.qty_strips) === 70, String(stock.qty_strips));
ok('sales total 300', Number(sales.total) === 300 && Number(sales.n) === 30, JSON.stringify(sales));
ok('journal balanced', Math.abs(Number(jl.d) - Number(jl.c)) < 0.001, JSON.stringify(jl));
server.close();
discovery.close();
process.exit(0);
