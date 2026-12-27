// حساب الصيانة ولوحة الصيانة: إنشاء، دخول، تأخير تصاعدي، صلاحيات، سجل.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';

const root = '/tmp/pd-maint';
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const cfgFile = join(root, 'config.json');
writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8802 }));
process.env.PHARMADESK_CONFIG = cfgFile;
execFileSync('node', ['scripts/init-db.mjs'], { env: process.env, stdio: 'ignore' });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); }
};

const cfg = { ...loadConfig(), port: 8802, host: '127.0.0.1' };
const { server } = await start(cfg);
process.on('uncaughtException', (e) => { console.log('FAIL uncaught', String(e && e.message || e)); try { server.close(); } catch {} process.exit(1); });
const base = 'http://127.0.0.1:8802';

const req = async (path, { method = 'GET', body, token } = {}) => {
  const headers = { 'content-type': 'application/json' };
  if (token) headers['x-maintenance-token'] = token;
  const res = await fetch(base + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};

// ---- ١) الحالة قبل الإنشاء ----
const st0 = await req('/api/local/maintenance/status');
ok('مفيش حساب صيانة أول تركيب', st0.status === 200 && st0.json?.exists === false, st0.text.slice(0, 120));
ok('الحد الأدنى لكلمة السر 12', st0.json?.min_password === 12, String(st0.json?.min_password));

// ---- ٢) التحقق من المدخلات ----
const shortPw = await req('/api/local/maintenance/setup', { method: 'POST', body: { username: 'support1', password: 'short' } });
ok('كلمة سر قصيرة مرفوضة', shortPw.status === 400 && shortPw.json?.code === 'bad_password', shortPw.text.slice(0, 120));
const badUser = await req('/api/local/maintenance/setup', { method: 'POST', body: { username: 'a b', password: 'longpassword12' } });
ok('اسم مستخدم غلط مرفوض', badUser.status === 400 && badUser.json?.code === 'bad_username', badUser.text.slice(0, 120));

// ---- ٣) الإنشاء ----
const created = await req('/api/local/maintenance/setup', { method: 'POST', body: { username: 'support1', password: 'longpassword12' } });
ok('إنشاء حساب الصيانة', created.status === 200 && created.json?.ok === true, created.text.slice(0, 120));
const dup = await req('/api/local/maintenance/setup', { method: 'POST', body: { username: 'support2', password: 'anotherpass123' } });
ok('مفيش حساب تاني', dup.status === 400 && dup.json?.code === 'already_exists', dup.text.slice(0, 120));
const st1 = await req('/api/local/maintenance/status');
ok('الحالة بقت موجود', st1.json?.exists === true && st1.json?.username === 'support1', st1.text.slice(0, 120));

// ---- ٤) الدخول والتأخير التصاعدي ----
const wrong1 = await req('/api/local/maintenance/login', { method: 'POST', body: { username: 'support1', password: 'wrong-password' } });
ok('كلمة سر غلط مرفوضة', wrong1.status === 401 && wrong1.json?.code === 'bad_credentials', wrong1.text.slice(0, 120));
const wrong2 = await req('/api/local/maintenance/login', { method: 'POST', body: { username: 'support1', password: 'wrong-password' } });
ok('التانية كمان مرفوضة', wrong2.status === 401, String(wrong2.status));
const wrong3 = await req('/api/local/maintenance/login', { method: 'POST', body: { username: 'support1', password: 'wrong-password' } });
// المحاولة التالتة بترجّع مدة الانتظار المطلوبة (401 + retry_after)، واللي
// بعدها على طول بيترفض 429 لحد ما المدة تعدّي.
ok('التالتة بتفرض تأخير', (wrong3.json?.retry_after || 0) >= 2, wrong3.text.slice(0, 160));
const wrong4 = await req('/api/local/maintenance/login', { method: 'POST', body: { username: 'support1', password: 'longpassword12' } });
ok('التأخير بيمنع حتى كلمة السر الصح', wrong4.status === 429, wrong4.text.slice(0, 160));

// ---- ٥) الدخول الصح بعد ما التأخير يخلص (بمسح المحاولات من القاعدة) ----
const { D1 } = await import('../src/d1.mjs');
const db = new D1(cfg.dbFile);
await db.prepare("DELETE FROM maintenance_attempts").run();
const login = await req('/api/local/maintenance/login', { method: 'POST', body: { username: 'support1', password: 'longpassword12' } });
ok('دخول بكلمة السر الصح', login.status === 200 && login.json?.ok === true && Boolean(login.json?.token), login.text.slice(0, 140));
const token = login.json?.token || '';
ok('اسم المستخدم بيرجع في الدخول', login.json?.username === 'support1', String(login.json?.username));
const wrongName = await req('/api/local/maintenance/login', { method: 'POST', body: { username: 'someone-else', password: 'longpassword12' } });
ok('اسم مستخدم تاني مرفوض', wrongName.status === 401, String(wrongName.status));
await db.prepare("DELETE FROM maintenance_attempts").run();

// ---- ٦) اللوحة محتاجة توكن ----
const noTok = await req('/api/local/maintenance/overview');
ok('اللوحة محتاجة توكن', noTok.status === 401 && noTok.json?.code === 'maintenance_auth', noTok.text.slice(0, 120));
const fakeTok = await req('/api/local/maintenance/overview', { token: 'fake-token' });
ok('توكن مزيف مرفوض', fakeTok.status === 401, String(fakeTok.status));

const overview = await req('/api/local/maintenance/overview', { token });
ok('اللوحة بتفتح بالتوكن', overview.status === 200 && overview.json?.ok === true, overview.text.slice(0, 160));
ok('اللوحة فيها عدادات', typeof overview.json?.counts?.products === 'number', JSON.stringify(overview.json?.counts));
ok('اللوحة فيها حالة الترخيص', overview.json?.license !== undefined, '');
ok('اللوحة فيها الأجهزة', overview.json?.devices?.limit >= 1, JSON.stringify(overview.json?.devices));
ok('اللوحة فيها نسخ احتياطية', overview.json?.backups !== undefined, '');

const backup = await req('/api/local/maintenance/backup', { method: 'POST', token });
ok('نسخة احتياطية من اللوحة', backup.status === 200 && backup.json?.ok === true, backup.text.slice(0, 140));
const check = await req('/api/local/maintenance/check', { method: 'POST', token });
ok('فحص سلامة القاعدة', check.status === 200 && check.json?.healthy === true, check.text.slice(0, 140));
const log = await req('/api/local/maintenance/log', { token });
ok('سجل عمليات الصيانة', log.status === 200 && Array.isArray(log.json?.actions) && log.json.actions.length > 0, log.text.slice(0, 140));
ok('السجل فيه محاولة دخول فاشلة', (log.json?.actions || []).some((a) => a.action === 'login' && Number(a.ok) === 0), '');

// ---- ٧) خروج ----
const out = await req('/api/local/maintenance/logout', { method: 'POST', token });
ok('خروج', out.status === 200 && out.json?.ok === true, out.text.slice(0, 120));
const afterLogout = await req('/api/local/maintenance/overview', { token });
ok('التوكن مابيشتغلش بعد الخروج', afterLogout.status === 401, String(afterLogout.status));

// ---- ٨) الاسترجاع اليدوي: مسح الحساب من السكربت ----
execFileSync('node', ['scripts/maintenance-reset.mjs', '--yes'], { env: process.env, stdio: 'ignore' });
const st2 = await req('/api/local/maintenance/status');
ok('بعد المسح الشاشة بترجع للإنشاء', st2.json?.exists === false, st2.text.slice(0, 120));
const recreate = await req('/api/local/maintenance/setup', { method: 'POST', body: { username: 'support9', password: 'brandnewpass99' } });
ok('إعادة الإنشاء من نفس الشاشة', recreate.status === 200 && recreate.json?.ok === true, recreate.text.slice(0, 120));

server.close();
console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
