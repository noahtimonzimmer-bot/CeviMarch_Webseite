// Gemeinsame Helfer fuer die Tests. Der Server laeuft mit einer leeren
// Test-Datenbank (siehe lauf.mjs) - alle Daten hier sind erfunden.
export const BASIS = process.env.TEST_BASIS || 'http://localhost:3099/api';
export const ADMIN = { email: 'test-admin@beispiel.ch', passwort: 'Admin-Test-2026' };
export const MELDER_PASSWORT = 'test-melder';
// Bekannte Beispiel-IBAN aus der Doku der Banken, gehoert niemandem.
export const TEST_IBAN = 'CH9300762011623852957';

let geraeteZaehler = 0;

/** Ein Browser mit eigener Sitzung und eigenem Geraet. */
export function sitzung() {
  geraeteZaehler += 1;
  const k = { cookie: '', csrf: '', geraet: `testgeraet${String(geraeteZaehler).padStart(12, '0')}` };
  async function ruf(pfad, { methode = 'GET', daten, formular, roh = false } = {}) {
    const kopf = { 'X-Requested-With': 'ce-march-kasse', 'X-Geraet': k.geraet };
    if (k.cookie) kopf.Cookie = k.cookie;
    if (k.csrf) kopf['X-CSRF-Token'] = k.csrf;
    if (daten) kopf['Content-Type'] = 'application/json';
    const a = await fetch(BASIS + pfad, {
      method: methode, headers: kopf, body: formular || (daten ? JSON.stringify(daten) : undefined)
    });
    for (const e of a.headers.getSetCookie?.() || []) k.cookie = e.split(';')[0];
    const t = await a.text();
    if (roh) return { status: a.status, text: t, typ: a.headers.get('content-type') };
    let d = {};
    try { d = t ? JSON.parse(t) : {}; } catch { d = {}; }
    if (!a.ok) throw new Error(`${methode} ${pfad} -> ${a.status}: ${d.fehler}`);
    return d;
  }
  return {
    ruf,
    async konto(email, passwort) {
      const ich = await ruf('/anmelden-konto', { methode: 'POST', daten: { email, passwort } });
      k.csrf = ich.csrf;
      return ich;
    },
    async melder(passwort = MELDER_PASSWORT) {
      const ich = await ruf('/anmelden', { methode: 'POST', daten: { passwort } });
      k.csrf = ich.csrf;
      return ich;
    }
  };
}

let fehler = 0;
export function pruef(bedingung, text) {
  console.log(`${bedingung ? 'OK  ' : 'FEHL'}  ${text}`);
  if (!bedingung) fehler += 1;
}

/** Wirft der Aufruf mit diesem HTTP-Code? */
export async function verweigert(fn, code) {
  try { await fn(); return false; } catch (f) { return f.message.includes(`-> ${code}`); }
}

export function belegFormular(kasseId, felder = {}) {
  const f = new FormData();
  f.set('kasse_id', String(kasseId));
  f.set('datum', '2026-06-01');
  f.set('beschreibung', 'Einkauf');
  f.set('person', 'Testleiterin');
  f.set('betrag', '10.00');
  f.set('zahlungsart', 'privat');
  for (const [s, w] of Object.entries(felder)) f.set(s, w);
  return f;
}

export function ende() {
  console.log(fehler ? `\n${fehler} fehlgeschlagen.` : '\nAlles gruen.');
  process.exitCode = fehler ? 1 : 0;
}
