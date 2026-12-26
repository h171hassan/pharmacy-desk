// Server log file: the console disappears when the server runs as a startup
// task, so support needs a file they can ask the pharmacy to send.
//
// One file per day, rotated by size, keeping the newest few.
import { appendFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const LOG_PREFIX = 'server-';
export const MAX_BYTES = 5 * 1024 * 1024;
export const KEEP_FILES = 5;

export function logDir(dataDir) {
  return join(dataDir, 'logs');
}

function dayStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

export function logFile(dataDir, at = new Date()) {
  return join(logDir(dataDir), `${LOG_PREFIX}${dayStamp(at)}.log`);
}

function rotate(dataDir, file) {
  try {
    if (!existsSync(file) || statSync(file).size < MAX_BYTES) return;
    const parts = file.split(/[\\/]/);
    const name = parts.pop();
    const dir = parts.join('/');
    let n = 1;
    while (existsSync(join(dir, `${name}.${n}`))) n++;
    renameSync(file, join(dir, `${name}.${n}`));
  } catch {}
}

function prune(dataDir) {
  try {
    const dir = logDir(dataDir);
    const files = readdirSync(dir)
      .filter((f) => f.startsWith(LOG_PREFIX) && f.endsWith('.log'))
      .sort();
    for (const old of files.slice(0, Math.max(0, files.length - KEEP_FILES))) {
      rmSync(join(dir, old), { force: true });
    }
  } catch {}
}

const line = (level, args) => {
  const text = args
    .map((a) => {
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch { return String(a); }
    })
    .join(' ');
  return `${new Date().toISOString()} ${level} ${text}\n`;
};

/// Writes every console.log/warn/error to the log file as well.
export function installLogger(dataDir) {
  const dir = logDir(dataDir);
  mkdirSync(dir, { recursive: true });
  const write = (level, args) => {
    try {
      const file = logFile(dataDir);
      rotate(dataDir, file);
      appendFileSync(file, line(level, args));
    } catch {
      // القرص مليان أو مقفول: السيرفر يكمل شغله من غير لوج.
    }
  };
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = (...a) => { original.log(...a); write('INFO ', a); };
  console.warn = (...a) => { original.warn(...a); write('WARN ', a); };
  console.error = (...a) => { original.error(...a); write('ERROR', a); };
  prune(dataDir);
  const file = logFile(dataDir);
  process.on('uncaughtException', (e) => {
    console.error('uncaught', e && e.stack ? e.stack : String(e));
  });
  process.on('unhandledRejection', (e) => {
    console.error('unhandled rejection', e && e.stack ? e.stack : String(e));
  });
  return { dir, file };
}

export function listLogs(dataDir) {
  try {
    const dir = logDir(dataDir);
    return readdirSync(dir)
      .filter((f) => f.startsWith(LOG_PREFIX))
      .sort()
      .reverse()
      .map((f) => ({ file: join(dir, f), bytes: statSync(join(dir, f)).size }));
  } catch {
    return [];
  }
}
