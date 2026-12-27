// First-run setup: the local edition has no pharmacy directory and no owner
// account, so the cashier machine creates its own pharmacy, branch and admin.
import { webcrypto as crypto } from 'node:crypto';

const b64 = (b) => Buffer.from(b).toString('base64');

export async function hashPassword(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const h = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, k, 256);
  return `pbkdf2$100000$${b64(salt)}$${b64(h)}`;
}

export async function setupState(db) {
  const users = await db.prepare('SELECT count(*) AS n FROM users').first();
  const tenant = await db.prepare('SELECT name, slug, code FROM tenants WHERE id=1').first();
  return {
    ok: true,
    needed: Number(users?.n || 0) === 0,
    pharmacy_name: tenant?.name || '',
    slug: tenant?.slug || 'main',
    code: tenant?.code || '',
    users: Number(users?.n || 0),
  };
}

const bad = (error, code = 'invalid') => ({ ok: false, code, error });

export async function runSetup(db, input) {
  const state = await setupState(db);
  if (!state.needed) return bad('الصيدلية متظبطة بالفعل على الجهاز ده', 'already_setup');

  const name = String(input.pharmacy_name || '').trim();
  const branchName = String(input.branch_name || '').trim() || 'الفرع الرئيسي';
  const ownerName = String(input.owner_name || '').trim() || 'المالك';
  const email = String(input.email || '').trim().toLowerCase();
  const password = String(input.password || '');
  const phone = String(input.phone || '').trim();

  if (name.length < 2) return bad('اسم الصيدلية مطلوب');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad('بريد المالك غير صحيح');
  if (password.length < 10) return bad('كلمة المرور لازم ١٠ حروف أو أكثر');

  // كود الصيدلية بيبدأ بيه رقم الفاتورة والباركود، فلازم لاتيني: بناخد أول
  // حرفين لاتينيين من الاسم، ولو الاسم عربي بالكامل بنستخدم PH.
  const latin = name.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const autoCode = (latin.slice(0, 2) || 'PH') + '01';
  const code = (input.code || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || autoCode;
  const now = new Date().toISOString();

  await db.prepare(`INSERT INTO tenants(id,slug,name,status,plan,license_uid,expires_at,activation_required,max_devices,code)
    VALUES(1,?,?,?,?,?,?,0,5,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, code=excluded.code`)
    .bind('main', name, 'active', 'local', 'LOCAL', '', code).run();

  const b = await db.prepare('INSERT INTO branches(name,address,phone,active,code,tenant_id) VALUES(?,?,?,1,?,1)')
    .bind(branchName, String(input.address || '').trim(), phone, code + '-B1').run();
  const branchId = b.meta.last_row_id;

  // is_super=0 مقصود: النسخة المحلية مالهاش «مالك عام». المالك هنا مالك صيدلية
  // (role='owner') بس، ولو اتحط 1 الواجهة بتعامله كمالك عام وترفض تدخله.
  const u = await db.prepare(`INSERT INTO users(name,email,password_hash,role,phone,active,branch_id,tenant_id,is_super)
    VALUES(?,?,?,?,?,1,?,1,0)`)
    .bind(ownerName, email, await hashPassword(password), 'owner', phone, branchId).run();

  await db.prepare(`INSERT INTO installation(id,install_id,license_uid,client_name,plan,expires_at,grandfather,activated_at,last_validated_at,grace_days)
    VALUES(1,?,?,?,?,?,1,?,?,14)
    ON CONFLICT(id) DO UPDATE SET client_name=excluded.client_name, activated_at=excluded.activated_at`)
    .bind('local-install', 'LOCAL', name, 'local', '', now, now).run();

  const settings = [
    ['pharmacy_name', name],
    ['pharmacy_code', code],
    ['currency', 'EGP'],
    ['setup_completed_at', now],
  ];
  for (const [k, v] of settings) {
    await db.prepare('INSERT INTO settings(tenant_id,key,value) VALUES(1,?,?) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value')
      .bind(k, v).run();
  }

  return { ok: true, pharmacy_name: name, branch_id: branchId, user_id: u.meta.last_row_id, email, code };
}
