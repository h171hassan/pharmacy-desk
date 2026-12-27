// تقرير حسن على v1.0.7 — بنود السيرفر (التراجعات ١-٣ + البنود ٤ و٥).
// كل فحص هنا بيحاكي اللي التطبيق بيبعته بالحرف، والنتيجة PASS/FAIL برقم.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto as crypto } from 'node:crypto';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { D1 } from '../src/d1.mjs';

const root = '/tmp/pd-report107';
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const cfgFile = join(root, 'config.json');
writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8797 }));
process.env.PHARMADESK_CONFIG = cfgFile;
execFileSync('node', ['scripts/init-db.mjs'], { env: process.env, stdio: 'inherit' });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); }
};

const cfg = { ...loadConfig(), port: 8797, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = 'http://127.0.0.1:8797';

const b64 = (b) => Buffer.from(b).toString('base64');
async function hashPw(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const h = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, k, 256);
  return `pbkdf2$100000$${b64(salt)}$${b64(h)}`;
}

const post = async (path, body, cookie) => {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};
const get = async (path, cookie) => {
  const res = await fetch(base + path, { headers: cookie ? { cookie } : {} });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};

await post('/api/local/setup', {
  pharmacy_name: 'صيدلية النور', branch_name: 'الفرع الرئيسي', owner_name: 'حسن',
  email: 'owner@nour.local', password: 'secret1234', phone: '01000000000',
});
const login = await fetch(`${base}/api/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@nour.local', password: 'secret1234' }),
});
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
ok('owner login', login.status === 200, String(login.status));

// --- بيانات: مورد + صنف (٣٠ شريط/علبة) + تشغيلة + كاشير بPIN ---
const db = new D1(cfg.dbFile);
const supplier = await db.prepare(`INSERT INTO suppliers(name,active) VALUES('مورد النور',1)`).run();
const supplierId = supplier.meta.last_row_id;
const product = await db.prepare(`INSERT INTO products(name,active,strips_per_box,price_box,price_strip) VALUES('أوجمنتين ١ جم',1,30,300,12)`).run();
const productId = product.meta.last_row_id;
const batch = await db.prepare(`INSERT INTO batches(product_id,supplier_id,batch_no,expiry_date,qty_strips,cost_strip,branch_id) VALUES(?,?,'B-OLD','2028-01-01',120,8,1)`).bind(productId, supplierId).run();
const batchId = batch.meta.last_row_id;
const pinHash = await hashPw('1234');
const cashier = await db.prepare(`INSERT INTO users(name,email,password_hash,pin_hash,role,active,branch_id,tenant_id) VALUES('منى الكاشير','mona@nour.local',?,?,'cashier',1,1,1)`).bind(await hashPw('mona12345'), pinHash).run();
const cashierId = cashier.meta.last_row_id;

// ================= ١) أوامر الشراء (تراجع) =================
const po = await post('/api/purchase-orders', {
  supplier_id: supplierId,
  items: [{ product_id: productId, qty_boxes: 4, bonus_boxes: 1, cost_box: 300, batch_no: 'PO-1', expiry_date: '2029-01-01' }],
}, cookie);
ok('١) إنشاء أمر شراء بـ4 علب + بونص علبة', po.status === 200 && po.json?.ok === true, `${po.status} ${po.text.slice(0, 160)}`);
ok('١) إجمالي أمر الشراء = ١٢٠٠', Number(po.json?.total) === 1200, String(po.json?.total));
if (po.json?.id) {
  const recv = await post(`/api/purchase-orders/${po.json.id}/receive`, {}, cookie);
  ok('١) استلام أمر الشراء', recv.status === 200 && recv.json?.ok === true, `${recv.status} ${recv.text.slice(0, 160)}`);
  const newBatch = await db.prepare(`SELECT qty_strips FROM batches WHERE batch_no='PO-1'`).first();
  ok('١) التشغيلة الجديدة = (٤+١)×٣٠ = ١٥٠ شريط', Number(newBatch?.qty_strips) === 150, String(newBatch?.qty_strips));
  const sup = await db.prepare(`SELECT balance FROM suppliers WHERE id=?`).bind(supplierId).first();
  ok('١) مستحق المورد = ١٢٠٠', Math.abs(Number(sup?.balance) - 1200) < 0.01, String(sup?.balance));
}

// ================= ٢) الجرد (تراجع) =================
const st = await post('/api/stocktake/start', {}, cookie);
ok('٢) بدء الجرد للمالك', st.status === 200 && st.json?.ok === true, `${st.status} ${st.text.slice(0, 160)}`);
const stId = st.json?.id;
const stItems = await get(`/api/stocktake/items?id=${stId}`, cookie);
const stRows = stItems.json?.rows || [];
ok('٢) الجرد بيتولد ببنود من التشغيلات', stRows.length > 0, `rows=${stRows.length}`);

// مدير (مش مالك) لازم يقدر يجرد كمان.
const manager = await db.prepare(`INSERT INTO users(name,email,password_hash,role,active,branch_id,tenant_id) VALUES('مدير','mgr@nour.local',?,'manager',1,1,1)`).bind(await hashPw('mgr12345')).run();
const mgrLogin = await fetch(`${base}/api/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'mgr@nour.local', password: 'mgr12345' }),
});
const mgrCookie = (mgrLogin.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const mgrSt = await post('/api/stocktake/start', {}, mgrCookie);
ok('٢) المدير يقدر يبدأ جرد', mgrSt.status === 200 && mgrSt.json?.ok === true, `${mgrSt.status} ${mgrSt.text.slice(0, 160)}`);

if (stRows.length) {
  const line = stRows.find((r) => Number(r.batch_id) === Number(batchId)) || stRows[0];
  const beforeQty = Number((await db.prepare(`SELECT qty_strips FROM batches WHERE id=?`).bind(line.batch_id).first())?.qty_strips);
  const counted = Number(line.system_qty) - 10;
  const applied = await post('/api/stocktake/apply', { id: stId, items: [{ id: line.id, counted_qty: counted }] }, cookie);
  ok('٢) اعتماد الجرد', applied.status === 200 && applied.json?.ok === true, `${applied.status} ${applied.text.slice(0, 160)}`);
  const afterQty = Number((await db.prepare(`SELECT qty_strips FROM batches WHERE id=?`).bind(line.batch_id).first())?.qty_strips);
  ok('٢) المخزون اتحرك بالفرق (−١٠)', Math.abs(afterQty - (beforeQty - 10)) < 0.001, `${beforeQty} → ${afterQty}`);
}

// ================= ٣) الحضور (تراجع) =================
const cashierLogin = await fetch(`${base}/api/login/pin`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'mona@nour.local', pin: '1234' }),
});
const cashierCookie = (cashierLogin.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
ok('٣) الكاشير بيدخل بالPIN', cashierLogin.status === 200, String(cashierLogin.status));
const clockIn = await post('/api/attendance/clock', {}, cashierCookie);
ok('٣) تسجيل حضور بالـPIN (من غير user في الجسم)', clockIn.status === 200 && clockIn.json?.action === 'in', `${clockIn.status} ${clockIn.text.slice(0, 160)}`);
const row = await db.prepare(`SELECT user_id,clock_in,clock_out FROM attendance ORDER BY id DESC LIMIT 1`).first();
ok('٣) الحضور اتسجل للكاشير نفسه', Number(row?.user_id) === Number(cashierId), JSON.stringify(row));
const clockOut = await post('/api/attendance/clock', {}, cashierCookie);
ok('٣) تسجيل انصراف تاني', clockOut.status === 200 && clockOut.json?.action === 'out', `${clockOut.status} ${clockOut.text.slice(0, 160)}`);
// المالك بيحاول يسجل حضور باسم الكاشير من جلسة نفسه.
const ownerForCashier = await post('/api/attendance/clock', { email: 'mona@nour.local', type: 'in' }, cookie);
const cashierRows = await db.prepare(`SELECT COUNT(*) n FROM attendance WHERE user_id=?`).bind(cashierId).first();
ok('٣) مفيش حد يسجل حضور لغيره', Number(cashierRows?.n) === 1, `rows=${cashierRows?.n} status=${ownerForCashier.status}`);

// ================= ٤) 500 في الدفع الآجل =================
const creditNoCustomer = await post('/api/checkout', { paid_credit: 50, items: [] }, cookie);
ok('٤) آجل من غير عميل = 400 مش 500', creditNoCustomer.status === 400, `${creditNoCustomer.status} ${creditNoCustomer.text.slice(0, 160)}`);
const creditMissing = await post('/api/checkout', { paid_credit: 50, customer_id: 99999, items: [] }, cookie);
ok('٤) آجل لعميل مش موجود = 400 مش 500', creditMissing.status === 400, `${creditMissing.status} ${creditMissing.text.slice(0, 160)}`);

// ================= ٥) بيانات فاسدة =================
const badOffer = await post('/api/offers', { title: 'عرض', discount_percent: 'abc' }, cookie);
ok('٥) خصم عرض «abc» مرفوض 400', badOffer.status === 400, `${badOffer.status} ${badOffer.text.slice(0, 160)}`);
const bigOffer = await post('/api/offers', { title: 'عرض', discount_percent: 150 }, cookie);
ok('٥) خصم عرض ١٥٠٪ مرفوض 400', bigOffer.status === 400, `${bigOffer.status} ${bigOffer.text.slice(0, 160)}`);
const negAudit = await post('/api/audit', { qty: -5, product_id: productId }, cookie);
ok('٥) كمية سالبة في سجل المراقبة مرفوضة 400', negAudit.status === 400, `${negAudit.status} ${negAudit.text.slice(0, 160)}`);
const ghostAudit = await post('/api/audit', { qty: 5, product_id: 99999 }, cookie);
ok('٥) صنف مش موجود في سجل المراقبة مرفوض 400', ghostAudit.status === 400, `${ghostAudit.status} ${ghostAudit.text.slice(0, 160)}`);

// ================= ٦) مفيش 500 =================
const sweep = ['/api/bootstrap', '/api/products', '/api/batches', '/api/customers', '/api/suppliers', '/api/sales', '/api/attendance', '/api/stocktakes', '/api/purchase-orders', '/api/dashboard', '/api/reports', '/api/hr'];
let crashes = 0;
for (const p of sweep) {
  const r = await get(p, cookie);
  if (r.status >= 500) { crashes++; console.log('CRASH', p, r.status, r.text.slice(0, 120)); }
}
ok('٦) مفيش 500 في المسارات الأساسية', crashes === 0, `${crashes} crashes`);

server.close();
discovery.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
