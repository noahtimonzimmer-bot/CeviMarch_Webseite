// Startet fuer jede Testdatei einen Server mit frischer, leerer Datenbank
// in einem Temp-Ordner und fuehrt die Datei aus. Aufruf: npm test
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN, MELDER_PASSWORT } from './hilfe.mjs';

const hier = path.dirname(fileURLToPath(import.meta.url));
const wurzel = path.join(hier, '..');
const nur = process.argv[2];
const dateien = readdirSync(hier).filter((d) => d.endsWith('.test.mjs') && (!nur || d.includes(nur))).sort();

function freierPort() {
  return new Promise((ok) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}

async function bereit(basis) {
  for (let i = 0; i < 100; i += 1) {
    try { await fetch(`${basis}/ich`); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('Server startet nicht.');
}

function ausfuehren(befehl, argumente, env) {
  return new Promise((ok) => {
    const p = spawn(befehl, argumente, { cwd: wurzel, env, stdio: 'inherit' });
    p.on('exit', (code) => ok(code));
  });
}

let fehlgeschlagen = 0;
for (const datei of dateien) {
  const ordner = mkdtempSync(path.join(os.tmpdir(), 'kasse-test-'));
  const port = await freierPort();
  const env = {
    ...process.env, DATA_DIR: ordner, PORT: String(port), HOST: '127.0.0.1',
    ADMIN_EMAIL: ADMIN.email, ADMIN_NAME: 'Test Admin', ADMIN_PASSWORT: ADMIN.passwort,
    PASSWORT_MITARBEIT: MELDER_PASSWORT, COOKIE_SECURE: 'false',
    TEST_BASIS: `http://127.0.0.1:${port}/api`
  };
  const server = spawn(process.execPath, ['src/server.js'], { cwd: wurzel, env, stdio: 'ignore' });
  try {
    await bereit(env.TEST_BASIS);
    console.log(`\n=== ${datei}`);
    const code = await ausfuehren(process.execPath, [path.join(hier, datei)], env);
    if (code !== 0) fehlgeschlagen += 1;
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { rmSync(ordner, { recursive: true, force: true }); } catch { /* Windows haelt die Datei manchmal noch */ }
  }
}

console.log(fehlgeschlagen ? `\n${fehlgeschlagen} Testdatei(en) mit Fehlern.` : `\nAlle ${dateien.length} Testdateien gruen.`);
process.exitCode = fehlgeschlagen ? 1 : 0;
