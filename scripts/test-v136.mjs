// (v1.3.6) اختبارات بلاغ الاختبار الكامل — كل بند بيتقفل من ناحية السيرفر:
//   P1-1: السيرفر نفسه بيفرض حد أدنى لكود التطبيق (عميل أقدم = 426 برسالة عربية)،
//         ومسارات التحديث مستثناة عشان العميل يعرف المطلوب.
//   P2-3: المدير ينزّل نسخة معينة ويسترجعها، وقايمة نسخ الإعدادات تظهر عنده.
//   P3-7: settings_version بيترفع من /api/settings وبانعكاسه على /api/local/update.
//   P3-8: ملف التحديث مايتقدمش لو أقدم من السيرفر؛ مبلغ المصروف بيتقرب لقرشين؛
//         كوبون الفاتورة المرتجعة بالكامل بيرجع استخدامه؛ بنود أمر الشراء من السيرفر.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

rmSync('/tmp/pd-test-v136', { recursive: true, force: true });
prepareTestEnv('test-v136', 8799);
const cfg = { ...loadConfig(), port: 8799, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };

const VER = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const PUBSPEC = readFileSync(new URL('../app/pubspec.yaml', import.meta.url), 'utf8');
const BUILD = Number((PUBSPEC.match(/^version:\s*\S+\+(\d+)/m) || [])[1]);
const { MIN_APP_CODE } = await import('../src/server.mjs');

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookie };
};
const call = async (cookie, method, path, payload, extraHeaders = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extraHeaders },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};

const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200 && !!owner.cookie, `${owner.status}`);
const stamp = Date.now();

// ---------- P1-1: الحد الأدنى لكود التطبيق ----------
ok(`كود البناء في pubspec = ${BUILD}`, Number.isInteger(BUILD) && BUILD > 0, String(BUILD));
ok('MIN_APP_CODE في السيرفر = كود بناء التطبيق', MIN_APP_CODE === BUILD, `${MIN_APP_CODE} != ${BUILD}`);

const oldClient = await call(owner.cookie, 'GET', '/api/products', null, { 'x-app-code': String(BUILD - 1) });
ok('عميل أقدم من الحد الأدنى بيترفض (426)', oldClient.status === 426, `${oldClient.status} ${JSON.stringify(oldClient.body).slice(0, 140)}`);
ok('الرفض فيه كود update_required', String(oldClient.body?.code || '') === 'update_required', JSON.stringify(oldClient.body).slice(0, 120));
ok('الرفض رسالة عربية واضحة', /لازم تحديث/.test(String(oldClient.body?.error || '')), String(oldClient.body?.error || '').slice(0, 120));
const oldWrite = await call(owner.cookie, 'POST', '/api/checkout', { items: [] }, { 'x-app-code': String(BUILD - 1) });
ok('عميل قديم مايقدرش يبيع كمان', oldWrite.status === 426, `${oldWrite.status}`);
const oldUpdate = await call(null, 'GET', '/api/local/update', null, { 'x-app-code': String(BUILD - 1) });
ok('مسار التحديث مستثنى (العميل القديم يعرف النسخة)', oldUpdate.status === 200, `${oldUpdate.status}`);
const newClient = await call(owner.cookie, 'GET', '/api/products?limit=1', null, { 'x-app-code': String(BUILD) });
ok('عميل بالكود الحالي بيشتغل عادي', newClient.status === 200, `${newClient.status}`);

// ---------- P3-7: settings_version من الـAPI ----------
const upd1 = await call(null, 'GET', '/api/local/update');
const settingsVersionBefore = Number(upd1.body?.settings_version || 0);
ok('settings_version ظاهر في /api/local/update', settingsVersionBefore > 0, String(settingsVersionBefore));
const bump = await call(owner.cookie, 'POST', '/api/settings', { settings_version: '7' });
ok('رفع settings_version من /api/settings بيتم', bump.status === 200 && bump.body?.ok === true, `${bump.status} ${JSON.stringify(bump.body).slice(0, 140)}`);
const upd2 = await call(null, 'GET', '/api/local/update');
ok('الرفع بانعكاس على /api/local/update', Number(upd2.body?.settings_version) === 7, String(upd2.body?.settings_version));
const badBump = await call(owner.cookie, 'POST', '/api/settings', { settings_version: 'abc' });
ok('قيمة مش رقم بتترفض برسالة', badBump.status === 400, `${badBump.status}`);

// ---------- P2-3: المدير والنسخ ----------
const mgrEmail = `mgr136${stamp}@pharmadesk.local`;
await call(owner.cookie, 'POST', '/api/users', { name: 'مدير v136', email: mgrEmail, password: 'mgr1234567', role: 'manager', active: 1 });
const mgr = await login(mgrEmail, 'mgr1234567');
const cshEmail = `csh136${stamp}@pharmadesk.local`;
await call(owner.cookie, 'POST', '/api/users', { name: 'كاشير v136', email: cshEmail, password: 'csh1234567', role: 'cashier', active: 1 });
const csh = await login(cshEmail, 'csh1234567');

const madeBackup = await call(owner.cookie, 'POST', '/api/backups', {});
const bkId = madeBackup.body?.id;
ok('المالك بيعمل نسخة', madeBackup.status === 200 && !!bkId, `${madeBackup.status} ${JSON.stringify(madeBackup.body).slice(0, 120)}`);

const mgrDownload = await call(mgr.cookie, 'GET', `/api/backups/${bkId}/download`);
ok('المدير بينزّل نسخة معينة', mgrDownload.status === 200, `${mgrDownload.status}`);
const cshDownload = await call(csh.cookie, 'GET', `/api/backups/${bkId}/download`);
ok('الكاشير لسه ممنوع من التنزيل', cshDownload.status === 403, `${cshDownload.status}`);

const mgrSettings = await call(mgr.cookie, 'GET', '/api/settings');
ok('قايمة نسخ الإعدادات ظاهرة للمدير', Array.isArray(mgrSettings.body?.backups) && mgrSettings.body.backups.length > 0,
  `${JSON.stringify(mgrSettings.body?.backups || []).slice(0, 100)}`);
const cshSettings = await call(csh.cookie, 'GET', '/api/settings');
ok('الكاشير ممنوع من الإعدادات', cshSettings.status === 403, `${cshSettings.status}`);

const mgrRestore = await call(mgr.cookie, 'POST', `/api/backups/${bkId}/restore`, { confirm: 'RESTORE' });
ok('المدير بيسترجع زي المالك', mgrRestore.status === 200 && mgrRestore.body?.ok !== false, `${mgrRestore.status} ${JSON.stringify(mgrRestore.body).slice(0, 140)}`);
const cshRestore = await call(csh.cookie, 'POST', `/api/backups/${bkId}/restore`, { confirm: 'RESTORE' });
ok('الكاشير لسه ممنوع من الاسترجاع', cshRestore.status === 403, `${cshRestore.status}`);

// ---------- P3-8: المصروف بيتقرب، والكوبون بيرجع، والبنود ----------
const exp = await call(owner.cookie, 'POST', '/api/expenses', {
  category: 'تشغيل', amount: 1.005, method: 'cash', note: `تقريب ${stamp}`, client_uuid: `exp136-${stamp}`,
});
ok('إضافة مصروف 1.005', exp.status === 200 && exp.body?.ok !== false, `${exp.status} ${JSON.stringify(exp.body).slice(0, 120)}`);
const expRows = await call(owner.cookie, 'GET', '/api/expenses');
const mine = (expRows.body?.rows || []).find((r) => String(r.note || '') === `تقريب ${stamp}`);
ok('المبلغ اتخزن مقرّب لقرشين (1.01 مش 1.005)', mine && Number(mine.amount) === 1.01, String(mine?.amount));

const prod = await call(owner.cookie, 'POST', '/api/products', {
  name: `صنف v136 ${stamp}`, barcode: `V136${stamp}`, price_box: 100, price_strip: 10,
  strips_per_box: 10, units_per_strip: 10, active: 1,
});
const prodId = prod.body?.id || prod.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', {
  product_id: prodId, batch_no: `B${stamp}`, expiry_date: '2028-12-31', qty_strips: 50, cost_strip: 5,
});
const couponCode = `C${stamp}`;
const coupon = await call(owner.cookie, 'POST', '/api/coupons', {
  code: couponCode, discount_percent: 10, active: 1, max_uses: 100,
});
ok('إنشاء كوبون', coupon.status === 200 && coupon.body?.ok !== false, `${coupon.status} ${JSON.stringify(coupon.body).slice(0, 140)}`);
const sale = await call(owner.cookie, 'POST', '/api/checkout', {
  items: [{ product_id: prodId, qty_strips: 2, unit_price: 10 }],
  payment_method: 'cash', paid_cash: 50, coupon_code: couponCode, client_uuid: `s136-${stamp}`,
});
ok('بيع بكوبون', sale.status === 200 && sale.body?.ok === true, `${sale.status} ${JSON.stringify(sale.body).slice(0, 160)}`);
const couponsAfterSale = await call(owner.cookie, 'GET', '/api/coupons');
const cAfterSale = (couponsAfterSale.body?.rows || []).find((r) => String(r.code) === couponCode);
ok('الكوبون اتسجل استخدامه', cAfterSale && Number(cAfterSale.used_count) === 1, String(cAfterSale?.used_count));

const saleId = sale.body?.id;
const fullReturn = await call(owner.cookie, 'POST', '/api/return', {
  sale_id: saleId, items: [{ product_id: prodId, qty_strips: 2 }], reason: 'اختبار', client_uuid: `rt136-${stamp}`,
});
ok('مرتجع كامل بيتم', fullReturn.status === 200 && fullReturn.body?.ok === true, `${fullReturn.status} ${JSON.stringify(fullReturn.body).slice(0, 140)}`);
const couponsAfterReturn = await call(owner.cookie, 'GET', '/api/coupons');
const cAfterReturn = (couponsAfterReturn.body?.rows || []).find((r) => String(r.code) === couponCode);
ok('كوبون الفاتورة المرتجعة كامل رجع استخدامه لصفر', cAfterReturn && Number(cAfterReturn.used_count) === 0, String(cAfterReturn?.used_count));

const sup = await call(owner.cookie, 'POST', '/api/suppliers', { name: `مورد v136 ${stamp}`, active: 1 });
const supId = sup.body?.id || sup.body?.row?.id;
ok('إنشاء مورد', sup.status === 200 && !!supId, `${sup.status} ${JSON.stringify(sup.body).slice(0, 120)}`);
const po = await call(owner.cookie, 'POST', '/api/purchase-orders', {
  supplier_id: supId, note: `أمر ${stamp}`,
  items: [{ product_id: prodId, qty_boxes: 2, cost_box: 100 }],
  client_uuid: `po136-${stamp}`,
});
const poId = po.body?.id;
ok('إنشاء أمر شراء', po.status === 200 && !!poId, `${po.status} ${JSON.stringify(po.body).slice(0, 140)}`);
const poDetail = await call(owner.cookie, 'GET', `/api/purchase-orders/${poId}`);
ok('بنود أمر الشراء بترجع من السيرفر', Array.isArray(poDetail.body?.items) && poDetail.body.items.length > 0,
  `${JSON.stringify(poDetail.body?.items || []).slice(0, 120)}`);
ok('البند فيه اسم الصنف', String((poDetail.body?.items || [])[0]?.product_name || '').includes('v136'),
  JSON.stringify((poDetail.body?.items || [])[0] || {}).slice(0, 140));

// ---------- P3-8: ملف تحديث أقدم من السيرفر ----------
const updDir = join(cfg.dataDir, 'updates');
mkdirSync(updDir, { recursive: true });
writeFileSync(join(updDir, 'PharmaDesk-Setup-0.9.0.exe'), 'old');
const oldFile = await call(null, 'GET', '/api/local/update/file');
ok('ملف أقدم من السيرفر مايتقدّمش (404)', oldFile.status === 404, `${oldFile.status}`);
const updOld = await call(null, 'GET', '/api/local/update');
ok('و latest_version يفضل إصدار السيرفر', String(updOld.body?.latest_version || '') === VER, String(updOld.body?.latest_version));
rmSync(updDir, { recursive: true, force: true });

console.log(`\n${fail ? fail + ' فشل' : 'كله نجح'}`);
server.close();
process.exit(fail ? 1 : 0);
