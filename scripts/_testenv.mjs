// Tests run against a throwaway database on local disk (/tmp), never the
// workspace volume: SQLite WAL over a network filesystem returns disk I/O errors.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export function prepareTestEnv(name, port) {
  const root = join('/tmp', `pd-${name}`);
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  const cfgFile = join(root, 'config.json');
  writeFileSync(cfgFile, JSON.stringify({ dataDir, port, host: '127.0.0.1' }));
  process.env.PHARMADESK_CONFIG = cfgFile;
  const db = join(dataDir, 'pharmacy.db');
  if (!existsSync(db)) {
    execFileSync('node', ['scripts/init-db.mjs'], { env: process.env, stdio: 'ignore' });
    execFileSync('node', ['scripts/seed-local.mjs'], { env: process.env, stdio: 'ignore' });
  }
  return { root, dataDir, cfgFile, db };
}
