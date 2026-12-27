// المحاسبة في النسخة المحلية: القيود موجودة، والتقارير لازم تقرا أرقام حقيقية.
//
// العطل اللي الاختبار ده بيقفله: جدول accounts كان فاضي، و/p&l بيعمل JOIN مع
// accounts — فالإيراد والتكلفة والمصروفات كانوا بيطلعوا صفر رغم إن الفواتير
// والقيود متسجلة.
import { rmSync } from 'node:fs';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

rmSync('/tmp/pd-test-accounting', { recursive: true, force: true });
const env = prepareTestEnv('test-accounting', 8797);
const cfg = { ...loadConfig(), port: 8797, host: '127.0.0.1' };
process.on('uncaughtException', (e) => { console.log('FAIL uncaught', String(e && e.message || e)); process.exit(1); });
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) process.exitCode = 1; };

const login = await fetch(`${base}/api/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@pharmadesk.local', password: 'admin123' }),
});
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const get = async (p) => (await fetch(base + p, { headers: { cookie } })).json();
const post = async (p, b) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const put = async (p, b) => {
  const r = await fetch(base + p, { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

// ١) دليل الحسابات موجود (٢١ حساب زي النسخة السحابية)
const { DatabaseSync } = await import('node:sqlite');
const db = new DatabaseSync(env.db, { readOnly: true });
const codes = db.prepare('SELECT code FROM accounts ORDER BY code').all().map((r) => String(r.code));
db.close();
ok('chart of accounts is seeded (21 rows)', codes.length === 21, `rows=${codes.length} ${codes.join(',')}`);
for (const code of ['1010', '1030', '2010', '4010', '5010', '5040']) {
  ok(`account ${code} exists`, codes.includes(code), JSON.stringify(codes));
}

// ٢) بيع حقيقي → قيود → تقرير بأرقام
const product = await post('/api/products', { name: 'صنف محاسبة ' + Date.now(), price_box: 100, price_strip: 10, strips_per_box: 10, active: 1 });
const pid = product.body.id;
await post('/api/batches', { product_id: pid, expiry_date: '2029-01-31', qty_strips: 100, cost_strip: 6, branch_id: 1, batch_no: 'ACC-1' });
const sale = await post('/api/checkout', {
  client_uuid: 'acc-' + Date.now(),
  paid_cash: 250,
  items: [{ product_id: pid, name: 'صنف محاسبة', unit: 'strip', qty_units: 25, unit_factor: 1, qty_strips: 25, unit_price: 10, price_box: 100, strips_per_box: 10 }],
});
ok('checkout succeeded', sale.status < 300 && sale.body.id, JSON.stringify(sale.body).slice(0, 120));

const report = await get('/api/reports?from=2026-01-01&to=2026-12-31');
const ledger = report.profit_ledger || {};
ok('sales total is on the report', Number(report.summary?.total) >= 250, JSON.stringify(report.summary));
ok('ledger revenue is NOT zero', Number(ledger.revenue) >= 250, JSON.stringify(ledger));
ok('ledger cogs is NOT zero', Number(ledger.cogs) >= 150, JSON.stringify(ledger));
ok('ledger gross profit = revenue - cogs',
  Math.abs(Number(ledger.gross_profit) - (Number(ledger.revenue) - Number(ledger.cogs))) < 0.01,
  JSON.stringify(ledger));

const pnl = await get('/api/accounting/pnl?from=2026-01-01&to=2026-12-31');
ok('P&L endpoint answers without errors', pnl.ok === true, JSON.stringify(pnl).slice(0, 160));
ok('P&L total_revenue is NOT zero', Number(pnl.total_revenue) > 0, JSON.stringify(pnl).slice(0, 200));
ok('P&L net_profit = revenue - expense',
  Math.abs(Number(pnl.net_profit) - (Number(pnl.total_revenue) - Number(pnl.total_expense))) < 0.01,
  JSON.stringify(pnl).slice(0, 200));
ok('P&L accounts list carries names', (pnl.accounts || []).some((a) => a.code === '4010' && a.name), JSON.stringify(pnl.accounts || []).slice(0, 200));

// ٣) المورد: رصيد المورد لازم يساوي حساب الموردين في الدفتر (2010)
const sup = await post('/api/suppliers', { name: 'مورد اختبار ' + Date.now(), phone: '01000000000', active: 1 });
const sid = sup.body.id;
const prod2 = await post('/api/products', { name: 'صنف مورد ' + Date.now(), price_box: 100, price_strip: 10, strips_per_box: 10, active: 1 });
await post('/api/batches', { product_id: prod2.body.id, expiry_date: '2029-01-31', qty_strips: 100, cost_strip: 9, supplier_id: sid, branch_id: 1, batch_no: 'SUP-1' });
const pay = await post('/api/supplier-payment', { supplier_id: sid, amount: 100, method: 'cash' });
ok('supplier payment recorded', pay.status === 200, JSON.stringify(pay.body).slice(0, 120));
const db2 = new DatabaseSync(env.db, { readOnly: true });
const supBal = Number(db2.prepare('SELECT ROUND(SUM(balance),2) v FROM suppliers').get().v || 0);
const ap = Number(db2.prepare("SELECT ROUND(SUM(credit)-SUM(debit),2) v FROM journal_lines WHERE account_code='2010'").get().v || 0);
const nullBranch = Number(db2.prepare('SELECT COUNT(*) n FROM batches WHERE branch_id IS NULL').get().n || 0);
db2.close();
ok('supplier balance = 900 purchase - 100 payment', Math.abs(supBal - 800) < 0.01, `sum=${supBal}`);
ok('ledger payables (2010) equals supplier balances', Math.abs(ap - supBal) < 0.01, `ledger=${ap} suppliers=${supBal}`);
ok('no batch is left without a branch', nullBranch === 0, `null batches=${nullBranch}`);

// ٤) التحويلات بين الفروع مقفولة في النسخة المحلية
const tr = await fetch(base + '/api/transfers', { headers: { cookie } });
ok('transfers API is closed', tr.status === 404, `status=${tr.status}`);

// ٥) العروض: خصم صالح يعدي، وخصم غلط يترفض برسالة واضحة (مش 500)
const ofOk = await post('/api/offers', { title: 'عرض ' + Date.now(), discount_percent: 10, active: 1 });
ok('offer with discount_percent is created', ofOk.status === 200 && ofOk.body.ok === true, JSON.stringify(ofOk.body).slice(0, 160));
const ofBad = await post('/api/offers', { title: 'عرض غلط', discount_percent: 150, active: 1 });
ok('offer with discount 150 is rejected 400 (not 500)', ofBad.status === 400, `status=${ofBad.status} ${JSON.stringify(ofBad.body).slice(0, 160)}`);
ok('rejection message is clear Arabic', typeof ofBad.body.error === 'string' && ofBad.body.error.includes('100'), JSON.stringify(ofBad.body).slice(0, 160));
const ofNoTitle = await post('/api/offers', { discount_percent: 10, active: 1 });
ok('offer without a title is rejected 400', ofNoTitle.status === 400, `status=${ofNoTitle.status}`);

// ٦) التعديل المتزامن: نفس رقم الإصدار مرتين → الثاني بيترفض 409 برسالة واضحة
const p3 = await post('/api/products', { name: 'صنف تعديل ' + Date.now(), price_box: 100, price_strip: 10, strips_per_box: 10, active: 1 });
const pid3 = p3.body.id;
const firstEdit = await put(`/api/products/${pid3}`, { name: 'صنف تعديل أ', price_box: 110, price_strip: 11, strips_per_box: 10, active: 1, row_version: 1 });
ok('first edit passes and returns the new version', firstEdit.status === 200 && Number(firstEdit.body.row_version) === 2, JSON.stringify(firstEdit.body).slice(0, 160));
const secondEdit = await put(`/api/products/${pid3}`, { name: 'صنف تعديل ب', price_box: 120, price_strip: 12, strips_per_box: 10, active: 1, row_version: 1 });
ok('stale edit is rejected 409 (not silently overwritten)', secondEdit.status === 409, `status=${secondEdit.status} ${JSON.stringify(secondEdit.body).slice(0, 200)}`);
ok('conflict message explains what happened', String(secondEdit.body.error || '').includes('اتعدّل من جهاز تاني'), JSON.stringify(secondEdit.body).slice(0, 200));
const db3 = new DatabaseSync(env.db, { readOnly: true });
const kept = db3.prepare('SELECT name, price_box, row_version FROM products WHERE id=?').get(pid3);
db3.close();
ok('the winning value is the first edit (second did not overwrite)', kept.name === 'صنف تعديل أ' && Number(kept.price_box) === 110, JSON.stringify(kept));

// ٧) PUT من غير row_version مرفوض (التطبيق بيبعتها دايمًا)
const p4 = await post('/api/products', { name: 'صنف نسخة ' + Date.now(), price_box: 10, price_strip: 1, strips_per_box: 10, active: 1 });
const noRv = await put(`/api/products/${p4.body.id}`, { name: 'تعديل بدون نسخة', price_box: 12, price_strip: 1.2, strips_per_box: 10, active: 1 });
ok('PUT without row_version is rejected 400', noRv.status === 400 && noRv.body.code === 'row_version_required', `status=${noRv.status} ${JSON.stringify(noRv.body).slice(0, 160)}`);

// ٨) مسارات النسخة المحلية الممنوعة
for (const path of ['/api/signup', '/api/public/pharmacies', '/api/branches-stock', '/api/branch-prices']) {
  const r = await fetch(base + path, { headers: { cookie } });
  ok(`${path} is 404 in the local edition`, r.status === 404, `status=${r.status}`);
}
const postBranch = await post('/api/branches', { name: 'فرع تاني' });
ok('creating a branch is blocked', postBranch.status === 404, `status=${postBranch.status}`);
const branches = await get('/api/branches');
ok('reading branches still works', branches.ok === true, JSON.stringify(branches).slice(0, 120));

// ٩) /api/local/* محتاجة تسجيل دخول
for (const path of ['/api/local/diagnostics', '/api/local/backups', '/api/local/pull/invoices']) {
  const anon = await fetch(base + path);
  ok(`${path} needs a session`, anon.status === 401, `status=${anon.status}`);
  const authed = await fetch(base + path, { headers: { cookie } });
  ok(`${path} works with a session`, authed.status === 200, `status=${authed.status}`);
}
const health = await (await fetch(base + '/health')).json();
ok('/health carries no pharmacy data', health.ok === true && health.pharmacy_name === undefined, JSON.stringify(health));

// ١٠) D7: JSON مكسور/فاضي، معرّف مش موجود، حذف مرتين
const broken = await fetch(base + '/api/products', {
  method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{oops',
});
ok('broken JSON body is 400', broken.status === 400, `status=${broken.status}`);
const emptyBody = await fetch(base + '/api/products', {
  method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{}',
});
ok('empty product body is 400 (no empty row)', emptyBody.status === 400, `status=${emptyBody.status}`);
const ghostPut = await put('/api/products/99999', { name: 'مش موجود', row_version: 1 });
ok('PUT on a missing product is 404', ghostPut.status === 404, `status=${ghostPut.status}`);
const ghostDel = await fetch(base + '/api/products/99999', { method: 'DELETE', headers: { cookie } });
ok('DELETE on a missing product is 404', ghostDel.status === 404, `status=${ghostDel.status}`);

// ١١) حذف تشغيلة بيرجّع قيد المخزون
const p5 = await post('/api/products', { name: 'صنف حذف ' + Date.now(), price_box: 50, price_strip: 5, strips_per_box: 10, active: 1 });
const b5 = await post('/api/batches', { product_id: p5.body.id, expiry_date: '2029-06-30', qty_strips: 20, cost_strip: 4, branch_id: 1, batch_no: 'DEL-1' });
const before = new DatabaseSync(env.db, { readOnly: true });
const jlBefore = Number(before.prepare('SELECT COUNT(*) n FROM journal_entries').get().n || 0);
before.close();
const delBatch = await fetch(`${base}/api/batches/${b5.body.id}`, { method: 'DELETE', headers: { cookie } });
ok('batch delete works', delBatch.status === 200, `status=${delBatch.status}`);
const after = new DatabaseSync(env.db, { readOnly: true });
const jlAfter = Number(after.prepare('SELECT COUNT(*) n FROM journal_entries').get().n || 0);
const delAgain = await fetch(`${base}/api/batches/${b5.body.id}`, { method: 'DELETE', headers: { cookie } });
after.close();
ok('deleting a batch reverses its stock journal entry', jlAfter === jlBefore - 1, `before=${jlBefore} after=${jlAfter}`);
ok('deleting the same batch twice is 404', delAgain.status === 404, `status=${delAgain.status}`);

// ١٢) D6: مدخلات غلط بترفض بدل ما تتخزن
const negPrice = await post('/api/products', { name: 'صنف سعر سالب ' + Date.now(), price_box: -5, price_strip: 1, strips_per_box: 10, active: 1 });
ok('negative price is rejected 400', negPrice.status === 400, `status=${negPrice.status} ${JSON.stringify(negPrice.body).slice(0, 120)}`);
const hugePrice = await post('/api/products', { name: 'صنف سعر فلكي ' + Date.now(), price_box: 1e15, price_strip: 1, strips_per_box: 10, active: 1 });
ok('absurd price (1e15) is rejected 400', hugePrice.status === 400, `status=${hugePrice.status}`);
const zeroStrips = await post('/api/products', { name: 'صنف شرائط صفر ' + Date.now(), price_box: 10, price_strip: 1, strips_per_box: 0, active: 1 });
ok('strips_per_box = 0 is rejected 400', zeroStrips.status === 400, `status=${zeroStrips.status}`);
const badActive = await post('/api/products', { name: 'صنف نشط سالب ' + Date.now(), price_box: 10, price_strip: 1, strips_per_box: 10, active: -1 });
ok('active = -1 is rejected 400', badActive.status === 400, `status=${badActive.status}`);
const negLoyalty = await post('/api/customers', { name: 'عميل نقاط سالبة ' + Date.now(), phone: '0100000000', loyalty_points: -99999 });
ok('negative loyalty points rejected 400', negLoyalty.status === 400, `status=${negLoyalty.status}`);
const negQty = await post('/api/batches', { product_id: 1, expiry_date: '2029-01-31', qty_strips: -5, cost_strip: 3, branch_id: 1 });
ok('negative batch quantity rejected 400', negQty.status === 400, `status=${negQty.status}`);
const badProductBatch = await post('/api/batches', { product_id: 99999, expiry_date: '2029-01-31', qty_strips: 5, cost_strip: 3, branch_id: 1 });
ok('batch for a missing product is 400 (FK)', badProductBatch.status === 400, `status=${badProductBatch.status} ${JSON.stringify(badProductBatch.body).slice(0, 120)}`);

// ١٣) D9: خصم أكبر من الإجمالي بيرفض برسالة
const pr9 = await post('/api/products', { name: 'صنف خصم ' + Date.now(), price_box: 100, price_strip: 10, strips_per_box: 10, active: 1 });
await post('/api/batches', { product_id: pr9.body.id, expiry_date: '2029-01-31', qty_strips: 50, cost_strip: 6, branch_id: 1, batch_no: 'DISC-1' });
const overDiscount = await post('/api/checkout', {
  client_uuid: 'disc-' + Date.now(),
  discount: 999,
  paid_cash: 10,
  items: [{ product_id: pr9.body.id, name: 'صنف خصم', unit: 'strip', qty_units: 1, unit_factor: 1, qty_strips: 1, unit_price: 10, price_box: 100, strips_per_box: 10 }],
});
ok('discount bigger than the total is rejected 400', overDiscount.status === 400, `status=${overDiscount.status} ${JSON.stringify(overDiscount.body).slice(0, 160)}`);
ok('rejection explains the discount problem', String(overDiscount.body.error || '').includes('أكبر من إجمالي'), JSON.stringify(overDiscount.body).slice(0, 160));

// ١٤) D8: تشغيلة على مورد مدفوعة نقدًا مش بتعمل مديونية
const sup2 = await post('/api/suppliers', { name: 'مورد مدفوع ' + Date.now(), phone: '0100000001', active: 1 });
const pr10 = await post('/api/products', { name: 'صنف مدفوع ' + Date.now(), price_box: 40, price_strip: 4, strips_per_box: 10, active: 1 });
const cashBatch = await post('/api/batches', { product_id: pr10.body.id, expiry_date: '2029-01-31', qty_strips: 10, cost_strip: 3, supplier_id: sup2.body.id, pay_from: 'cash', branch_id: 1, batch_no: 'PAID-1' });
ok('paid batch is created', cashBatch.status === 200, `status=${cashBatch.status}`);
const dbp = new DatabaseSync(env.db, { readOnly: true });
const sup2Bal = Number(dbp.prepare('SELECT ROUND(balance,2) v FROM suppliers WHERE id=?').get(sup2.body.id).v || 0);
const ap2 = Number(dbp.prepare("SELECT ROUND(SUM(credit)-SUM(debit),2) v FROM journal_lines WHERE account_code='2010'").get().v || 0);
const cashCredit = Number(dbp.prepare("SELECT ROUND(SUM(credit)-SUM(debit),2) v FROM journal_lines WHERE account_code='1010'").get().v || 0);
dbp.close();
ok('paid batch adds no supplier debt', Math.abs(sup2Bal) < 0.01, `supplier balance=${sup2Bal}`);
ok('paid batch is not on account 2010', Math.abs(ap2 - 800) < 0.01, `2010=${ap2} (expected the earlier 800 only)`);
ok('paid batch came out of cash', cashCredit < -100, `1010 credit-debit=${cashCredit}`);

// ١٥) D4: حالات كانت بترجع 500 بقت 400/409 برسائل عربية
const badRole = await post('/api/users', { name: 'مستخدم', email: 'u' + Date.now() + '@x.com', password: 'secret12345', role: 'superadmin' });
ok('superadmin role rejected 400', badRole.status === 400, `status=${badRole.status} ${JSON.stringify(badRole.body).slice(0, 120)}`);
const dupEmail = await post('/api/users', { name: 'مستخدم تاني', email: 'dup' + Date.now() + '@x.com', password: 'secret12345', role: 'cashier' });
ok('creating a cashier user works', dupEmail.status === 200, `status=${dupEmail.status} ${JSON.stringify(dupEmail.body).slice(0, 120)}`);
const dupEmail2 = await post('/api/users', { name: 'مستخدم مكرر', email: 'dup' + Date.now() + '@x.com', password: 'secret12345', role: 'cashier' });
const sameEmail = await fetch(base + '/api/users', {
  method: 'POST', headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ name: 'نفس الإيميل', email: (await (async () => {
    const rows = await (await fetch(base + '/api/users', { headers: { cookie } })).json();
    return rows.rows[0].email;
  })()), password: 'secret12345', role: 'cashier' }),
});
ok('duplicate email is 409 (not 500)', sameEmail.status === 409, `status=${sameEmail.status}`);
const missingSupplierPay = await post('/api/supplier-payment', { supplier_id: 99999, amount: 50, method: 'cash' });
ok('supplier payment for a missing supplier is 400/404', [400, 404].includes(missingSupplierPay.status), `status=${missingSupplierPay.status}`);

// ١٦) D6: مطالبة فاضية وإعدادات نصية
const emptyClaim = await post('/api/claims/settle', {});
ok('empty claim settle is 400 (no ghost claim)', emptyClaim.status === 400, `status=${emptyClaim.status} ${JSON.stringify(emptyClaim.body).slice(0, 120)}`);
const ghostClaim = await post('/api/claims/settle', { id: 99999 });
ok('claim settle for a missing claim is 404', ghostClaim.status === 404, `status=${ghostClaim.status}`);
const badTax = await post('/api/settings', { tax_rate: 'abc' });
ok('tax_rate = "abc" is rejected 400', badTax.status === 400, `status=${badTax.status} ${JSON.stringify(badTax.body).slice(0, 120)}`);
const okTax = await post('/api/settings', { tax_rate: '14' });
ok('tax_rate = 14 is accepted', okTax.status === 200, `status=${okTax.status}`);

server.close();
discovery.close();
console.log(process.exitCode ? '\nFAILED' : '\nall good');
setTimeout(() => process.exit(process.exitCode || 0), 200);
