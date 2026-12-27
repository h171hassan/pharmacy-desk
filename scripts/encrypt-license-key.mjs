// تشفير المفتاح الخاص لمفاتيح التفعيل وحفظه في الريبو (ملف مشفّر بس).
//
// AES-256-GCM + scrypt. العبارة السرية بتتقرا من stdin أو من
// PHARMADESK_KEY_PASSPHRASE — ومبتتكتبش في أي ملف ولا في أي لوج.
//
// الاستخدام:
//   PHARMADESK_KEY_PASSPHRASE='…' node scripts/encrypt-license-key.mjs \
//     --in /path/to/private.b64 --out secrets/license-key.enc
import { scryptSync, randomBytes, createCipheriv } from 'node:crypto';
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : null; };

const src = arg('in') || process.env.PHARMADESK_LICENSE_KEY_FILE;
const out = arg('out') || 'secrets/license-key.enc';
const pass = String(process.env.PHARMADESK_KEY_PASSPHRASE || '');
if (!src) { console.error('حدّد --in PATH (ملف المفتاح الخاص base64).'); process.exit(2); }
if (pass.length < 12) { console.error('العبارة السرية لازم ١٢ حرف على الأقل.'); process.exit(2); }

const plain = readFileSync(src, 'utf8').trim();
const salt = randomBytes(16);
const iv = randomBytes(12);
const N = 1 << 15; // 32768
const key = scryptSync(pass, salt, 32, { N, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
const cipher = createCipheriv('aes-256-gcm', key, iv);
const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
const tag = cipher.getAuthTag();

const payload = {
  v: 1,
  kdf: 'scrypt',
  N, r: 8, p: 1,
  cipher: 'aes-256-gcm',
  salt: salt.toString('base64'),
  iv: iv.toString('base64'),
  tag: tag.toString('base64'),
  data: enc.toString('base64'),
  note: 'PHL1 license private key (Ed25519 seed, base64). Decrypt with scripts/decrypt-license-key.mjs',
};
writeFileSync(out, JSON.stringify(payload, null, 1) + '\n');
try { chmodSync(out, 0o644); } catch {}
console.log('encrypted ->', out, `(${enc.length} bytes ciphertext)`);
