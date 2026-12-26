// Updates without internet: the owner drops an installer into data/updates,
// every device on the LAN sees it and downloads it from the server.
import { readdirSync, statSync, existsSync, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const RE = /^PharmaDesk-(?:Setup-)?(\d+\.\d+\.\d+(?:\.\d+)?)\.(exe|msi|apk|zip)$/i;

export function updatesDir(dataDir, cfg = {}) {
  return cfg.updatesDir || join(dataDir, 'updates');
}

export function sha256File(file) {
  const h = createHash('sha256');
  const fd = createReadStream(file);
  return new Promise((resolve, reject) => {
    fd.on('data', (c) => h.update(c));
    fd.on('end', () => resolve(h.digest('hex')));
    fd.on('error', reject);
  });
}

export function listUpdates({ dataDir, cfg = {} }) {
  const dir = updatesDir(dataDir, cfg);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => {
      const m = name.match(RE);
      if (!m) return null;
      const file = join(dir, name);
      return { name, version: m[1], kind: m[2].toLowerCase(), file, bytes: statSync(file).size };
    })
    .filter(Boolean)
    .sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }))
    .reverse();
}

export async function latestUpdate({ dataDir, cfg = {}, current }) {
  const all = listUpdates({ dataDir, cfg });
  const latest = all[0];
  if (!latest) return { ok: true, current, available: null };
  const newer = latest.version.localeCompare(current, undefined, { numeric: true }) > 0;
  return {
    ok: true,
    current,
    available: newer
      ? { version: latest.version, kind: latest.kind, name: latest.name, bytes: latest.bytes, sha256: await sha256File(latest.file) }
      : null,
  };
}
