// PharmaDesk local server: HTTP -> worker bundle (fetch handler) with a D1 shim.
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { loadConfig, makeEnv } from './env.mjs';

// --- Cloudflare globals the bundle may touch -------------------------------
if (!globalThis.caches) {
  const store = new Map();
  const cache = {
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      const hit = store.get(key);
      return hit ? new Response(hit.body, { headers: hit.headers }) : undefined;
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      const body = Buffer.from(await res.arrayBuffer());
      store.set(key, { body, headers: Object.fromEntries(res.headers) });
    },
    async delete(req) {
      const key = typeof req === 'string' ? req : req.url;
      return store.delete(key);
    },
  };
  globalThis.caches = { default: cache, async open() { return cache; } };
}

// Cloud-only endpoints. The local edition has no cloud, no tenant admin,
// no push, no Telegram and no app store.
const BLOCKED = [
  /^\/api\/tenants(\/|$)/,
  /^\/api\/admin(\/|$)/,
  /^\/api\/licenses?(\/|$)/,
  /^\/api\/license\/(activate|activations|validate)(\/|$)/,
  /^\/api\/app\/(version|releases|upload|plans)(\/|$)/,
  /^\/api\/device-token(\/|$)/,
  /^\/api\/push(\/|$)/,
  /^\/api\/telegram(\/|$)/,
  /^\/api\/online-orders(\/|$)/,
  /^\/api\/rx-requests(\/|$)/,
  /^\/api\/complaints(\/|$)/,
  /^\/api\/delivery_agents(\/|$)/,
];

export async function start(cfg = loadConfig()) {
  const { default: worker } = await import('../vendor/worker.js');
  const env = makeEnv(cfg);
  const ctx = { waitUntil: (p) => { Promise.resolve(p).catch(() => {}); }, passThroughOnException() {} };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname === '/health') {
        const body = JSON.stringify({ ok: true, edition: 'local', version: '0.1.0' });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(body);
      }
      if (BLOCKED.some((re) => re.test(url.pathname))) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, code: 'not_in_local_edition', error: 'المسار ده مش موجود في النسخة المحلية' }));
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
        else if (v !== undefined) headers.set(k, v);
      }
      const request = new Request(url.toString(), {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      });
      const response = await worker.fetch(request, env, ctx);
      const out = Buffer.from(await response.arrayBuffer());
      const h = {};
      response.headers.forEach((v, k) => { h[k] = v; });
      res.writeHead(response.status, h);
      res.end(out);
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: String(e && e.message || e) }));
    }
  });

  // Worker's scheduled handler (cleanup jobs). Run hourly; it self-gates on 22:00 UTC.
  const timer = setInterval(() => {
    if (typeof worker.scheduled === 'function') {
      worker.scheduled({ scheduledTime: Date.now(), cron: '0 * * * *' }, env, ctx);
    }
  }, 60 * 60 * 1000);
  timer.unref?.();

  await new Promise((ok) => server.listen(cfg.port, cfg.host, ok));
  return { server, env, cfg };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = loadConfig();
  if (!existsSync(cfg.dbFile)) {
    console.error('قاعدة البيانات مش موجودة. شغّل: npm run init-db');
    process.exit(1);
  }
  const { server } = await start(cfg);
  console.log(`PharmaDesk local server on http://${cfg.host}:${cfg.port}  (db: ${cfg.dbFile})`);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
}
