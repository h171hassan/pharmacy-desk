// ASSETS binding shim: serves files from public/ if present, 404 otherwise.
// The local edition is used by the Flutter app only; the web UI is not shipped.
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.apk': 'application/vnd.android.package-archive',
  '.zip': 'application/zip',
};

export function makeAssets(root) {
  return {
    async fetch(input) {
      const url = new URL(typeof input === 'string' ? input : input.url);
      let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
      if (p.endsWith('/')) p += 'index.html';
      const file = join(root, p);
      try {
        const buf = await readFile(file);
        const dot = p.lastIndexOf('.');
        const type = dot >= 0 ? TYPES[p.slice(dot).toLowerCase()] || 'application/octet-stream' : 'application/octet-stream';
        return new Response(buf, { status: 200, headers: { 'content-type': type } });
      } catch {
        return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
      }
    },
  };
}
