// فحوص تقرير حسن (v1.1.1 → v1.1.2) اللي بتتقاس على السيرفر نفسه.
//
// بيولّد زوج مفاتيح **اختبار** (زي هارنس المحاكي) عشان الترخيص يبقى سليم
// والبوابة (402/423) ماتحجبش الفحوص، وبعد التشغيل بيرجّع src/license.mjs زي ما
// كان — الملف ده مش بيتسلّم.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const root = '/tmp/pd-report112';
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
  writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8806 }));
  process.env.PHARMADESK_CONFIG = cfgFile;
  execFileSync(process.execPath, [join(repoRoot, 'scripts/init-db.mjs')], { env: process.env, stdio: 'ignore', cwd: repoRoot });

  const cfg = { ...loadConfig(), port: 8806, host: '127.0.0.1' };
  const { server } = await start(cfg);
  const base = 'http://127.0.0.1:8806';
  const j = async (path, o = {}) => {
    const res = await fetch(base + path, { headers: { 'content-type': 'application/json', ...(o.headers || {}) }, ...o });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  };

  await j('/api/local/setup', { method: 'POST', body: JSON.stringify({ pharmacy_name: 'صيدلية', branch_name: 'الفرع', owner_name: 'حسن', email: 'o@p.local', password: 'secret1234', phone: '01000000000' }) });
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'o@p.local', password: 'secret1234' }) });
  const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  ok('دخول المالك', login.status === 200, String(login.status));

  // تفعيل بمفتاح اختبار عشان بوابة الترخيص ماتحجبش الفحوص
  const req = await j('/api/local/license/request?plan=Y');
  const code = req.json?.request_code || '';
  const issued = execFileSync(process.execPath, [join(repoRoot, 'scripts/make-license.mjs'), '--request', code, '--pharmacy', 'صيدلية الاختبار', '--key-file', join(root, 'keys', 'private.b64'), '--register-dir', join(root, 'reg')], { env: process.env, encoding: 'utf8', cwd: repoRoot });
  const key = (issued.match(/المفتاح\s+:\s*([A-Z0-9][A-Z0-9-]+)/) || [])[1] || '';
  const act = await j('/api/local/license/activate', { method: 'POST', body: JSON.stringify({ key }) });
  console.log('INFO التفعيل بمفتاح اختبار:', act.status, act.text.slice(0, 90));

  const H = { cookie };
  const post = (path, body) => j(path, { method: 'POST', headers: H, body: JSON.stringify(body) });

  // ---- بند ٢: كوبون بنسبة خصم نصية ----
  const badCoupon = await post('/api/coupons', { code: 'BAD1', discount_percent: 'abc' });
  ok('كوبون discount_percent=abc مرفوض 400', badCoupon.status === 400, `${badCoupon.status} ${badCoupon.text.slice(0, 100)}`);
  const goodCoupon = await post('/api/coupons', { code: 'OK1', discount_percent: 10 });
  ok('كوبون سليم 10% مقبول', goodCoupon.status === 200, `${goodCoupon.status} ${goodCoupon.text.slice(0, 100)}`);

  // ---- بند ٥: بيانات فاسدة ----
  const c1 = await post('/api/customers', { name: 'أحمد', phone: '01000000001' });
  const c2 = await post('/api/customers', { name: 'محمود', phone: '01000000001' });
  ok('تليفون عميل مكرر مرفوض 400', c2.status === 400, `${c2.status} ${c2.text.slice(0, 100)}`);
  const prod = await post('/api/products', { name: 'أوجمنتين', price_box: 300, price_strip: 12, strips_per_box: 30, cost_strip: 8, controlled: 1 });
  const pid = prod.json?.id;
  ok('إنشاء صنف', prod.status === 200 && pid, `${prod.status} ${prod.text.slice(0, 100)}`);
  const badBatch = await post('/api/batches', { product_id: pid, batch_no: 'B1', expiry_date: 'abc', qty_strips: 10, cost_strip: 5 });
  ok('صلاحية تشغيلة abc مرفوضة 400', badBatch.status === 400, `${badBatch.status} ${badBatch.text.slice(0, 100)}`);
  const goodBatch = await post('/api/batches', { product_id: pid, batch_no: 'B1', expiry_date: '2028-01-01', qty_strips: 100, cost_strip: 5 });
  ok('تشغيلة بتاريخ سليم مقبولة', goodBatch.status === 200, `${goodBatch.status} ${goodBatch.text.slice(0, 100)}`);
  const bigSetting = await post('/api/settings', { key: 'x', value: 'a'.repeat(200000) });
  ok('إعداد ٢٠٠ ألف حرف مرفوض 400', bigSetting.status === 400, `${bigSetting.status} ${bigSetting.text.slice(0, 100)}`);

  // ---- بند ٣: سجل المراقبة ----
  const ctlNeg = await post('/api/controlled', { product_id: pid, qty_strips: -5 });
  ok('سجل المراقبة: كمية -5 مرفوضة 400', ctlNeg.status === 400, `${ctlNeg.status} ${ctlNeg.text.slice(0, 100)}`);
  const ctlZero = await post('/api/controlled', { product_id: pid, qty_strips: 0 });
  ok('سجل المراقبة: كمية 0 مرفوضة 400', ctlZero.status === 400, `${ctlZero.status} ${ctlZero.text.slice(0, 100)}`);
  const ctlGhost = await post('/api/controlled', { product_id: 99999, qty_strips: 5 });
  ok('سجل المراقبة: صنف 99999 مرفوض 400', ctlGhost.status === 400, `${ctlGhost.status} ${ctlGhost.text.slice(0, 100)}`);
  const ctlOk = await post('/api/controlled', { product_id: pid, qty_strips: 5 });
  ok('سجل المراقبة: كمية سليمة مقبولة', ctlOk.status === 200, `${ctlOk.status} ${ctlOk.text.slice(0, 100)}`);

  // ---- بند ٥ (تكملة): أمر شراء بكمية فلكية ----
  const sup = await post('/api/suppliers', { name: 'مورد' });
  const bigPo = await post('/api/purchase-orders', { supplier_id: sup.json?.id, items: [{ product_id: pid, qty_boxes: 999999999, cost_box: 10 }] });
  ok('أمر شراء بكمية ٩٩٩,٩٩٩,٩٩٩ مرفوض 400', bigPo.status === 400, `${bigPo.status} ${bigPo.text.slice(0, 120)}`);

  server.close();
} finally {
  writeFileSync(licenseFile, licenseBackup);
}

console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
