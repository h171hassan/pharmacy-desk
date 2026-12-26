// Sweep the endpoints the Flutter app actually calls, so a D1-shim
// incompatibility shows up here instead of in the pharmacy.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

prepareTestEnv('smoke-endpoints', 8793);
const cfg = { ...loadConfig(), port: 8793, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');

const paths = [
  '/api/bootstrap', '/api/context', '/api/me', '/api/settings', '/api/branches', '/api/branches-stock',
  '/api/products', '/api/batches', '/api/customers', '/api/suppliers', '/api/offers', '/api/coupons',
  '/api/insurance_companies', '/api/warehouses', '/api/users', '/api/dashboard', '/api/shortages',
  '/api/sales', '/api/shifts', '/api/expenses', '/api/hr', '/api/payroll', '/api/salary-items',
  '/api/accounting', '/api/accounting/trial', '/api/accounting/pnl', '/api/accounting/balance-sheet',
  '/api/accounting/cashbook', '/api/accounting/ledger?code=1010', '/api/accounting/check', '/api/accounting/aging',
  '/api/reports', '/api/audit', '/api/notifications', '/api/attendance', '/api/absences',
  '/api/claims', '/api/controlled', '/api/chronic_meds', '/api/purchase-orders', '/api/transfers',
  '/api/stocktakes', '/api/backups', '/api/branch-prices', '/api/alternatives', '/api/credit-overrides',
];
let bad = 0;
for (const p of paths) {
  const res = await fetch(base + p, { headers: { cookie } });
  const text = await res.text();
  const flag = res.status >= 500 ? 'CRASH' : res.status >= 400 ? 'warn ' : 'ok   ';
  if (res.status >= 500) bad++;
  console.log(`${flag} ${res.status} ${p} :: ${text.slice(0, 110).replace(/\s+/g, ' ')}`);
}
console.log(bad ? `\n${bad} endpoints crashed` : '\nno crashes');
server.close();
discovery.close();
process.exit(bad ? 1 : 0);
