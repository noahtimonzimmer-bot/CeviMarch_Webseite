// Belege: einreichen, ansehen, pruefen, Fotos ausliefern.
//
// Die Abteilungsleitung sieht alle Belege. Wer mit dem Mitarbeitspasswort
// angemeldet ist, sieht nur die Belege, die von diesem Geraet eingereicht
// wurden - erkennbar an einer zufaelligen Kennung, die der Browser mitschickt.
import express from 'express';
import fs from 'node:fs';
import { db, protokollieren } from '../db.js';
import { angemeldet, darfKasse, darfBuchen } from '../auth.js';
import { zuRappen } from '../geld.js';
import { ZAHLUNGSARTEN, kasseLesen, nummernNeuVergeben } from '../kassenbuch.js';
import { belegUpload, belegDateiSpeichern, vollerPfad, dateiLoeschen } from '../dateien.js';

const router = express.Router();
router.use(angemeldet);

function belegLesen(id) {
  return db
    .prepare(
      `SELECT b.*, k.name AS kasse_name, k.farbe AS kasse_farbe,
              r.datum AS rueckerstattet_am,
              (SELECT COUNT(*) FROM beleg_dateien d WHERE d.beleg_id = b.id) AS anzahl_dateien
         FROM belege b
         JOIN kassen k ON k.id = b.kasse_id
         LEFT JOIN rueckerstattungen r ON r.id = b.rueckerstattung_id
        WHERE b.id = ?`
    )
    .get(Number(id));
}

function dateienLesen(belegId) {
  return db
    .prepare(
      `SELECT id, mime, original_name, groesse, vorschau_pfad IS NOT NULL AS hat_vorschau
         FROM beleg_dateien WHERE beleg_id = ? ORDER BY id`
    )
    .all(belegId);
}

function geraetKennung(req) {
  const wert = String(req.get('X-Geraet') || req.query.geraet || '').trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(wert) ? wert : null;
}

function darfSehen(req, beleg) {
  if (!beleg) return false;
  // Leitung, Vereinskassier und der zustaendige Kassenchef sehen alles,
  // was zu ihrer Kasse gehoert.
  if (darfKasse(req, beleg.kasse_id)) return true;
  // Wer nur einreicht, sieht die Belege des eigenen Geraets.
  const geraet = geraetKennung(req);
  return Boolean(geraet && beleg.geraet === geraet);
}

/**
 * Wer darf einen Beleg aendern? Der Kassenchef seiner Kasse (und die
 * Abteilungsleitung) immer. Wer ihn erfasst hat, solange er noch nicht
 * geprueft ist - danach gilt er als gebucht.
 */
function darfBearbeiten(req, beleg) {
  // Der Vereinskassier sieht alles, aendert aber nichts - er kontrolliert.
  if (req.rolle === 'kassier') return false;
  if (darfBuchen(req, beleg.kasse_id)) return true;
  return darfSehen(req, beleg) && beleg.status === 'offen';
}

function istDatum(text) {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text));
}

// ----------------------------------------------- Eigene Belege dieses Geraets

router.get('/meine', (req, res) => {
  const geraet = geraetKennung(req);
  if (!geraet) return res.json([]);
  res.json(
    db
      .prepare(
        `SELECT b.id, b.nummer, b.jahr, b.datum, b.betrag_rappen, b.privat_rappen, b.beschreibung,
                b.status, b.person, b.zahlungsart, b.erstellt_am,
                k.name AS kasse_name, k.farbe AS kasse_farbe,
                (SELECT COUNT(*) FROM beleg_dateien d WHERE d.beleg_id = b.id) AS anzahl_dateien
           FROM belege b JOIN kassen k ON k.id = b.kasse_id
          WHERE b.geraet = ? ORDER BY b.datum DESC, b.id DESC LIMIT 50`
      )
      .all(geraet)
  );
});

router.get('/:id', (req, res) => {
  const beleg = belegLesen(req.params.id);
  if (!darfSehen(req, beleg)) return res.status(404).json({ fehler: 'Beleg nicht gefunden.' });
  // Die Oberflaeche zeigt den Knopf "Bearbeiten" nur, wenn es auch geht.
  res.json({ ...beleg, dateien: dateienLesen(beleg.id), darf_bearbeiten: darfBearbeiten(req, beleg) });
});

/** Kleines Vorschaubild des ersten Fotos - fuer die Listenansicht. */
router.get('/:id/vorschau', (req, res) => {
  const beleg = belegLesen(req.params.id);
  if (!darfSehen(req, beleg)) return res.status(404).end();
  const datei = db
    .prepare(
      `SELECT * FROM beleg_dateien WHERE beleg_id = ? AND mime <> 'application/pdf'
        ORDER BY id LIMIT 1`
    )
    .get(beleg.id);
  if (!datei) return res.status(404).end();
  const pfad = vollerPfad(datei.vorschau_pfad || datei.pfad);
  if (!pfad || !fs.existsSync(pfad)) return res.status(404).end();
  res.setHeader('Content-Type', datei.vorschau_pfad ? 'image/jpeg' : datei.mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  fs.createReadStream(pfad).pipe(res);
});

// ------------------------------------------------------------ Privatanteil

/**
 * Liest Betrag und Privatanteil. "betrag" ist das Total auf dem Kassenzettel,
 * "privat" was davon privat war. In die Kasse zaehlt nur die Differenz.
 * Privates gibt es nur bei privat ausgelegten Belegen - wer mit Kassengeld
 * bezahlt, kauft nichts Privates damit.
 */
function betraegeLesen(body, zahlungsart, bisher = null) {
  const total = body?.betrag !== undefined
    ? zuRappen(body.betrag)
    : bisher ? bisher.betrag_rappen + bisher.privat_rappen : null;
  if (total === null || total <= 0) {
    return { fehler: 'Bitte einen Betrag groesser als 0 angeben (z.B. 12.50).' };
  }
  let privat = bisher ? bisher.privat_rappen : 0;
  if (body?.privat !== undefined) {
    const roh = String(body.privat ?? '').trim();
    privat = roh === '' ? 0 : zuRappen(roh);
    if (privat === null || privat < 0) return { fehler: 'Ungueltiger Privatanteil.' };
  }
  if (zahlungsart !== 'privat') privat = 0;
  if (privat >= total) {
    return { fehler: 'Der Privatanteil muss kleiner sein als der ganze Beleg.' };
  }
  return { cevi: total - privat, privat };
}

// ---------------------------------------------------------------- Anlegen

// Die Nummer zaehlt pro Kasse und Jahr nach Datum: der aelteste Beleg ist
// Nr. 1. Ein neuer Beleg bekommt zuerst die naechste freie Nummer und wird
// gleich danach an seinen Platz nach Datum gerueckt (nummernNeuVergeben).
const naechsteNummer = db.transaction((kasseId, jahr) => {
  const max = db
    .prepare('SELECT COALESCE(MAX(nummer), 0) AS n FROM belege WHERE kasse_id = ? AND jahr = ?')
    .get(kasseId, jahr).n;
  return max + 1;
});

router.post('/', belegUpload.array('dateien', 8), async (req, res) => {
  const kasse = kasseLesen(Number(req.body?.kasse_id));
  if (!kasse || !kasse.aktiv) {
    return res.status(404).json({ fehler: 'Kasse nicht gefunden oder geschlossen.' });
  }

  const datum = String(req.body?.datum || '').slice(0, 10);
  if (!istDatum(datum)) return res.status(400).json({ fehler: 'Bitte ein gueltiges Datum angeben.' });

  const zahlungsartVorab = ZAHLUNGSARTEN.includes(req.body?.zahlungsart) ? req.body.zahlungsart : 'privat';
  const betraege = betraegeLesen(req.body, zahlungsartVorab);
  if (betraege.fehler) return res.status(400).json({ fehler: betraege.fehler });
  const betrag = betraege.cevi;
  const beschreibung = String(req.body?.beschreibung || '').trim();
  if (beschreibung.length < 2) {
    return res.status(400).json({ fehler: 'Bitte kurz beschreiben, wofuer der Beleg ist.' });
  }
  const zahlungsart = ZAHLUNGSARTEN.includes(req.body?.zahlungsart) ? req.body.zahlungsart : 'privat';
  const person = String(req.body?.person || '').trim().slice(0, 120);
  if (zahlungsart === 'privat' && !person) {
    return res.status(400).json({ fehler: 'Bitte angeben, wer das Geld ausgelegt hat.' });
  }

  const jahr = Number(datum.slice(0, 4));
  const nummer = naechsteNummer(kasse.id, jahr);

  const info = db
    .prepare(
      `INSERT INTO belege
         (kasse_id, jahr, nummer, datum, betrag_rappen, privat_rappen, beschreibung, haendler,
          zahlungsart, person, notiz, geraet, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'offen')`
    )
    .run(
      kasse.id, jahr, nummer, datum, betrag, betraege.privat, beschreibung.slice(0, 500),
      String(req.body?.haendler || '').trim().slice(0, 160) || null,
      zahlungsart, person || null,
      String(req.body?.notiz || '').trim().slice(0, 1000) || null,
      geraetKennung(req)
    );

  const belegId = Number(info.lastInsertRowid);
  nummernNeuVergeben(kasse.id, jahr);
  for (const datei of req.files || []) {
    const gespeichert = await belegDateiSpeichern(datei);
    db.prepare(
      `INSERT INTO beleg_dateien (beleg_id, pfad, vorschau_pfad, mime, original_name, groesse)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(belegId, gespeichert.pfad, gespeichert.vorschau_pfad, gespeichert.mime,
          gespeichert.original_name, gespeichert.groesse);
  }

  const beleg = belegLesen(belegId);
  protokollieren(req.rolle, 'beleg_eingereicht', 'beleg', belegId, {
    kasse: kasse.name, nummer: beleg.nummer, betrag
  });
  res.status(201).json({ ...beleg, dateien: dateienLesen(belegId) });
});

// --------------------------------------------------------------- Aendern

router.patch('/:id', (req, res) => {
  const beleg = belegLesen(req.params.id);
  if (!darfSehen(req, beleg)) return res.status(404).json({ fehler: 'Beleg nicht gefunden.' });
  if (!darfBearbeiten(req, beleg)) {
    return res.status(403).json({
      fehler: 'Dieser Beleg ist schon geprüft. Ändern kann ihn jetzt nur der Kassenchef.'
    });
  }

  const datum = req.body?.datum !== undefined ? String(req.body.datum).slice(0, 10) : beleg.datum;
  if (!istDatum(datum)) return res.status(400).json({ fehler: 'Bitte ein gueltiges Datum angeben.' });

  const neueZahlungsart = ZAHLUNGSARTEN.includes(req.body?.zahlungsart) ? req.body.zahlungsart : beleg.zahlungsart;
  const betraege = betraegeLesen(req.body, neueZahlungsart, beleg);
  if (betraege.fehler) return res.status(400).json({ fehler: betraege.fehler });
  const betrag = betraege.cevi;

  const beschreibung = String(req.body?.beschreibung ?? beleg.beschreibung).trim();
  if (beschreibung.length < 2) {
    return res.status(400).json({ fehler: 'Bitte kurz beschreiben, wofuer der Beleg ist.' });
  }

  // Ist der Beleg schon ausbezahlt, haengt eine Auszahlung mit genau diesem
  // Betrag in genau dieser Kasse daran. Das darf sich nicht mehr verschieben.
  const neueKasseId = req.body?.kasse_id !== undefined ? Number(req.body.kasse_id) : beleg.kasse_id;
  if (beleg.rueckerstattung_id) {
    if (betrag !== beleg.betrag_rappen) {
      return res.status(400).json({
        fehler: 'Dieser Beleg ist schon ausbezahlt. Der Cevi-Betrag laesst sich nicht mehr aendern.'
      });
    }
    if (neueKasseId !== beleg.kasse_id) {
      return res.status(400).json({
        fehler: 'Dieser Beleg ist schon ausbezahlt. Er bleibt in seiner Kasse.'
      });
    }
  }

  // In eine andere Kasse verschieben: offene Belege darf, wer sie aendern
  // darf - der Kassenchef dort prueft sie dann. Gepruefte nur, wer auch in
  // der neuen Kasse buchen darf.
  if (neueKasseId !== beleg.kasse_id) {
    const ziel = kasseLesen(neueKasseId);
    if (!ziel || !ziel.aktiv) {
      return res.status(404).json({ fehler: 'Diese Kasse gibt es nicht oder sie ist geschlossen.' });
    }
    if (beleg.status !== 'offen' && !darfBuchen(req, ziel.id)) {
      return res.status(403).json({ fehler: 'In diese Kasse darfst du keine geprueften Belege verschieben.' });
    }
  }

  // Wechselt der Beleg Kasse oder Jahr, bekommt er dort vorlaeufig die
  // letzte Nummer; danach werden beide Reihen nach Datum durchnummeriert.
  const neuesJahr = Number(datum.slice(0, 4));
  const gleicheReihe = neuesJahr === beleg.jahr && neueKasseId === beleg.kasse_id;
  const vorlaeufig = gleicheReihe ? beleg.nummer : naechsteNummer(neueKasseId, neuesJahr);

  db.prepare(
    `UPDATE belege SET kasse_id = ?, jahr = ?, nummer = ?, datum = ?, betrag_rappen = ?,
            privat_rappen = ?, beschreibung = ?, haendler = ?, zahlungsart = ?, person = ?, notiz = ?
      WHERE id = ?`
  ).run(
    neueKasseId,
    neuesJahr,
    vorlaeufig,
    datum,
    betrag,
    betraege.privat,
    beschreibung.slice(0, 500),
    req.body?.haendler !== undefined ? (String(req.body.haendler).trim().slice(0, 160) || null) : beleg.haendler,
    neueZahlungsart,
    req.body?.person !== undefined ? (String(req.body.person).trim().slice(0, 120) || null) : beleg.person,
    req.body?.notiz !== undefined ? (String(req.body.notiz).trim().slice(0, 1000) || null) : beleg.notiz,
    beleg.id
  );
  if (datum !== beleg.datum || !gleicheReihe) {
    nummernNeuVergeben(neueKasseId, neuesJahr);
    if (!gleicheReihe) nummernNeuVergeben(beleg.kasse_id, beleg.jahr);
  }

  const neu = belegLesen(beleg.id);
  protokollieren(req.rolle, 'beleg_geaendert', 'beleg', beleg.id, {
    nummer: neu.nummer,
    vorher: { betrag: beleg.betrag_rappen, datum: beleg.datum, kasse: beleg.kasse_id },
    nachher: { betrag: neu.betrag_rappen, datum: neu.datum, kasse: neu.kasse_id }
  });
  res.json({ ...neu, dateien: dateienLesen(neu.id), darf_bearbeiten: darfBearbeiten(req, neu) });
});

router.post('/:id/status', (req, res) => {
  const beleg = belegLesen(req.params.id);
  if (!beleg) return res.status(404).json({ fehler: 'Beleg nicht gefunden.' });
  if (!darfBuchen(req, beleg.kasse_id)) {
    return res.status(403).json({ fehler: 'Belege prueft der Kassenchef.' });
  }
  const status = req.body?.status;
  if (!['offen', 'geprueft', 'abgelehnt'].includes(status)) {
    return res.status(400).json({ fehler: 'Unbekannter Status.' });
  }
  if (beleg.rueckerstattung_id && status !== 'geprueft') {
    return res.status(400).json({
      fehler: 'Dieser Beleg ist schon zurueckerstattet. Zuerst die Rueckerstattung loeschen.'
    });
  }
  db.prepare(
    `UPDATE belege SET status = ?, geprueft_am = datetime('now'), ablehnungsgrund = ? WHERE id = ?`
  ).run(
    status,
    status === 'abgelehnt' ? (String(req.body?.grund || '').trim().slice(0, 500) || null) : null,
    beleg.id
  );
  protokollieren(req.rolle, `beleg_${status}`, 'beleg', beleg.id, { nummer: beleg.nummer });
  res.json(belegLesen(beleg.id));
});

/** Mehrere Belege auf einmal pruefen. */
router.post('/sammel-status', (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean) : [];
  const status = req.body?.status;
  if (!ids.length) return res.status(400).json({ fehler: 'Keine Belege ausgewaehlt.' });
  if (!['offen', 'geprueft', 'abgelehnt'].includes(status)) {
    return res.status(400).json({ fehler: 'Unbekannter Status.' });
  }
  let geaendert = 0;
  db.transaction(() => {
    const setzen = db.prepare(
      `UPDATE belege SET status = ?, geprueft_am = datetime('now') WHERE id = ?`
    );
    for (const id of ids) {
      const beleg = db.prepare('SELECT id, kasse_id, rueckerstattung_id FROM belege WHERE id = ?').get(id);
      if (!beleg) continue;
      if (!darfBuchen(req, beleg.kasse_id)) continue;
      if (beleg.rueckerstattung_id && status !== 'geprueft') continue;
      setzen.run(status, id);
      geaendert += 1;
    }
  })();
  protokollieren(req.rolle, 'belege_sammel_status', 'beleg', null, { status, anzahl: geaendert });
  res.json({ geaendert });
});

router.delete('/:id', (req, res) => {
  const beleg = belegLesen(req.params.id);
  if (!darfSehen(req, beleg)) return res.status(404).json({ fehler: 'Beleg nicht gefunden.' });
  if (!darfBearbeiten(req, beleg)) {
    return res.status(403).json({ fehler: 'Dieser Beleg kann nicht mehr geloescht werden.' });
  }
  if (beleg.rueckerstattung_id) {
    return res.status(400).json({ fehler: 'Zurueckerstattete Belege koennen nicht geloescht werden.' });
  }
  for (const datei of db.prepare('SELECT pfad, vorschau_pfad FROM beleg_dateien WHERE beleg_id = ?').all(beleg.id)) {
    dateiLoeschen(datei.pfad);
    dateiLoeschen(datei.vorschau_pfad);
  }
  db.prepare('DELETE FROM belege WHERE id = ?').run(beleg.id);
  // Die Luecke schliessen, damit die Reihe wieder lueckenlos ist.
  nummernNeuVergeben(beleg.kasse_id, beleg.jahr);
  protokollieren(req.rolle, 'beleg_geloescht', 'beleg', beleg.id, {
    nummer: beleg.nummer, betrag: beleg.betrag_rappen, beschreibung: beleg.beschreibung
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Dateien

router.post('/:id/dateien', belegUpload.array('dateien', 8), async (req, res) => {
  const beleg = belegLesen(req.params.id);
  if (!darfSehen(req, beleg)) return res.status(404).json({ fehler: 'Beleg nicht gefunden.' });
  if (!darfBearbeiten(req, beleg)) return res.status(403).json({ fehler: 'Keine Berechtigung.' });
  for (const datei of req.files || []) {
    const gespeichert = await belegDateiSpeichern(datei);
    db.prepare(
      `INSERT INTO beleg_dateien (beleg_id, pfad, vorschau_pfad, mime, original_name, groesse)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(beleg.id, gespeichert.pfad, gespeichert.vorschau_pfad, gespeichert.mime,
          gespeichert.original_name, gespeichert.groesse);
  }
  res.json({ dateien: dateienLesen(beleg.id) });
});

router.get('/:id/dateien/:dateiId', (req, res) => {
  const beleg = belegLesen(req.params.id);
  if (!darfSehen(req, beleg)) return res.status(404).json({ fehler: 'Beleg nicht gefunden.' });
  const datei = db
    .prepare('SELECT * FROM beleg_dateien WHERE id = ? AND beleg_id = ?')
    .get(Number(req.params.dateiId), beleg.id);
  if (!datei) return res.status(404).json({ fehler: 'Datei nicht gefunden.' });

  const vorschau = req.query.vorschau === '1' && datei.vorschau_pfad;
  const pfad = vollerPfad(vorschau ? datei.vorschau_pfad : datei.pfad);
  if (!pfad || !fs.existsSync(pfad)) return res.status(404).json({ fehler: 'Datei fehlt auf dem Server.' });

  res.setHeader('Content-Type', vorschau ? 'image/jpeg' : datei.mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="Beleg-${beleg.jahr}-${beleg.nummer}${datei.mime === 'application/pdf' ? '.pdf' : '.jpg'}"`
  );
  fs.createReadStream(pfad).pipe(res);
});

router.delete('/:id/dateien/:dateiId', (req, res) => {
  const beleg = belegLesen(req.params.id);
  if (!darfSehen(req, beleg)) return res.status(404).json({ fehler: 'Beleg nicht gefunden.' });
  if (!darfBearbeiten(req, beleg)) return res.status(403).json({ fehler: 'Keine Berechtigung.' });
  const datei = db
    .prepare('SELECT * FROM beleg_dateien WHERE id = ? AND beleg_id = ?')
    .get(Number(req.params.dateiId), beleg.id);
  if (!datei) return res.status(404).json({ fehler: 'Datei nicht gefunden.' });
  dateiLoeschen(datei.pfad);
  dateiLoeschen(datei.vorschau_pfad);
  db.prepare('DELETE FROM beleg_dateien WHERE id = ?').run(datei.id);
  res.json({ ok: true });
});

export default router;
