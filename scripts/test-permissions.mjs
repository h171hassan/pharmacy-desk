// ميزة ٦ في تقرير v1.2.2 — صلاحيات أدق **والقرار في السيرفر**:
//   • الربح: الكاشير/الصيدلي بياخدوا null (الواجهة بتعرض «—») والمالك بيشوفه.
//   • تعديل سعر البند: دور أقل من `price_change_min_role` بياخد 403.
//   • إلغاء فاتورة: دور أقل من `cancel_invoice_min_role` بياخد 403.
//   • تغيير السياسة من الإعدادات بيغيّر النتيجة فورًا (مش في الواجهة بس).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const root = '/tmp/pd-perms';
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); }
};

const licenseFile = new URL('../src/license.mjs', import.meta.url).pathname;
const licenseBackup = readFileSync(licenseFile, 'utf8');
process.env.E2E_KEY_DIR = join(root, 'keys');
process.env.PHARMADESK_ALLOW_TEST_KEY = '1';

try {
  execFileSync(process.execPath, [join(repoRoot, 'scripts/make-test-keypair.mjs')], { env: process.env, stdio: 'ignore', cwd: repoRoot });
  const cfgFile = join(root, 'config.json');
  writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8808 }));
  process.env.PHARMADESK_CONFIG = cfgFile;
  execFileSync(process.execPath, [join(repoRoot, 'scripts/init-db.mjs')], { env: process.env, stdio: 'ignore', cwd: repoRoot });

  const cfg = { ...loadConfig(), port: 8808, host: '127.0.0.1' };
  const { server } = await start(cfg);
  const base = 'http://127.0.0.1:8808';
  const j = async (path, o = {}) => {
    const res = await fetch(base + path, { headers: { 'content-type': 'application/json', ...(o.headers || {}) }, ...o });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, json, text };
  };

  await j('/api/local/setup', { method: 'POST', body: JSON.stringify({ pharmacy_name: 'صيدلية الصلاحيات', branch_name: 'الفرع', owner_name: 'حسن', email: 'o@p.local', password: 'secret1234', phone: '01000000000' }) });
  const loginAs = async (email, password = 'secret1234') => {
    const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    return { cookie: (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; '), status: r.status };
  };
  const owner = await loginAs('o@p.local');
  ok('دخول المالك', owner.status === 200, String(owner.status));
  const H = { cookie: owner.cookie };
  const post = (path, body) => j(path, { method: 'POST', headers: H, body: JSON.stringify(body) });

  // موظفين
  for (const role of ['cashier', 'pharmacist', 'manager']) {
    const r = await post('/api/users', { name: role, email: `${role}@p.local`, password: 'secret1234', role });
    ok(`إنشاء ${role}`, r.status === 200, `${r.status} ${r.text.slice(0, 100)}`);
  }
  const cashier = await loginAs('cashier@p.local');
  const pharmacist = await loginAs('pharmacist@p.local');
  ok('دخول الكاشير', cashier.status === 200, String(cashier.status));
  ok('دخول الصيدلي', pharmacist.status === 200, String(pharmacist.status));

  // صنف + تشغيلة
  const prod = await post('/api/products', { name: 'صنف الصلاحيات', price_strip: 20, strips_per_box: 10, cost_strip: 12 });
  const pid = prod.json?.id;
  await post('/api/batches', { product_id: pid, batch_no: 'B1', expiry_date: '2028-01-01', qty_strips: 100, cost_strip: 12 });

  // ---- الربح: الكاشير مايشوفش رقم ----
  const dashOwner = await j('/api/dashboard', { headers: H });
  ok('المالك بيشوف الربح', dashOwner.json?.dashboard?.profit !== null && dashOwner.json?.dashboard?.profit !== undefined,
      JSON.stringify(dashOwner.json?.dashboard?.profit));
  const dashCashier = await j('/api/dashboard', { headers: { cookie: cashier.cookie } });
  ok('الكاشير مايشوفش الربح (null)', dashCashier.json?.dashboard?.profit === null, JSON.stringify(dashCashier.json?.dashboard?.profit));
  ok('الكاشير عارف إن الرقم مخفي', dashCashier.json?.dashboard?.profit_hidden === true, JSON.stringify(dashCashier.json?.dashboard?.profit_hidden));
  const dashPharm = await j('/api/dashboard', { headers: { cookie: pharmacist.cookie } });
  ok('الصيدلي مايشوفش الربح (null)', dashPharm.json?.dashboard?.profit === null, JSON.stringify(dashPharm.json?.dashboard?.profit));

  // ---- تعديل السعر: الكاشير 403 ----
  const cheap = await j('/api/checkout', {
    method: 'POST', headers: { cookie: cashier.cookie },
    body: JSON.stringify({ branch_id: 1, items: [{ product_id: pid, qty_units: 1, unit: 'strip', unit_price: 10 }], paid_cash: 10 }),
  });
  ok('الكاشير ممنوع يعدّل السعر (403)', cheap.status === 403, `${cheap.status} ${cheap.text.slice(0, 120)}`);

  // ---- تغيير السياسة: الربح للمدير والكاشير برضه ----
  // /api/settings بياخد خريطة مفتاح→قيمة مسطحة (زي شاشة الإعدادات).
  const setPolicy = await post('/api/settings', { see_profit_min_role: 'cashier' });
  ok('تغيير سياسة الربح من الإعدادات', setPolicy.status === 200, `${setPolicy.status} ${setPolicy.text.slice(0, 100)}`);
  // الإعدادات واللوحة عليهم كاش قصير في السيرفر — بنستنى ثانية ونعيد القراءة.
  let dashCashier2 = await j('/api/dashboard', { headers: { cookie: cashier.cookie } });
  for (let i = 0; i < 5 && dashCashier2.json?.dashboard?.profit === null; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    dashCashier2 = await j('/api/dashboard', { headers: { cookie: cashier.cookie } });
  }
  ok('بعد تغيير السياسة الكاشير بيشوف الربح', dashCashier2.json?.dashboard?.profit !== null, JSON.stringify(dashCashier2.json?.dashboard?.profit));

  // ---- إلغاء فاتورة: الكاشير 403 ----
  const sale = await post('/api/checkout', { branch_id: 1, items: [{ product_id: pid, qty_units: 1, unit: 'strip' }], paid_cash: 20 });
  ok('فاتورة للمالك', sale.status === 200, `${sale.status} ${sale.text.slice(0, 120)}`);
  const saleId = sale.json?.id;
  if (saleId) {
    const cancelCashier = await j(`/api/sales/${saleId}/cancel`, { method: 'POST', headers: { cookie: cashier.cookie }, body: '{}' });
    ok('الكاشير ممنوع يلغي فاتورة (403)', cancelCashier.status === 403, `${cancelCashier.status} ${cancelCashier.text.slice(0, 120)}`);
    const cancelOwner = await j(`/api/sales/${saleId}/cancel`, { method: 'POST', headers: H, body: '{}' });
    ok('المالك بيلغي فاتورة', cancelOwner.status === 200, `${cancelOwner.status} ${cancelOwner.text.slice(0, 120)}`);
  }

  // ---- (ميزة ١) تنبيهات ذكية: صلاحية قريبة + نقص + ديون ----
  await post('/api/products', { name: 'صنف قرب ينتهي', price_strip: 5, strips_per_box: 1, min_stock: 0 });
  const soon = await post('/api/products', { name: 'صنف قرب ينتهي', price_strip: 5, strips_per_box: 1 });
  const soonId = soon.json?.id;
  await post('/api/batches', { product_id: soonId, batch_no: 'EXP1', expiry_date: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10), qty_strips: 3, cost_strip: 2 });
  await post('/api/customers', { name: 'عميل مديون', phone: '01000000009', credit_limit: 500 });
  // بيع آجل بسيط عشان يبقى على العميل رصيد
  const cust = await j('/api/customers', { headers: H });
  const custId = ((cust.json?.rows || [])[0] || {}).id;
  if (custId) {
    await post('/api/checkout', { branch_id: 1, customer_id: custId, items: [{ product_id: pid, qty_units: 1, unit: 'strip' }], paid_credit: 20 });
  }
  const alertsOwner = await j('/api/alerts', { headers: H });
  ok('تنبيهات: المالك بيشوفها', alertsOwner.status === 200 && alertsOwner.json?.hidden !== true, alertsOwner.text.slice(0, 120));
  ok('تنبيهات: فيه صلاحية قريبة', (alertsOwner.json?.expiry || []).length >= 1, JSON.stringify(alertsOwner.json?.expiry || []).slice(0, 120));
  ok('تنبيهات: صف الصلاحية فيه معرّف الصنف', ((alertsOwner.json?.expiry || [])[0] || {}).product_id > 0, JSON.stringify((alertsOwner.json?.expiry || [])[0] || {}));
  ok('تنبيهات: فيه ديون عملاء', (alertsOwner.json?.debts || []).length >= 1, JSON.stringify(alertsOwner.json?.debts || []).slice(0, 120));
  await post('/api/settings', { alerts_min_role: 'owner' });
  const alertsCashier = await j('/api/alerts', { headers: { cookie: cashier.cookie } });
  ok('تنبيهات: الكاشير مخفي عنه', alertsCashier.json?.hidden === true, JSON.stringify(alertsCashier.json?.hidden));

  const mgr = await loginAs('manager@p.local');
  // ---- (بند ٤ v1.2.4) حالة النسخة الاحتياطية: المالك بس، ومن غير مسار ملف ----
  const bsAnon = await j('/api/local/backup-status');
  ok('نسخ احتياطي: بدون دخول مرفوض', bsAnon.status === 401 || bsAnon.status === 403, String(bsAnon.status));
  const bsManager = await j('/api/local/backup-status', { headers: { cookie: mgr.cookie } });
  ok('نسخ احتياطي: المدير مرفوض', bsManager.status === 401 || bsManager.status === 403, String(bsManager.status));
  const bsOwner = await j('/api/local/backup-status', { headers: H });
  ok('نسخ احتياطي: المالك بياخد الحالة', bsOwner.status === 200 && bsOwner.json?.ok === true, `${bsOwner.status} ${bsOwner.text.slice(0, 120)}`);
  ok('نسخ احتياطي: مفيش مسار ملف في الرد', !JSON.stringify(bsOwner.json || {}).includes('/'),
    JSON.stringify(bsOwner.json || {}).slice(0, 160));

  // ---- (بند ٥ v1.2.4) الربح في التقارير لغير المالك ----
  // نرجّع السياسة للافتراضي (المالك) قبل فحص إخفاء الربح.
  await post('/api/settings', { see_profit_min_role: 'owner' });
  const repOwner = await j('/api/reports?from=2000-01-01&to=2999-12-31', { headers: H });
  const repManager = await j('/api/reports?from=2000-01-01&to=2999-12-31', { headers: { cookie: mgr.cookie } });
  ok('تقارير: المالك بياخد الربح', repOwner.json?.profit != null, JSON.stringify(repOwner.json?.profit));
  ok('تقارير: المدير ممنوع من الربح', repManager.json?.profit === null, JSON.stringify(repManager.json?.profit));
  ok('تقارير: المدير ممنوع من دفتر الربح', repManager.json?.profit_ledger === null, JSON.stringify(repManager.json?.profit_ledger));
  ok('تقارير: المدير ممنوع من ربح الصنف',
    (repManager.json?.top || []).every((r) => r.profit === null), JSON.stringify((repManager.json?.top || []).slice(0, 2)));
  ok('تقارير: المدير ممنوع من ربح التشغيلة',
    (repManager.json?.byBatch || []).every((r) => r.profit === null), JSON.stringify((repManager.json?.byBatch || []).slice(0, 2)));
  ok('تقارير: profit_hidden للمدير', repManager.json?.profit_hidden === true, JSON.stringify(repManager.json?.profit_hidden));

  server.close();
} finally {
  writeFileSync(licenseFile, licenseBackup);
}

console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
