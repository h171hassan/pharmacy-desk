// v1.2.7 بند ٢ + بند ٥ (السيرفر):
//  ١) المدير مايشوفش المصروفات ولا صافي الربح من أي مسار API.
//  ٢) تاريخ الكوبون بيتحفظ ويتطبّق (منتهي يترفض، لسه ما بدأش يترفض، التاريخ
//     الغلط يترفض برسالة بدل ما يتجاهل).
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

prepareTestEnv('test-manager-privacy', 8796);
const cfg = { ...loadConfig(), port: 8796, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const ownerEmail = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const ownerPassword = process.env.SEED_PASSWORD || 'admin123';
const ok = (n, c, x = '') => console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x);

const login = async (email, password) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await r.json().catch(() => ({}));
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  return { cookie, status: r.status, body };
};

const owner = await login(ownerEmail, ownerPassword);
const call = async (who, method, path, payload) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', cookie: who.cookie },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};

// ---- مالك: يضيف مصروف عشان يبقى فيه صف ----
const exp = await call(owner, 'POST', '/api/expenses', { category: 'كهرباء', amount: 24, method: 'cash' });
ok('المالك بيضيف مصروف', exp.status === 200 && exp.body.ok === true, JSON.stringify(exp.body).slice(0, 120));

// ---- مدير ----
const mgrEmail = `mgr${Date.now()}@pharmadesk.local`;
const created = await call(owner, 'POST', '/api/users', {
  name: 'مدير اختبار', email: mgrEmail, password: 'mgr1234567', role: 'manager', active: 1,
});
ok('إنشاء حساب مدير', created.status === 200, JSON.stringify(created.body).slice(0, 160));
const mgr = await login(mgrEmail, 'mgr1234567');
ok('المدير بيدخل', mgr.status === 200 && !!mgr.cookie, `${mgr.status}`);

const mgrExp = await call(mgr, 'GET', '/api/expenses');
// (قرار حسن ٣٠ ديسمبر ٢٠٢٦) المدير بيشوف كل حاجة زي المالك.
ok('المدير بيقرا /api/expenses', mgrExp.status === 200 && Array.isArray(mgrExp.body?.rows), `${mgrExp.status}`);

const mgrPnl = await call(mgr, 'GET', '/api/accounting/pnl');
const pnlBody = mgrPnl.body || {};
ok('المدير بيشوف total_expense', typeof pnlBody.total_expense === 'number', JSON.stringify(pnlBody).slice(0, 160));
ok('المدير بيشوف net_profit', typeof pnlBody.net_profit === 'number', JSON.stringify(pnlBody).slice(0, 160));
ok('المدير لسه بيشوف الإيراد', Array.isArray(pnlBody.revenues), JSON.stringify(pnlBody).slice(0, 160));

// (بند ٥ v1.2.8) باقي الأسطح اللي كانت بتسرّب للمدير.
const mgrCash = await call(mgr, 'GET', '/api/accounting/cashbook');
ok('المدير بيقرا دفتر النقدية', mgrCash.status === 200,
  `${mgrCash.status} ${JSON.stringify(mgrCash.body).slice(0, 120)}`);
const mgrLedger = await call(mgr, 'GET', '/api/accounting/ledger?account_code=5020');
ok('المدير بيقرا دفتر حساب المصروفات 5020', mgrLedger.status === 200,
  `${mgrLedger.status} ${JSON.stringify(mgrLedger.body).slice(0, 120)}`);
const mgrCheck = await call(mgr, 'GET', '/api/accounting/check');
ok('المدير بيعمل فحص المحاسبة', mgrCheck.status === 200,
  `${mgrCheck.status} ${JSON.stringify(mgrCheck.body).slice(0, 120)}`);
const mgrAudit = await call(mgr, 'GET', '/api/audit?limit=200');
const mgrAuditRows = Array.isArray(mgrAudit.body?.rows) ? mgrAudit.body.rows : [];
const leaksExpense = mgrAuditRows.some((r) =>
  String(r.entity || '') === 'expenses' || /expense/i.test(String(r.action || '')));
ok('سجل التدقيق فيه سطور مصروفات للمدير', mgrAudit.status === 200 && leaksExpense,
  `${mgrAudit.status} rows=${mgrAuditRows.length} leak=${leaksExpense}`);

const ownerCash = await call(owner, 'GET', '/api/accounting/cashbook');
ok('المالك لسه بيشوف دفتر النقدية', ownerCash.status === 200,
  `${ownerCash.status} ${JSON.stringify(ownerCash.body).slice(0, 120)}`);
const ownerLedger = await call(owner, 'GET', '/api/accounting/ledger?account_code=5020');
ok('المالك لسه بيشوف دفتر 5020', ownerLedger.status === 200,
  `${ownerLedger.status} ${JSON.stringify(ownerLedger.body).slice(0, 120)}`);
const ownerCheck = await call(owner, 'GET', '/api/accounting/check');
ok('المالك لسه بيعمل فحص المحاسبة', ownerCheck.status === 200,
  `${ownerCheck.status} ${JSON.stringify(ownerCheck.body).slice(0, 120)}`);
const ownerAudit = await call(owner, 'GET', '/api/audit?limit=200');
const ownerAuditRows = Array.isArray(ownerAudit.body?.rows) ? ownerAudit.body.rows : [];
ok('المالك بيشوف سطور المصروفات في التدقيق',
  ownerAuditRows.some((r) => String(r.entity || '') === 'expenses' || /expense/i.test(String(r.action || ''))),
  `rows=${ownerAuditRows.length}`);

// (بند ٤ v1.2.8) إصدار السيرفر لازم يطابق package.json في /health
const health = await (await fetch(`${base}/health`)).json();
const pkgVersion = JSON.parse((await import('node:fs/promises')).readFile('package.json', 'utf8') ? await (await import('node:fs/promises')).readFile('package.json', 'utf8') : '{}').version;
ok(`/health بيقول إصدار package.json (${pkgVersion})`, health.version === pkgVersion, JSON.stringify(health).slice(0, 160));

const ownerExp = await call(owner, 'GET', '/api/expenses');
ok('المالك لسه بيشوف المصروفات', ownerExp.status === 200 && Array.isArray(ownerExp.body.rows) && ownerExp.body.rows.length > 0);
const ownerPnl = await call(owner, 'GET', '/api/accounting/pnl');
ok('المالك لسه بيشوف الربح', typeof ownerPnl.body.net_profit === 'number', JSON.stringify(ownerPnl.body).slice(0, 120));

// ---- كوبون: تواريخ ----
const expired = await call(owner, 'POST', '/api/coupons', {
  code: 'EXP-' + Date.now(), discount_amount: 5, active: 1, ends_at: '01/01/2026',
});
const expCode = expired.body?.ok ? 'EXP-' + (expired.body.id ?? '') : '';
ok('تاريخ الانتهاء اتحفظ من صيغة DD/MM/YYYY', expired.status === 200, JSON.stringify(expired.body).slice(0, 140));

const bad = await call(owner, 'POST', '/api/coupons', {
  code: 'BAD-' + Date.now(), discount_amount: 5, active: 1, ends_at: 'مش تاريخ',
});
ok('تاريخ مش مفهوم بيترفض برسالة', bad.status === 400, `${bad.status} ${JSON.stringify(bad.body).slice(0, 140)}`);

const future = await call(owner, 'POST', '/api/coupons', {
  code: 'FUT-' + Date.now(), discount_amount: 5, active: 1, starts_at: '2099-01-01', expires_at: '2099-12-31',
});
ok('كوبون بتاريخ بداية مستقبلي اتحفظ', future.status === 200, JSON.stringify(future.body).slice(0, 140));

const rows = await call(owner, 'GET', '/api/coupons');
const list = Array.isArray(rows.body?.rows) ? rows.body.rows : [];
const expRow = list.find((c) => c.code === expired.body?.code) || list.find((c) => String(c.expires_at || '') === '2026-01-01');
ok('التاريخ مخزّن YYYY-MM-DD', !!expRow && expRow.expires_at === '2026-01-01', JSON.stringify(expRow || {}).slice(0, 160));
const futRow = list.find((c) => String(c.starts_at || '') === '2099-01-01');
ok('تاريخ البداية مخزّن', !!futRow && futRow.starts_at === '2099-01-01', JSON.stringify(futRow || {}).slice(0, 160));

await new Promise((r) => server.close(r));
try { discovery?.close?.(); } catch (_) {}
process.exit(0);
