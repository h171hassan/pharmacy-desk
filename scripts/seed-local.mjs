// Dev seed for the local edition: installation + tenant 1 + branch + owner user.
// Real onboarding (choose pharmacy name, branch, admin password) replaces this later.
import { D1 } from '../src/d1.mjs';
import { loadConfig } from '../src/env.mjs';
import { webcrypto as crypto } from 'node:crypto';

const b64 = (b) => Buffer.from(b).toString('base64');
async function hashPw(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const h = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, k, 256);
  return `pbkdf2$100000$${b64(salt)}$${b64(h)}`;
}

const cfg = loadConfig();
const db = new D1(cfg.dbFile);
const email = process.env.SEED_EMAIL || 'owner@pharmadesk.local';
const password = process.env.SEED_PASSWORD || 'admin123';
const now = new Date().toISOString();

await db.prepare(`INSERT INTO installation(id,install_id,license_uid,license_key,client_name,plan,expires_at,grandfather,activated_at,last_validated_at,grace_days)
  VALUES(1,?,?,?,?,?,?,?,?,?,14)
  ON CONFLICT(id) DO UPDATE SET license_uid=excluded.license_uid, client_name=excluded.client_name, grandfather=excluded.grandfather`)
  .bind('local-install', 'LOCAL', 'local', 'صيدلية الاختبار', 'local', '', 1, now, now).run();

await db.prepare(`INSERT INTO tenants(id,slug,name,status,plan,license_uid,expires_at,activation_required,max_devices)
  VALUES(1,?,?,?,?,?,?,0,5)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name`)
  .bind('main', 'صيدلية الاختبار', 'active', 'grandfather', 'LOCAL', '').run();

const branch = await db.prepare(`SELECT id FROM branches WHERE tenant_id=1 LIMIT 1`).first();
let branchId = branch && branch.id;
if (!branchId) {
  const r = await db.prepare(`INSERT INTO branches(name,address,phone,active,code,tenant_id) VALUES(?,?,?,1,?,1)`)
    .bind('الفرع الرئيسي', '', '', 'MN01').run();
  branchId = r.meta.last_row_id;
}

const user = await db.prepare(`SELECT id FROM users WHERE email=?`).bind(email).first();
if (!user) {
  await db.prepare(`INSERT INTO users(name,email,password_hash,role,phone,active,branch_id,tenant_id,is_super)
    VALUES(?,?,?,?,?,1,?,1,1)`)
    .bind('المالك', email, await hashPw(password), 'owner', '', branchId).run();
}
console.log(JSON.stringify({ ok: true, email, password, branchId }, null, 1));
