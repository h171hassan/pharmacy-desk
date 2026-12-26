// End-to-end: login against the local server, then read the session context.
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';
import { prepareTestEnv } from './_testenv.mjs';

prepareTestEnv('smoke-local', 8798);
const cfg = { ...loadConfig(), port: 8798, host: '127.0.0.1' };
const { server, discovery } = await start(cfg);
const base = `http://127.0.0.1:${cfg.port}`;
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';

const login = await fetch(`${base}/api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const lbody = await login.text();
console.log('login', login.status, lbody.slice(0, 200));

const ctx = await fetch(`${base}/api/bootstrap`, { headers: { cookie } });
console.log('bootstrap', ctx.status, (await ctx.text()).slice(0, 300));

const prods = await fetch(`${base}/api/products`, { headers: { cookie } });
console.log('products', prods.status, (await prods.text()).slice(0, 200));

server.close();
discovery.close();
process.exit(0);
