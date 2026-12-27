// Runs before every push: the repo is public, so a leaked secret is permanent.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
const RULES = [
  { name: 'private key block', re: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'GitHub token', re: /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/ },
  { name: 'AWS key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/, allow: ['app/android/app/google-services.json'] },
  { name: 'Telegram bot token', re: /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/ },
  { name: 'Cloudflare token', re: /\b[A-Za-z0-9_-]{40}\b/, only: /\.(json|yml|yaml|env)$/ },
  { name: 'hardcoded password', re: /(password|passwd|secret)\s*[:=]\s*['"][^'"\s]{6,}['"]/i, allow: ['scripts/seed-local.mjs', 'scripts/test-', 'app/test/', 'test/', 'scripts/e2e-run.sh'] },
];

const hits = [];
for (const f of files) {
  if (/\.(png|jpg|jpeg|gif|webp|ttf|otf|woff2?|apk|zip|exe|jar|db)$/i.test(f)) continue;
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  for (const rule of RULES) {
    if (rule.only && !rule.only.test(f)) continue;
    if (rule.allow && rule.allow.some((a) => f === a || f.startsWith(a))) continue;
    const m = text.match(rule.re);
    if (m) hits.push(`${f}: ${rule.name} -> ${m[0].slice(0, 12)}…`);
  }
}
if (hits.length) {
  console.error('ممنوع الدفع: فيه حاجة شكلها سر:');
  for (const h of hits) console.error(' -', h);
  process.exit(1);
}
console.log(`clean: ${files.length} ملف، مفيش أسرار`);

// --- سلامة الملف المشحون: الهاش لازم يطابق vendor/worker.sha256 -----------
{
  const worker = 'vendor/worker.js';
  const stamp = 'vendor/worker.sha256';
  if (existsSync(worker) && existsSync(stamp)) {
    const hash = (await import('node:crypto')).createHash('sha256').update(readFileSync(worker)).digest('hex');
    const want = readFileSync(stamp, 'utf8').trim().split(/\s+/)[0];
    if (hash !== want) {
      console.log(`مشكلة: ${worker} اتغير (${hash.slice(0, 12)}…) ومش مطابق لـ${stamp} (${want.slice(0, 12)}…).`);
      process.exitCode = 1;
    } else {
      console.log('worker: الهاش مطابق');
    }
  }
}
