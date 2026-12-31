// (v1.3.5) الوضع الإجباري على آخر نسخة + إصدار شكل الإعدادات (مسح الكاش القديم).
//   - /api/local/update بيرجّع latest_version وmin_version وsettings_version
//     وdownload_url — وده اللي التطبيق بيقفل عليه قبل أي شاشة.
//   - لو في مثبّت أحدث في data/updates، الأجهزة بتتحوّل عليه ولينك التنزيل
//     يبقى ملف السيرفر نفسه.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

rmSync('/tmp/pd-test-v135', { recursive: true, force: true });
prepareTestEnv('test-v135', 8798);
const cfg = { ...loadConfig(), port: 8798, host: '127.0.0.1' };
const { server } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
let fail = 0;
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) fail++; };

const VER = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const get = async (path) => {
  const r = await fetch(base + path);
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
};

// ---------- الرد الأساسي ----------
const upd = await get('/api/local/update');
ok('الـendpoint بيرد 200', upd.status === 200, `${upd.status}`);
ok(`current = ${VER}`, String(upd.body?.current || '') === VER, JSON.stringify(upd.body).slice(0, 160));
ok(`latest_version = ${VER}`, String(upd.body?.latest_version || '') === VER, String(upd.body?.latest_version));
ok('min_version = latest_version (الوضع الإجباري)', String(upd.body?.min_version || '') === String(upd.body?.latest_version || ''), JSON.stringify(upd.body).slice(0, 160));
ok('settings_version رقم موجب', Number(upd.body?.settings_version) > 0, String(upd.body?.settings_version));
ok('download_url موجود', String(upd.body?.download_url || '').trim().length > 0, String(upd.body?.download_url));
ok('مفيش مثبّت على السيرفر → اللينك صفحة الإصدار',
  String(upd.body?.download_url || '').includes('releases/tag/v'), String(upd.body?.download_url));

// ---------- مثبّت أحدث على السيرفر ----------
const updDir = join(cfg.dataDir, 'updates');
mkdirSync(updDir, { recursive: true });
writeFileSync(join(updDir, 'PharmaDesk-Setup-9.9.9.exe'), 'dummy-installer');
const upd2 = await get('/api/local/update');
ok('مثبّت أحدث بيرفع latest_version', String(upd2.body?.latest_version || '') === '9.9.9', String(upd2.body?.latest_version));
ok('min_version بيتبع أحدث نسخة', String(upd2.body?.min_version || '') === '9.9.9', String(upd2.body?.min_version));
ok('اللينك بقى ملف السيرفر', String(upd2.body?.download_url || '') === '/api/local/update/file', String(upd2.body?.download_url));
ok('اسم الملف راجع', String(upd2.body?.download_name || '') === 'PharmaDesk-Setup-9.9.9.exe', String(upd2.body?.download_name));
ok('ملف التحديث بيتحمّل فعلًا', (await fetch(base + '/api/local/update/file')).status === 200, 'file endpoint');

// ---------- الحالة قبل الملف (لازم ترجع زي ما كانت) ----------
rmSync(updDir, { recursive: true, force: true });
const upd3 = await get('/api/local/update');
ok('بعد شيل الملف رجع لإصدار السيرفر', String(upd3.body?.latest_version || '') === VER, String(upd3.body?.latest_version));

console.log(`\n${fail ? fail + ' فشل' : 'كله نجح'}`);
server.close();
process.exit(fail ? 1 : 0);
