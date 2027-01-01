// Tests run against a throwaway database on local disk (/tmp), never the
// workspace volume: SQLite WAL over a network filesystem returns disk I/O errors.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/// كود بناء التطبيق — (v1.3.7) السيرفر بيرفض أي طلب من غير هيدر x-app-code
/// صحيح، فكل اختبارات الـAPI بتبعت الهيدر تلقائيًا من هنا (إلا اللي بيحدده
/// بنفسه، زي اختبار بوابة التحديث نفسه).
export function appBuildCode() {
  const pub = readFileSync(new URL('../app/pubspec.yaml', import.meta.url), 'utf8');
  const m = pub.match(/^version:\s*\S+\+(\d+)/m);
  return m ? Number(m[1]) : 0;
}

let fetchPatched = false;
function patchFetchOnce() {
  if (fetchPatched) return;
  fetchPatched = true;
  const original = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (!headers.has('x-app-code')) headers.set('x-app-code', String(appBuildCode()));
    return original(input, { ...init, headers });
  };
}

export function prepareTestEnv(name, port) {
  patchFetchOnce();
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
