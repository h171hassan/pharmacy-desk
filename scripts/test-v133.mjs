// (v1.3.3) اختبارات البنود اللي بتتقفل من ناحية السيرفر:
//   بند ٢: الإصدار المدمج 1.3.3 في /health و/api/local/update والتشخيص.
//   بند ٣: المدير بيوصل للتشخيص والنسخ الاحتياطي وإدارة الأجهزة (كان 403 للمالك بس).
//   بند ٤: /api/products/<id> بيرجّع الصنف نفسه (كان بيتجاهل الـid).
//   بند ٧: كوبون غير صالح مايوقفش البيع (كان 400) والرد بيقول إنه اتجاهل.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { readFileSync, rmSync } from 'node:fs';

rmSync('/tmp/pd-test-v133', { recursive: true, force: true });
prepareTestEnv('test-v133', 8796);
const cfg = { ...loadConfig(), port: 8796, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookie };
};
const call = async (cookie, method, path, payload) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};

// ---------- بند ٢: الإصدار ----------
// الإصدار بيتقرا من VERSION بدل ما يتكتب هنا، عشان كل نسخة جديدة ما تكسرش الاختبار.
const VER = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const health = await call(null, 'GET', '/health');
ok(`الإصدار في /health = ${VER}`, String(health.body?.version || '') === VER, JSON.stringify(health.body).slice(0, 160));
const upd = await call(null, 'GET', '/api/local/update');
ok(`الإصدار في /api/local/update = ${VER}`, String(upd.body?.current || upd.body?.version || '') === VER, JSON.stringify(upd.body).slice(0, 200));

const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200 && !!owner.cookie, `${owner.status}`);
const diagOwner = await call(owner.cookie, 'GET', '/api/local/diagnostics');
ok(`التشخيص بيقول ${VER}`, String(diagOwner.body?.version || diagOwner.body?.info?.version || '') === VER, JSON.stringify(diagOwner.body || {}).slice(0, 160));

// ---------- بند ٣: المدير زي المالك ----------
const stamp = Date.now();
const mgrEmail = `mgr${stamp}@pharmadesk.local`;
const created = await call(owner.cookie, 'POST', '/api/users', {
  name: 'مدير v133', email: mgrEmail, password: 'mgr1234567', role: 'manager', active: 1,
});
ok('إنشاء مدير', created.status === 200, JSON.stringify(created.body).slice(0, 140));
const mgr = await login(mgrEmail, 'mgr1234567');
ok('المدير بيدخل', mgr.status === 200 && !!mgr.cookie, `${mgr.status}`);

for (const [name, path] of [
  ['التشخيص', '/api/local/diagnostics'],
  ['قايمة النسخ الاحتياطي', '/api/local/backups'],
  ['حالة النسخ الاحتياطي', '/api/local/backup-status'],
  ['إدارة الأجهزة', '/api/local/devices'],
]) {
  const r = await call(mgr.cookie, 'GET', path);
  ok(`المدير بيوصل: ${name}`, r.status === 200 && r.body?.ok !== false, `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
}
const mgrBackup = await call(mgr.cookie, 'POST', '/api/local/backups', {});
ok('المدير بيعمل نسخة احتياطية', mgrBackup.status === 200 && mgrBackup.body?.ok !== false, `${mgrBackup.status} ${JSON.stringify(mgrBackup.body).slice(0, 120)}`);

const cshEmail = `csh${stamp}@pharmadesk.local`;
await call(owner.cookie, 'POST', '/api/users', {
  name: 'كاشير v133', email: cshEmail, password: 'csh1234567', role: 'cashier', active: 1,
});
const csh = await login(cshEmail, 'csh1234567');
const cshDevices = await call(csh.cookie, 'GET', '/api/local/devices');
ok('الكاشير لسه ممنوع من إدارة الأجهزة', cshDevices.status === 403, `${cshDevices.status}`);

// ---------- بند ٤: /api/products/<id> ----------
// صنف للاختبار (قاعدة الاختبار بتبدأ فاضية من الأصناف)
const createdProd = await call(owner.cookie, 'POST', '/api/products', {
  name: `صنف v133 ${stamp}`, barcode: `V133${stamp}`, price_box: 100, price_strip: 10,
  strips_per_box: 10, units_per_strip: 10, active: 1,
});
ok('إنشاء صنف للاختبار', createdProd.status === 200 && createdProd.body?.ok !== false, `${createdProd.status} ${JSON.stringify(createdProd.body).slice(0, 140)}`);
const newId = createdProd.body?.id || createdProd.body?.row?.id;
const prods = await call(owner.cookie, 'GET', '/api/products?limit=1&all=1');
const first = (prods.body?.rows || []).find((r) => Number(r.id) === Number(newId)) || (prods.body?.rows || [])[0];
if (first) {
  const one = await call(owner.cookie, 'GET', `/api/products/${first.id}`);
  const rows = one.body?.rows || [];
  ok('طلب صنف واحد بيرجّع صف واحد بس', rows.length === 1, `${rows.length}`);
  ok('الصف هو نفس الصنف المطلوب', Number(rows[0]?.id) === Number(first.id), `${rows[0]?.id} != ${first.id}`);
  ok('الرد فيه الباركود', rows[0] && 'barcode' in rows[0], JSON.stringify(rows[0] || {}).slice(0, 120));
} else {
  ok('فيه صنف للاختبار', false, 'مفيش أصناف في قاعدة الاختبار');
}

// ---------- بند ٧: كوبون غير صالح مايوقفش البيع ----------
// تشغيلة عشان الصنف يبقى له مخزون
const batch = await call(owner.cookie, 'POST', '/api/batches', {
  product_id: first?.id, batch_no: `B${stamp}`, expiry_date: '2028-12-31', qty_strips: 50, cost_strip: 5,
});
ok('إضافة تشغيلة للاختبار', batch.status === 200 && batch.body?.ok !== false, `${batch.status} ${JSON.stringify(batch.body).slice(0, 140)}`);
const badSale = await call(owner.cookie, 'POST', '/api/checkout', {
  items: [{ product_id: first?.id, qty_strips: 1, unit_price: 10 }],
  payment_method: 'cash', paid_cash: 20, coupon_code: 'NO-SUCH-COUPON',
  client_uuid: `v133-${stamp}`,
});
ok('بيع بكوبون غير صالح بيتم (مش 400)', badSale.status === 200 && badSale.body?.ok === true, `${badSale.status} ${JSON.stringify(badSale.body).slice(0, 160)}`);
ok('الرد بيقول إن الكوبون اتجاهل', !!String(badSale.body?.coupon_ignored || '').trim(), JSON.stringify(badSale.body).slice(0, 160));

console.log(`\n${fail ? fail + ' فشل' : 'كله نجح'}`);
server.close();
process.exit(fail ? 1 : 0);
