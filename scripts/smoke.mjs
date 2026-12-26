// Boot the local server and check that the bundle answers.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';

const cfg = { ...loadConfig(), port: 8799, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;

async function hit(path, init) {
  const res = await fetch(base + path, init);
  const text = await res.text();
  return { path, status: res.status, body: text.slice(0, 220).replace(/\s+/g, ' ') };
}

const checks = [
  ['/health'],
  ['/api/context'],
  ['/api/license/status'],
  ['/api/bootstrap'],
  ['/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'x@y.z', password: 'nope' }) }],
  ['/api/products'],
  ['/api/tenants'],
];
let fail = 0;
for (const [p, init] of checks) {
  const r = await hit(p, init);
  const crashed = r.status === 500;
  if (crashed) fail++;
  console.log(`${crashed ? 'CRASH' : 'ok   '} ${r.status} ${r.path} :: ${r.body}`);
}
server.close();
discovery.close();
process.exit(fail ? 1 : 0);
