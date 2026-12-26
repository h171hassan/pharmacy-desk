// Write path: create a product, then confirm the differential-sync trigger fired.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { D1 } from '../src/d1.mjs';

prepareTestEnv('smoke-write', 8797);
const cfg = { ...loadConfig(), port: 8797, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';

const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');

const created = await fetch(`${base}/api/products`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ name: 'صنف اختبار محلي', price_box: 120, price_strip: 12, strips_per_box: 10, min_stock: 5, category: 'أدوية', form: 'أقراص', active: 1 }),
});
console.log('create product', created.status, (await created.text()).slice(0, 300));

const since = '2000-01-01T00:00:00.000Z';
const pull = await fetch(`${base}/api/products?since=${encodeURIComponent(since)}`, { headers: { cookie } });
const body = await pull.text();
console.log('differential pull', pull.status, body.slice(0, 260));

const db = new D1(cfg.dbFile);
const rows = await db.prepare('SELECT tbl, row_id, deleted, at FROM sync_changes ORDER BY at DESC LIMIT 5').all();
console.log('sync_changes tail', JSON.stringify(rows.results));
server.close();
discovery.close();
process.exit(0);
