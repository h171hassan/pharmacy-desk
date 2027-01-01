// (v1.3.7) بلاغ الاختبار الكامل — البنود اللي بتتقفل من ناحية السيرفر:
//   P1-3/P2-8: بوابة الحد الأدنى بترفض الهيدر الغايب/الفسد (426)، والمسارات
//              المحلية (سحب/تشخيص/نسخ) مقفولة برضه، و health/update/license
//              مفتوحة.
//   P2-7: الاسترجاع بيرجّع الحالة بالكامل — أي صف اتعمل بعد النسخة بيتشال.
//   P3-10: تعديل مصروف (PUT) بيقرب المبلغ لقرشتين زي الإنشاء.
//   P3-12: مجاميع الفلوس في الـAPI بتطلع بقرشين (مفيش 10.800000000000001).
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { readFileSync, rmSync } from 'node:fs';

rmSync('/tmp/pd-test-v137', { recursive: true, force: true });
prepareTestEnv('test-v137', 8801);
const cfg = { ...loadConfig(), port: 8801, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };

const PUBSPEC = readFileSync(new URL('../app/pubspec.yaml', import.meta.url), 'utf8');
const BUILD = Number((PUBSPEC.match(/^version:\s*\S+\+(\d+)/m) || [])[1]);
const { MIN_APP_CODE } = await import('../src/server.mjs');

// ملاحظة: prepareTestEnv بيحقن x-app-code تلقائيًا في كل fetch. الاختبارات
// اللي عايزة عميل قديم بتبعت الهيدر بنفسها (أو بتمسحه).
const raw = async (path, headers = {}, method = 'GET') => {
  const r = await fetch(base + path, { method, headers });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};
const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookie };
};
const call = async (cookie, method, path, payload, headers = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};

ok(`كود البناء = ${BUILD} و MIN_APP_CODE = ${MIN_APP_CODE}`, BUILD === MIN_APP_CODE, `${BUILD}/${MIN_APP_CODE}`);

const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل (بالهيدر التلقائي)', owner.status === 200 && !!owner.cookie, `${owner.status}`);

// ---------- P1-3 / P2-8: البوابة ----------
// الهيدر التلقائي بيتحط في الاختبارات — عشان نختبر «غايب» بنبعته فاضي.
const noHeader = await raw('/api/products?limit=1', { 'x-app-code': '' });
ok('طلب من غير هيدر x-app-code = عميل قديم (426)', noHeader.status === 426, `${noHeader.status} ${JSON.stringify(noHeader.body).slice(0, 120)}`);
const badHeader = await raw('/api/products?limit=1', { 'x-app-code': 'abc' });
ok('هيدر فاسد (abc) = عميل قديم (426)', badHeader.status === 426, `${badHeader.status}`);
const zeroHeader = await raw('/api/products?limit=1', { 'x-app-code': '0' });
ok('هيدر صفر = عميل قديم (426)', zeroHeader.status === 426, `${zeroHeader.status}`);
const goodHeader = await raw('/api/products?limit=1', { 'x-app-code': String(BUILD), cookie: owner.cookie });
ok('هيدر بكود البناء الحالي = بيعدي', goodHeader.status === 200, `${goodHeader.status}`);

for (const path of ['/api/local/pull/invoices?since=2000-01-01', '/api/local/diagnostics', '/api/local/backups']) {
  const r = await raw(path, { cookie: owner.cookie, 'x-app-code': '' });
  ok(`مسار محلي مقفول على العميل القديم: ${path}`, r.status === 426, `${r.status}`);
}
for (const path of ['/api/local/update', '/api/local/license']) {
  const r = await raw(path, {});
  ok(`مفتوح للعميل القديم: ${path}`, r.status !== 426, `${r.status}`);
}
const health = await raw('/health', {});
ok('/health مفتوح دايمًا', health.status === 200, `${health.status}`);

// ---------- P2-7: الاسترجاع بيرجّع الحالة بالكامل ----------
const stamp = Date.now();
const prod = await call(owner.cookie, 'POST', '/api/products', {
  name: `صنف v137 ${stamp}`, barcode: `V137${stamp}`, price_box: 100, price_strip: 10,
  strips_per_box: 10, units_per_strip: 10, active: 1,
});
const prodId = prod.body?.id || prod.body?.row?.id;
const batch1 = await call(owner.cookie, 'POST', '/api/batches', {
  product_id: prodId, batch_no: `B1-${stamp}`, expiry_date: '2028-12-31', qty_strips: 10, cost_strip: 5,
});
ok('تشغيلة قبل النسخة', batch1.status === 200 && batch1.body?.ok !== false, `${batch1.status}`);
const backup = await call(owner.cookie, 'POST', '/api/backups', {});
const bkId = backup.body?.id;
ok('نسخة احتياطية', backup.status === 200 && !!bkId, `${backup.status}`);
// بعد النسخة: صنف جديد + تشغيلة جديدة + مصروف
const prod2 = await call(owner.cookie, 'POST', '/api/products', {
  name: `صنف بعد النسخة ${stamp}`, barcode: `V137B${stamp}`, price_box: 50, price_strip: 5,
  strips_per_box: 10, units_per_strip: 10, active: 1,
});
const prod2Id = prod2.body?.id || prod2.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', {
  product_id: prodId, batch_no: `B2-${stamp}`, expiry_date: '2029-12-31', qty_strips: 7, cost_strip: 5,
});
await call(owner.cookie, 'POST', '/api/expenses', {
  category: 'تشغيل', amount: 12.5, method: 'cash', note: `بعد النسخة ${stamp}`, client_uuid: `exp137-${stamp}`,
});
const beforeRestore = await call(owner.cookie, 'GET', '/api/products?all=1');
ok('الأصناف بعد النسخة موجودة قبل الاسترجاع', (beforeRestore.body?.rows || []).length >= 2, String((beforeRestore.body?.rows || []).length));

const restore = await call(owner.cookie, 'POST', `/api/backups/${bkId}/restore`, { confirm: 'RESTORE' });
ok('الاسترجاع بيتم', restore.status === 200 && restore.body?.ok !== false, `${restore.status} ${JSON.stringify(restore.body).slice(0, 140)}`);

const afterProducts = await call(owner.cookie, 'GET', '/api/products?all=1');
const names = (afterProducts.body?.rows || []).map((r) => String(r.name || ''));
ok('الصنف اللي اتعمل بعد النسخة اتشال', !names.some((n) => n.includes('بعد النسخة')), names.join(' | ').slice(0, 160));
ok('الصنف اللي كان في النسخة موجود', names.some((n) => n.includes('v137')), names.join(' | ').slice(0, 160));
const afterBatches = await call(owner.cookie, 'GET', '/api/batches');
const batchNos = (afterBatches.body?.rows || []).map((r) => String(r.batch_no || ''));
ok('التشغيلة اللي بعد النسخة اتشالت', !batchNos.includes(`B2-${stamp}`), batchNos.join(',').slice(0, 160));
ok('التشغيلة اللي في النسخة موجودة', batchNos.includes(`B1-${stamp}`), batchNos.join(',').slice(0, 160));
const afterExpenses = await call(owner.cookie, 'GET', '/api/expenses');
ok('مصروف بعد النسخة اتشال',
  !(afterExpenses.body?.rows || []).some((r) => String(r.note || '') === `بعد النسخة ${stamp}`),
  String((afterExpenses.body?.rows || []).length));

// ---------- P3-10: PUT بيقرب ----------
const exp = await call(owner.cookie, 'POST', '/api/expenses', {
  category: 'تشغيل', amount: 3.0, method: 'cash', note: `تعديل ${stamp}`, client_uuid: `exp137e-${stamp}`,
});
const expId = exp.body?.id;
const put = await call(owner.cookie, 'PUT', `/api/expenses/${expId}`, { amount: 2.005 });
ok('تعديل المصروف بيتم', put.status === 200 && put.body?.ok !== false, `${put.status} ${JSON.stringify(put.body).slice(0, 140)}`);
const expRows = await call(owner.cookie, 'GET', '/api/expenses');
const edited = (expRows.body?.rows || []).find((r) => Number(r.id) === Number(expId));
ok('المبلغ بعد التعديل مقرّب (2.01)', edited && Number(edited.amount) === 2.01, String(edited?.amount));

// ---------- P3-12: مجاميع الفلوس بقرشين ----------
const twoDp = (v) => Math.abs(Number(v) * 100 - Math.round(Number(v) * 100)) < 1e-9;
const dash = await call(owner.cookie, 'GET', '/api/dashboard');
const today = dash.body?.today || dash.body || {};
const moneyFields = ['total', 'cash', 'card', 'wallet', 'credit', 'insurance'];
for (const f of moneyFields) {
  if (today[f] === undefined || today[f] === null) continue;
  ok(`مجموع ${f} بقرشين`, twoDp(today[f]), String(today[f]));
}
const rep = await call(owner.cookie, 'GET', '/api/reports?from=2026-01-01&to=2027-12-31');
const revenue = rep.body?.revenue ?? rep.body?.summary?.revenue;
if (revenue !== undefined && revenue !== null) ok('إجمالي التقارير بقرشين', twoDp(revenue), String(revenue));

console.log(`\n${fail ? fail + ' فشل' : 'كله نجح'}`);
server.close();
process.exit(fail ? 1 : 0);
