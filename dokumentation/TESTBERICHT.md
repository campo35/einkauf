# Testbericht und bekannte Einschränkungen

Stand: 21.12.2026. Alle Tests laufen gegen den **echten Server mit echter SQLite-Datenbank**, ohne Attrappen der eigenen Logik. Simuliert wurden nur Dinge außerhalb der App: die Handykamera (Video mit Barcode) und, mangels API-Schlüssel, der Claude-Server (lokaler Nachbau der API-Antwort).

## Automatisierte Tests

| Suite | Befehl | Ergebnis |
|---|---|---|
| Server (node:test) | `npm test` | **17 / 17 bestanden** |
| Browser-E2E (Playwright, Chromium, Pixel-7-Emulation) | `npm run test:e2e` | **10 / 10 bestanden** (zweimal in Folge, ohne Wiederholungen) |
| Browser-E2E ohne Produktdatenbank | `E2E_OFFLINE=1 npm run test:e2e` | 9 bestanden, 1 übersprungen (Open-Food-Facts-Test) |
| Docker-Image | `docker build` + Container-Start | gebaut. Im Container geprüft: Registrierung, Bon-OCR, Buchung, Backup, Daten nach Neustart erhalten, Sicherheits-Header, Push-Schlüssel |
| Konfiguration | `docker compose config`, `caddy validate` | gültig |
| **Handy-Modus:** Server-Tests mit der Browser-Datenbank (sql.js/WebAssembly über denselben Adapter wie im Browser) | `npm run test:sqljs` | **17 / 17 bestanden** |
| **Handy-Modus:** Browser-E2E ohne Server (App wie auf GitHub Pages unter `/einkauf/` ausgeliefert) | `npx playwright test -c playwright.handy.config.js` | **14 bestanden, 1 übersprungen** (Familien-Synchronisation gibt es nur im Server-Betrieb). Stabilität: 4 × 3 Wiederholungen der ganzen Suite = 168 Läufe ohne Fehler |

Die Abläufe 1–11 laufen im Handy-Modus mit denselben Tests wie im Server-Betrieb: Kassenbon-Texterkennung im Browser, Barcode per Kamera, Liste mit exakten Meldungen, Einkauf, Verbrauch, Lagerorte, Export/Import. Zusätzlich gibt es handy-spezifische Tests (`tests/e2e/handy.spec.js`):
- Daten bleiben nach Neustart erhalten.
- Ein zweites Fenster sieht Änderungen sofort.
- Start und Bedienung ohne Internet.
- Sicherung herunterladen und auf einem neuen Gerät wiederherstellen.
- Simulierter Speicherfehler: Die Änderung wird nicht übernommen und gemeldet.
- Übernahme der Daten aus der alten „Familien-Einkauf“-App.

Eine GitHub-Actions-Pipeline (`.github/workflows/test.yml`) führt Server-Tests, E2E-Tests (beide Betriebsarten) und den Docker-Build bei jedem Push aus. Auf `main` veröffentlicht sie danach den Handy-Modus auf GitHub Pages. Sie läuft erfolgreich: alle Schritte grün auf einem frischen Ubuntu-Runner.

## Die 12 geforderten Abläufe

| # | Ablauf | Getestet durch | Ergebnis |
|---|---|---|---|
| 1 | Kassenbon fotografieren und Produkte übernehmen | E2E `capture.spec.js` (Upload eines Bonbilds über die Oberfläche, Prüfen, Lagerorte wählen, Buchen) + Server `receipts.test.js` | ✅ OCR-Weg vollständig. KI-Weg gegen nachgebaute API (siehe Einschränkungen). Doppelerfassung: gleiches Foto → abgelehnt; gleicher Inhalt → Warnung; Liste wird aktualisiert; Zuordnung wird gelernt |
| 2 | Barcode scannen und Produkt hinzufügen | E2E: Kamera (Chromium mit Video-Kameraquelle, ZXing-Dekodierung) → unbekannt → anlegen → erneut scannen → Korb → buchen → Verbrauch per Scan. Barcode aus der Einkaufsliste. Live-Abfrage bei Open Food Facts (Name, Marke, Größe, Bild-URL) | ✅ |
| 3 | Produkt manuell anlegen | E2E `inventory.spec.js` | ✅ inkl. Preis, MHD, Mindestbestand. Erneute Eingabe erkennt das vorhandene Produkt |
| 4 | Produkt einem Lagerort zuordnen | E2E: Garage → Regal 1 → Schublade B über die Oberfläche, Umbenennen, Löschen. Server: Zyklusschutz, Löschen mit Umlagerung | ✅ |
| 5 | Mehrere Lagerorte für dasselbe Produkt | E2E + Server: 2 + 3 Flaschen an zwei Orten → Gesamt 5, Anzeige beider Orte | ✅ |
| 6 | Produkt auf die Einkaufsliste setzen | E2E Schnelleingabe („6 Mineralwasser“) | ✅ |
| 7 | Automatische Inventarprüfung | E2E prüft die **exakten** Texte: „Bereits vorhanden – 2 Packungen im Kühlschrank 1.“, „Teilweise vorhanden – 3 von 6 Flaschen. Es fehlen noch 3 Flaschen.“, „Nicht vorhanden – bitte einkaufen.“ | ✅ |
| 8 | Vorhandene Mengen korrekt anzeigen | E2E (Liste, Inventar, Produktseite) | ✅ |
| 9 | Fehlmengen automatisch berechnen | E2E: Vorschlag „3 Flaschen kaufen“, Kaufmenge 3 im Abschluss vorbelegt. „Trotzdem kaufen“ für vorhandene Produkte | ✅ |
| 10 | Einkauf bestätigen und Bestand aktualisieren | E2E: Abhaken → Abschluss → Bestand 6 Flaschen, neues Produkt mit Preis angelegt, Liste leer | ✅ |
| 11 | Verbrauch erfassen und Bestand reduzieren | E2E: Lagerortwahl erzwungen bei mehreren Orten, Überbuchung abgelehnt („Nicht genug Bestand“), Korrektur, Umlagern, Protokoll. Server: g → Packung, FEFO, Entsorgen | ✅ |
| 12 | Daten zwischen mehreren Geräten synchronisieren | E2E mit zwei getrennten Browsern: Beitritt per Einladungscode über die Oberfläche, Eintrag erscheint live auf dem zweiten Gerät, Abhaken erscheint auf dem ersten, Inventaränderung wird übernommen. **Offline:** Gerät ohne Netz → Eintrag gemerkt → nach Wiederverbindung genau einmal übertragen | ✅ |

Weitere geprüfte Punkte:
- Idempotenz: dieselbe Buchung zweimal gesendet → einmal gebucht
- Empfehlung „Bestand niedrig – Kaffee zur Einkaufsliste hinzufügen?“ mit Übernahme per Klick
- Automatisches Nachbestellen
- CSV- und JSON-Export, CSV-Import mit Lagerortpfaden, Mindestbestände als Sammelbearbeitung
- Kategorien, Backups
- Registrierung nur mit Einladung, CSRF-Schutz

## Während der Tests gefundene und behobene Fehler

- Manuell neu angelegte Produkte wurden nicht als Einkauf gebucht: Preis und Einkaufsdatum fehlten.
- Neu angelegte Unterorte waren im zugeklappten Baum nicht sichtbar.
- Felder mit mehreren Knöpfen (Lagerort-Art, Mengen-Stepper) waren als `<label>` ausgezeichnet. Dadurch erhielt der erste Knopf die gesamte Beschriftung als Namen. Für Screenreader war das irreführend, und Bedienhilfen trafen den falschen Knopf.
- Schalter reagierten erst nach der Serverantwort. Jetzt schalten sie sofort um.
- Das Anmelde-Ratenlimit war nicht konfigurierbar.

## Bekannte Einschränkungen (ausdrücklich)

**Schnittstellen, die nicht vollständig real getestet werden konnten**

1. **KI-Bonerkennung (Claude): nicht mit echtem API-Schlüssel getestet.** In der Entwicklungsumgebung stand kein Schlüssel zur Verfügung. Getestet wurde gegen einen lokalen Nachbau der API:
   - Format der Anfrage: Modell, Bild, JSON-Schema, Fallback-Parameter, Header
   - Verarbeitung der strukturierten Antwort
   - automatischer Rückfall auf OCR bei Fehlern

   Die **Erkennungsqualität echter Bons durch die KI ist daher nicht nachgewiesen**. Empfehlung: nach Einrichtung 3–5 echte Bons prüfen.
2. **Lokale OCR wurde mit einem am Rechner erzeugten Bonbild getestet** (alle 5 Positionen, Händler, Datum, Summe, Rabatt, Pfand und Mehrfachpackung korrekt). Echte Handyfotos von Thermobons (geknickt, verblasst, schräg, Schatten) werden mit OCR **deutlich schlechter** erkannt. Deshalb gibt es immer den Prüfschritt vor dem Buchen. Für zuverlässige Erkennung im Alltag wird der KI-Schlüssel empfohlen.
3. **Push-Benachrichtigungen: nicht automatisiert getestet.** Nachgewiesen ist nur, dass der Server die VAPID-Schlüssel erzeugt und den öffentlichen Schlüssel ausliefert (Docker-Test). Nicht automatisiert getestet sind die Auslöser (niedriger Bestand, tägliche Erinnerung) und die echte Zustellung über die Push-Dienste von Google, Apple oder Mozilla. Dafür braucht es ein reales Gerät. In der App lässt sich die Zustellung über *Benachrichtigungen → Test* prüfen.
4. **Kein Test auf echten Smartphones.** Die Tests laufen in Chromium mit Handy-Emulation und simulierter Kamera. Nicht automatisiert geprüft sind Safari/iOS (Kamera, PWA-Installation, ZXing-Leistung), Firefox sowie der native `BarcodeDetector` auf Android. Dort ist er vorhanden, in Chromium unter Linux nicht, daher wurde der ZXing-Weg getestet.
5. **Startskripte für den lokalen Testbetrieb nur unter Linux getestet.**
   - Getestet wurde `start-linux.sh` bzw. `npm run lokal` in einer frischen Kopie ohne `node_modules`, `dist` und `data`:
     - Installation und Bau laufen durch.
     - Der Server startet; Registrierung, Bonerkennung und Buchung funktionieren.
     - Ein zweiter Start erkennt die laufende Instanz.
     - Strg+C beendet den Server sauber.
     - Beim Neustart werden Installation und Bau übersprungen, und die Daten bleiben erhalten.
     - `.env` (Port, APP_URL) wird gelesen.
   - **Nicht auf echten Systemen getestet:**
     - Doppelklick auf `start-windows.bat` (Windows) und `start-mac.command` (macOS), einschließlich der Sicherheitsabfragen von SmartScreen bzw. Gatekeeper.
     - Die automatische Erkennung von Tailscale (Tailscale war in der Testumgebung nicht installiert).
6. **Produktbilder von Open Food Facts** konnten in der Testumgebung nicht geladen werden, weil die Netzwerkrichtlinie den Bild-Server blockiert. Geprüft ist, dass die Bild-URL übernommen und angezeigt wird. Im Betrieb lädt der Browser der Nutzer das Bild direkt.

**Funktionale Grenzen**

7. **Ein Konto gehört zu genau einem Haushalt.** Mehrere Haushalte pro Konto werden nicht unterstützt.
8. **Kein E-Mail-Versand.** Passwort-Zurücksetzen erfolgt über einen Link, den der Haushaltsverwalter erzeugt, oder per Kommandozeile.
9. **Offline:**
   - Lesen geht mit dem zuletzt geladenen Stand.
   - Liste bearbeiten, Abhaken und Ausbuchen werden in der Warteschlange nachgereicht.
   - Bonerkennung, Barcode-Nachschlagen, Anlegen neuer Produkte und Einkaufsabschluss brauchen eine Verbindung.
   - Gleichzeitige Offline-Änderungen derselben Sache auf zwei Geräten: Es gilt „letzte Änderung gewinnt“. Buchungen werden nie verdoppelt, und es entsteht nie ein negativer Bestand. Eine nicht mehr mögliche Entnahme wird abgelehnt und gemeldet.
10. **Die Barcode-Zuordnung ist exakt.** Ein Produkt hat genau einen Barcode. Gleiche Produkte mit verschiedenen Barcodes, etwa Größen- oder Aktionsvarianten, müssen als eigene Produkte geführt oder der Barcode muss umgehängt werden.
11. **Umrechnung von Einheiten** (z. B. 500 g von einer 1-kg-Packung) funktioniert nur, wenn die Verpackungsgröße eingetragen ist.
12. **Spracheingabe** funktioniert nur in Browsern mit Web-Speech-API (Chrome, Edge, Safari). In Firefox ist sie nicht verfügbar.
13. **Skalierung:** ein Serverprozess mit SQLite, ausgelegt für Familien und kleine Gruppen (Hunderte Haushalte). Kein horizontales Skalieren.
14. **Erweiterungen** (MHD-Erkennung per Foto, Verbrauchsprognosen, Rezeptvorschläge, Preisverlaufsdiagramme) sind **nicht** umgesetzt. Den Stand je Punkt zeigt [ARCHITEKTUR.md](ARCHITEKTUR.md#erweiterbarkeit).
15. **GitHub Pages:** Unter `campo35.github.io/einkauf` (Branch `gh-pages`) lief früher der Prototyp „Familien-Einkauf“. Jetzt läuft dort der Handy-Modus von Vorratsheld. Er wird von GitHub Actions nach erfolgreichen Tests auf `main` veröffentlicht. Der Verlauf von `gh-pages` (alte App, Hinweisseite) bleibt erhalten.

**Handy-Modus (ohne Server)**

16. **Nicht auf echten Handys getestet.** Getestet ist Chromium mit Pixel-7-Emulation, Service Worker, IndexedDB und simulierter Kamera.
    - Nicht geprüft sind Safari auf dem iPhone (Speicherung, Installation, Kamera, Texterkennung) und echte Android-Geräte.
    - Die Texterkennung im Browser lädt beim ersten Bon ca. 5 MB. Auf älteren Handys kann ein Bon 10–30 Sekunden dauern.
17. **Daten nur auf einem Gerät.** Es gibt keinen Abgleich zwischen Geräten und keine automatische Sicherung außerhalb des Handys.
    - Gefahren: Löscht der Browser die Website-Daten (manuell, durch „Verlauf löschen“ oder bei Speichermangel), sind die Daten weg, sofern keine Sicherung existiert.
    - Die App bittet den Browser um dauerhaften Speicher und erinnert alle 14 Tage an eine Sicherung.
    - Auf dem iPhone sind Safari und die installierte App getrennte Speicher.
18. **Im Handy-Modus nicht verfügbar:**
    - Konten und Familien-Haushalt
    - Abgleich zwischen Geräten
    - Push-Benachrichtigungen
    - KI-Bonerkennung
    - automatische Sicherungen
19. **Übernahme der alten App:** Getestet mit nachgebildeten Daten im Speicherformat der alten App (Demo-Modus). Echte Altdaten eines Handys wurden nicht geprüft.
