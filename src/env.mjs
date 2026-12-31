// Runtime environment for the worker bundle.
// Cloudflare bindings become local objects; secrets stay empty on purpose.
import { D1 } from './d1.mjs';
import { makeAssets } from './assets.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function loadConfig() {
  const file = process.env.PHARMADESK_CONFIG || join(ROOT, 'config', 'server.json');
  let cfg = {};
  if (existsSync(file)) cfg = JSON.parse(readFileSync(file, 'utf8'));
  const data = cfg.dataDir || join(ROOT, 'data');
  return {
    host: process.env.PHARMADESK_HOST || cfg.host || '0.0.0.0',
    port: Number(process.env.PHARMADESK_PORT || cfg.port || 8787),
    dataDir: data,
    dbFile: cfg.dbFile || join(data, 'pharmacy.db'),
    filesDbFile: cfg.filesDbFile || join(data, 'files.db'),
    publicDir: cfg.publicDir || join(ROOT, 'public'),
    tenantId: Number(cfg.tenantId || 1),
    // (بند ٧ v1.3.6) كان بيقع من loadConfig فرفع الإصدار من الملف مش شغال.
    settingsVersion: Number(cfg.settingsVersion || 0),
  };
}

export function makeEnv(cfg) {
  const env = {
    DB: new D1(cfg.dbFile),
    FILES: new D1(cfg.filesDbFile),
    ASSETS: makeAssets(cfg.publicDir),
    tenant_id: cfg.tenantId,
    // Secrets from the cloud edition are intentionally absent.
    TELEGRAM_BOT_TOKEN: '',
    TELEGRAM_BOT_USERNAME: '',
    TELEGRAM_WEBHOOK_SECRET: '',
    FCM_PROJECT_ID: '',
    FCM_CLIENT_EMAIL: '',
    FCM_PRIVATE_KEY: '',
    LICENSE_PRIVATE_KEY: '',
    SETTINGS_ENC_KEY: '',
    UPLOAD_OIDC_AUDIENCE: '',
    UPLOAD_GITHUB_REPO: '',
  };
  return env;
}
