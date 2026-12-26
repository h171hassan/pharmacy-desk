// Backup + restore: both databases travel together, and a restore puts the
// pharmacy back exactly at the backup, keeping a safety copy of what was there.
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

rmSync('/tmp/pd-test-backup', { recursive: true, force: true });
const env = prepareTestEnv('test-backup', 8795);
const cfg = { ...loadConfig(), port: 8795, host: '127.0.0.1' };
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); if (!c) process.exitCode = 1; };

let running = await start(cfg);
let base = `http://127.0.0.1:${cfg.port}`;
const login = await fetch(`${base}/api/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@pharmadesk.local', password: 'admin123' }),
});
let cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const post = async (p, b) => {
  const res = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b || {}) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const get = async (p) => (await fetch(base + p, { headers: { cookie } })).json();

const before = await post('/api/products', { name: 'صنف قبل النسخة ' + Date.now(), price_box: 10, price_strip: 1, strips_per_box: 10, active: 1 });
ok('product before backup created', before.status < 300 && before.body.id, JSON.stringify(before.body).slice(0, 120));
const beforeId = before.body.id;

const backup = await post('/api/local/backups');
ok('backup ok', backup.body.ok === true, JSON.stringify(backup.body).slice(0, 200));
ok('backup includes the files database', !!backup.body.files && backup.body.files.ok === true, JSON.stringify(backup.body.files));
ok('backup files exist on disk', existsSync(backup.body.file) && existsSync(backup.body.files.file), `${backup.body.file} / ${backup.body.files?.file}`);
ok('retention says 14', backup.body.keep === 14, String(backup.body.keep));

const list = await get('/api/local/backups');
ok('backup list shows one copy with its files', list.backups.length === 1 && !!list.backups[0].files, JSON.stringify(list.backups).slice(0, 200));

const diag = await get('/api/local/diagnostics');
ok('diagnostics reports the log file', !!diag.logs && !!diag.logs.latest, JSON.stringify(diag.logs));
ok('diagnostics reports backup keep = 14', diag.backups.keep === 14, String(diag.backups.keep));

const after = await post('/api/products', { name: 'صنف بعد النسخة ' + Date.now(), price_box: 10, price_strip: 1, strips_per_box: 10, active: 1 });
ok('product after backup created', after.status < 300 && after.body.id, JSON.stringify(after.body).slice(0, 120));
const afterId = after.body.id;

running.server.close();
running.discovery.close();
await new Promise((r) => setTimeout(r, 300));

let restored = null;
try {
  restored = execFileSync('node', ['scripts/restore.mjs', '--backup', backup.body.file], {
    env: { ...process.env, PHARMADESK_CONFIG: env.cfgFile },
    encoding: 'utf8',
  });
  console.log('   restore ->', restored.trim().split('\n')[0]);
} catch (e) {
  console.log('   restore failed ->', String(e.stdout || '') + String(e.stderr || ''));
}
ok('restore command succeeded', !!restored && restored.includes('تم الاسترجاع'), String(restored).slice(0, 200));

// السيرفر القديم لسه ماسك الملف في نفس العملية، فبنقرا الملف المسترجع
// بـconnection جديد — نفس اللي بيحصل لما السيرفر يقوم تاني.
const { DatabaseSync } = await import('node:sqlite');
const restoredDb = new DatabaseSync(cfg.dbFile);
const rows = restoredDb.prepare('SELECT id, name FROM products ORDER BY id').all();
restoredDb.close();
const ids = rows.map((r) => Number(r.id));
ok('product from before the backup is back', ids.includes(Number(beforeId)), JSON.stringify(ids));
ok('product created after the backup is gone', !ids.includes(Number(afterId)), JSON.stringify(ids));
const safety = execFileSync('node', ['-e', `
  const { readdirSync } = require('node:fs');
  const { join } = require('node:path');
  console.log(readdirSync(join('${env.dataDir}', 'backups')).join(','));
`], { encoding: 'utf8' }).trim();
ok('a safety copy of the pre-restore state was kept', safety.includes('prerestore'), safety);

running.server.close();
running.discovery.close();
console.log(process.exitCode ? '\nFAILED' : '\nall good');
setTimeout(() => process.exit(process.exitCode || 0), 200);
