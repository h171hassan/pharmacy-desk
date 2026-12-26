// One server per database. Two servers writing the same SQLite file is the
// fastest way to corrupt a pharmacy's books.
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';

export function acquireLock(lockFile) {
  if (existsSync(lockFile)) {
    const pid = Number(readFileSync(lockFile, 'utf8').trim());
    if (pid && pid !== process.pid) {
      try {
        process.kill(pid, 0);
        return { ok: false, pid };
      } catch {
        // stale lock from a crash or a reboot
      }
    }
  }
  writeFileSync(lockFile, String(process.pid));
  const release = () => {
    try {
      if (existsSync(lockFile) && readFileSync(lockFile, 'utf8').trim() === String(process.pid)) rmSync(lockFile);
    } catch {}
  };
  process.on('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { release(); process.exit(0); });
  return { ok: true, release };
}
