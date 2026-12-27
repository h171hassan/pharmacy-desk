// The differential pull the app uses, exercised end to end:
// full pull, then only changed rows, then deletions.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

prepareTestEnv('test-sync-cycle', 8789);
const cfg = { ...loadConfig(), port: 8789, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
const put = (p, b) => fetch(base + p, { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
const del = (p) => fetch(base + p, { method: 'DELETE', headers: { cookie } });
const pull = async (p, since) => (await (await fetch(`${base}${p}${since ? `?since=${encodeURIComponent(since)}` : ''}`, { headers: { cookie } })).json());

const ok = (n, c, x = '') => console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);

const full = await pull('/api/products');
ok('full pull returns server_time', !!full.server_time, JSON.stringify(full).slice(0, 80));
const t0 = full.server_time;

const created = await (await post('/api/products', { name: 'سحب تفاضلي ' + Date.now(), price_box: 50, price_strip: 5, strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1 })).json();
const afterCreate = await pull('/api/products', t0);
ok('since returns the new product only', afterCreate.rows.length === 1 && afterCreate.rows[0].id === created.id, JSON.stringify(afterCreate.rows.map((r) => r.id)));
const t1 = afterCreate.server_time;

// التعديل بيلزمه رقم إصدار الصنف (row_version) — قفل التعديل المتزامن.
// من غيره الـAPI بيرفض 400، فالاختبار القديم كان بيفشل لسبب مش بتاع المزامنة.
const rv = afterCreate.rows[0].row_version ?? 1;
const upRes = await put(`/api/products/${created.id}`, { name: 'اسم متغيّر', price_box: 60, price_strip: 6, strips_per_box: 10, category: 'أدوية', form: 'أقراص', active: 1, row_version: rv });
const updated = await upRes.json();
console.log('   update ->', upRes.status, JSON.stringify(updated).slice(0, 140));
const afterUpdate = await pull('/api/products', t1);
ok('since returns the edited row', afterUpdate.rows.length === 1 && afterUpdate.rows[0].name === 'اسم متغيّر', JSON.stringify(afterUpdate.rows.map((r) => r.name)));
const t2 = afterUpdate.server_time;

const nothing = await pull('/api/products', t2);
ok('nothing new means an empty pull', nothing.rows.length === 0, String(nothing.rows.length));

const removed = await del(`/api/products/${created.id}`);
const afterDelete = await pull('/api/products', t2);
ok('delete comes back as deleted_ids', Array.isArray(afterDelete.deleted_ids) && afterDelete.deleted_ids.includes(created.id), JSON.stringify(afterDelete.deleted_ids));
ok('delete call succeeded', removed.status === 200, String(removed.status));

server.close();
discovery.close();
process.exit(0);
