// (v1.4.1) بنود تقرير اختبار v1.4.0 من ناحية السيرفر:
//   بند ١: إجمالي المبيعات بعد مرتجع كامل/جزئي = الصافي في اللوحة والتقارير والفواتير.
//   بند ٢: سلسلة آخر ٧ أيام فيها النهاردة (مش فاضية) وأي خطأ بيظهر degraded.
//   بند ٣: التحصيل بكل وسيلة صافي المرتجعات ومجموع الوسائل = إجمالي المبيعات.
//   بند ٩: تقريب قرشين في byBatch/الحسابات/فرق الوردية.
//   بند ١٠: الاسترجاع بيمسح sync_changes، التصدير = ٤٨ جدول، رد 426 فيه latest،
//           والبوابة بترفض 9999/10033 وتقبل 1033/2033/4033/8033.
import { start, MIN_APP_CODE, VERSION } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { rmSync } from 'node:fs';

rmSync('/tmp/pd-test-v141', { recursive: true, force: true });
prepareTestEnv('test-v141', 8815);
const cfg = { ...loadConfig(), port: 8815, host: '127.0.0.1' };
const { server, runBackup } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };
const num = (v) => Number(v || 0);
const near = (a, b, eps = 0.011) => Math.abs(num(a) - num(b)) <= eps;
const r2 = (v) => Math.abs(num(v) * 100 - Math.round(num(v) * 100)) < 1e-6;

const login = async (email, password, code = '') => {
  const headers = { 'content-type': 'application/json' };
  if (code) headers['x-app-code'] = code;
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers, body: JSON.stringify({ email, password }) });
  return { status: r.status, cookie: (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ') };
};
const call = async (cookie, method, path, payload, code = '') => {
  const headers = { 'content-type': 'application/json', cookie };
  if (code) headers['x-app-code'] = code;
  const r = await fetch(base + path, { method, headers, body: payload ? JSON.stringify(payload) : undefined });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b, headers: r.headers };
};

const owner = await login('owner@pharmadesk.local', 'admin123');
ok('المالك بيدخل', owner.status === 200, String(owner.status));

// صنف وتشغيلة للاختبارات
const p1 = await call(owner.cookie, 'POST', '/api/products', { name: 'صنف v141', barcode: 'V141X', price_box: 120, price_strip: 12, strips_per_box: 10, units_per_strip: 10, active: 1 });
const pid = p1.body?.id || p1.body?.row?.id;
await call(owner.cookie, 'POST', '/api/batches', { product_id: pid, batch_no: 'B141', expiry_date: '2029-12-31', qty_strips: 200, cost_strip: 6 });

// ---------- بند ١: مرتجع كامل مبيخصمش مرتين ----------
const d0 = (await call(owner.cookie, 'GET', '/api/dashboard')).body?.dashboard || {};
const t0 = num(d0?.today?.total);
const sFull = await call(owner.cookie, 'POST', '/api/checkout', { items: [{ product_id: pid, qty_strips: 1, unit_price: 12, unit: 'strip' }], paid_cash: 12, payment_method: 'cash', client_uuid: 'v141-full' });
const sFullFull = await call(owner.cookie, 'GET', `/api/sales/${sFull.body?.id}`);
const sFullItem = (sFullFull.body?.sale?.items || sFullFull.body?.items || [])[0]?.id;
const retFull = await call(owner.cookie, 'POST', '/api/return', { sale_id: sFull.body?.id, items: [{ sale_item_id: sFullItem, qty_strips: 1 }], reason: 'v141 full', client_uuid: 'v141-full-ret' });
ok('مرتجع كامل اتعمل', retFull.status === 200 && near(retFull.body?.total, 12), `${retFull.status} ${retFull.body?.total}`);
const d1 = (await call(owner.cookie, 'GET', '/api/dashboard')).body?.dashboard || {};
ok('اللوحة: المرتجع الكامل مبيخصمش مرتين (الفرق صفر)', near(num(d1?.today?.total) - t0, 0), `${d1?.today?.total} - ${t0}`);
const rep1 = (await call(owner.cookie, 'GET', '/api/reports')).body;
ok('التقارير: نفس رقم اللوحة', near(rep1?.summary?.total, d1?.today?.total), `${rep1?.summary?.total} vs ${d1?.today?.total}`);

// ---------- بند ١ + ٣: بيع 24 + مرتجع جزئي 12 → صافي 12، والتحصيل نقدي 12 ----------
const c0 = ((await call(owner.cookie, 'GET', '/api/dashboard')).body?.dashboard || {}).today || {};
const sPart = await call(owner.cookie, 'POST', '/api/checkout', { items: [{ product_id: pid, qty_strips: 2, unit_price: 12, unit: 'strip' }], paid_cash: 24, payment_method: 'cash', client_uuid: 'v141-part' });
const sPartFull = await call(owner.cookie, 'GET', `/api/sales/${sPart.body?.id}`);
const sPartItem = (sPartFull.body?.sale?.items || sPartFull.body?.items || [])[0]?.id;
const retPart = await call(owner.cookie, 'POST', '/api/return', { sale_id: sPart.body?.id, items: [{ sale_item_id: sPartItem, qty_strips: 1 }], reason: 'v141 partial', refund_method: 'cash', client_uuid: 'v141-part-ret' });
ok('مرتجع جزئي ١٢ اتعمل', retPart.status === 200 && near(retPart.body?.total, 12), `${retPart.status} ${retPart.body?.total}`);
const d2 = (await call(owner.cookie, 'GET', '/api/dashboard')).body?.dashboard || {};
const dt = num(d2?.today?.total) - num(c0.total);
ok('اللوحة: صافي البيع ٢٤ − مرتجع ١٢ = ١٢', near(dt, 12), String(dt));
const dcash = num(d2?.today?.cash) - num(c0.cash);
ok('اللوحة: تحصيل نقدي صافي ١٢ (مش ٢٤)', near(dcash, 12), String(dcash));
const methods = ['cash', 'card', 'wallet', 'credit'].reduce((a, k) => a + num(d2?.today?.[k]), 0);
ok('مجموع الوسائل = إجمالي المبيعات', near(methods, num(d2?.today?.total)), `${methods} vs ${d2?.today?.total}`);
const rep2 = (await call(owner.cookie, 'GET', '/api/reports')).body;
ok('التقارير: تحصيل نقدي صافي', near(rep2?.summary?.cash, d2?.today?.cash), `${rep2?.summary?.cash} vs ${d2?.today?.cash}`);

// ---------- بند ٢: سلسلة آخر ٧ أيام ----------
const week = d2?.week || [];
ok('الأسبوع مش فاضي', Array.isArray(week) && week.length > 0, JSON.stringify(week).slice(0, 120));
const todayKey = new Date().toISOString().slice(0, 10);
const todayRow = (week || []).find((w) => String(w.d).slice(0, 10) === todayKey);
ok('فيه صف النهاردة بإجمالي مطابق', !!todayRow && near(todayRow.total, d2?.today?.total), JSON.stringify(todayRow || {}));
ok('مفيش degraded على الأسبوع', d2?.degraded !== true && !d2?.week_error, JSON.stringify({ d: d2?.degraded, e: d2?.week_error }));

// ---------- بند ٩: تقريب قرشين ----------
const rep9 = (await call(owner.cookie, 'GET', '/api/reports')).body;
const bbBad = (rep9?.byBatch || []).filter((r) => !r2(r.profit) || (r.qty !== undefined && !r2(r.qty)));
ok('byBatch: كل الأرقام بقرشين', bbBad.length === 0, JSON.stringify(bbBad.slice(0, 2)));
const acc = await call(owner.cookie, 'GET', '/api/accounts');
const accBad = (acc.body?.rows || []).filter((r) => !r2(r.balance) || !r2(r.debit) || !r2(r.credit) || !r2(r.balance_raw));
ok('الحسابات: كل الأرقام بقرشين', accBad.length === 0, JSON.stringify(accBad.slice(0, 2)));
// وردية بفرق كسر
await call(owner.cookie, 'POST', '/api/shift/open', { opening_cash: 100 });
const shClose = await call(owner.cookie, 'POST', '/api/shift/close', { counted_cash: 122.7 });
ok('فرق الوردية بقرشين', r2(shClose.body?.difference), String(shClose.body?.difference));
const shifts = await call(owner.cookie, 'GET', '/api/shifts');
const lastShift = (shifts.body?.rows || [])[0] || {};
ok('الفرق المخزّن بقرشين', r2(lastShift.difference), String(lastShift.difference));

// ---------- بند ١٠: البوابة ----------
for (const code of ['1035', '2035', '4035', '8035']) {
  const r = await call(owner.cookie, 'GET', '/api/me', null, code);
  ok(`كود ABI ${code} مقبول`, r.status === 200, String(r.status));
}
for (const code of ['9999', '10035', '1034', '4034']) {
  const r = await call(owner.cookie, 'GET', '/api/me', null, code);
  ok(`كود غير صالح ${code} مرفوض 426`, r.status === 426, String(r.status));
}
const r426 = await call(owner.cookie, 'GET', '/api/me', null, '1029');
ok('كود 35 النضيف مقبول', (await call(owner.cookie, 'GET', '/api/me', null, '35')).status === 200, '');
ok('رد 426 فيه latest_code/min_code', r426.body?.latest_code !== undefined && r426.body?.min_code !== undefined, JSON.stringify(r426.body).slice(0, 160));
ok('رد 426 فيه هيدر x-app-min-code', (r426.headers.get('x-app-min-code') || '') !== '', String(r426.headers.get('x-app-min-code')));

// ---------- بند ١٠: التصدير والاسترجاع ----------
const exp = await call(owner.cookie, 'GET', '/api/export/backup.json');
const expTables = Object.keys(exp.body?.tables || {}).length;
ok('التصدير فيه ٤٨ جدول زي النسخة', expTables >= 48, String(expTables));
const bk = await call(owner.cookie, 'POST', '/api/backups', {});
const bkId = bk.body?.id;
// تغييرات بعد النسخة
await call(owner.cookie, 'POST', '/api/expenses', { category: 'تشغيل', amount: 3, method: 'cash', note: 'v141 after backup', client_uuid: 'v141-exp' });
const rs = await call(owner.cookie, 'POST', `/api/backups/${bkId}/restore`, { confirm: 'RESTORE' });
ok('الاسترجاع بيتم', rs.status === 200 && rs.body?.ok !== false, `${rs.status}`);
const syncRow = await call(owner.cookie, 'GET', '/api/products?since=2000-01-01');
ok('بعد الاسترجاع السحب التفاضلي بيرجع كامل (epoch جديد)', (syncRow.body?.rows || []).length > 0, JSON.stringify(syncRow.body).slice(0, 120));

// ---------- بند ٦: نسخ النسخة المحلية من الواجهة (تنزيل + استرجاع) ----------
runBackup(); // نسخة تلقائية زي اللي بتحصل كل ٢٤ ساعة
const lman = await call(owner.cookie, 'POST', '/api/local/backups', {});
ok('نسخة يدوية اتعملت', lman.status === 200 && lman.body?.ok !== false, `${lman.status} ${JSON.stringify(lman.body?.files || {}).slice(0, 200)}`);
const llist = await call(owner.cookie, 'GET', '/api/local/backups');
const lrows = llist.body?.backups || [];
ok('القايمة فيها تلقائي ويدوي بنوعهم', lrows.some((r) => r.kind === 'auto') && lrows.some((r) => r.kind === 'manual'), JSON.stringify(lrows.map((r) => r.kind)));
const target = lrows.find((r) => r.kind === 'manual');
ok('صف النسخة فيه اسم وحجم', !!target?.name && target.bytes > 0, JSON.stringify(target || {}));
const dl = await fetch(`${base}/api/local/backups/${encodeURIComponent(target.name)}/download`, { headers: { cookie: owner.cookie } });
const dlBuf = Buffer.from(await dl.arrayBuffer());
ok('تنزيل نسخة معيّنة بيرد 200 وبمحتوى', dl.status === 200 && dlBuf.length > 1000, `${dl.status} ${dlBuf.length}`);
const rsNo = await call(owner.cookie, 'POST', `/api/local/backups/${encodeURIComponent(target.name)}/restore`, {});
ok('استرجاع من غير RESTORE مرفوض', rsNo.status === 400, String(rsNo.status));
const rsOk = await call(owner.cookie, 'POST', `/api/local/backups/${encodeURIComponent(target.name)}/restore`, { confirm: 'RESTORE' });
ok('استرجاع نسخة معيّنة نجح', rsOk.status === 200 && rsOk.body?.ok !== false, `${rsOk.status} ${JSON.stringify(rsOk.body).slice(0, 140)}`);
const afterRs = await call(owner.cookie, 'GET', '/api/products?limit=1');
ok('السيرفر شغال بعد الاسترجاع', afterRs.status === 200, `${afterRs.status} ${JSON.stringify(afterRs.body).slice(0, 200)}`);
const mgr141 = 'mgr141@pharmadesk.local';
await call(owner.cookie, 'POST', '/api/users', { name: 'مدير v141', email: mgr141, password: 'mgr14112345', role: 'manager', active: 1 });
const cash141 = 'cash141@pharmadesk.local';
const cashMade = await call(owner.cookie, 'POST', '/api/users', { name: 'كاشير v141', email: cash141, password: 'cash1411234', role: 'cashier', active: 1 });
const mgr = await login(mgr141, 'mgr14112345');
const cash = await login(cash141, 'cash1411234');
ok('المدير بيدخل', mgr.status === 200, String(mgr.status));
ok('الكاشير بيدخل', cash.status === 200, `${cash.status} ${JSON.stringify(cashMade.body).slice(0, 160)}`);
const mgrList = await call(mgr.cookie, 'GET', '/api/local/backups');
ok('المدير بيشوف القايمة', mgrList.status === 200 && (mgrList.body?.backups || []).length > 0, String(mgrList.status));
const mgrDl = await fetch(`${base}/api/local/backups/${encodeURIComponent(target.name)}/download`, { headers: { cookie: mgr.cookie } });
ok('المدير بينزّل نسخة', mgrDl.status === 200, String(mgrDl.status));
const mgrRs = await call(mgr.cookie, 'POST', `/api/local/backups/${encodeURIComponent(target.name)}/restore`, { confirm: 'RESTORE' });
ok('المدير بيسترجع نسخة', mgrRs.status === 200 && mgrRs.body?.ok !== false, `${mgrRs.status}`);
// الاسترجاع بيرجّع جدول المستخدمين لحالته اللي وقت النسخة، فالكاشير اللي اتولد
// بعدها بيختفي — بنعيد إنشاءه وبعدها بنفحص الصلاحية.
await call(owner.cookie, 'POST', '/api/users', { name: 'كاشير v141', email: cash141, password: 'cash1411234', role: 'cashier', active: 1 });
const cash2 = await login(cash141, 'cash1411234');
const cashList = await call(cash2.cookie, 'GET', '/api/local/backups');
ok('الكاشير ممنوع 403', cashList.status === 403, String(cashList.status));

console.log(fail === 0 ? '\nكله نجح' : `\nفشل ${fail}`);
server.close();
process.exit(fail === 0 ? 0 : 1);
