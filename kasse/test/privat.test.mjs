// Privatanteil: Beleg-Total eingeben, Privates abziehen, nur der Rest zaehlt.
import { ADMIN, sitzung, pruef, verweigert, belegFormular, ende } from './hilfe.mjs';

const a = sitzung();
await a.konto(ADMIN.email, ADMIN.passwort);
const kasse = (await a.ruf('/kassen'))[0];
await a.ruf(`/kassen/${kasse.id}`, { methode: 'PATCH', daten: { startsaldo: '100.00' } });
const formular = (felder) => belegFormular(kasse.id, { person: 'Jana', ...felder });

const b = await a.ruf('/belege', { methode: 'POST', formular: formular({ betrag: '50.00', privat: '12.00' }) });
pruef(b.betrag_rappen === 3800 && b.privat_rappen === 1200, 'Beleg 50.00, davon 12.00 privat: Kasse zaehlt 38.00');

pruef(await verweigert(() => a.ruf('/belege', {
  methode: 'POST', formular: formular({ betrag: '20.00', privat: '20.00' })
}), 400), 'Privatanteil so gross wie der Beleg wird abgelehnt');

const bar = await a.ruf('/belege', {
  methode: 'POST', formular: formular({ betrag: '30.00', privat: '5.00', zahlungsart: 'kasse_bar' })
});
pruef(bar.betrag_rappen === 3000 && bar.privat_rappen === 0, 'Mit Kassengeld bezahlt: kein Privatanteil');

await a.ruf(`/belege/${b.id}/status`, { methode: 'POST', daten: { status: 'geprueft' } });
await a.ruf(`/belege/${bar.id}/status`, { methode: 'POST', daten: { status: 'geprueft' } });
const sicht = await a.ruf(`/kassen/${kasse.id}?jahr=2026`);
const zeile = sicht.buch.zeilen.find((z) => z.id === b.id);
pruef(zeile?.ausgabe_rappen === 3800, `Im Kassenbuch steht nur der Cevi-Betrag (${zeile?.ausgabe_rappen})`);
pruef(sicht.kasse.saldo_rappen === 10000 - 3800 - 3000, `Saldo ${sicht.kasse.saldo_rappen} Rappen`);
pruef(sicht.schulden.personen[0]?.summe === 3800, 'Jana bekommt nur die 38.00 zurueck');

let neu = await a.ruf(`/belege/${b.id}`, { methode: 'PATCH', daten: { betrag: '60.00' } });
pruef(neu.betrag_rappen === 4800 && neu.privat_rappen === 1200, 'Neues Total 60.00, privat bleibt 12.00 - Kasse 48.00');
neu = await a.ruf(`/belege/${b.id}`, { methode: 'PATCH', daten: { privat: '' } });
pruef(neu.betrag_rappen === 6000 && neu.privat_rappen === 0, 'Privatanteil geleert: alles zaehlt');
await a.ruf(`/belege/${b.id}`, { methode: 'PATCH', daten: { betrag: '50.00', privat: '12.00' } });

await a.ruf(`/kassen/${kasse.id}/rueckerstattungen`, {
  methode: 'POST',
  daten: { person: 'Jana', beleg_ids: [b.id], datum: '2026-06-05', quelle: 'eigene_tasche', methode: 'twint' }
});
pruef(await verweigert(() => a.ruf(`/belege/${b.id}`, { methode: 'PATCH', daten: { privat: '2.00' } }), 400),
  'Ausbezahlt: Privatanteil laesst sich nicht mehr verschieben');

const druck = await a.ruf(`/export/${kasse.id}/druck?jahr=2026`, { roh: true });
pruef(druck.text.includes('davon privat 12.00'), 'Druck zeigt den Privatanteil beim Beleg');
const excel = await a.ruf(`/export/${kasse.id}/excel?jahr=2026`, { roh: true });
pruef(excel.status === 200, 'Excel laesst sich erzeugen');

ende();
