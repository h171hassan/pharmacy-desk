// PHL1 conformance against the license team's vectors + trial/lock behaviour.
import { readFileSync } from 'node:fs';
import { deviceCodeFromFingerprint, verifyLicense, RESULT, LicenseStore } from '../src/license.mjs';
import { D1 } from '../src/d1.mjs';
import { loadConfig } from '../src/env.mjs';

const vectors = JSON.parse(readFileSync(new URL('../test/fixtures/phl1-vectors.json', import.meta.url), 'utf8'));
let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
};

for (const v of vectors.vectors) {
  if (v.fingerprint_string) {
    const code = deviceCodeFromFingerprint(v.fingerprint_string);
    ok(`device code ${v.name}`, code === v.device_code, `${code} != ${v.device_code}`);
  }
  // مفتاح «جهاز تاني» لازم يتجرّب على بصمة مش بصمته، وإلا هيعدّي صح.
  const refFp = vectors.vectors[0].fingerprint_string;
  const fpToUse = v.expected_reason === 'DEVICE_MISMATCH' ? refFp : (v.fingerprint_string || refFp);
  const check = verifyLicense(v.license, fpToUse);
  if (v.expected === 'VALID') ok(`verify ${v.name}`, check.code === RESULT.OK, check.code);
  else ok(`reject ${v.name} (${v.expected_reason})`, check.code === (v.expected_reason || RESULT.DEVICE_MISMATCH), check.code);
}

// tampered key: flip one character
const good = vectors.vectors[0];
const tampered = good.license.slice(0, 20) + (good.license[20] === 'A' ? 'B' : 'A') + good.license.slice(21);
ok('tampered key rejected', verifyLicense(tampered, good.fingerprint_string).code !== RESULT.OK, 'accepted a tampered key');

// trial + lock
const cfg = loadConfig();
const db = new D1(cfg.dbFile);
const store = new LicenseStore(db, cfg.dataDir);
const fp = vectors.vectors[0].fingerprint_string;
const fresh = await store.status(fp);
ok('trial starts at 14 days', fresh.trial.days_left === 14, String(fresh.trial.days_left));
ok('fresh install is not locked', fresh.locked === false);

const old = new Date(Date.now() - 20 * 86400000).toISOString();
await store.setSetting('trial_started_at', old);
store.writeFileState({ ...store.readFileState(), trial_started_at: old });
const expired = await store.status(fp);
ok('trial expires and locks', expired.locked === true && expired.trial.days_left === 0, JSON.stringify(expired.trial));

const act = await store.activate(good.license, good.fingerprint_string);
ok('activate with a valid key', act.ok === true && act.licensed === true, JSON.stringify(act).slice(0, 120));
ok('locked clears after activation', act.locked === false);
const wrongDevice = await store.activate(vectors.vectors[2].license, good.fingerprint_string);
ok('key for another device refused', wrongDevice.ok === false && wrongDevice.code === RESULT.DEVICE_MISMATCH, JSON.stringify(wrongDevice));

// restore dev state
await store.setSetting('trial_started_at', new Date().toISOString());
store.writeFileState({ trial_started_at: new Date().toISOString(), license_key: null });
await db.prepare("DELETE FROM settings WHERE tenant_id=1 AND key='license_key'").run();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
