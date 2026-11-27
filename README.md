# 🎄 Wichtel-Auslosung

Eine mobile-first Web-App für die Weihnachts-Wichtel-Auslosung – komplett im Browser,
**ohne Backend, ohne Datenbank, ohne Tracking**.

## Features

- **Teilnehmer verwalten**: hinzufügen, umbenennen, entfernen, als abwesend markieren
- **Faire Auslosung**: niemand zieht sich selbst, jede Person wird genau einmal gezogen,
  Zufallsquelle ist ausschließlich `crypto.getRandomValues()` (kryptografisch fair)
- **Pass-the-Phone-Modus**: Anwesende tippen auf ihren Namen, sehen nur ihre eigene
  Zuteilung und verbergen sie wieder, bevor das Gerät weitergegeben wird
- **Abwesende**: jede abwesende Person erhält einen **persönlichen, verschlüsselten Link**
  (AES-GCM) samt QR-Code – kopierbar, teilbar per WhatsApp und E-Mail
- **Keine Datenlecks**: Die komplette Zuteilungsliste wird in der normalen Ansicht
  bewusst nie angezeigt. Der Verschlüsselungsschlüssel lebt nur im URL-Fragment
  (`#/view/…`) und wird nie an einen Server gesendet.
- **Stale-Erkennung**: Ändert sich die Teilnehmerliste nach der Auslosung, warnt die App
  und verlangt eine Neu-Ziehung
- **Persistenz**: Teilnehmer und Zuteilung bleiben im `localStorage` des Browsers
- Deutsche Oberfläche, weihnachtliches Design, Schneefall-Animation

## Tech-Stack

- [Vite](https://vite.dev/) 7 + [React](https://react.dev/) 19 + TypeScript
- [Vitest](https://vitest.dev/) 4 für Unit-Tests
- [qrcode](https://github.com/soldair/node-qrcode) für die QR-Codes
- Web Crypto API (AES-GCM) für die verschlüsselten Links

## Installation & Start

Voraussetzung: Node.js ≥ 20 (empfohlen: aktuelle LTS).

```bash
cd wichtel-app
npm install
npm run dev          # Entwicklungsserver, z. B. http://localhost:5173
```

Hinweis für npm-Versionen, die Install-Skripte blockieren (z. B. npm 12):
Falls `vite`/`esbuild` nach dem `npm install` nicht läuft, einmalig freigeben:

```bash
npm install-scripts approve esbuild
```

## Tests

```bash
npm test             # Vitest, 19 Tests: Auslosungslogik + Verschlüsselung
```

Die Auslosungslogik (`src/lib/draw.ts`) ist bewusst UI-frei und damit direkt testbar:
gültige Derangements, keine Selbstziehung, jeder Empfänger genau einmal,
Fehlermeldung bei zu wenigen Teilnehmern, Kryptografie-Roundtrip (AES-GCM).

## Build & Preview

```bash
npm run build        # Typprüfung (tsc) + Produktions-Build nach dist/
npm run preview      # lokale Vorschau des Builds, z. B. http://localhost:4173
```

Der Build ist eine reine statische Seite (`index.html` + JS/CSS) und kann auf
jeden statischen Host (GitHub Pages, Netlify, S3, …) oder hinter ein Reverse-Proxy
kopiert werden.

## So funktioniert es

### Auslosung

`drawWichtel()` in `src/lib/draw.ts` zieht eine zufällige **Derangement** (Permutation
ohne Fixpunkte) über *alle* Teilnehmer – anwesend und abwesend zusammen. Vorgehen:
zufällige Permutation per Fisher-Yates mit `crypto.getRandomValues()` (Rejection
Sampling gegen Modulo-Bias), bei Selbstziehungen neu ziehen. Im Mittel ≈ 2,7 Versuche,
Ergebnis ist gleichmäßig über alle gültigen Ziehungen verteilt. Fehlt die Möglichkeit
(z. B. nur eine Person), wirft die Funktion eine `DrawError` mit verständlicher
deutscher Meldung, die die UI anzeigt.

Abwesenheit ändert nur den **Zeigekanal**: Anwesende nutzen den Pass-the-Phone-Modus,
Abwesende den verschlüsselten Link – die Ziehung selbst ist identisch.

### Verschlüsselte Links (AES-GCM)

Pro abwesender Person wird ein frischer AES-256-Schlüssel und eine frische 12-Byte-IV
generiert; verschlüsselt wird nur der Name der Zielperson. Der Token hat das Format

```
#/view/<b64url(iv)>.<b64url(key)>.<b64url(chiffretext)>
```

Das Ganze liegt im **Fragment** der URL (nach dem `#`): Fragmente werden nicht an den
Server gesendet, erscheinen nicht in Access-Logs und nicht im Referer-Header. Die
Entschlüsselung erfolgt ausschließlich im Browser der empfangenden Person.
Ungültige oder veränderte Tokens werden sauber als „Link ist ungültig oder wurde
verändert“ abgefangen (GCM authentifiziert den Chiffretext).

### Datenhaltung

Alles bleibt lokal im Browser (`localStorage`):

| Schlüssel | Inhalt |
| --- | --- |
| `wichtel.participants.v1` | Teilnehmerliste (ID, Name, abwesend?) |
| `wichtel.assignment.v1` | Zuteilung (Teilnehmer-ID → Empfänger-ID) |

Zuteilungen sind an die (stabilen) Teilnehmer-IDs geknüpft – Umbenennen bricht nichts.
Andere Geräte/Browser sehen keine der Daten.

## ⚠️ Wichtige Einschränkung: Internetzugang der Abwesenden

Die Links enthalten als Basis-URL `window.location.origin + pathname` – also genau
die Adresse, unter der **du** die App aufrufst. Damit abwesende Personen ihren Link
tatsächlich öffnen können, muss diese Adresse **für sie erreichbar** sein:

- `http://localhost:…` oder `http://192.168.…` funktioniert **nicht** von außen.
- Lösung: die statische Seite unter einer **stabilen öffentlichen URL** betreiben
  (GitHub Pages, Netlify, eigener Server/Reverse-Proxy mit fester Domain).
  Das kann auch ein einfacher statischer Fileserver sein – ein Backend ist
  **nicht** nötig, weil der Schlüssel im Fragment bleibt und der Host das
  niemals sieht.
- Wichtig: Die URL, unter der **du** auslosst, muss dieselbe sein, unter der die
  Empfänger:innen den Link öffnen (z. B. immer über `https://wichtel.beispiel.de`,
  nicht mal `localhost`, mal öffentlich).

## Projektstruktur

```
wichtel-app/
├── index.html
├── package.json
├── vite.config.ts
├── tsconfig.json
└── src/
    ├── main.tsx              # Einstieg
    ├── App.tsx               # Hash-Router (#/view/<token>) + Tabs + State
    ├── styles.css            # mobile-first, weihnachtliches Design
    ├── components/
    │   ├── Snowfall.tsx      # dekorative Schneefall-Animation (CSS)
    │   ├── ParticipantsView.tsx
    │   ├── DrawView.tsx      # Auslosung, Stale-Erkennung, Absent-/Phone-Bereiche
    │   ├── PassThePhone.tsx  # Anwesen-Modus (nur eigene Zuteilung)
    │   ├── AbsentCard.tsx    # QR + Link + kopieren/WhatsApp/E-Mail
    │   └── RevealView.tsx    # Entschlüsselung & Anzeige für Abwesende
    └── lib/                  # UI-freie Logik (getestet)
        ├── draw.ts           # Derangement-Auslosung, validateAssignment
        ├── crypto.ts         # AES-GCM Token erzeugen/prüfen
        ├── share.ts          # Link bauen, WhatsApp-/E-Mail-URLs
        ├── storage.ts        # localStorage-Persistenz
        └── __tests__/        # draw.test.ts, crypto.test.ts
```

## Datenschutz

- Kein Server, keine Datenbank, keine Cookies, kein Analytics, keine externen Aufrufe
  (außer der optionalen WhatsApp-/E-Mail-Share-Funktion, die erst bei Klick ein
  Fenster/Programm öffnet).
- Verschlüsselung und Entschlüsselung laufen vollständig lokal (Web Crypto API).
- Die App speichert nichts abseits des `localStorage` des jeweiligen Browsers.
