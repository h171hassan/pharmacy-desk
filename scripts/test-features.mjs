// Fresh-install path: setup, login, backup, discovery.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import dgram from 'node:dgram';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';

const root = '/tmp/pd-features';
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const cfgFile = join(root, 'config.json');
writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8795 }));
process.env.PHARMADESK_CONFIG = cfgFile;
execFileSync('node', ['scripts/init-db.mjs'], { env: process.env, stdio: 'inherit' });

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); }
};

const cfg = { ...loadConfig(), port: 8795, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = 'http://127.0.0.1:8795';

const before = await (await fetch(`${base}/api/local/setup`)).json();
ok('fresh install needs setup', before.needed === true, JSON.stringify(before));

const setup = await (await fetch(`${base}/api/local/setup`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ pharmacy_name: 'صيدلية النور', branch_name: 'الفرع الرئيسي', owner_name: 'حسن', email: 'owner@nour.local', password: 'secret1234', phone: '01000000000' }),
})).json();
ok('setup creates the pharmacy', setup.ok === true && setup.pharmacy_name === 'صيدلية النور', JSON.stringify(setup));

const again = await fetch(`${base}/api/local/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pharmacy_name: 'تاني', email: 'x@y.z', password: 'secret1234' }) });
ok('setup refuses to run twice', again.status === 400, String(again.status));

const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@nour.local', password: 'secret1234' }) });
ok('owner can sign in with the new password', login.status === 200, String(login.status));
// النسخ الاحتياطي والتشخيص محتاجين جلسة دخول (زي التطبيق بالظبط).
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');

const backup = await (await fetch(`${base}/api/local/backups`, { method: 'POST', headers: { cookie } })).json();
ok('backup written and verified', backup.ok === true && backup.tables > 50, JSON.stringify(backup).slice(0, 120));
const list = await (await fetch(`${base}/api/local/backups`, { headers: { cookie } })).json();
ok('backup is listed', list.backups.length === 1, String(list.backups.length));

const probe = dgram.createSocket('udp4');
const reply = await new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), 1500);
  probe.on('message', (m) => { clearTimeout(t); resolve(m.toString('utf8')); });
  const msg = Buffer.from('PHARMADESK_DISCOVER_V1');
  probe.send(msg, 47801, '127.0.0.1');
});
probe.close();
ok('discovery answers on the LAN', !!reply && JSON.parse(reply).app === 'pharmadesk', String(reply));

server.close();
discovery.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
