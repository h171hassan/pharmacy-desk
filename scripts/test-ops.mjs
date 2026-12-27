// Operational pieces: single-instance lock and LAN update discovery.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { start, VERSION } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { latestUpdate } from '../src/updates.mjs';

const root = '/tmp/pd-ops';
rmSync(root, { recursive: true, force: true });
mkdirSync(join(root, 'data'), { recursive: true });
const cfgFile = join(root, 'config.json');
writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8792 }));
process.env.PHARMADESK_CONFIG = cfgFile;
execFileSync('node', ['scripts/init-db.mjs'], { env: process.env, stdio: 'ignore' });

let pass = 0;
let fail = 0;
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); };

const cfg = { ...loadConfig(), port: 8792, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = 'http://127.0.0.1:8792';

// update: no file yet
const none = await (await fetch(`${base}/api/local/update`)).json();
ok('no update available on a clean install', none.available === null, JSON.stringify(none));

// drop an installer and ask again
const dir = join(cfg.dataDir, 'updates');
mkdirSync(dir, { recursive: true });
// «أحدث» بتتحسب من الإصدار الحالي نفسه، مش رقم ثابت — وإلا الاختبار يتكسر
// كل ما نرفع الإصدار.
const parts = String(VERSION).split('.').map((n) => Number(n) || 0);
const NEWER = `${parts[0]}.${(parts[1] || 0) + 1}.0`;
const OLDER = `${parts[0]}.${Math.max(0, (parts[1] || 0) - 1)}.${Math.max(0, (parts[2] || 0) - 1)}`;
writeFileSync(join(dir, `PharmaDesk-Setup-${NEWER}.exe`), 'fake installer bytes');
const avail = await (await fetch(`${base}/api/local/update`)).json();
ok('newer installer detected', avail.available?.version === NEWER, JSON.stringify(avail));
ok('installer has a sha256', /^[0-9a-f]{64}$/.test(avail.available?.sha256 || ''), avail.available?.sha256);
const dl = await fetch(`${base}/api/local/update/file`);
ok('installer downloads from the server', dl.status === 200 && (await dl.text()) === 'fake installer bytes');

// old version must not be offered as an update
writeFileSync(join(dir, `PharmaDesk-Setup-${OLDER}.exe`), 'old');
const stillNew = await latestUpdate({ dataDir: cfg.dataDir, cfg, current: '0.1.0' });
ok('older installers are ignored', stillNew.available?.version === NEWER, JSON.stringify(stillNew.available));

server.close();
discovery.close();

// lock: a second process on the same data dir must refuse to start
const second = execFileSync('node', ['-e', `
  process.env.PHARMADESK_CONFIG = ${JSON.stringify(cfgFile)};
  const { start } = await import('./src/server.mjs');
  try { await start({ ...(await import('./src/env.mjs')).loadConfig(), port: 8791, host: '127.0.0.1' }); console.log('STARTED'); }
  catch (e) { console.log('ERR', e.message); }
`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
ok('second instance on the same database is refused', !second.includes('STARTED'), second.slice(0, 120));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
