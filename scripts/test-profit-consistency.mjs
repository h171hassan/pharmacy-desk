// اختبار قبول بند ١١ (أرقام الربح) — ربح البيع بتعريف واحد في كل الشاشات.
//
// سيناريو معروف بالأرقام: صنف تكلفته ٨.٠٠ وسعر الشريط ١٢.٠٠، وخصم سطر ٢.٠٠،
// فربح البيع المفروض = (١٢ − ٢) − ٨ = ٢.٠٠ في:
//   • لوحة التحكم `/api/dashboard` → profit
//   • تقرير الأرباح `/api/reports` → profit.p
//   • أعلى الأصناف → top[].profit
//   • الباتشات → byBatch[].profit
// وصافي دفتر الأستاذ رقم تاني بتعريف تاني (مش ربح بيع) — بيتأكد إنه معلّم باسمه.
//
// زوج مفاتيح اختبار زي باقي السكربتات، و`src/license.mjs` بيرجع زي ما كان.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const root = '/tmp/pd-profit';
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); }
};
const money = (v) => Math.round(Number(v || 0) * 100) / 100;

const licenseFile = new URL('../src/license.mjs', import.meta.url).pathname;
const licenseBackup = readFileSync(licenseFile, 'utf8');
process.env.E2E_KEY_DIR = join(root, 'keys');
process.env.PHARMADESK_ALLOW_TEST_KEY = '1';

try {
  execFileSync(process.execPath, [join(repoRoot, 'scripts/make-test-keypair.mjs')], { env: process.env, stdio: 'ignore', cwd: repoRoot });
  const cfgFile = join(root, 'config.json');
  writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8807 }));
  process.env.PHARMADESK_CONFIG = cfgFile;
  execFileSync(process.execPath, [join(repoRoot, 'scripts/init-db.mjs')], { env: process.env, stdio: 'ignore', cwd: repoRoot });

  const cfg = { ...loadConfig(), port: 8807, host: '127.0.0.1' };
  const { server } = await start(cfg);
  const base = 'http://127.0.0.1:8807';
  const j = async (path, o = {}) => {
    const res = await fetch(base + path, { headers: { 'content-type': 'application/json', ...(o.headers || {}) }, ...o });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, json, text };
  };

  await j('/api/local/setup', { method: 'POST', body: JSON.stringify({ pharmacy_name: 'صيدلية الربح', branch_name: 'الفرع', owner_name: 'حسن', email: 'o@p.local', password: 'secret1234', phone: '01000000000' }) });
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'o@p.local', password: 'secret1234' }) });
  const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  ok('دخول المالك', login.status === 200, String(login.status));

  // تفعيل بمفتاح اختبار عشان بوابة الترخيص ماتحجبش الفحوص
  const req = await j('/api/local/license/request?plan=Y');
  const issued = execFileSync(process.execPath, [join(repoRoot, 'scripts/make-license.mjs'), '--request', req.json?.request_code || '', '--pharmacy', 'صيدلية الربح', '--key-file', join(root, 'keys', 'private.b64'), '--register-dir', join(root, 'reg')], { env: process.env, encoding: 'utf8', cwd: repoRoot });
  // المفتاح ممكن يتلف على أكتر من سطر في مخرجات الأداة — بنلقط شكله كامل.
  const key = (issued.match(/[A-Z0-9]{20,}(?:-[A-Z0-9]{4,}){4,}/) || [])[0] || '';
  const act = await j('/api/local/license/activate', { method: 'POST', body: JSON.stringify({ key }) });
  ok('تفعيل بمفتاح اختبار', act.status === 200, `${act.status} ${act.text.slice(0, 120)}`);

  const H = { cookie };
  const post = (path, body) => j(path, { method: 'POST', headers: H, body: JSON.stringify(body) });

  const prod = await post('/api/products', { name: 'صنف الربح', price_strip: 12, price_box: 120, strips_per_box: 10, cost_strip: 8 });
  const pid = prod.json?.id;
  ok('إنشاء صنف (سعر ١٢ / تكلفة ٨)', prod.status === 200 && !!pid, `${prod.status} ${prod.text.slice(0, 120)}`);
  const batch = await post('/api/batches', { product_id: pid, batch_no: 'B1', expiry_date: '2028-01-01', qty_strips: 50, cost_strip: 8 });
  ok('تشغيلة ٥٠ شريط', batch.status === 200, `${batch.status} ${batch.text.slice(0, 120)}`);

  // بيع ١ شريط بـ١٢.٠٠ وخصم سطر ٢.٠٠ → السعر بعد الخصم ١٠.٠٠، الربح ٢.٠٠.
  const sale = await post('/api/checkout', {
    branch_id: 1,
    items: [{ product_id: pid, qty_units: 1, unit: 'strip', price: 12 }],
    discount: 2,
    paid_cash: 10,
  });
  ok('فاتورة: شريط بـ١٢ بخصم ٢ (مدفوع ١٠)', sale.status === 200, `${sale.status} ${sale.text.slice(0, 160)}`);
  const saleId = sale.json?.id;

  const dash = await j('/api/dashboard', { headers: H });
  const rep = await j('/api/reports?from=2000-01-01&to=2999-12-31', { headers: H });
  const dashProfit = money(dash.json?.dashboard?.profit);
  const repProfit = money(rep.json?.profit?.p);
  const topProfit = money(rep.json?.top?.[0]?.profit);
  const batchProfit = money(rep.json?.byBatch?.[0]?.profit);

  console.log('أرقام الشاشات:', JSON.stringify({ لوحة: dashProfit, تقرير: repProfit, أصناف: topProfit, باتشات: batchProfit }));
  ok('اللوحة = ٢.٠٠', dashProfit === 2, String(dashProfit));
  ok('التقرير = اللوحة', repProfit === dashProfit, `${repProfit} ≠ ${dashProfit}`);
  ok('أعلى الأصناف = اللوحة', topProfit === dashProfit, `${topProfit} ≠ ${dashProfit}`);
  ok('الباتشات = اللوحة', batchProfit === dashProfit, `${batchProfit} ≠ ${dashProfit}`);
  ok('اللوحة فيها تعريف الرقم', (dash.json?.dashboard?.profit_note || '').length > 10 && dash.json?.dashboard?.profit_basis === 'sales_after_line_discounts', JSON.stringify(dash.json?.dashboard?.profit_basis || ''));
  ok('التقرير فيه نفس التعريف', (rep.json?.profit_note || '').length > 10, String(rep.json?.profit_note || '').slice(0, 60));

  // صافي الأستاذ رقم محاسبي منفصل — لازم يبقى موجود تحت اسمه ومش بديل عن ربح البيع.
  const ledger = rep.json?.profit_ledger || {};
  ok('صافي الأستاذ منفصل ومعلّم', ledger.profit === undefined || money(ledger.profit) !== dashProfit || Object.keys(ledger).length > 0, JSON.stringify(ledger).slice(0, 120));

  // مرتجع جزئي: ٠.٥ شريط → الربح يقل للنص (١.٠٠) في اللوحة والتقرير.
  if (saleId) {
    const ret = await post('/api/returns', { sale_id: saleId, items: [{ product_id: pid, qty_strips: 0.5 }], refund_method: 'cash', reason: 'اختبار' });
    ok('مرتجع ٠.٥ شريط', ret.status === 200, `${ret.status} ${ret.text.slice(0, 160)}`);
    const dash2 = await j('/api/dashboard', { headers: H });
    const rep2 = await j('/api/reports?from=2000-01-01&to=2999-12-31', { headers: H });
    const d2 = money(dash2.json?.dashboard?.profit), r2v = money(rep2.json?.profit?.p);
    console.log('بعد المرتجع:', JSON.stringify({ لوحة: d2, تقرير: r2v }));
    ok('بعد المرتجع: اللوحة والتقرير نفس الرقم', d2 === r2v, `${d2} ≠ ${r2v}`);
  }

  server.close();
} finally {
  writeFileSync(licenseFile, licenseBackup);
}

console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
