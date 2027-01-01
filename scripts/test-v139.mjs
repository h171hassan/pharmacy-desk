// (v1.3.9) مانع التسليم:
//   P1-1: أندرويد بيبعت كود البناء الكامل (1031/2031/4031) — لازم يتقبل،
//         والقديم (1029/2029/4029) والغايب/الفاسد يفضلوا 426.
//   P1-2: لوحة المؤشرات بترجع أرقام حقيقية (مبيعات/ربح/مخزون) مش أصفار،
//         ولو الاستعلام فشل بيرجع degraded + رسالة الخطأ بدل صفر صامت.
//   P3-11: /api/license/status مستثنى من البوابة (العميل القديم يعرف يحدّث).
//   P3-9: SHA256SUMS بأسماء ملفات بس (sha256sum -c ينجح).
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

rmSync('/tmp/pd-test-v139', { recursive: true, force: true });
prepareTestEnv('test-v139', 8803);
const cfg = { ...loadConfig(), port: 8803, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };
const PUBSPEC = readFileSync(new URL('../app/pubspec.yaml', import.meta.url), 'utf8');
const BUILD = Number((PUBSPEC.match(/^version:\s*\S+\+(\d+)/m) || [])[1]);
const { MIN_APP_CODE } = await import('../src/server.mjs');

const raw = async (path, headers = {}) => {
  const r = await fetch(base + path, { headers });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};
const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return { status: r.status, cookie: (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ') };
};
const call = async (cookie, method, path, payload) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: payload ? JSON.stringify(payload) : undefined });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};

ok(`كود البناء ${BUILD} = MIN_APP_CODE ${MIN_APP_CODE}`, BUILD === MIN_APP_CODE, `${BUILD}/${MIN_APP_CODE}`);
const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200, String(owner.status));

// ---------- P1-1 ----------
for (const abi of [1031, 2031, 4031, 8031]) {
  const code = Math.floor(BUILD / 1000) === 0 ? abi - 31 + BUILD : abi;
  const c = 1000 * Math.round(abi / 1000) + BUILD;
  const r = await raw('/api/products?limit=1', { cookie: owner.cookie, 'x-app-code': String(c) });
  ok(`كود ABI ${c} (=${BUILD}) بيتقبل`, r.status === 200, `${r.status}`);
}
for (const old of [1029, 2029, 4029]) {
  const r = await raw('/api/products?limit=1', { cookie: owner.cookie, 'x-app-code': String(old) });
  ok(`كود قديم ${old} مرفوض 426`, r.status === 426, `${r.status}`);
}
for (const bad of ['', 'abc', '0']) {
  const r = await raw('/api/products?limit=1', { cookie: owner.cookie, 'x-app-code': bad });
  ok(`هيدر «${bad || 'فاضي'}» مرفوض 426`, r.status === 426, `${r.status}`);
}

// ---------- P3-11 ----------
const st = await raw('/api/license/status', {});
ok('/api/license/status مستثنى من البوابة', st.status !== 426, `${st.status}`);

// ---------- P1-2 ----------
const p = await call(owner.cookie, 'POST', '/api/products', { name: 'صنف v139', barcode: 'V139X', price_box: 100, price_strip: 10, strips_per_box: 10, units_per_strip: 10, active: 1 });
const pid = p.body?.id || p.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', { product_id: pid, batch_no: 'B139', expiry_date: '2029-12-31', qty_strips: 20, cost_strip: 5 });
const sale = await call(owner.cookie, 'POST', '/api/checkout', { items: [{ product_id: pid, qty_strips: 5, unit_price: 10, unit: 'strip' }], paid_cash: 50, payment_method: 'cash', client_uuid: 'v139-sale' });
ok('فاتورة اتعملت', sale.status === 200 && !!sale.body?.id, `${sale.status}`);
const d = await call(owner.cookie, 'GET', '/api/dashboard');
const dash = d.body?.dashboard || {};
ok('اللوحة مش أصفار', Number(dash.today?.n || 0) >= 1, JSON.stringify(dash.today));
ok('اللوحة فيها إجمالي ٥٠', Math.abs(Number(dash.today?.total || 0) - 50) < 0.011, String(dash.today?.total));
ok('اللوحة فيها ربح ٢٥', Math.abs(Number(dash.profit || 0) - 25) < 0.011, String(dash.profit));
ok('اللوحة فيها مخزون', Number(dash.stock?.batches || 0) >= 1, JSON.stringify(dash.stock));
ok('مفيش degraded (الاستعلام سليم)', !dash.degraded, String(dash.degraded));
const rep = await call(owner.cookie, 'GET', '/api/reports');
ok('اللوحة = التقارير في الإجمالي', Math.abs(Number(rep.body?.summary?.total || 0) - Number(dash.today?.total || 0)) < 0.011,
  `${rep.body?.summary?.total} vs ${dash.today?.total}`);

// ---------- P3-9 ----------
writeFileSync('/tmp/v139-a.apk', 'x');
try {
  const out = execFileSync('node', ['scripts/make-sums.mjs', '/tmp/v139-a.apk'], { encoding: 'utf8' });
  ok('SHA256SUMS بأسماء ملفات بس', !out.includes('/tmp/'), out.trim());
  writeFileSync('/tmp/SUMS-test.txt', out);
  const check = execFileSync('sha256sum', ['-c', '/tmp/SUMS-test.txt'], { encoding: 'utf8', cwd: '/tmp' });
  ok('sha256sum -c ينجح', /OK/.test(check), check.trim());
} catch (e) {
  ok('SHA256SUMS', false, String(e.message).slice(0, 120));
}

console.log(fail === 0 ? '\nكله نجح' : `\nفشل ${fail}`);
server.close();
process.exit(fail === 0 ? 0 : 1);
