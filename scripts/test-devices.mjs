// حد الأجهزة (٣ افتراضيًا): السيرفر بيعدّ التثبيتات ويرفض الزيادة، والحد
// قابل للتعديل، ومفيش حذف لأي جهاز.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';

const root = '/tmp/pd-devices';
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const cfgFile = join(root, 'config.json');
writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8798 }));
process.env.PHARMADESK_CONFIG = cfgFile;
execFileSync('node', ['scripts/init-db.mjs'], { env: process.env, stdio: 'inherit' });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); }
};

const cfg = { ...loadConfig(), port: 8798, host: '127.0.0.1' };
const { server } = await start(cfg);
process.on('uncaughtException', (e) => { console.log('FAIL uncaught', String(e && e.message || e)); try { server.close(); } catch {} process.exit(1); });
const base = 'http://127.0.0.1:8798';

const req = async (path, { device, name, cookie, method = 'GET', body } = {}) => {
  const headers = { 'content-type': 'application/json' };
  if (device) headers['x-device-id'] = device;
  if (name) headers['x-device-name'] = encodeURIComponent(name);
  if (cookie) headers.cookie = cookie;
  const res = await fetch(base + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};

await req('/api/local/setup', {
  method: 'POST',
  body: { pharmacy_name: 'صيدلية الأجهزة', branch_name: 'الفرع الرئيسي', owner_name: 'حسن', email: 'owner@dev.local', password: 'secret1234', phone: '01000000000' },
});
const login = await req('/api/login', { method: 'POST', body: { email: 'owner@dev.local', password: 'secret1234' } });
const cookie = (login.json ? '' : '') || '';
const loginRes = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@dev.local', password: 'secret1234' }) });
const sessionCookie = (loginRes.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
ok('دخول المالك', loginRes.status === 200, String(loginRes.status));

// ---- ٣ أجهزة بتتسجل عادي ----
for (const id of ['INS-A', 'INS-B', 'INS-C']) {
  const r = await req('/api/license/status', { device: id, name: 'جهاز ' + id });
  ok(`جهاز ${id} اتقبل`, r.status === 200, String(r.status) + ' ' + r.text.slice(0, 120));
}

// ---- الرابع بيترفض برسالة عربي واضحة ----
const fourth = await req('/api/license/status', { device: 'INS-D', name: 'جهاز رابع' });
ok('الجهاز الرابع اترفض', fourth.status === 403, String(fourth.status));
ok('الكود device_limit', fourth.json?.code === 'device_limit', JSON.stringify(fourth.json));
ok('رسالة عربي واضحة فيها الحد', /الحد الأقصى 3 أجهزة/.test(fourth.json?.error || ''), fourth.json?.error || '');
ok('الرسالة بتقول رقم الجهاز', /الجهاز رقم 4/.test(fourth.json?.error || ''), fourth.json?.error || '');

// ---- الرفض ثابت، مش مرة واحدة ----
const again = await req('/api/license/status', { device: 'INS-D' });
ok('الرفض بيكمل مع نفس الجهاز', again.status === 403, String(again.status));

// ---- الأجهزة التلاتة لسه شغالة ----
const stillOk = await req('/api/license/status', { device: 'INS-B' });
ok('جهاز قديم متأثرش', stillOk.status === 200, String(stillOk.status));

// ---- قائمة الأجهزة للمالك ----
const list = await req('/api/local/devices', { cookie: sessionCookie });
ok('قائمة الأجهزة للمالك', list.status === 200, String(list.status) + ' ' + list.text.slice(0, 120));
ok('الحد 3', list.json?.limit === 3, String(list.json?.limit));
// (بند ٢ في تقرير v1.2.1) الجهاز المرفوض لبلوغ الحد **مش بيتسجل**، عشان ما
// يتحسبش نشط بعد إعادة تشغيل السيرفر ويعدّي الحد.
ok('٣ صفوف في السجل (المرفوض مش متسجل)', (list.json?.devices || []).length === 3, String((list.json?.devices || []).length));
// (بند 6) الرفض بسبب الحد مش حجب دائم — مفيش جهاز متوقف تلقائي.
ok('مفيش حجب تلقائي بعد الرفض', (list.json?.devices || []).filter((d) => Number(d.blocked) === 1).length === 0,
   String((list.json?.devices || []).filter((d) => Number(d.blocked) === 1).length));
const noAuth = await req('/api/local/devices');
ok('القائمة محتاجة تسجيل دخول', noAuth.status === 401, String(noAuth.status));

// ---- (بند 1) إدارة الأجهزة للمالك بس ----
const mkUser = async (role, email) => {
  await fetch(`${base}/api/users`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: sessionCookie },
    body: JSON.stringify({ name: role, email, password: 'secret1234', role }),
  });
};
await mkUser('cashier', 'cashier@dev.local');
await mkUser('manager', 'manager@dev.local');
const loginAs = async (email) => {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'secret1234' }),
  });
  return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
};
const cashierCookie = await loginAs('cashier@dev.local');
const managerCookie = await loginAs('manager@dev.local');
const cashierList = await req('/api/local/devices', { cookie: cashierCookie });
ok('الكاشير ممنوع من قائمة الأجهزة (403)', cashierList.status === 403, String(cashierList.status));
const managerList = await req('/api/local/devices', { cookie: managerCookie });
ok('المدير ممنوع من قائمة الأجهزة (403)', managerList.status === 403, String(managerList.status));
const cashierLimit = await req('/api/local/devices/limit', { cookie: cashierCookie, method: 'POST', body: { limit: 50 } });
ok('الكاشير ممنوع يرفع الحد (403)', cashierLimit.status === 403, String(cashierLimit.status));
const cashierBlock = await req('/api/local/devices/block', { cookie: cashierCookie, method: 'POST', body: { install_id: 'INS-B', blocked: true } });
ok('الكاشير ممنوع يحجب جهاز (403)', cashierBlock.status === 403, String(cashierBlock.status));

// ---- زوّد الحد لـ5 ثم افتح الجهاز الرابع ----
const raise = await req('/api/local/devices/limit', { cookie: sessionCookie, method: 'POST', body: { limit: 5 } });
ok('زوّدنا الحد لـ5', raise.status === 200 && raise.json?.limit === 5, raise.text.slice(0, 120));
// (بند 6) رفع الحد لوحده كفاية — من غير أي فك حجب يدوي.
const fourthNow = await req('/api/license/status', { device: 'INS-D' });
ok('الجهاز المرفوض دخل بعد رفع الحد', fourthNow.status === 200, String(fourthNow.status));

// ---- خفض الحد مابيشيلش أجهزة موجودة، بس بيمنع الجديد ----
const lower = await req('/api/local/devices/limit', { cookie: sessionCookie, method: 'POST', body: { limit: 2 } });
ok('نزّلنا الحد لـ2', lower.status === 200 && lower.json?.limit === 2, lower.text.slice(0, 120));
const oldStill = await req('/api/license/status', { device: 'INS-C' });
ok('جهاز قديم فضل شغال بعد خفض الحد', oldStill.status === 200, String(oldStill.status));
const fifth = await req('/api/license/status', { device: 'INS-E' });
ok('جهاز خامس اترفض', fifth.status === 403, String(fifth.status));
const badLimit = await req('/api/local/devices/limit', { cookie: sessionCookie, method: 'POST', body: { limit: 0 } });
ok('حد غير منطقي اترفض', badLimit.status === 400, String(badLimit.status));

// ---- إيقاف جهاز بيدوي ----
const blockB = await req('/api/local/devices/block', { cookie: sessionCookie, method: 'POST', body: { install_id: 'INS-B', blocked: true } });
ok('إيقاف جهاز يدوي', blockB.status === 200 && blockB.json?.blocked === true, blockB.text.slice(0, 120));
const bAfter = await req('/api/license/status', { device: 'INS-B' });
ok('الجهاز الموقوف اترفض', bAfter.status === 403, String(bAfter.status));

// ---- (بند ٢) مفيش تجاوز للحد: جهاز جديد مايدخلش والعدد كامل، وفك الحجب
// والعدد كامل بيترفض، والسجل مافيهوش صفوف شبح بتتحسب نشطة بعد إعادة التشغيل.
const listFull = await req('/api/local/devices', { cookie: sessionCookie });
const activeFull = listFull.json?.active ?? 0;
const limitFull = listFull.json?.limit ?? 0;
const rowsFull = (listFull.json?.devices || []).length;
const blockedFull = (listFull.json?.devices || []).filter((d) => Number(d.blocked)).length;
ok('السجل = نشطين + موقوفين (مفيش صف شبح)', rowsFull === activeFull + blockedFull,
    `rows=${rowsFull} active=${activeFull} blocked=${blockedFull}`);
const extraDev = await req('/api/license/status', { device: 'INS-F' });
ok('جهاز جديد مرفوض والعدد كامل', extraDev.status === 403, String(extraDev.status));
const listAfterExtra = await req('/api/local/devices', { cookie: sessionCookie });
ok('الرفض ما زادش النشطين', (listAfterExtra.json?.active ?? -1) === activeFull,
    `before=${activeFull} after=${listAfterExtra.json?.active}`);
ok('الرفض ما زادش صفوف السجل', (listAfterExtra.json?.devices || []).length === rowsFull,
    `before=${rowsFull} after=${(listAfterExtra.json?.devices || []).length}`);
const unblockFull = await req('/api/local/devices/block', { cookie: sessionCookie, method: 'POST', body: { install_id: 'INS-B', blocked: false } });
ok('فك الحجب والعدد كامل مرفوض (409)', unblockFull.status === 409, `${unblockFull.status} ${unblockFull.text.slice(0, 120)}`);
const raiseAgain = await req('/api/local/devices/limit', { cookie: sessionCookie, method: 'POST', body: { limit: activeFull + 1 } });
ok('زوّدنا الحد فوق النشطين', raiseAgain.status === 200 && raiseAgain.json?.limit === activeFull + 1, raiseAgain.text.slice(0, 80));
const unblockOk = await req('/api/local/devices/block', { cookie: sessionCookie, method: 'POST', body: { install_id: 'INS-B', blocked: false } });
ok('بعد رفع الحد فك الحجب عدّى', unblockOk.status === 200 && unblockOk.json?.blocked === false, `${unblockOk.status} ${unblockOk.text.slice(0, 120)}`);
const afterUnblock = await req('/api/license/status', { device: 'INS-B' });
ok('الجهاز اتفك حجبه ودخل', afterUnblock.status === 200, String(afterUnblock.status));

server.close();
console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
