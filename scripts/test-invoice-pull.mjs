// Invoice/return pull across devices: a sale made on device A must show up on
// device B with its lines, and a return must reach the server from B.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

// كل تشغيل بيبدأ من قاعدة نضيفة: الفواتير اللي فاتت بتغيّر العدّ.
rmSync('/tmp/pd-test-invoice-pull', { recursive: true, force: true });
prepareTestEnv('test-invoice-pull', 8793);
const cfg = { ...loadConfig(), port: 8793, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) process.exitCode = 1; };

const login = await fetch(`${base}/api/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@pharmadesk.local', password: 'admin123' }),
});
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
const get = async (p) => (await fetch(base + p, { headers: { cookie } })).json();
const pull = (since) => get(`/api/local/pull/invoices${since ? `?since=${encodeURIComponent(since)}` : ''}`);

const prodRes = await post('/api/products', { name: 'صنف فواتير ' + Date.now(), price_box: 100, price_strip: 10, strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1 });
const product = await prodRes.json();
await post('/api/batches', { product_id: product.id, expiry_date: '2029-01-31', qty_strips: 100, cost_strip: 6, branch_id: 1, batch_no: 'INV-1' });
const stockOf = async (id) => {
  const list = await get('/api/products?all=1');
  const row = (list.rows || []).find((p) => Number(p.id) === Number(id));
  return Number(row && row.stock_strips);
};
const stockBefore = await stockOf(product.id);

// --- device A sells -------------------------------------------------------
const saleBody = {
  client_uuid: `dev-a-${Date.now()}`,
  branch_id: null,
  customer_id: null,
  discount: 0,
  offline_cashier_email: 'owner@pharmadesk.local',
  paid_cash: 0, paid_card: 0, paid_wallet: 0, paid_credit: 0, paid_insurance: 0,
  items: [{
    local_product_id: product.id, product_id: product.id, name: product.name,
    unit: 'strip', qty_units: 2, unit_factor: 1, qty_strips: 2,
    unit_price: 10, price_box: 100, strips_per_box: 10,
  }],
};
saleBody.paid_cash = 20;
const saleRes = await post('/api/checkout', saleBody);
const sale = await saleRes.json();
console.log('   checkout ->', saleRes.status, JSON.stringify(sale).slice(0, 160));
ok('checkout created a sale', saleRes.status < 300 && (sale.id || sale.sale_id), JSON.stringify(sale));

const saleId = Number(sale.id || sale.sale_id || 0);

// --- device B pulls -------------------------------------------------------
const first = await pull('');
ok('pull returns the invoice', first.sales?.length === 1, JSON.stringify(first).slice(0, 200));
const pulled = first.sales?.[0] || {};
ok('invoice has its lines', (pulled.items || []).length === 1, JSON.stringify(pulled.items));
ok('invoice has the official code', !!pulled.code, String(pulled.code));
ok('invoice carries a product name', !!(pulled.items || [])[0]?.product_name, JSON.stringify((pulled.items || [])[0]));
ok('pull returns a cursor', !!first.next_since, String(first.next_since));

// The deduction happens on the server; devices read the new balance from the
// product/batch pull, never from the invoice itself.
const stockAfterSale = await stockOf(product.id);
ok('server stock dropped by the sold qty', stockAfterSale === stockBefore - 2, `${stockBefore} -> ${stockAfterSale}`);

const quiet = await pull(first.next_since);
ok('second pull has nothing new', (quiet.sales || []).length === 0 && (quiet.returns || []).length === 0, JSON.stringify(quiet).slice(0, 160));

// --- device B returns one strip ------------------------------------------
const itemId = Number((pulled.items || [])[0]?.id || 0);
const retRes = await post('/api/return', { sale_id: saleId, items: [{ sale_item_id: itemId, qty_strips: 1 }], reason: 'مرتجع اختبار' });
const ret = await retRes.json();
console.log('   return ->', retRes.status, JSON.stringify(ret).slice(0, 160));
ok('return accepted', retRes.status < 300, JSON.stringify(ret));

const afterReturn = await pull(quiet.next_since);
ok('pull carries the return', (afterReturn.returns || []).length === 1, JSON.stringify(afterReturn.returns).slice(0, 300));
const retRow = (afterReturn.returns || [])[0] || {};
ok('return has its line with a product', (retRow.items || []).length === 1 && !!(retRow.items || [])[0]?.product_id, JSON.stringify(retRow.items));
ok('return points at the invoice code', !!retRow.sale_code, String(retRow.sale_code));

// --- cancel on another device shows up -----------------------------------
const cancel = await post(`/api/sales/${saleId}/cancel`, { reason: 'إلغاء اختبار' });
console.log('   cancel ->', cancel.status);
const afterCancel = await pull(afterReturn.next_since);
const cancelled = (afterCancel.sales || []).find((s) => Number(s.id) === saleId);
ok('status change travels to other devices', !!cancelled && cancelled.status === 'cancelled', JSON.stringify(cancelled && cancelled.status));

// 2 sold, 1 returned, then the cancel restores the unsold 1: net zero.
const stockEnd = await stockOf(product.id);
ok('cancel restores only what was still out', stockEnd === stockBefore, `${stockBefore} -> ${stockEnd}`);

// --- bad cursor falls back to a full pull --------------------------------
const bad = await pull('nonsense');
ok('bad cursor falls back to full pull', (bad.sales || []).length >= 1, JSON.stringify(bad).slice(0, 120));

server.close();
discovery.close();
console.log(process.exitCode ? '\nFAILED' : '\nall good');
setTimeout(() => process.exit(process.exitCode || 0), 100);
