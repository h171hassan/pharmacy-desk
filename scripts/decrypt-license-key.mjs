// فك تشفير المفتاح الخاص من secrets/license-key.enc وطباعته على stdout.
// العبارة السرية من stdin أو PHARMADESK_KEY_PASSPHRASE — مش بتتخزن.
//
//   PHARMADESK_KEY_PASSPHRASE='…' node scripts/decrypt-license-key.mjs > /tmp/private.b64
import { scryptSync, createDecipheriv } from 'node:crypto';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : null; };
const file = arg('in') || 'secrets/license-key.enc';
const pass = String(process.env.PHARMADESK_KEY_PASSPHRASE || '');
if (!pass) { console.error('محتاج PHARMADESK_KEY_PASSPHRASE (أو stdin).'); process.exit(2); }

const box = JSON.parse(readFileSync(file, 'utf8'));
const salt = Buffer.from(box.salt, 'base64');
const iv = Buffer.from(box.iv, 'base64');
const tag = Buffer.from(box.tag, 'base64');
const key = scryptSync(pass, salt, 32, { N: box.N, r: box.r, p: box.p, maxmem: 128 * 1024 * 1024 });
const d = createDecipheriv('aes-256-gcm', key, iv);
d.setAuthTag(tag);
try {
  const out = Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]);
  process.stdout.write(out.toString('utf8').trim() + '\n');
} catch {
  console.error('العبارة السرية غلط أو الملف اتغيّر.');
  process.exit(3);
}
