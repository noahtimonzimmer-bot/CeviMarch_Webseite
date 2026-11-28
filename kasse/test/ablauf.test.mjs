// Der ganze Ablauf mit allen Rollen: Leiter reicht ein, Kassenchef prueft
// und bezahlt, holt sich das Geld bar oder per QR-Rechnung zurueck, der
// Vereinskassier sieht alles und hakt die Rechnung ab.
import { ADMIN, TEST_IBAN, sitzung, pruef, verweigert, belegFormular, ende } from './hilfe.mjs';

const admin = sitzung();
await admin.konto(ADMIN.email, ADMIN.passwort);
const alKasse = (await admin.ruf('/kassen'))[0];
const kasse = await admin.ruf('/kassen', { methode: 'POST', daten: { name: 'Test-Kasse', farbe: '#2f9e44' } });
await admin.ruf(`/kassen/${kasse.id}`, { methode: 'PATCH', daten: { startsaldo: '200.00' } });

// --------------------------------------------------------------- Konten
const chefKonto = await admin.ruf('/benutzer', {
  methode: 'POST',
  daten: {
    name: 'Test Chef', email: 'chef@beispiel.ch', rolle: 'chef', passwort: 'Chef-Test-2026',
    kassen: [kasse.id], iban: TEST_IBAN, zahlname: 'Test Chef',
    strasse: 'Teststrasse 1', plz: '8000', ort: 'Zuerich'
  }
});
pruef(chefKonto.selbst_gewaehlt === true, 'Selbst gewaehltes Passwort wird uebernommen');
pruef(await verweigert(() => admin.ruf('/benutzer', {
  methode: 'POST', daten: { name: 'Kurz', email: 'kurz@beispiel.ch', passwort: 'kurz' }
}), 400), 'Kontopasswort unter 8 Zeichen wird abgelehnt');
pruef(await verweigert(() => admin.ruf('/benutzer', {
  methode: 'POST', daten: { name: 'Falsch', email: 'falsch@beispiel.ch', iban: 'CH9300762011623852958' }
}), 400), 'Falsche IBAN-Pruefziffer wird abgelehnt');
await admin.ruf('/benutzer', {
  methode: 'POST',
  daten: { name: 'Test Kassier', email: 'kassier@beispiel.ch', rolle: 'kassier', passwort: 'Kassier-Test-2026' }
});

const chef = sitzung();
await chef.konto('chef@beispiel.ch', 'Chef-Test-2026');
const kassier = sitzung();
await kassier.konto('kassier@beispiel.ch', 'Kassier-Test-2026');

// --------------------------------------------------------------- Leiter
await admin.ruf('/leiter', { methode: 'POST', daten: { namen: 'Anna\nBeat\nanna' } });
const leiter = await admin.ruf('/leiter');
pruef(leiter.length === 2, `Leiterliste ohne Doppelte (${leiter.map((l) => l.name).join(', ')})`);

const melder = sitzung();
await melder.melder();
pruef((await melder.ruf('/leiter')).length === 2, 'Melder sieht die Leiterliste');
pruef(await verweigert(() => melder.ruf('/leiter', { methode: 'POST', daten: { namen: 'Xaver' } }), 403),
  'Melder kann keine Leiter anlegen');

// --------------------------------------------------------------- Belege
const juli = await melder.ruf('/belege', {
  methode: 'POST', formular: belegFormular(kasse.id, { datum: '2026-07-10', person: 'Anna', betrag: '20.00' })
});
const mai = await melder.ruf('/belege', {
  methode: 'POST', formular: belegFormular(kasse.id, { datum: '2026-05-02', person: 'Anna', betrag: '15.00' })
});
const sicht1 = await admin.ruf(`/kassen/${kasse.id}?jahr=2026`);
const nr = (sicht, id) => sicht.belege.find((b) => b.id === id)?.nummer;
pruef(nr(sicht1, mai.id) === 1 && nr(sicht1, juli.id) === 2, 'Nummern folgen dem Datum, nicht der Erfassung');

await admin.ruf(`/belege/${mai.id}`, { methode: 'PATCH', daten: { datum: '2026-08-01' } });
const sicht2 = await admin.ruf(`/kassen/${kasse.id}?jahr=2026`);
pruef(nr(sicht2, juli.id) === 1 && nr(sicht2, mai.id) === 2, 'Datum geaendert: neu durchnummeriert');

const neu = await melder.ruf(`/belege/${juli.id}`, { methode: 'PATCH', daten: { beschreibung: 'Zvieri' } });
pruef(neu.beschreibung === 'Zvieri', 'Erfasser bearbeitet seinen offenen Beleg');
const fremd = sitzung();
await fremd.melder();
pruef(await verweigert(() => fremd.ruf(`/belege/${juli.id}`, { methode: 'PATCH', daten: { beschreibung: 'X' } }), 404),
  'Anderes Geraet sieht und aendert den Beleg nicht');

// ------------------------------------------------------- Rollen und Rechte
pruef(await verweigert(() => kassier.ruf(`/belege/${juli.id}/status`, {
  methode: 'POST', daten: { status: 'geprueft' }
}), 403), 'Kassier prueft keine Belege');
pruef(await verweigert(() => kassier.ruf(`/belege/${juli.id}`, { methode: 'PATCH', daten: { beschreibung: 'X' } }), 403),
  'Kassier bearbeitet keine Belege');
pruef(await verweigert(() => kassier.ruf(`/belege/${juli.id}`, { methode: 'DELETE' }), 403),
  'Kassier loescht keine Belege');
pruef((await kassier.ruf(`/belege/${juli.id}`)).darf_bearbeiten === false, 'App zeigt dem Kassier keinen Bearbeiten-Knopf');
pruef((await kassier.ruf(`/kassen/${kasse.id}?jahr=2026`)).belege.length === 2, 'Kassier sieht jede Kasse');
const druckKassier = await kassier.ruf(`/export/${kasse.id}/druck?jahr=2026`, { roh: true });
pruef(druckKassier.status === 200, 'Kassier kann drucken');
pruef(await verweigert(() => chef.ruf(`/kassen/${alKasse.id}`), 403), 'Chef sieht fremde Kassen nicht');

for (const b of [juli, mai]) {
  await chef.ruf(`/belege/${b.id}/status`, { methode: 'POST', daten: { status: 'geprueft' } });
}
pruef(true, 'Chef prueft Belege seiner Kasse');

// ---------------------------------------- Bezahlen und Geld zurueckholen
await chef.ruf(`/kassen/${kasse.id}/rueckerstattungen`, {
  methode: 'POST',
  daten: { person: 'Anna', beleg_ids: [juli.id], datum: '2026-08-02', quelle: 'eigene_tasche', methode: 'twint' }
});
pruef(await verweigert(() => chef.ruf(`/belege/${juli.id}`, { methode: 'PATCH', daten: { betrag: '99.00' } }), 400),
  'Ausbezahlt: Betrag ist gesperrt');

const saldoVorBar = (await chef.ruf(`/kassen/${kasse.id}?jahr=2026`)).kasse.saldo_rappen;
const barQ = await chef.ruf(`/kassen/${kasse.id}/rechnungen`, { methode: 'POST', daten: { art: 'bar', datum: '2026-08-03' } });
pruef(barQ.art === 'bar' && barQ.status === 'bezahlt' && barQ.betrag_rappen === 2000, 'Bar aus Kasse: sofort erledigt');
const saldoNachBar = (await chef.ruf(`/kassen/${kasse.id}?jahr=2026`)).kasse.saldo_rappen;
pruef(saldoVorBar === saldoNachBar, 'Bar aus Kasse aendert das Kassenbuch nicht');
await chef.ruf(`/kassen/${kasse.id}/rechnungen/${barQ.id}`, { methode: 'DELETE' });
pruef(true, 'Chef loescht seine eigene Bar-Quittung');

await chef.ruf(`/kassen/${kasse.id}/rueckerstattungen`, {
  methode: 'POST',
  daten: { person: 'Anna', beleg_ids: [mai.id], datum: '2026-08-04', quelle: 'eigene_tasche', methode: 'twint' }
});
const rechnung = await chef.ruf(`/kassen/${kasse.id}/rechnungen`, { methode: 'POST', daten: { datum: '2026-08-05' } });
pruef(rechnung.status === 'offen' && rechnung.betrag_rappen === 3500, `QR-Rechnung ueber ${rechnung.betrag_rappen / 100} gestellt`);
const blatt = await chef.ruf(`/export/rechnung/${rechnung.id}`, { roh: true });
pruef(blatt.status === 200 && blatt.text.includes('<svg') && blatt.text.includes('Teststrasse 1'),
  'Rechnung mit QR-Code und Adresse');
pruef(await verweigert(() => chef.ruf(`/kassen/${kasse.id}/rechnungen/${rechnung.id}/bezahlt`, {
  methode: 'POST', daten: {}
}), 403), 'Chef kann die Rechnung nicht selbst als bezahlt markieren');
const bezahlt = await kassier.ruf(`/kassen/${kasse.id}/rechnungen/${rechnung.id}/bezahlt`, { methode: 'POST', daten: {} });
pruef(bezahlt.status === 'bezahlt', 'Kassier hakt die Rechnung ab');
pruef(await verweigert(() => chef.ruf(`/kassen/${kasse.id}/rechnungen/${rechnung.id}`, { methode: 'DELETE' }), 400),
  'Bezahlte Rechnung kann der Chef nicht loeschen');

const sicht3 = await admin.ruf(`/kassen/${kasse.id}?jahr=2026`);
pruef(sicht3.kasse.saldo_rappen === 20000 - 3500, `Saldo ${sicht3.kasse.saldo_rappen}: nur die privat ausgelegten Belege zaehlen`);

ende();
