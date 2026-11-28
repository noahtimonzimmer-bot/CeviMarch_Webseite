// Cevi March Kasse - Oberflaeche
//
// Kein Baukasten, kein Build-Schritt: reines Javascript im Browser.
// Aufbau: zustand -> api() -> Ansichten -> zeichnen() ueber die Adresszeile.

const zustand = {
  rolle: null,          // 'admin' | 'kassier' | 'chef' | 'melder'
  konto: null,          // bei allen Rollen mit Konto: das eigene Konto
  csrf: null,
  kassen: [],
  kassenIds: [],        // Kassen, die diese Anmeldung verwalten darf
  geraet: null,         // zufaellige Kennung dieses Browsers
  name: '',             // Name der Person, die hier Belege einreicht
  leiter: [],           // Namensliste fuer "Ausgelegt von"
  werFragen: false      // nach dem Anmelden fragen, wer man ist
};

const ROLLEN_NAMEN = {
  admin: 'Abteilungsleitung',
  kassier: 'Vereinskassier',
  chef: 'Kassenchef'
};

/** Hat die angemeldete Person ein eigenes Konto? */
function mitKonto() {
  return Boolean(ROLLEN_NAMEN[zustand.rolle]);
}

/** Nur die Abteilungsleitung richtet Kassen und Konten ein. */
function istLeitung() {
  return zustand.rolle === 'admin';
}

/** Wer ans Vereinskonto kommt: begleicht die Rechnungen der Kassenchefs. */
function istKassier() {
  return zustand.rolle === 'admin' || zustand.rolle === 'kassier';
}

/**
 * Ist dieser Name auf einem Beleg die angemeldete Person selbst? Der
 * Kontoname darf mehr enthalten, etwa "Malteser/AL" fuer "Malteser".
 */
function istIch(name) {
  const gesucht = String(name || '').trim().toLowerCase();
  if (!gesucht || !zustand.konto) return false;
  const teile = String(zustand.konto.name || '')
    .split(/[\/,()·|]+/)
    .map((teil) => teil.trim().toLowerCase())
    .filter(Boolean);
  return teile.includes(gesucht) || String(zustand.konto.name).trim().toLowerCase() === gesucht;
}

/** Darf die angemeldete Person in genau dieser Kasse buchen? */
function buchtHier(kasseId) {
  return darfBuchen() && zustand.kassenIds.includes(Number(kasseId));
}

/** Wer in einer Kasse buchen darf: Belege pruefen, Einnahmen erfassen. */
function darfBuchen() {
  return zustand.rolle === 'admin' || zustand.rolle === 'chef';
}

// ------------------------------------------------- Passwort sichtbar machen

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Ein Auge als Strichzeichnung; durchgestrichen, solange man das Passwort sieht. */
function augeZeichnen(offen) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const pfade = [
    'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z',
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'
  ];
  if (offen) pfade.push('M4 4l16 16');
  for (const d of pfade) {
    const pfad = document.createElementNS(SVG_NS, 'path');
    pfad.setAttribute('d', d);
    svg.append(pfad);
  }
  return svg;
}

/**
 * Haengt an jedes Passwortfeld einen Augen-Knopf, mit dem man das Getippte
 * kurz sehen kann. Laeuft auch fuer Felder, die spaeter dazukommen.
 */
function passwortAugen(wurzel = document) {
  for (const feld of wurzel.querySelectorAll('input[type="password"]')) {
    if (feld.dataset.auge) continue;
    feld.dataset.auge = '1';

    const huelle = document.createElement('span');
    huelle.className = 'passwort-feld';
    feld.replaceWith(huelle);

    const knopf = document.createElement('button');
    knopf.type = 'button';
    knopf.className = 'auge';

    function zeigen(sichtbar) {
      feld.type = sichtbar ? 'text' : 'password';
      knopf.setAttribute('aria-label', sichtbar ? 'Passwort verbergen' : 'Passwort anzeigen');
      knopf.setAttribute('aria-pressed', String(sichtbar));
      knopf.replaceChildren(augeZeichnen(sichtbar));
    }
    knopf.addEventListener('click', () => {
      zeigen(feld.type === 'password');
      feld.focus();
    });
    // Nach dem Abschicken wieder verstecken, damit es beim naechsten Mal
    // nicht offen auf dem Bildschirm steht.
    feld.form?.addEventListener('submit', () => zeigen(false));

    huelle.append(feld, knopf);
    zeigen(false);
  }
}

passwortAugen();
new MutationObserver(() => passwortAugen()).observe(document.body, { childList: true, subtree: true });

// ------------------------------------------------------------ Namensliste

async function leiterLaden() {
  try { zustand.leiter = await api('/leiter'); } catch { zustand.leiter = []; }
  return zustand.leiter;
}

const ANDERE = '__andere__';

/**
 * Auswahlfeld "Ausgelegt von": Namen aus der Liste der Abteilungsleitung,
 * dazu "andere Person", falls jemand fehlt. Der gewaehlte Name landet im
 * Textfeld "person", das mit dem Formular verschickt wird.
 */
function personWahl(vorgabe = '', beschriftung = 'Ausgelegt von') {
  const namen = zustand.leiter.map((l) => l.name);
  const bekannt = vorgabe && namen.some((name) => name.toLowerCase() === vorgabe.toLowerCase());
  // Ein alter Name, der nicht mehr in der Liste steht, bleibt waehlbar.
  if (vorgabe && !bekannt) namen.unshift(vorgabe);

  const text = el('input', {
    name: 'person', value: vorgabe || '', placeholder: 'Vorname Name', autocomplete: 'off'
  });
  const auswahl = el('select', { name: 'person_wahl' }, [
    el('option', { value: '', text: 'Bitte wählen …', selected: !vorgabe }),
    ...namen.map((name) => el('option', {
      value: name, text: name, selected: vorgabe && name.toLowerCase() === vorgabe.toLowerCase()
    })),
    el('option', { value: ANDERE, text: 'Andere Person …' })
  ]);

  function abgleichen() {
    const andere = auswahl.value === ANDERE;
    text.hidden = !andere;
    text.style.marginTop = andere ? '8px' : '';
    if (!andere) text.value = auswahl.value;
    else { text.value = ''; text.focus(); }
    text.required = andere && pflicht;
  }
  auswahl.addEventListener('change', abgleichen);
  text.hidden = true;

  let pflicht = true;
  const zeile = el('label', { text: beschriftung }, [auswahl, text]);
  return {
    zeile,
    pflicht(wert) {
      pflicht = wert;
      auswahl.required = wert;
      text.required = wert && auswahl.value === ANDERE;
    }
  };
}

// ---------------------------------------------------------- Privatanteil

/** Betrag aus einem Eingabefeld in Rappen, wie der Server ihn liest. */
function eingabeRappen(text) {
  const sauber = String(text || '').replace(/[\s'’]/g, '').replace(/\.-$/, '').replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(sauber)) return null;
  return Math.round(Number(sauber) * 100);
}

/**
 * Feld "davon privat": Wer beim Cevi-Einkauf auch etwas fuer sich kauft,
 * gibt den ganzen Betrag laut Kassenzettel ein und hier, was privat war.
 * In die Kasse zaehlt nur der Rest. Nur bei "privat ausgelegt" sichtbar.
 */
function privatFeld(vorgabeRappen = 0, gesperrt = false) {
  const feld = el('input', {
    name: 'privat', inputmode: 'decimal', placeholder: '0.00', disabled: gesperrt,
    value: vorgabeRappen ? (vorgabeRappen / 100).toFixed(2) : ''
  });
  const rechnung = el('p', { class: 'hinweis privat-rechnung' });
  const zeile = el('div', {}, [
    el('label', { text: 'Davon privat CHF (freiwillig)' }, [feld]),
    rechnung
  ]);

  return {
    zeile,
    /** Haengt das Feld an Betrag und Zahlungsart des Formulars. */
    verbinden(formular) {
      const betrag = formular.querySelector('[name="betrag"]');
      const zahlungsart = formular.querySelector('[name="zahlungsart"]');
      function auffrischen() {
        zeile.hidden = zahlungsart && zahlungsart.value !== 'privat';
        const total = eingabeRappen(betrag.value);
        const privat = eingabeRappen(feld.value) || 0;
        if (!privat || total === null) {
          rechnung.textContent = 'Hast du beim Einkauf auch etwas für dich gekauft? Den ganzen Betrag '
            + 'laut Kassenzettel oben eintragen und hier, was davon privat war.';
          rechnung.classList.remove('warnung');
        } else if (privat >= total) {
          rechnung.textContent = 'Der Privatanteil muss kleiner sein als der ganze Beleg.';
          rechnung.classList.add('warnung');
        } else {
          rechnung.textContent = `Für die Kasse zählen CHF ${chf(total - privat)} `
            + `(Beleg ${chf(total)} minus privat ${chf(privat)}).`;
          rechnung.classList.remove('warnung');
        }
      }
      for (const knoten of [betrag, feld]) knoten.addEventListener('input', auffrischen);
      zahlungsart?.addEventListener('change', auffrischen);
      auffrischen();
    }
  };
}

// ------------------------------------------------------- Zahlungsangaben

/**
 * Felder fuer die QR-Rechnung: IBAN, Kontoinhaber und Adresse. Mit diesen
 * Angaben druckt die App einen QR-Code, den die Banking-App einfach scannt.
 */
function zahlFelder(konto = {}) {
  return el('fieldset', { class: 'zahlfelder' }, [
    el('legend', { text: 'Für die Rechnung an den Verein' }),
    el('label', { text: 'IBAN' }, [
      el('input', {
        name: 'iban', value: konto.iban ? ibanLesbar(konto.iban) : '',
        placeholder: 'CH00 0000 0000 0000 0000 0', autocomplete: 'off'
      })
    ]),
    el('label', { text: 'Kontoinhaber (so wie bei der Bank)' }, [
      el('input', { name: 'zahlname', value: konto.zahlname || '', placeholder: 'Vorname Name' })
    ]),
    el('label', { text: 'Strasse und Nr.' }, [
      el('input', { name: 'strasse', value: konto.strasse || '', placeholder: 'Musterstrasse 1' })
    ]),
    el('div', { class: 'feld-paar' }, [
      el('label', { text: 'PLZ' }, [
        el('input', { name: 'plz', value: konto.plz || '', inputmode: 'numeric', placeholder: '8853' })
      ]),
      el('label', { text: 'Ort' }, [
        el('input', { name: 'ort', value: konto.ort || '', placeholder: 'Lachen' })
      ])
    ]),
    el('p', {
      class: 'hinweis',
      text: 'Daraus entsteht auf der Rechnung ein QR-Code. Der Vereinskassier scannt ihn mit '
        + 'der Banking-App – Betrag, IBAN und Empfänger sind dann schon ausgefüllt.'
    })
  ]);
}

/** IBAN in Vierergruppen, wie sie auf der Karte steht. */
function ibanLesbar(iban) {
  return String(iban || '').replace(/\s/g, '').replace(/(.{4})/g, '$1 ').trim();
}

// ------------------------------------------------------------- Kleinkram

/** Erzeugt ein Element. Nie innerHTML, damit kein fremder Text Code wird. */
function el(tag, eigenschaften = {}, kinder = []) {
  const knoten = document.createElement(tag);
  for (const [name, wert] of Object.entries(eigenschaften)) {
    if (wert === null || wert === undefined || wert === false) continue;
    if (name === 'text') knoten.textContent = wert;
    else if (name === 'class') knoten.className = wert;
    else if (name === 'dataset') Object.assign(knoten.dataset, wert);
    else if (name.startsWith('on') && typeof wert === 'function') {
      knoten.addEventListener(name.slice(2).toLowerCase(), wert);
    } else if (name in knoten && name !== 'list' && name !== 'form') {
      knoten[name] = wert;
    } else {
      knoten.setAttribute(name, wert === true ? '' : wert);
    }
  }
  for (const kind of [].concat(kinder)) {
    if (kind === null || kind === undefined || kind === false) continue;
    knoten.append(typeof kind === 'string' || typeof kind === 'number' ? String(kind) : kind);
  }
  return knoten;
}

/** 123405 -> "1'234.05" */
function chf(rappen) {
  const n = Number(rappen || 0);
  const minus = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const ganz = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '’');
  return `${minus}${ganz}.${String(abs % 100).padStart(2, '0')}`;
}

/** "2026-03-14" -> "14.03.2026" */
function datum(iso) {
  if (!iso) return '';
  const [j, m, t] = String(iso).slice(0, 10).split('-');
  return `${t}.${m}.${j}`;
}

function heute() {
  const jetzt = new Date();
  return new Date(jetzt.getTime() - jetzt.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function speicherLesen(schluessel, ersatz = '') {
  try { return localStorage.getItem(schluessel) ?? ersatz; } catch { return ersatz; }
}

function speicherSchreiben(schluessel, wert) {
  try { localStorage.setItem(schluessel, wert); } catch { /* privater Modus */ }
}

function geraetKennung() {
  let kennung = speicherLesen('cmk_geraet');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(kennung)) {
    kennung = (crypto.randomUUID?.() || String(Math.random()).slice(2) + Date.now())
      .replace(/[^A-Za-z0-9]/g, '');
    speicherSchreiben('cmk_geraet', kennung);
  }
  return kennung;
}

let meldungsUhr = null;
function melden(text, schlecht = false) {
  const kasten = document.getElementById('meldung');
  kasten.textContent = text;
  kasten.className = schlecht ? 'meldung schlecht' : 'meldung';
  kasten.hidden = false;
  clearTimeout(meldungsUhr);
  meldungsUhr = setTimeout(() => { kasten.hidden = true; }, schlecht ? 6000 : 3200);
}

// ----------------------------------------------------------------- Server

// Die App laeuft auf dem Server unter cevimarch.ch/kasse/. Damit die
// Aufrufe auf "/api/..." trotzdem ankommen, leitet nginx diesen Pfad
// ebenfalls an die App weiter (siehe server/cevimarch.nginx).
async function api(pfad, { methode = 'GET', daten, formular, roh = false } = {}) {
  const kopf = { 'X-Requested-With': 'ce-march-kasse', 'X-Geraet': zustand.geraet };
  if (zustand.csrf) kopf['X-CSRF-Token'] = zustand.csrf;
  if (daten) kopf['Content-Type'] = 'application/json';

  const antwort = await fetch(`/api${pfad}`, {
    method: methode,
    headers: kopf,
    body: formular || (daten ? JSON.stringify(daten) : undefined)
  });

  if (antwort.status === 401) {
    zustand.rolle = null;
    anmeldungZeigen();
    throw new Error('Nicht angemeldet.');
  }
  if (roh) return antwort;

  const text = await antwort.text();
  let inhalt = {};
  try { inhalt = text ? JSON.parse(text) : {}; } catch { inhalt = {}; }
  if (!antwort.ok) throw new Error(inhalt.fehler || 'Das hat nicht geklappt.');
  return inhalt;
}

// ----------------------------------------------------------------- Dialog

function dialogSchliessen() {
  const dialog = document.getElementById('dialog');
  dialog.close();
  dialog.replaceChildren();
}

function dialogZeigen(titel, inhalt, fussKnoepfe = []) {
  const dialog = document.getElementById('dialog');
  dialog.replaceChildren(
    el('div', { class: 'dialog-inhalt' }, [
      el('div', { class: 'dialog-kopf' }, [
        el('h2', { text: titel }),
        el('button', { class: 'knopf leise kompakt', text: 'Schliessen', onclick: dialogSchliessen })
      ]),
      inhalt,
      fussKnoepfe.length ? el('div', { class: 'dialog-fuss' }, fussKnoepfe) : null
    ])
  );
  dialog.showModal();
  return dialog;
}

function bestaetigen(titel, frage, knopfText = 'Ja, weiter') {
  return new Promise((aufloesen) => {
    const dialog = dialogZeigen(titel, el('p', { text: frage }), [
      el('button', {
        class: 'knopf', text: 'Abbrechen',
        onclick: () => { dialogSchliessen(); aufloesen(false); }
      }),
      el('button', {
        class: 'knopf primaer', text: knopfText,
        onclick: () => { dialogSchliessen(); aufloesen(true); }
      })
    ]);
    dialog.addEventListener('close', () => aufloesen(false), { once: true });
  });
}

// -------------------------------------------------------------- Anmeldung

function anmeldungZeigen() {
  document.getElementById('app').hidden = true;
  document.getElementById('anmeldung').hidden = false;
  document.querySelector('#anmelde-formular input[name="passwort"]')?.focus();
}

function appZeigen() {
  document.getElementById('anmeldung').hidden = true;
  document.getElementById('app').hidden = false;
}

function anmeldungUebernehmen(antwort) {
  zustand.rolle = antwort.rolle;
  zustand.csrf = antwort.csrf;
  zustand.konto = antwort.konto || null;
  zustand.kassenIds = antwort.kassen_ids || [];
}

/** Zwischen dem gemeinsamen Passwort und der Anmeldung mit Konto wechseln. */
document.getElementById('anmelde-wechsel').addEventListener('click', () => {
  const mitPasswort = document.getElementById('anmelde-formular');
  const mitEmail = document.getElementById('konto-formular');
  const wechsel = document.getElementById('anmelde-wechsel');
  const hinweis = document.getElementById('anmelde-hinweis');
  const jetztKonto = mitPasswort.hidden;

  mitPasswort.hidden = !jetztKonto;
  mitEmail.hidden = jetztKonto;
  wechsel.textContent = jetztKonto
    ? 'Ich bin Kassenchef oder Abteilungsleitung'
    : 'Ich will nur einen Beleg erfassen';
  hinweis.textContent = jetztKonto
    ? 'Das Passwort zum Belege erfassen bekommst du von der Abteilungsleitung.'
    : 'Dein Konto legt die Abteilungsleitung an. Beim ersten Anmelden setzt du dein eigenes Passwort.';
  (jetztKonto ? mitPasswort : mitEmail).querySelector('input').focus();
});

document.getElementById('anmelde-formular').addEventListener('submit', async (ereignis) => {
  ereignis.preventDefault();
  const fehlerfeld = document.getElementById('anmelde-fehler');
  fehlerfeld.hidden = true;
  const formular = new FormData(ereignis.target);
  try {
    anmeldungUebernehmen(await api('/anmelden', {
      methode: 'POST',
      daten: { passwort: formular.get('passwort') }
    }));
    zustand.werFragen = true;
    location.hash = '#/';
    ereignis.target.reset();
    await starten();
  } catch (fehler) {
    fehlerfeld.textContent = fehler.message;
    fehlerfeld.hidden = false;
  }
});

document.getElementById('konto-formular').addEventListener('submit', async (ereignis) => {
  ereignis.preventDefault();
  const fehlerfeld = document.getElementById('konto-fehler');
  fehlerfeld.hidden = true;
  const formular = new FormData(ereignis.target);
  try {
    anmeldungUebernehmen(await api('/anmelden-konto', {
      methode: 'POST',
      daten: { email: formular.get('email'), passwort: formular.get('passwort') }
    }));
    ereignis.target.reset();
    await starten();
  } catch (fehler) {
    fehlerfeld.textContent = fehler.message;
    fehlerfeld.hidden = false;
  }
});

document.getElementById('abmelden').addEventListener('click', async () => {
  try { await api('/abmelden', { methode: 'POST' }); } catch { /* egal */ }
  zustand.rolle = null;
  zustand.csrf = null;
  zustand.konto = null;
  anmeldungZeigen();
});

// ------------------------------------------------------------- Navigation

function navigationZeichnen() {
  const nav = document.getElementById('navigation');
  const ziel = location.hash || '#/';
  const eintraege = zustand.rolle === 'admin'
    ? [['#/', 'Kassen'], ['#/neu', 'Beleg erfassen'], ['#/leiter', 'Leiter'], ['#/konten', 'Konten'], ['#/konto', 'Mein Konto']]
    : zustand.rolle === 'kassier'
      ? [['#/', 'Alle Kassen'], ['#/neu', 'Beleg erfassen'], ['#/konto', 'Mein Konto']]
      : zustand.rolle === 'chef'
        ? [['#/', 'Meine Kassen'], ['#/neu', 'Beleg erfassen'], ['#/konto', 'Mein Konto']]
        : [['#/', 'Start'], ['#/neu', 'Beleg erfassen'], ['#/meine', 'Meine Belege']];

  nav.replaceChildren(
    ...eintraege.map(([adresse, beschriftung]) =>
      el('a', {
        href: adresse,
        text: beschriftung,
        'aria-current': ziel === adresse || (adresse !== '#/' && ziel.startsWith(adresse)) ? 'page' : null
      })
    )
  );

  const rollenName = ROLLEN_NAMEN[zustand.rolle] || '';
  const eigenerName = zustand.konto?.name || '';
  document.getElementById('rollen-text').textContent = mitKonto()
    // Heisst jemand gleich wie seine Rolle, nicht zweimal dasselbe schreiben.
    ? (eigenerName && eigenerName !== rollenName ? `${rollenName} · ${eigenerName}` : rollenName)
    : (zustand.name ? `Angemeldet als ${zustand.name}` : 'Angemeldet zum Belege erfassen');
}

// ------------------------------------------------------- Ansicht: Kassen

async function kassenAnsicht() {
  const kassen = await api('/kassen');
  zustand.kassen = kassen;

  const gesamt = kassen.reduce((summe, k) => summe + (k.saldo_rappen || 0), 0);
  const offen = kassen.reduce((summe, k) => summe + (k.anzahl_offen || 0), 0);
  const schulden = kassen.reduce((summe, k) => summe + (k.schulden_rappen || 0), 0);

  return [
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: zustand.rolle === 'chef' ? 'Meine Kassen' : 'Kassen' }),
        el('p', {
          text: zustand.rolle === 'chef'
            ? 'Die Kassen, die dir die Abteilungsleitung freigegeben hat.'
            : 'Jede Kasse führt ihr eigenes Buch mit eigenen Belegnummern.'
        })
      ]),
      istLeitung()
        ? el('button', { class: 'knopf primaer', text: 'Neue Kasse', onclick: () => kasseBearbeiten(null) })
        : null
    ]),

    el('div', { class: 'zahlen' }, [
      zahlKachel('Geld in allen Kassen', chf(gesamt), gesamt < 0 ? 'minus' : ''),
      zahlKachel('Noch zu prüfen', `${offen} ${offen === 1 ? 'Beleg' : 'Belege'}`, offen ? 'minus' : ''),
      zahlKachel('Noch zurückzuzahlen', chf(schulden), schulden ? 'minus' : '')
    ]),

    kassen.length
      ? el('div', { class: 'kassen-gitter' }, kassen.map(kassenKachel))
      : el('div', { class: 'karte leer' }, [
          el('p', {
            text: istLeitung()
              ? 'Noch keine Kasse angelegt.'
              : 'Dir ist noch keine Kasse freigegeben. Melde dich bei der Abteilungsleitung.'
          }),
          istLeitung()
            ? el('button', { class: 'knopf primaer', text: 'Erste Kasse anlegen', onclick: () => kasseBearbeiten(null) })
            : null
        ])
  ];
}

function zahlKachel(beschriftung, wert, zusatz = '') {
  return el('div', { class: 'zahl-kachel' }, [
    el('div', { class: 'beschriftung', text: beschriftung }),
    el('div', { class: `wert ${zusatz}`, text: wert })
  ]);
}

function kassenKachel(kasse) {
  return el('a', {
    class: 'kassen-kachel',
    href: `#/kasse/${kasse.id}`,
    style: `border-top-color: ${kasse.farbe}`
  }, [
    el('h3', { text: kasse.name }),
    el('div', { class: `saldo ${kasse.saldo_rappen < 0 ? 'minus' : ''}`, text: `CHF ${chf(kasse.saldo_rappen)}` }),
    el('div', { class: 'unter', text: `${kasse.anzahl_belege} ${kasse.anzahl_belege === 1 ? 'Beleg' : 'Belege'} insgesamt` }),
    el('div', { class: 'schilder' }, [
      kasse.anzahl_offen ? el('span', { class: 'schild offen', text: `${kasse.anzahl_offen} zu prüfen` }) : null,
      kasse.schulden_rappen ? el('span', { class: 'schild schuld', text: `schuldet ${chf(kasse.schulden_rappen)}` }) : null,
      !kasse.aktiv ? el('span', { class: 'schild', text: 'geschlossen' }) : null
    ])
  ]);
}

/** Kasse anlegen oder ändern. kasse = null heisst: neu. */
function kasseBearbeiten(kasse) {
  const formular = el('form', { id: 'kasse-formular' }, [
    el('label', { text: 'Name der Kasse' }, [
      el('input', { name: 'name', required: true, value: kasse?.name || '', placeholder: 'z.B. Jungschar' })
    ]),
    el('label', { text: 'Kurze Beschreibung (freiwillig)' }, [
      el('input', { name: 'beschreibung', value: kasse?.beschreibung || '' })
    ]),
    el('div', { class: 'feld-paar' }, [
      el('label', { text: 'Startsaldo CHF' }, [
        el('input', {
          name: 'startsaldo', inputmode: 'decimal',
          value: kasse ? chf(kasse.startsaldo_rappen) : '0.00'
        })
      ]),
      el('label', { text: 'Farbe' }, [
        el('input', { name: 'farbe', type: 'color', value: kasse?.farbe || '#d21a37' })
      ])
    ]),
    kasse ? el('label', { text: 'Zustand' }, [
      el('select', { name: 'aktiv' }, [
        el('option', { value: '1', text: 'offen', selected: Boolean(kasse.aktiv) }),
        el('option', { value: '0', text: 'geschlossen', selected: !kasse.aktiv })
      ])
    ]) : null,
    el('p', { class: 'hinweis', text: 'Der Startsaldo ist das Geld, das schon in der Kasse liegt, bevor der erste Beleg erfasst wird.' })
  ]);

  dialogZeigen(kasse ? 'Kasse ändern' : 'Neue Kasse', formular, [
    kasse ? el('button', {
      class: 'knopf gefahr', text: 'Löschen',
      onclick: async () => {
        if (!(await bestaetigen('Kasse löschen', `Soll die Kasse "${kasse.name}" gelöscht werden?`, 'Löschen'))) return;
        try {
          await api(`/kassen/${kasse.id}`, { methode: 'DELETE' });
          dialogSchliessen();
          melden('Kasse gelöscht.');
          location.hash = '#/';
          zeichnen();
        } catch (fehler) { melden(fehler.message, true); }
      }
    }) : null,
    el('button', { class: 'knopf', text: 'Abbrechen', onclick: dialogSchliessen }),
    el('button', {
      class: 'knopf primaer', text: 'Speichern',
      onclick: async () => {
        const daten = Object.fromEntries(new FormData(formular));
        if (daten.aktiv !== undefined) daten.aktiv = daten.aktiv === '1';
        try {
          await api(kasse ? `/kassen/${kasse.id}` : '/kassen', {
            methode: kasse ? 'PATCH' : 'POST',
            daten
          });
          dialogSchliessen();
          melden('Gespeichert.');
          zeichnen();
        } catch (fehler) { melden(fehler.message, true); }
      }
    })
  ]);
}

// -------------------------------------------------- Ansicht: eine Kasse

async function kasseAnsicht(id, jahrWunsch) {
  const daten = await api(`/kassen/${id}${jahrWunsch ? `?jahr=${jahrWunsch}` : ''}`);
  const { kasse, buch, jahre, jahr, offene, schulden, personen } = daten;

  const teile = [
    el('a', { class: 'zurueck', href: '#/', text: 'Zurück zu allen Kassen' }),
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: kasse.name }),
        el('p', { text: kasse.beschreibung || 'Kassenbuch, Belege und offene Auslagen dieser Kasse.' })
      ]),
      el('div', { class: 'knopf-reihe' }, [
        jahre.length > 1 || jahr
          ? el('select', {
              style: 'width: auto; margin-top: 0;',
              onchange: (e) => { location.hash = `#/kasse/${id}/${e.target.value}`; }
            }, [
              ...jahre.map((j) => el('option', { value: String(j), text: String(j), selected: j === jahr })),
              el('option', { value: 'alle', text: 'Alle Jahre', selected: !jahr })
            ])
          : null,
        el('a', {
          class: 'knopf primaer', text: 'Beleg erfassen', href: `#/neu/${id}`
        })
      ])
    ]),

    el('div', { class: 'zahlen' }, [
      zahlKachel('Geld in der Kasse', chf(kasse.saldo_rappen), kasse.saldo_rappen < 0 ? 'minus' : ''),
      zahlKachel('Einnahmen', chf(buch.einnahmen_rappen), 'plus'),
      zahlKachel('Ausgaben', chf(buch.ausgaben_rappen)),
      zahlKachel('Noch zurückzuzahlen', chf(kasse.schulden_rappen), kasse.schulden_rappen ? 'minus' : '')
    ])
  ];

  // --- Zu prüfen. Das ist die Arbeit des Kassenchefs; der Vereinskassier
  // sieht die offenen Belege nur in der Liste weiter unten.
  if (offene.length && darfBuchen()) teile.push(pruefKarte(offene, id));

  // --- Das Kassenbuch
  teile.push(buchKarte(buch, kasse, jahr, id));

  // --- Wem schuldet die Kasse noch Geld
  teile.push(schuldenKarte(schulden, id));

  // --- Rechnungen an den Verein
  teile.push(rechnungenKarte(daten.rechnungen || [], id));

  // --- Einnahme erfassen und Kasse ändern
  if (darfBuchen()) teile.push(einnahmeKarte(buch, id, kasse));

  // --- Alle Belege mit Foto, ganz am Schluss
  teile.push(belegeKarte(daten.belege, id));

  return teile;
}

function pruefKarte(offene, kasseId) {
  const ausgewaehlt = new Set();
  const stapelKnopf = el('button', {
    class: 'knopf primaer kompakt', disabled: true,
    text: 'Ausgewählte prüfen',
    onclick: async () => {
      try {
        const antwort = await api('/belege/sammel-status', {
          methode: 'POST', daten: { ids: [...ausgewaehlt], status: 'geprueft' }
        });
        melden(`${antwort.geaendert} ${antwort.geaendert === 1 ? 'Beleg' : 'Belege'} geprüft.`);
        zeichnen();
      } catch (fehler) { melden(fehler.message, true); }
    }
  });

  function auswahlGeaendert() {
    stapelKnopf.disabled = ausgewaehlt.size === 0;
    stapelKnopf.textContent = ausgewaehlt.size
      ? `${ausgewaehlt.size} ${ausgewaehlt.size === 1 ? 'Beleg' : 'Belege'} prüfen`
      : 'Ausgewählte prüfen';
  }

  return el('div', { class: 'karte' }, [
    el('div', { class: 'karte-kopf' }, [
      el('h2', { text: `Neu eingereicht – ${offene.length} ${offene.length === 1 ? 'Beleg' : 'Belege'} prüfen` }),
      el('div', { class: 'knopf-reihe' }, [
        el('button', {
          class: 'knopf kompakt', text: 'Alle auswählen',
          onclick: (e) => {
            const kaesten = e.target.closest('.karte').querySelectorAll('input[type="checkbox"]');
            const alleAn = ausgewaehlt.size === offene.length;
            kaesten.forEach((kasten) => {
              kasten.checked = !alleAn;
              if (kasten.checked) ausgewaehlt.add(Number(kasten.value));
              else ausgewaehlt.delete(Number(kasten.value));
            });
            auswahlGeaendert();
          }
        }),
        stapelKnopf
      ])
    ]),
    el('p', {
      class: 'hinweis',
      text: 'Geprüfte Belege wandern ins Kassenbuch und zählen beim Saldo mit.'
    }),
    el('div', { class: 'belegliste' }, offene.map((beleg) =>
      el('div', { class: 'beleg-auswahl' }, [
        el('input', {
          type: 'checkbox', value: String(beleg.id),
          onchange: (e) => {
            if (e.target.checked) ausgewaehlt.add(beleg.id);
            else ausgewaehlt.delete(beleg.id);
            auswahlGeaendert();
          }
        }),
        belegZeile(beleg, kasseId)
      ])
    ))
  ]);
}

function buchKarte(buch, kasse, jahr, kasseId) {
  const kopf = el('tr', {}, [
    el('th', { text: 'Datum' }),
    el('th', { class: 'nr', text: 'Nr.' }),
    el('th', { text: 'Beschreibung' }),
    el('th', { text: 'Ausgelegt von' }),
    el('th', { class: 'betrag', text: 'Einnahme' }),
    el('th', { class: 'betrag', text: 'Ausgabe' }),
    el('th', { class: 'betrag', text: 'Saldo' })
  ]);

  const zeilen = [
    el('tr', { class: 'uebertrag' }, [
      el('td', {}), el('td', { class: 'nr' }),
      el('td', { text: buch.start.text }),
      el('td', {}), el('td', { class: 'betrag' }), el('td', { class: 'betrag' }),
      el('td', { class: 'betrag saldo', text: chf(buch.start.saldo_rappen) })
    ]),
    ...buch.zeilen.map((zeile) =>
      el('tr', {
        style: zeile.typ === 'beleg' ? 'cursor: pointer' : null,
        onclick: zeile.typ === 'beleg' ? () => belegDialog(zeile.id, kasseId) : null
      }, [
        el('td', { class: 'datum', text: datum(zeile.datum) }),
        el('td', { class: 'nr', text: zeile.nummer ?? '' }),
        el('td', {}, [
          zeile.text,
          zeile.haendler ? el('div', { class: 'zeilen-notiz', text: zeile.haendler }) : null,
          zeile.offen_an_person
            ? el('div', { class: 'zeilen-notiz', text: 'noch nicht zurückerstattet' })
            : null
        ]),
        el('td', { text: zeile.person || '' }),
        el('td', { class: 'betrag plus', text: zeile.einnahme_rappen ? chf(zeile.einnahme_rappen) : '' }),
        el('td', { class: 'betrag', text: zeile.ausgabe_rappen ? chf(zeile.ausgabe_rappen) : '' }),
        el('td', { class: 'betrag saldo', text: chf(zeile.saldo_rappen) })
      ])
    )
  ];

  const fuss = el('tr', {}, [
    el('td', { colSpan: 4, text: 'Total' }),
    el('td', { class: 'betrag', text: chf(buch.einnahmen_rappen) }),
    el('td', { class: 'betrag', text: chf(buch.ausgaben_rappen) }),
    el('td', { class: 'betrag', text: chf(buch.saldo_rappen) })
  ]);

  const jahrTeil = jahr ? `?jahr=${jahr}` : '?jahr=alle';

  return el('div', { class: 'karte' }, [
    el('div', { class: 'karte-kopf' }, [
      el('h2', { text: jahr ? `Kassenbuch ${jahr}` : 'Kassenbuch (alle Jahre)' }),
      el('div', { class: 'knopf-reihe' }, [
        el('a', {
          class: 'knopf kompakt', text: 'Excel',
          href: `/api/export/${kasseId}/excel${jahrTeil}`
        }),
        el('a', {
          class: 'knopf blau kompakt', text: 'Belege drucken',
          href: `/api/export/${kasseId}/druck${jahrTeil}`, target: '_blank', rel: 'noopener'
        })
      ])
    ]),
    buch.zeilen.length
      ? el('div', { class: 'tabellen-rahmen' }, [
          el('table', { class: 'buch' }, [
            el('thead', {}, [kopf]),
            el('tbody', {}, zeilen),
            el('tfoot', {}, [fuss])
          ])
        ])
      : el('div', { class: 'leer', text: 'Noch nichts gebucht. Geprüfte Belege und Einnahmen erscheinen hier.' })
  ]);
}

function schuldenKarte(schulden, kasseId) {
  return el('div', { class: 'karte' }, [
    el('div', { class: 'karte-kopf' }, [
      el('h2', { text: 'Diese Kasse schuldet noch' }),
      el('strong', { text: `CHF ${chf(schulden.gesamt_rappen)}` })
    ]),

    // --- Leiter, die etwas ausgelegt haben
    el('p', {
      class: 'hinweis',
      text: 'Der Kassenchef zahlt die Leiter aus und streckt das Geld vor. Am Jahresende '
        + 'stellt er dem Verein eine Rechnung, die der Vereinskassier begleicht.'
    }),

    el('h3', { text: 'An Leiterinnen und Leiter', style: 'margin-bottom: 6px' }),
    schulden.personen.length
      ? el('div', {}, schulden.personen.map((person) =>
          el('div', { class: 'schuld-zeile' }, [
            el('div', {}, [
              el('div', { class: 'name', text: person.person }),
              el('div', {
                class: 'zeilen-notiz',
                text: `${person.anzahl} ${person.anzahl === 1 ? 'Beleg' : 'Belege'} · Nr. ${person.belege.map((b) => b.nummer).join(', ')}`
              })
            ]),
            el('div', { class: 'knopf-reihe' }, [
              el('span', { class: 'summe', text: `CHF ${chf(person.summe)}` }),
              buchtHier(kasseId) && istIch(person.person)
                ? el('button', {
                    class: 'knopf kompakt', text: 'Meine Auslage',
                    title: 'Du hast selbst bezahlt - das zählt direkt als vorgestreckt',
                    onclick: () => eigeneAuslage(kasseId, person)
                  })
                : buchtHier(kasseId)
                  ? el('button', {
                      class: 'knopf kompakt', text: 'Bezahlen',
                      onclick: () => rueckerstattungBuchen(kasseId, person)
                    })
                  : null
            ])
          ])
        ))
      : el('div', { class: 'leer', text: 'Allen Leitern alles zurückbezahlt.' }),

    // --- Kassenchefs, die aus der eigenen Tasche vorgestreckt haben
    el('h3', { text: 'An Kassenchefs (vorgestreckt)', style: 'margin: 18px 0 6px' }),
    schulden.chefs.length
      ? el('div', {}, schulden.chefs.map((chef) => chefZeile(chef, kasseId)))
      : el('div', { class: 'leer', text: 'Niemand hat etwas vorgestreckt.' })
  ]);
}

/** Eine Zeile pro Kassenchef, der Geld vorgestreckt hat. */
function chefZeile(chef, kasseId) {
  const selber = zustand.konto && zustand.konto.id === chef.benutzer_id;
  const darfRechnen = selber || istLeitung();
  const darfBar = darfRechnen && buchtHier(kasseId);
  const stand = chef.ohne_rechnung_rappen === 0
    ? 'Rechnung gestellt, noch nicht bezahlt'
    : chef.ohne_rechnung_rappen === chef.summe
      ? 'noch keine Rechnung gestellt'
      : `noch nicht verrechnet: CHF ${chf(chef.ohne_rechnung_rappen)}`;

  return el('div', { class: 'schuld-zeile' }, [
    el('div', {}, [
      el('div', { class: 'name', text: chef.name + (selber ? ' (du)' : '') }),
      el('div', {
        class: 'zeilen-notiz',
        text: `${chef.anzahl} ${chef.anzahl === 1 ? 'Auszahlung' : 'Auszahlungen'} · ${stand}`
      })
    ]),
    el('div', { class: 'knopf-reihe' }, [
      el('span', { class: 'summe', text: `CHF ${chf(chef.summe)}` }),
      darfBar && chef.ohne_rechnung_rappen
        ? el('button', {
            class: 'knopf kompakt', text: 'Bar aus Kasse',
            onclick: () => barAusKasse(kasseId, chef)
          })
        : null,
      darfRechnen && chef.ohne_rechnung_rappen
        ? el('button', {
            class: 'knopf blau kompakt', text: 'Rechnung stellen',
            onclick: () => rechnungStellen(kasseId, chef)
          })
        : null
    ])
  ]);
}

/**
 * Eigene Auslage: Wer selbst einen Beleg bezahlt hat, muss sich nicht
 * selbst auszahlen. Ein Klick, und der Betrag zaehlt als vorgestreckt.
 */
async function eigeneAuslage(kasseId, person) {
  if (!(await bestaetigen(
    'Meine Auslage',
    `CHF ${chf(person.summe)} hast du selbst bezahlt. Der Betrag steht danach unter deinem Namen `
      + 'bei „An Kassenchefs“ – von dort nimmst du ihn bar aus der Kasse oder stellst eine Rechnung.',
    'Übernehmen'
  ))) return;
  try {
    await api(`/kassen/${kasseId}/rueckerstattungen`, {
      methode: 'POST',
      daten: {
        person: person.person, beleg_ids: person.belege.map((b) => b.id),
        datum: heute(), methode: 'verrechnet', quelle: 'eigene_tasche',
        notiz: 'eigene Auslage'
      }
    });
    melden(`CHF ${chf(person.summe)} als deine Auslage übernommen.`);
    zeichnen();
  } catch (fehler) { melden(fehler.message, true); }
}

/** Das Vorgestreckte bar aus der Kasse nehmen - sofort erledigt. */
function barAusKasse(kasseId, chef) {
  const selber = zustand.konto && zustand.konto.id === chef.benutzer_id;
  const formular = el('form', {}, [
    el('p', {
      text: `${selber ? 'Du nimmst dir' : `${chef.name} nimmt sich`} CHF ${chf(chef.ohne_rechnung_rappen)} `
        + 'bar aus der Kasse. Damit ist das Vorgestreckte erledigt – eine Rechnung braucht es nicht.'
    }),
    el('label', { text: 'Datum' }, [
      el('input', { name: 'datum', type: 'date', value: heute(), required: true })
    ]),
    el('label', { text: 'Notiz (freiwillig)' }, [el('input', { name: 'notiz' })]),
    el('p', {
      class: 'hinweis',
      text: 'Im Kassenbuch ändert sich dadurch nichts: die Ausgabe ist dort schon beim Prüfen '
        + 'abgezogen. Danach öffnet sich eine Quittung zum Ausdrucken und Unterschreiben.'
    })
  ]);

  dialogZeigen('Bar aus der Kasse nehmen', formular, [
    el('button', { class: 'knopf', text: 'Abbrechen', onclick: dialogSchliessen }),
    el('button', {
      class: 'knopf primaer', text: 'Genommen',
      onclick: async () => {
        if (!formular.reportValidity()) return;
        const daten = Object.fromEntries(new FormData(formular));
        try {
          const quittung = await api(`/kassen/${kasseId}/rechnungen`, {
            methode: 'POST', daten: { ...daten, art: 'bar', benutzer_id: chef.benutzer_id }
          });
          dialogSchliessen();
          melden(`CHF ${chf(quittung.betrag_rappen)} bar aus der Kasse genommen.`);
          window.open(`/api/export/rechnung/${quittung.id}`, '_blank', 'noopener');
          zeichnen();
        } catch (fehler) { melden(fehler.message, true); }
      }
    })
  ]);
}

/** Rechnung an den Verein ueber alles, was noch nicht verrechnet ist. */
function rechnungStellen(kasseId, chef) {
  const eigenesKonto = zustand.konto && zustand.konto.id === chef.benutzer_id;
  if (!chef.iban && eigenesKonto && !zustand.konto.iban) {
    return dialogZeigen('IBAN fehlt', el('div', {}, [
      el('p', { text: 'Für die Rechnung braucht es deine IBAN – der Verein überweist dir das Geld darauf.' }),
      el('p', {}, [
        el('a', {
          href: '#/konto', text: 'Jetzt unter "Mein Konto" eintragen', onclick: dialogSchliessen
        })
      ])
    ]));
  }

  const formular = el('form', {}, [
    el('p', { text: `Rechnung über CHF ${chf(chef.ohne_rechnung_rappen)} an den Verein, zahlbar an ${chef.name}.` }),
    el('label', { text: 'Datum der Rechnung' }, [
      el('input', { name: 'datum', type: 'date', value: heute(), required: true })
    ]),
    el('label', { text: 'Notiz (freiwillig)' }, [el('input', { name: 'notiz' })]),
    el('p', {
      class: 'hinweis',
      text: 'Danach lässt sie sich ausdrucken oder als PDF speichern und dem Vereinskassier geben.'
    })
  ]);

  dialogZeigen('Rechnung an den Verein', formular, [
    el('button', { class: 'knopf', text: 'Abbrechen', onclick: dialogSchliessen }),
    el('button', {
      class: 'knopf primaer', text: 'Rechnung erstellen',
      onclick: async () => {
        const daten = Object.fromEntries(new FormData(formular));
        try {
          const rechnung = await api(`/kassen/${kasseId}/rechnungen`, {
            methode: 'POST', daten: { ...daten, benutzer_id: chef.benutzer_id }
          });
          dialogSchliessen();
          melden('Rechnung erstellt.');
          window.open(`/api/export/rechnung/${rechnung.id}`, '_blank', 'noopener');
          zeichnen();
        } catch (fehler) { melden(fehler.message, true); }
      }
    })
  ]);
}

/** Die gestellten Rechnungen dieser Kasse. */
function rechnungenKarte(rechnungen, kasseId) {
  if (!rechnungen.length) return null;
  return el('div', { class: 'karte' }, [
    el('div', { class: 'karte-kopf' }, [el('h2', { text: 'Rechnungen und Barauszahlungen' })]),
    el('div', {}, rechnungen.map((rechnung) =>
      el('div', { class: 'schuld-zeile' }, [
        el('div', {}, [
          el('div', {
            class: 'name',
            text: `${rechnung.art === 'bar' ? 'Quittung' : 'Rechnung'} `
              + `${rechnung.jahr}-${String(rechnung.nummer).padStart(3, '0')} · ${rechnung.benutzer_name}`
          }),
          el('div', {
            class: 'zeilen-notiz',
            text: rechnung.art === 'bar'
              ? `${datum(rechnung.datum)} · bar aus der Kasse genommen`
              : datum(rechnung.datum) + (rechnung.status === 'bezahlt'
                ? ` · vom Verein bezahlt am ${datum(rechnung.bezahlt_am)}`
                : ' · wartet auf den Vereinskassier')
          })
        ]),
        el('div', { class: 'knopf-reihe' }, [
          el('span', { class: 'summe', text: `CHF ${chf(rechnung.betrag_rappen)}` }),
          el('a', {
            class: 'knopf kompakt', text: 'Ansehen',
            href: `/api/export/rechnung/${rechnung.id}`, target: '_blank', rel: 'noopener'
          }),
          (rechnung.art === 'bar' && buchtHier(kasseId))
            || (rechnung.status === 'offen' && (istLeitung() || zustand.konto?.id === rechnung.benutzer_id))
            || (rechnung.status === 'bezahlt' && istLeitung())
            ? el('button', {
                class: 'knopf kompakt gefahr', text: 'Löschen',
                onclick: async () => {
                  if (!(await bestaetigen(
                    rechnung.art === 'bar' ? 'Barauszahlung löschen' : 'Rechnung löschen',
                    (rechnung.art === 'bar' ? 'Die Barauszahlung' : 'Die Rechnung')
                      + ' wird gelöscht. Der Betrag steht danach wieder als vorgestreckt da '
                      + 'und lässt sich neu abrechnen.',
                    'Löschen'
                  ))) return;
                  try {
                    await api(`/kassen/${kasseId}/rechnungen/${rechnung.id}`, { methode: 'DELETE' });
                    melden('Gelöscht.');
                    zeichnen();
                  } catch (fehler) { melden(fehler.message, true); }
                }
              })
            : null,
          istKassier() && rechnung.status === 'offen'
            ? el('button', {
                class: 'knopf blau kompakt', text: 'Bezahlt',
                onclick: async () => {
                  try {
                    await api(`/kassen/${kasseId}/rechnungen/${rechnung.id}/bezahlt`, {
                      methode: 'POST', daten: { bezahlt: true, datum: heute() }
                    });
                    melden('Rechnung als bezahlt gebucht.');
                    zeichnen();
                  } catch (fehler) { melden(fehler.message, true); }
                }
              })
            : null
        ])
      ])
    ))
  ]);
}

function rueckerstattungBuchen(kasseId, person) {
  const formular = el('form', {}, [
    el('p', { text: `${person.person} bekommt CHF ${chf(person.summe)} für ${person.anzahl} ${person.anzahl === 1 ? 'Beleg' : 'Belege'}.` }),
    el('div', { class: 'feld-paar' }, [
      el('label', { text: 'Datum der Auszahlung' }, [
        el('input', { name: 'datum', type: 'date', value: heute(), required: true })
      ]),
      el('label', { text: 'Wie bezahlt?' }, [
        el('select', { name: 'methode' }, [
          el('option', { value: 'bank', text: 'Überweisung' }),
          el('option', { value: 'bar', text: 'bar' }),
          el('option', { value: 'twint', text: 'TWINT' }),
          el('option', { value: 'verrechnet', text: 'verrechnet' })
        ])
      ])
    ]),
    // Der Kassenchef streckt immer selbst vor; der Verein zahlt es ihm am
    // Jahresende ueber die Rechnung zurueck.
    el('input', { type: 'hidden', name: 'quelle', value: 'eigene_tasche' }),
    el('label', { text: 'Notiz (freiwillig)' }, [el('input', { name: 'notiz' })]),
    el('p', {
      class: 'hinweis',
      text: 'Du streckst den Betrag vor. Er steht danach unter deinem Namen bei dieser Kasse, '
        + 'und am Jahresende stellst du daraus eine Rechnung an den Verein.'
    })
  ]);

  dialogZeigen(`${person.person} bezahlen`, formular, [
    el('button', { class: 'knopf', text: 'Abbrechen', onclick: dialogSchliessen }),
    el('button', {
      class: 'knopf primaer', text: 'Bezahlt',
      onclick: async () => {
        const daten = Object.fromEntries(new FormData(formular));
        try {
          await api(`/kassen/${kasseId}/rueckerstattungen`, {
            methode: 'POST',
            daten: { ...daten, person: person.person, beleg_ids: person.belege.map((b) => b.id) }
          });
          dialogSchliessen();
          melden(`CHF ${chf(person.summe)} an ${person.person} bezahlt.`);
          zeichnen();
        } catch (fehler) { melden(fehler.message, true); }
      }
    })
  ]);
}

function belegeKarte(belege, kasseId) {
  return el('div', { class: 'karte' }, [
    el('div', { class: 'karte-kopf' }, [
      el('h2', { text: `Belege dieser Kasse (${belege.length})` })
    ]),
    belege.length
      ? el('div', { class: 'belegliste' }, belege.map((beleg) => belegZeile(beleg, kasseId)))
      : el('div', { class: 'leer', text: 'Noch keine Belege in dieser Kasse.' })
  ]);
}

function belegZeile(beleg, kasseId) {
  const bild = beleg.anzahl_dateien
    ? el('img', {
        class: 'beleg-bild', alt: '', loading: 'lazy',
        src: `/api/belege/${beleg.id}/vorschau`,
        onerror: (e) => e.target.replaceWith(el('div', { class: 'beleg-bild ohne', text: 'PDF' }))
      })
    : el('div', { class: 'beleg-bild ohne', text: 'kein Foto' });

  const schild = {
    offen: el('span', { class: 'schild offen', text: 'zu prüfen' }),
    geprueft: beleg.zahlungsart === 'privat' && !beleg.rueckerstattet_am
      ? el('span', { class: 'schild schuld', text: 'noch offen an ' + (beleg.person || 'Person') })
      : el('span', { class: 'schild geprueft', text: 'geprüft' }),
    abgelehnt: el('span', { class: 'schild abgelehnt', text: 'abgelehnt' })
  }[beleg.status];

  return el('button', {
    class: 'beleg-zeile', type: 'button',
    onclick: () => belegDialog(beleg.id, kasseId)
  }, [
    bild,
    el('div', { class: 'beleg-text' }, [
      el('div', { class: 'titel', text: `Nr. ${beleg.nummer} · ${beleg.beschreibung}` }),
      el('div', { class: 'unter', text: [datum(beleg.datum), beleg.person, beleg.haendler].filter(Boolean).join(' · ') }),
      el('div', { class: 'schilder' }, [schild])
    ]),
    el('div', { class: 'beleg-betrag' }, [
      `CHF ${chf(beleg.betrag_rappen)}`,
      beleg.privat_rappen
        ? el('div', { class: 'privat-notiz', text: `ohne ${chf(beleg.privat_rappen)} privat` })
        : null
    ])
  ]);
}

// --------------------------------------------------------- Beleg ansehen

const ZAHLUNGSART_TEXT = {
  privat: 'privat ausgelegt',
  kasse_bar: 'Kasse bar',
  kasse_karte: 'Kassenkarte',
  rechnung: 'Rechnung'
};

async function belegDialog(id, kasseId) {
  let beleg;
  try { beleg = await api(`/belege/${id}`); }
  catch (fehler) { return melden(fehler.message, true); }

  const bilder = beleg.dateien.map((datei) =>
    datei.mime === 'application/pdf'
      ? el('p', {}, [el('a', { href: `/api/belege/${id}/dateien/${datei.id}`, target: '_blank', rel: 'noopener', text: 'PDF-Beleg öffnen' })])
      : el('a', { href: `/api/belege/${id}/dateien/${datei.id}`, target: '_blank', rel: 'noopener' }, [
          el('img', { class: 'beleg-gross', src: `/api/belege/${id}/dateien/${datei.id}`, alt: '' })
        ])
  );

  const inhalt = el('div', {}, [
    ...bilder,
    el('dl', { class: 'daten-liste' }, [
      el('dt', { text: beleg.privat_rappen ? 'Für Cevi' : 'Betrag' }),
      el('dd', { text: `CHF ${chf(beleg.betrag_rappen)}` }),
      beleg.privat_rappen ? el('dt', { text: 'Laut Beleg' }) : null,
      beleg.privat_rappen
        ? el('dd', {
            text: `CHF ${chf(beleg.betrag_rappen + beleg.privat_rappen)}, davon privat CHF ${chf(beleg.privat_rappen)}`
          })
        : null,
      el('dt', { text: 'Nummer' }), el('dd', { text: `Nr. ${beleg.nummer} (${beleg.jahr})` }),
      el('dt', { text: 'Datum' }), el('dd', { text: datum(beleg.datum) }),
      el('dt', { text: 'Kasse' }), el('dd', { text: beleg.kasse_name }),
      el('dt', { text: 'Wofür' }), el('dd', { text: beleg.beschreibung }),
      beleg.haendler ? el('dt', { text: 'Laden' }) : null,
      beleg.haendler ? el('dd', { text: beleg.haendler }) : null,
      el('dt', { text: 'Bezahlt mit' }), el('dd', { text: ZAHLUNGSART_TEXT[beleg.zahlungsart] || beleg.zahlungsart }),
      beleg.person ? el('dt', { text: 'Ausgelegt von' }) : null,
      beleg.person ? el('dd', { text: beleg.person }) : null,
      el('dt', { text: 'Status' }),
      el('dd', { text: beleg.status === 'geprueft' ? 'geprüft' : beleg.status === 'offen' ? 'noch zu prüfen' : 'abgelehnt' }),
      beleg.rueckerstattet_am ? el('dt', { text: 'Zurückerstattet' }) : null,
      beleg.rueckerstattet_am ? el('dd', { text: datum(beleg.rueckerstattet_am) }) : null,
      beleg.notiz ? el('dt', { text: 'Notiz' }) : null,
      beleg.notiz ? el('dd', { text: beleg.notiz }) : null,
      beleg.ablehnungsgrund ? el('dt', { text: 'Grund' }) : null,
      beleg.ablehnungsgrund ? el('dd', { text: beleg.ablehnungsgrund }) : null
    ])
  ]);

  const knoepfe = [];
  if (beleg.darf_bearbeiten) {
    knoepfe.push(el('button', {
      class: 'knopf', text: 'Bearbeiten',
      onclick: () => belegBearbeiten(beleg)
    }));
  }
  if (darfBuchen() && zustand.kassenIds.includes(beleg.kasse_id)) {
    if (beleg.status !== 'geprueft') {
      knoepfe.push(el('button', {
        class: 'knopf primaer', text: 'Prüfen und buchen',
        onclick: () => statusSetzen(beleg.id, 'geprueft')
      }));
    }
    if (beleg.status !== 'abgelehnt' && !beleg.rueckerstattung_id) {
      knoepfe.push(el('button', {
        class: 'knopf gefahr', text: 'Ablehnen',
        onclick: () => statusSetzen(beleg.id, 'abgelehnt')
      }));
    }
    if (beleg.status === 'geprueft' && !beleg.rueckerstattung_id) {
      knoepfe.push(el('button', {
        class: 'knopf', text: 'Zurück auf offen',
        onclick: () => statusSetzen(beleg.id, 'offen')
      }));
    }
  }
  if (beleg.darf_bearbeiten && !beleg.rueckerstattung_id) {
    knoepfe.push(el('button', {
      class: 'knopf gefahr', text: 'Löschen',
      onclick: async () => {
        if (!(await bestaetigen('Beleg löschen', `Beleg Nr. ${beleg.nummer} wirklich löschen?`, 'Löschen'))) return;
        try {
          await api(`/belege/${beleg.id}`, { methode: 'DELETE' });
          dialogSchliessen();
          melden('Beleg gelöscht.');
          zeichnen();
        } catch (fehler) { melden(fehler.message, true); }
      }
    }));
  }

  dialogZeigen(`Beleg Nr. ${beleg.nummer}`, inhalt, knoepfe);

  async function statusSetzen(belegId, status) {
    try {
      await api(`/belege/${belegId}/status`, { methode: 'POST', daten: { status } });
      dialogSchliessen();
      melden(status === 'geprueft' ? 'Beleg geprüft und gebucht.' : 'Beleg geändert.');
      zeichnen();
    } catch (fehler) { melden(fehler.message, true); }
  }
}

/**
 * Beleg bearbeiten: alle Angaben, die Kasse und die Fotos. Erlaubt dem
 * Kassenchef und, solange der Beleg noch nicht geprueft ist, dem, der ihn
 * erfasst hat. Ist er schon ausbezahlt, bleiben Betrag und Kasse fest.
 */
async function belegBearbeiten(beleg) {
  let kassen = [];
  try { kassen = await api('/kassen'); } catch { kassen = []; }
  const ausbezahlt = Boolean(beleg.rueckerstattung_id);

  // --- Fotos: vorhandene entfernen, neue dazulegen
  const weg = new Set();
  const neueDateien = [];
  const fotoGitter = el('div', { class: 'foto-gitter' });

  function fotosZeichnen() {
    const vorhanden = beleg.dateien
      .filter((datei) => !weg.has(datei.id))
      .map((datei) => el('figure', {}, [
        el('img', {
          alt: '',
          src: datei.mime === 'application/pdf'
            ? 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Crect width=%2264%22 height=%2264%22 fill=%22%23e2e4ea%22/%3E%3Ctext x=%2232%22 y=%2238%22 font-size=%2214%22 text-anchor=%22middle%22 fill=%22%235d616e%22 font-family=%22sans-serif%22%3EPDF%3C/text%3E%3C/svg%3E'
            : `/api/belege/${beleg.id}/dateien/${datei.id}`
        }),
        el('button', {
          class: 'foto-weg', type: 'button', title: 'Foto entfernen', text: '×',
          onclick: () => { weg.add(datei.id); fotosZeichnen(); }
        })
      ]));
    const dazu = neueDateien.map((datei, platz) => el('figure', {}, [
      el('img', { alt: datei.name, src: URL.createObjectURL(datei) }),
      el('button', {
        class: 'foto-weg', type: 'button', title: 'Entfernen', text: '×',
        onclick: () => { neueDateien.splice(platz, 1); fotosZeichnen(); }
      })
    ]));
    fotoGitter.replaceChildren(...vorhanden, ...dazu);
  }

  const dateiFeld = el('input', {
    type: 'file', accept: 'image/*,application/pdf', multiple: true, capture: 'environment',
    onchange: (ereignis) => {
      for (const datei of ereignis.target.files) neueDateien.push(datei);
      ereignis.target.value = '';
      fotosZeichnen();
    }
  });
  fotosZeichnen();

  // --- Angaben
  const zahlungsartFeld = el('select', { name: 'zahlungsart' },
    Object.entries(ZAHLUNGSART_TEXT).map(([wert, text]) =>
      el('option', { value: wert, text, selected: wert === beleg.zahlungsart }))
  );
  await leiterLaden();
  const person = personWahl(beleg.person || '');
  const nameZeile = person.zeile;
  nameZeile.hidden = beleg.zahlungsart !== 'privat';
  person.pflicht(beleg.zahlungsart === 'privat');
  zahlungsartFeld.addEventListener('change', () => {
    nameZeile.hidden = zahlungsartFeld.value !== 'privat';
    person.pflicht(zahlungsartFeld.value === 'privat');
  });

  const kassenAuswahl = kassen.filter((k) => k.aktiv !== 0 || k.id === beleg.kasse_id);
  const kasseFeld = el('select', { name: 'kasse_id', disabled: ausbezahlt },
    (kassenAuswahl.length ? kassenAuswahl : [{ id: beleg.kasse_id, name: beleg.kasse_name }])
      .map((kasse) => el('option', {
        value: String(kasse.id), text: kasse.name, selected: kasse.id === beleg.kasse_id
      }))
  );

  const privat = privatFeld(beleg.privat_rappen || 0, ausbezahlt);
  const formular = el('form', {}, [
    el('div', { class: 'feld-paar' }, [
      el('label', { text: 'Betrag laut Beleg CHF' }, [
        el('input', {
          name: 'betrag', inputmode: 'decimal', required: true, disabled: ausbezahlt,
          value: ((beleg.betrag_rappen + (beleg.privat_rappen || 0)) / 100).toFixed(2)
        })
      ]),
      el('label', { text: 'Einkaufsdatum' }, [
        el('input', { name: 'datum', type: 'date', value: beleg.datum, required: true })
      ])
    ]),
    privat.zeile,
    el('label', { text: 'Wofür war das?' }, [
      el('input', { name: 'beschreibung', value: beleg.beschreibung, required: true })
    ]),
    el('div', { class: 'feld-paar' }, [
      el('label', { text: 'Kasse' }, [kasseFeld]),
      el('label', { text: 'Laden / Händler' }, [
        el('input', { name: 'haendler', value: beleg.haendler || '' })
      ])
    ]),
    el('label', { text: 'Bezahlt mit' }, [zahlungsartFeld]),
    nameZeile,
    el('label', { text: 'Notiz (freiwillig)' }, [
      el('textarea', { name: 'notiz', text: beleg.notiz || '' })
    ]),
    ausbezahlt
      ? el('p', {
          class: 'hinweis',
          text: 'Dieser Beleg ist schon ausbezahlt. Betrag und Kasse bleiben darum fest.'
        })
      : null,
    el('h3', { text: 'Fotos', style: 'margin: 14px 0 8px' }),
    fotoGitter,
    el('label', { class: 'aufnahmefeld', style: 'margin-top: 10px' }, [
      el('strong', { text: 'Foto dazulegen' }),
      'JPG, PNG oder PDF',
      dateiFeld
    ])
  ]);

  const speichern = el('button', {
    class: 'knopf primaer', text: 'Speichern',
    onclick: async () => {
      if (!formular.reportValidity()) return;
      const daten = Object.fromEntries(new FormData(formular));
      // Gesperrte Felder schickt der Browser nicht mit - dann bleibt der alte Wert.
      speichern.disabled = true;
      try {
        const neu = await api(`/belege/${beleg.id}`, { methode: 'PATCH', daten });
        for (const dateiId of weg) {
          await api(`/belege/${beleg.id}/dateien/${dateiId}`, { methode: 'DELETE' });
        }
        if (neueDateien.length) {
          const felder = new FormData();
          for (const datei of neueDateien) felder.append('dateien', datei);
          await api(`/belege/${beleg.id}/dateien`, { methode: 'POST', formular: felder });
        }
        dialogSchliessen();
        melden(neu.nummer !== beleg.nummer || neu.kasse_id !== beleg.kasse_id
          ? `Gespeichert – jetzt Beleg Nr. ${neu.nummer} in ${neu.kasse_name}.`
          : 'Beleg gespeichert.');
        zeichnen();
      } catch (fehler) {
        melden(fehler.message, true);
        speichern.disabled = false;
      }
    }
  });

  privat.verbinden(formular);

  dialogZeigen(`Beleg Nr. ${beleg.nummer} bearbeiten`, formular, [
    el('button', { class: 'knopf', text: 'Abbrechen', onclick: dialogSchliessen }),
    speichern
  ]);
}

// ------------------------------------------------------ Einnahmen / Kasse

function einnahmeKarte(buch, kasseId, kasse) {
  const formular = el('form', {
    onsubmit: async (ereignis) => {
      ereignis.preventDefault();
      const daten = Object.fromEntries(new FormData(ereignis.target));
      try {
        await api(`/kassen/${kasseId}/einnahmen`, { methode: 'POST', daten });
        melden('Einnahme gebucht.');
        zeichnen();
      } catch (fehler) { melden(fehler.message, true); }
    }
  }, [
    el('div', { class: 'feld-paar' }, [
      el('label', { text: 'Datum' }, [el('input', { name: 'datum', type: 'date', value: heute(), required: true })]),
      el('label', { text: 'Betrag CHF' }, [
        el('input', { name: 'betrag', inputmode: 'decimal', placeholder: '250.00', required: true })
      ])
    ]),
    el('label', { text: 'Wofür' }, [
      el('input', { name: 'beschreibung', placeholder: 'z.B. Übertrag, Lagerbeiträge, Zuschuss', required: true })
    ]),
    el('button', { class: 'knopf blau', type: 'submit', text: 'Einnahme buchen' })
  ]);

  return el('div', { class: 'karte' }, [
    el('div', { class: 'karte-kopf' }, [
      el('h2', { text: 'Geld, das in die Kasse kommt' }),
      istLeitung()
        ? el('button', {
            class: 'knopf kompakt', text: 'Kasse ändern',
            onclick: () => kasseBearbeiten(kasse)
          })
        : null
    ]),
    formular
  ]);
}

// ------------------------------------------------------ Ansicht: Startseite

/** Mit dem gemeinsamen Passwort angemeldet: zuerst sagen, wer man ist. */
async function werBistDuAnsicht() {
  await leiterLaden();

  function waehlen(name) {
    zustand.name = name;
    zustand.werFragen = false;
    speicherSchreiben('cmk_name', name);
    location.hash = '#/';
    zeichnen();
  }

  const eigenes = el('form', {
    onsubmit: (ereignis) => {
      ereignis.preventDefault();
      const name = String(new FormData(ereignis.target).get('name') || '').trim();
      if (name.length >= 2) waehlen(name);
    }
  }, [
    el('label', { text: zustand.leiter.length ? 'Nicht in der Liste?' : 'Dein Name' }, [
      el('input', { name: 'name', placeholder: 'Vorname Name', required: true, autocomplete: 'off' })
    ]),
    el('button', { class: 'knopf', type: 'submit', text: 'Weiter' })
  ]);

  return [
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: 'Wer bist du?' }),
        el('p', { text: 'Dein Name steht dann bei deinen Belegen. Das Gerät merkt ihn sich.' })
      ])
    ]),
    zustand.leiter.length
      ? el('div', { class: 'namen-gitter' }, zustand.leiter.map((leiter) =>
          el('button', {
            class: `knopf namen-knopf${leiter.name === zustand.name ? ' primaer' : ''}`,
            type: 'button', text: leiter.name,
            onclick: () => waehlen(leiter.name)
          })
        ))
      : null,
    el('div', { class: 'karte', style: 'margin-top: 20px' }, [eigenes])
  ];
}

async function startAnsicht() {
  if (mitKonto()) return kassenAnsicht();
  if (zustand.werFragen || !zustand.name) return werBistDuAnsicht();

  const meine = await api('/belege/meine').catch(() => []);
  return [
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: zustand.name ? `Hoi ${zustand.name}` : 'Cevi March Kasse' }),
        el('p', { text: 'Beleg fotografieren, Betrag eintippen, fertig. Die Nummer vergibt die App.' })
      ]),
      el('button', {
        class: 'knopf kompakt', text: zustand.name ? `Nicht ${zustand.name}?` : 'Wer bist du?',
        onclick: () => { zustand.werFragen = true; zeichnen(); }
      })
    ]),
    el('a', { class: 'riesenknopf', href: '#/neu' }, [
      'Beleg erfassen',
      el('span', { text: 'Foto machen, Betrag und Datum eintippen' })
    ]),
    meine.length
      ? el('div', { class: 'karte', style: 'margin-top: 24px' }, [
          el('div', { class: 'karte-kopf' }, [el('h2', { text: 'Deine letzten Belege' })]),
          el('div', { class: 'belegliste' }, meine.slice(0, 5).map((beleg) => belegZeile(beleg)))
        ])
      : null
  ];
}

async function meineBelegeAnsicht() {
  const meine = await api('/belege/meine');
  return [
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: 'Meine Belege' }),
        el('p', { text: 'Alle Belege, die von diesem Gerät eingereicht wurden.' })
      ])
    ]),
    el('div', { class: 'karte' }, [
      meine.length
        ? el('div', { class: 'belegliste' }, meine.map((beleg) => belegZeile(beleg)))
        : el('div', { class: 'leer', text: 'Noch nichts eingereicht.' })
    ])
  ];
}

// --------------------------------------------------- Ansicht: neuer Beleg

async function neuerBelegAnsicht(kasseVorgabe) {
  const kassen = await api('/kassen');
  zustand.kassen = kassen;
  if (!kassen.length) {
    return el('div', { class: 'karte leer', text: 'Es gibt noch keine Kasse. Die Abteilungsleitung muss zuerst eine anlegen.' });
  }

  const dateien = [];
  const vorschau = el('div', { class: 'foto-gitter' });

  const dateiFeld = el('input', {
    type: 'file', accept: 'image/*,application/pdf', multiple: true, capture: 'environment',
    onchange: (ereignis) => {
      for (const datei of ereignis.target.files) dateien.push(datei);
      ereignis.target.value = '';
      vorschauZeichnen();
    }
  });

  function vorschauZeichnen() {
    vorschau.replaceChildren(
      ...dateien.map((datei, platz) =>
        el('figure', {}, [
          el('img', {
            alt: datei.name,
            src: datei.type === 'application/pdf'
              ? 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Crect width=%2264%22 height=%2264%22 fill=%22%23e2e4ea%22/%3E%3Ctext x=%2232%22 y=%2238%22 font-size=%2214%22 text-anchor=%22middle%22 fill=%22%235d616e%22 font-family=%22sans-serif%22%3EPDF%3C/text%3E%3C/svg%3E'
              : URL.createObjectURL(datei)
          }),
          el('button', {
            class: 'foto-weg', type: 'button', title: 'Entfernen', text: '×',
            onclick: () => { dateien.splice(platz, 1); vorschauZeichnen(); }
          })
        ])
      )
    );
  }

  await leiterLaden();
  const person = personWahl(zustand.name);

  const kasseFeld = el('select', { name: 'kasse_id', required: true },
    kassen.map((kasse) => el('option', {
      value: String(kasse.id), text: kasse.name,
      selected: String(kasse.id) === String(kasseVorgabe)
    }))
  );


  const zahlungsartFeld = el('select', { name: 'zahlungsart' }, [
    el('option', { value: 'privat', text: 'Privat ausgelegt – ich bekomme das Geld zurück' }),
    el('option', { value: 'kasse_bar', text: 'Direkt aus der Kasse (bar)' }),
    el('option', { value: 'kasse_karte', text: 'Mit der Kassenkarte' }),
    el('option', { value: 'rechnung', text: 'Rechnung an den Verein' })
  ]);

  const nameZeile = el('div', {}, [
    person.zeile,
    el('p', {
      class: 'hinweis', style: 'margin-top: -6px',
      text: 'Hat jemand anderes bezahlt, hier einfach die Person wechseln.'
    })
  ]);
  person.pflicht(true);
  zahlungsartFeld.addEventListener('change', () => {
    nameZeile.hidden = zahlungsartFeld.value !== 'privat';
    person.pflicht(zahlungsartFeld.value === 'privat');
  });

  const senden = el('button', { class: 'knopf primaer breit', type: 'submit', text: 'Beleg einreichen' });
  const neuPrivat = privatFeld();

  const formular = el('form', {
    onsubmit: async (ereignis) => {
      ereignis.preventDefault();
      senden.disabled = true;
      senden.textContent = 'Wird gesendet …';
      const felder = new FormData(ereignis.target);
      for (const datei of dateien) felder.append('dateien', datei);
      try {
        const beleg = await api('/belege', { methode: 'POST', formular: felder });
        // Wer noch keinen Namen hinterlegt hat, wird mit diesem gemerkt.
        if (!zustand.name && felder.get('person')) {
          zustand.name = String(felder.get('person')).trim();
          speicherSchreiben('cmk_name', zustand.name);
        }
        melden(`Gespeichert als Beleg Nr. ${beleg.nummer} in ${beleg.kasse_name}.`);
        location.hash = mitKonto() ? `#/kasse/${beleg.kasse_id}` : '#/';
        zeichnen();
      } catch (fehler) {
        melden(fehler.message, true);
        senden.disabled = false;
        senden.textContent = 'Beleg einreichen';
      }
    }
  }, [
    el('label', { class: 'aufnahmefeld' }, [
      el('strong', { text: 'Beleg fotografieren oder Datei wählen' }),
      'JPG, PNG oder PDF – mehrere möglich',
      dateiFeld
    ]),
    vorschau,
    el('div', { class: 'feld-paar', style: 'margin-top: 16px' }, [
      el('label', { text: 'Betrag laut Beleg CHF' }, [
        el('input', { name: 'betrag', inputmode: 'decimal', placeholder: '12.50', required: true, autofocus: true })
      ]),
      el('label', { text: 'Einkaufsdatum' }, [
        el('input', { name: 'datum', type: 'date', value: heute(), required: true })
      ])
    ]),
    neuPrivat.zeile,
    el('label', { text: 'Wofür war das?' }, [
      el('input', { name: 'beschreibung', placeholder: 'z.B. Znüni Samstagsprogramm', required: true })
    ]),
    el('div', { class: 'feld-paar' }, [
      el('label', { text: 'Kasse' }, [kasseFeld]),
      el('label', { text: 'Laden / Händler' }, [
        el('input', { name: 'haendler', placeholder: 'z.B. Migros Lachen' })
      ])
    ]),
    el('label', { text: 'Bezahlt mit' }, [zahlungsartFeld]),
    nameZeile,
    el('label', { text: 'Notiz (freiwillig)' }, [el('textarea', { name: 'notiz' })]),
    el('p', { class: 'hinweis', text: 'Die Belegnummer vergibt die App beim Speichern – du musst nichts mehr von Hand nummerieren.' }),
    senden
  ]);

  neuPrivat.verbinden(formular);

  return [
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: 'Beleg erfassen' }),
        el('p', { text: 'Foto, Betrag, Datum – der Rest macht die App.' })
      ])
    ]),
    el('div', { class: 'karte' }, [formular])
  ];
}

// ------------------------------------------------ Ansicht: Leiterliste

async function leiterAnsicht() {
  await leiterLaden();

  const eingabe = el('textarea', {
    name: 'namen', rows: 4,
    placeholder: 'Ein Name pro Zeile, z.B.\nMalteser\nPepita\nSlate'
  });

  async function hinzufuegen(ereignis) {
    ereignis.preventDefault();
    try {
      const antwort = await api('/leiter', { methode: 'POST', daten: { namen: eingabe.value } });
      melden(antwort.neu === 1 ? '1 Name hinzugefügt.' : `${antwort.neu} Namen hinzugefügt.`);
      zeichnen();
    } catch (fehler) { melden(fehler.message, true); }
  }

  function umbenennen(leiter) {
    const feld = el('input', { name: 'name', value: leiter.name, required: true });
    dialogZeigen('Name ändern', el('form', {}, [
      el('label', { text: 'Name' }, [feld]),
      el('p', { class: 'hinweis', text: 'Belege mit dem alten Namen bekommen den neuen gleich mit.' })
    ]), [
      el('button', { class: 'knopf', text: 'Abbrechen', onclick: dialogSchliessen }),
      el('button', {
        class: 'knopf primaer', text: 'Speichern',
        onclick: async () => {
          try {
            await api(`/leiter/${leiter.id}`, { methode: 'PATCH', daten: { name: feld.value } });
            dialogSchliessen();
            melden('Name geändert.');
            zeichnen();
          } catch (fehler) { melden(fehler.message, true); }
        }
      })
    ]);
  }

  async function entfernen(leiter) {
    if (!(await bestaetigen('Aus der Liste nehmen',
      `${leiter.name} erscheint dann nicht mehr zur Auswahl. Bestehende Belege behalten den Namen.`,
      'Entfernen'))) return;
    try {
      await api(`/leiter/${leiter.id}`, { methode: 'DELETE' });
      melden(`${leiter.name} entfernt.`);
      zeichnen();
    } catch (fehler) { melden(fehler.message, true); }
  }

  return [
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: 'Leiterinnen und Leiter' }),
        el('p', {
          text: 'Aus dieser Liste wählt man beim Anmelden, wer man ist, und bei jedem Beleg, '
            + 'wer das Geld ausgelegt hat.'
        })
      ])
    ]),
    el('div', { class: 'karte' }, [
      el('div', { class: 'karte-kopf' }, [el('h2', { text: 'Namen hinzufügen' })]),
      el('form', { onsubmit: hinzufuegen }, [
        el('label', { text: 'Namen (einer pro Zeile)' }, [eingabe]),
        el('button', { class: 'knopf primaer', type: 'submit', text: 'Hinzufügen' })
      ])
    ]),
    el('div', { class: 'karte' }, [
      el('div', { class: 'karte-kopf' }, [
        el('h2', { text: `In der Liste (${zustand.leiter.length})` })
      ]),
      zustand.leiter.length
        ? el('div', {}, zustand.leiter.map((leiter) =>
            el('div', { class: 'schuld-zeile' }, [
              el('div', { class: 'name', text: leiter.name }),
              el('div', { class: 'knopf-reihe' }, [
                el('button', { class: 'knopf kompakt', text: 'Ändern', onclick: () => umbenennen(leiter) }),
                el('button', { class: 'knopf kompakt gefahr', text: 'Entfernen', onclick: () => entfernen(leiter) })
              ])
            ])
          ))
        : el('div', { class: 'leer', text: 'Noch keine Namen. Oben eintragen.' })
    ])
  ];
}

// ------------------------------------------------ Ansicht: Personen (Konten)

async function kontenAnsicht() {
  const [konten, kassen] = await Promise.all([api('/benutzer'), api('/kassen')]);

  return [
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: 'Konten' }),
        el('p', { text: 'Abteilungsleitung, Vereinskassier und Kassenchefs. Alle übrigen brauchen kein Konto – sie erfassen Belege mit dem gemeinsamen Passwort.' })
      ]),
      el('button', {
        class: 'knopf primaer', text: 'Person anlegen',
        onclick: () => kontoBearbeiten(null, kassen)
      })
    ]),

    el('div', { class: 'karte' }, [
      el('div', {}, konten.map((konto) =>
        el('div', { class: 'schuld-zeile' }, [
          el('div', {}, [
            el('div', {
              class: 'name',
              text: konto.name + (konto.aktiv ? '' : ' (gesperrt)')
            }),
            el('div', {
              class: 'zeilen-notiz',
              text: [
                konto.rolle === 'admin'
                  ? 'Abteilungsleitung – darf alles'
                  : konto.rolle === 'kassier'
                    ? 'Vereinskassier – begleicht Rechnungen'
                    : 'Kassenchef',
                konto.email,
                konto.rolle !== 'chef'
                  ? 'alle Kassen'
                  : konto.kassen.length
                    ? konto.kassen.map((k) => k.name).join(', ')
                    : 'noch keine Kasse freigegeben',
                konto.passwort_neu ? 'hat das Startpasswort noch nicht geändert' : null
              ].filter(Boolean).join(' · ')
            })
          ]),
          el('div', { class: 'knopf-reihe' }, [
            el('button', {
              class: 'knopf kompakt', text: 'Ändern',
              onclick: () => kontoBearbeiten(konto, kassen)
            }),
            el('button', {
              class: 'knopf kompakt', text: 'Neues Passwort',
              onclick: () => passwortSetzen(konto)
            })
          ])
        ])
      ))
    ]),

    el('div', { class: 'karte' }, [
      el('div', { class: 'karte-kopf' }, [el('h2', { text: 'Passwort zum Belege erfassen' })]),
      el('p', {
        class: 'hinweis',
        text: 'Dieses eine Passwort gilt für alle Leiterinnen und Leiter. Damit reichen sie bei jeder Kasse Belege ein und sehen nur ihre eigenen – keine Kassenstände, keine fremden Belege.'
      }),
      melderPasswortFormular()
    ])
  ];
}

function melderPasswortFormular() {
  const feld = el('input', { name: 'passwort', type: 'text', required: true, minLength: 4 });
  return el('form', {
    onsubmit: async (ereignis) => {
      ereignis.preventDefault();
      if (!(await bestaetigen(
        'Passwort ändern',
        'Alle Leiter müssen sich danach mit dem neuen Passwort neu anmelden. Weiter?',
        'Ändern'
      ))) return;
      try {
        await api('/melder-passwort', { methode: 'POST', daten: { passwort: feld.value } });
        melden('Passwort geändert. Gib es den Leitern weiter.');
        feld.value = '';
      } catch (fehler) { melden(fehler.message, true); }
    }
  }, [
    el('label', { text: 'Neues Passwort' }, [feld]),
    el('div', { class: 'knopf-reihe' }, [
      el('button', { class: 'knopf primaer', type: 'submit', text: 'Passwort setzen' }),
      el('button', {
        class: 'knopf', type: 'button', text: 'Vorschlag holen',
        onclick: async () => {
          try {
            const antwort = await api('/passwort-vorschlag');
            feld.value = antwort.passwort;
            feld.focus();
          } catch (fehler) { melden(fehler.message, true); }
        }
      })
    ])
  ]);
}

/** Zeigt ein frisch erzeugtes Startpasswort gross an - es ist nur einmal sichtbar. */
function startpasswortZeigen(name, passwort, selbstGewaehlt = false) {
  // Ein selbst getipptes Passwort kennt die Abteilungsleitung ohnehin - dann
  // ist das hier nur die Bestaetigung.
  if (selbstGewaehlt) {
    return dialogZeigen('Passwort gesetzt für ' + name, el('div', {}, [
      el('p', { text: 'Das Passwort gilt ab sofort. Gib es persönlich weiter.' }),
      el('p', { class: 'hinweis', text: 'Ändern kann es die Person jederzeit unter "Mein Konto".' })
    ]), [
      el('button', {
        class: 'knopf primaer', text: 'Verstanden',
        onclick: () => { dialogSchliessen(); zeichnen(); }
      })
    ]);
  }
  dialogZeigen('Startpasswort für ' + name, el('div', {}, [
    el('p', { text: 'Gib dieses Passwort persönlich weiter. Es wird nur jetzt angezeigt.' }),
    el('p', {
      style: 'font-size: 1.5rem; font-weight: 800; letter-spacing: .02em; margin: 14px 0;',
      text: passwort
    }),
    el('p', { class: 'hinweis', text: 'Beim ersten Anmelden muss ein eigenes Passwort gesetzt werden.' })
  ]), [
    el('button', {
      class: 'knopf primaer', text: 'Verstanden',
      onclick: () => { dialogSchliessen(); zeichnen(); }
    })
  ]);
}

/** Passwort einer Person neu setzen - selbst getippt oder erzeugt. */
function passwortSetzen(konto) {
  const feld = el('input', {
    name: 'passwort', type: 'text', minLength: 8,
    placeholder: 'leer lassen für ein erzeugtes Passwort', autocomplete: 'off'
  });
  const formular = el('form', {}, [
    el('p', { text: `${konto.name} muss sich danach neu anmelden.` }),
    el('label', { text: 'Neues Passwort (mindestens 8 Zeichen)' }, [feld]),
    el('p', {
      class: 'hinweis',
      text: 'Tippst du selbst eines, gilt es dauerhaft. Lässt du das Feld leer, '
        + 'erzeugt die App ein Startpasswort, das beim ersten Anmelden geändert werden muss.'
    })
  ]);

  dialogZeigen('Passwort für ' + konto.name, formular, [
    el('button', { class: 'knopf', text: 'Abbrechen', onclick: dialogSchliessen }),
    el('button', {
      class: 'knopf kompakt', text: 'Vorschlag holen',
      onclick: async () => {
        try {
          const antwort = await api('/passwort-vorschlag');
          feld.value = antwort.passwort;
        } catch (fehler) { melden(fehler.message, true); }
      }
    }),
    el('button', {
      class: 'knopf primaer', text: 'Passwort setzen',
      onclick: async () => {
        try {
          const antwort = await api(`/benutzer/${konto.id}/passwort`, {
            methode: 'POST', daten: { passwort: feld.value.trim() }
          });
          startpasswortZeigen(konto.name, antwort.startpasswort, antwort.selbst_gewaehlt);
        } catch (fehler) { melden(fehler.message, true); }
      }
    })
  ]);
}

/** Person anlegen oder aendern, samt Freigabe der Kassen. */
function kontoBearbeiten(konto, kassen) {
  const kaesten = kassen.map((kasse) =>
    el('label', {
      style: 'display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-weight: 600; color: inherit;'
    }, [
      el('input', {
        type: 'checkbox', value: String(kasse.id),
        style: 'width: 18px; height: 18px; margin: 0;',
        checked: Boolean(konto?.kassen?.some((k) => k.id === kasse.id))
      }),
      kasse.name
    ])
  );

  const formular = el('form', {}, [
    el('label', { text: 'Name' }, [
      el('input', { name: 'name', required: true, value: konto?.name || '' })
    ]),
    el('label', { text: 'E-Mail' }, [
      el('input', {
        name: 'email', type: 'email', required: !konto,
        value: konto?.email || '', disabled: Boolean(konto)
      })
    ]),
    el('div', { class: 'feld-paar' }, [
      el('label', { text: 'Rolle' }, [
        el('select', { name: 'rolle' }, [
          el('option', {
            value: 'chef', text: 'Kassenchef – führt eine Kasse',
            selected: !konto || konto.rolle === 'chef'
          }),
          el('option', {
            value: 'kassier', text: 'Vereinskassier – begleicht die Rechnungen',
            selected: konto?.rolle === 'kassier'
          }),
          el('option', {
            value: 'admin', text: 'Abteilungsleitung – darf alles',
            selected: konto?.rolle === 'admin'
          })
        ])
      ]),
      konto
        ? el('label', { text: 'Zustand' }, [
            el('select', { name: 'aktiv' }, [
              el('option', { value: '1', text: 'aktiv', selected: Boolean(konto.aktiv) }),
              el('option', { value: '0', text: 'gesperrt', selected: !konto.aktiv })
            ])
          ])
        : null
    ]),
    zahlFelder(konto || {}),
    // Beim Anlegen darf die Abteilungsleitung das Passwort selbst tippen.
    konto
      ? null
      : el('label', { text: 'Passwort (mindestens 8 Zeichen)' }, [
          el('input', {
            name: 'passwort', type: 'text', minLength: 8, autocomplete: 'off',
            placeholder: 'leer lassen für ein erzeugtes Passwort'
          }),
          el('span', {
            class: 'hinweis',
            style: 'display: block; margin-top: 4px;',
            text: 'Tippst du selbst eines, gilt es dauerhaft. Leer lassen: die App erzeugt '
              + 'ein Startpasswort, das beim ersten Anmelden geändert werden muss.'
          })
        ]),
    el('h3', { text: 'Diese Kassen freigeben', style: 'margin: 16px 0 8px' }),
    el('div', {}, kaesten.length ? kaesten : [el('p', { class: 'hinweis', text: 'Noch keine Kasse vorhanden.' })]),
    el('p', {
      class: 'hinweis',
      text: 'Abteilungsleitung und Vereinskassier sehen ohnehin alle Kassen. '
        + 'Die Freigabe zählt für Kassenchefs.'
    })
  ]);

  dialogZeigen(konto ? 'Person ändern' : 'Person anlegen', formular, [
    el('button', { class: 'knopf', text: 'Abbrechen', onclick: dialogSchliessen }),
    el('button', {
      class: 'knopf primaer', text: 'Speichern',
      onclick: async () => {
        const daten = Object.fromEntries(new FormData(formular));
        const gewaehlt = [...formular.querySelectorAll('input[type="checkbox"]')]
          .filter((k) => k.checked)
          .map((k) => Number(k.value));
        if (daten.aktiv !== undefined) daten.aktiv = daten.aktiv === '1';
        try {
          if (konto) {
            await api(`/benutzer/${konto.id}`, { methode: 'PATCH', daten });
            await api(`/benutzer/${konto.id}/kassen`, { methode: 'PUT', daten: { kassen: gewaehlt } });
            dialogSchliessen();
            melden('Gespeichert.');
            zeichnen();
          } else {
            const neu = await api('/benutzer', {
              methode: 'POST', daten: { ...daten, kassen: gewaehlt }
            });
            dialogSchliessen();
            startpasswortZeigen(neu.name, neu.startpasswort, neu.selbst_gewaehlt);
          }
        } catch (fehler) { melden(fehler.message, true); }
      }
    })
  ]);
}

// ------------------------------------------------------ Ansicht: Mein Konto

async function meinKontoAnsicht() {
  const konto = zustand.konto;
  if (!konto) return el('div', { class: 'karte leer', text: 'Dafür braucht es ein eigenes Konto.' });

  const angaben = el('form', {
    onsubmit: async (ereignis) => {
      ereignis.preventDefault();
      try {
        const antwort = await api('/ich', {
          methode: 'PATCH', daten: Object.fromEntries(new FormData(ereignis.target))
        });
        zustand.konto = antwort.konto;
        melden('Gespeichert.');
      } catch (fehler) { melden(fehler.message, true); }
    }
  }, [
    el('label', { text: 'Name' }, [el('input', { name: 'name', value: konto.name, required: true })]),
    zahlFelder(konto),
    el('label', { text: 'Telefon (freiwillig)' }, [
      el('input', { name: 'telefon', value: konto.telefon || '' })
    ]),
    el('button', { class: 'knopf primaer', type: 'submit', text: 'Speichern' })
  ]);

  const passwort = el('form', {
    onsubmit: async (ereignis) => {
      ereignis.preventDefault();
      const daten = Object.fromEntries(new FormData(ereignis.target));
      try {
        await api('/ich/passwort', { methode: 'POST', daten });
        ereignis.target.reset();
        zustand.konto.passwort_neu = false;
        melden('Passwort geändert.');
        zeichnen();
      } catch (fehler) { melden(fehler.message, true); }
    }
  }, [
    el('label', { text: 'Bisheriges Passwort' }, [
      el('input', { name: 'altes_passwort', type: 'password', required: true, autocomplete: 'current-password' })
    ]),
    el('label', { text: 'Neues Passwort (mindestens 8 Zeichen)' }, [
      el('input', { name: 'neues_passwort', type: 'password', required: true, minLength: 8, autocomplete: 'new-password' })
    ]),
    el('button', { class: 'knopf primaer', type: 'submit', text: 'Passwort ändern' })
  ]);

  return [
    el('div', { class: 'seiten-kopf' }, [
      el('div', {}, [
        el('h1', { text: 'Mein Konto' }),
        el('p', {
          text: `${konto.email} · ${ROLLEN_NAMEN[zustand.rolle] || ''}`
        })
      ])
    ]),
    konto.passwort_neu
      ? el('div', { class: 'karte', style: 'border-left: 4px solid var(--rot)' }, [
          el('h2', { text: 'Bitte zuerst ein eigenes Passwort setzen' }),
          el('p', {
            class: 'hinweis',
            text: 'Du bist noch mit dem Startpasswort angemeldet, das die Abteilungsleitung vergeben hat.'
          })
        ])
      : null,
    el('div', { class: 'karte' }, [
      el('div', { class: 'karte-kopf' }, [el('h2', { text: 'Angaben' })]),
      angaben
    ]),
    el('div', { class: 'karte' }, [
      el('div', { class: 'karte-kopf' }, [el('h2', { text: 'Passwort ändern' })]),
      passwort
    ])
  ];
}

// -------------------------------------------------------------- Zeichnen

const ansicht = document.getElementById('ansicht');

async function zeichnen() {
  if (!zustand.rolle) return;
  navigationZeichnen();

  const teile = (location.hash || '#/').slice(2).split('/').filter(Boolean);
  const seite = teile[0] || '';

  ansicht.replaceChildren(el('div', { class: 'leer', text: 'Einen Moment …' }));

  try {
    let inhalt;
    if (seite === 'kasse' && mitKonto()) {
      inhalt = await kasseAnsicht(teile[1], teile[2]);
    } else if (seite === 'neu') {
      inhalt = await neuerBelegAnsicht(teile[1]);
    } else if (seite === 'leiter' && zustand.rolle === 'admin') {
      inhalt = await leiterAnsicht();
    } else if (seite === 'konten' && zustand.rolle === 'admin') {
      inhalt = await kontenAnsicht();
    } else if (seite === 'konto' && mitKonto()) {
      inhalt = await meinKontoAnsicht();
    } else if (seite === 'meine') {
      inhalt = await meineBelegeAnsicht();
    } else {
      inhalt = await startAnsicht();
    }
    ansicht.replaceChildren(...[].concat(inhalt).filter(Boolean));
    window.scrollTo({ top: 0 });
  } catch (fehler) {
    ansicht.replaceChildren(el('div', { class: 'karte leer' }, [
      el('p', { text: fehler.message }),
      el('button', { class: 'knopf', text: 'Nochmal versuchen', onclick: zeichnen })
    ]));
  }
}

window.addEventListener('hashchange', zeichnen);

// ---------------------------------------------------------------- Start

async function starten() {
  appZeigen();
  await zeichnen();
}

(async function los() {
  zustand.geraet = geraetKennung();
  zustand.name = speicherLesen('cmk_name');
  try {
    anmeldungUebernehmen(await api('/ich'));
    await starten();
  } catch {
    anmeldungZeigen();
  }
})();
