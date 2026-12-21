# Architektur

## Überblick

```
 Handy / Browser (PWA, React)                         Server (Node.js 22, ein Prozess)
 ┌───────────────────────────────┐  HTTPS (Caddy)   ┌─────────────────────────────────────────┐
 │ Einkaufen · Inventar · Lager- │ ───────────────▶ │ Express-API  /api/*                     │
 │ orte · Erfassen · Übersicht   │ ◀─── SSE ─────── │  ├ Anmeldung (scrypt, Sitzungs-Cookie)  │
 │ Scanner (BarcodeDetector/ZXing)│                 │  ├ Inventar-Kern (Transaktionen)        │
 │ Offline-Warteschlange         │                  │  ├ Bonerkennung: Claude-API ─▶ Anthropic│
 │ Service Worker (Cache, Push)  │                  │  │               └ Tesseract-OCR (lokal)│
 └───────────────────────────────┘                  │  ├ Barcode-Nachschlagen ─▶ Open Food Facts
                                                    │  ├ Web-Push (VAPID) ─▶ Push-Dienst Browser
                                                    │  ├ Backups, Export/Import               │
                                                    │  └ SQLite (WAL)  /data/vorratsheld.sqlite│
                                                    └─────────────────────────────────────────┘
```

**Entscheidungen und Gründe**

| Entscheidung | Grund |
|---|---|
| Eigener Server statt Firebase o. Ä. | KI-Schlüssel bleibt geheim. Buchungen laufen als echte Datenbank-Transaktionen. Daten bleiben in Deutschland bzw. zu Hause. Keine Kosten pro Lese- und Schreibzugriff. Vollständig testbar |
| SQLite (better-sqlite3, WAL) | Für Haushalte mehr als ausreichend. Kein separater Datenbankserver. Synchrone Transaktionen machen Doppel- und Negativbuchungen ausschließbar. Sicherung ist eine Datei |
| PWA statt nativer App | Eine Codebasis für Android und iOS, kein App-Store, Updates sofort |
| Server-Sent Events | Einfache, robuste Live-Synchronisation über HTTP. Bei Verbindungsabbruch lädt der Client den Stand neu (ETag) |
| Gemeinsames Modul `shared/logic.js` | Inventarprüfung, Einheiten und Lagerortpfade sind auf Server und Handy identisch. Die Anzeige auf der Liste stimmt also immer mit der Buchungslogik überein |

## Handy-Modus (ohne Server)

```
 Handy / Browser (dieselbe React-PWA, gebaut mit `vite build --mode handy`)
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ Oberfläche ── /api/* ──▶ lokaler Router (client/src/local/router.js)         │
 │                          └ dieselben Routen wie der Server (householdRoutes.js) │
 │                            └ derselbe Fachkern (core.js, receipts.js, transfer.js)│
 │                              └ SQLite als WebAssembly (sql.js) über einen      │
 │                                better-sqlite3-kompatiblen Adapter             │
 │                                └ nach jeder Änderung vollständig in IndexedDB  │
 │ Texterkennung: Tesseract im Browser (Dateien unter ocr/, offline gespeichert) │
 │ Service Worker: komplette App offline                                        │
 └──────────────────────────────────────────────────────────────────────────────┘
   GitHub Pages liefert nur Dateien aus. Open Food Facts wird direkt vom Handy abgefragt.
```

**Entscheidungen:**
- **Kein zweiter Code für die Fachlogik:** Die Routen für Inventar, Listen, Einkäufe, Bons und Export liegen in `server/householdRoutes.js` und werden vom Server (Express) und im Handy-Modus (eigener Router mit Express-kompatibler Schnittstelle) registriert.
  - Node-spezifische Teile werden beim Bauen durch Browser-Fassungen ersetzt (`client/src/local/shims/`):
    - `db.js`: IDs und SHA-256
    - `ocr.js`: Bildaufbereitung per Canvas, Tesseract im Browser
    - `receiptAi.js`: keine KI
  - Die gesamte Server-Testsuite läuft zusätzlich mit der Browser-Datenbank (`npm run test:sqljs`).
- **Speicherung:**
  - Jede Anfrage läuft unter einer Sperre über alle Tabs (Web Locks).
  - Hat ein anderer Tab inzwischen gespeichert (Generationsnummer), wird zuerst neu geladen.
  - Ändert eine Anfrage Daten, wird die ganze Datenbankdatei in IndexedDB geschrieben (Haltbarkeit „strict“), **bevor** die Antwort an die Oberfläche geht.
  - Schlägt das Speichern fehl (z. B. Speicher voll), wird der letzte gespeicherte Stand wiederhergestellt und ein Fehler gemeldet. Die Änderung gilt dann als nicht erfolgt.
  - Andere Tabs werden per BroadcastChannel benachrichtigt.
- **Gleiche Schutzmechanismen wie auf dem Server:** Transaktionen, `CHECK`-Regeln gegen negative Bestände, Idempotenz-Schlüssel, Bon-Duplikatschutz.

## Datenmodell (server/migrations/001_init.sql)

| Tabelle | Zweck |
|---|---|
| `users`, `sessions`, `password_resets` | Konten, Sitzungen (nur Hash des Tokens gespeichert), Passwort-Links |
| `households`, `memberships` | Haushalt mit Einladungscode, Einstellungen und Versionszähler. Ein Konto gehört zu genau einem Haushalt |
| `categories` | Kategorien mit Symbol und Reihenfolge |
| `locations` | Lagerorte als Baum (`parent_id`). Löschen nur, wenn leer oder mit Umlagerung |
| `products` | Stammdaten: Name, Kategorie, Marke, Barcode (eindeutig je Haushalt), Verpackungsgröße/-einheit, Zähleinheit, Mindestbestand, Standard-Lagerort, Bild |
| `product_aliases` | Gelernte Bon-Bezeichnungen → Produkt |
| `stock_lots` | **Bestand**: Menge je Produkt × Lagerort × MHD, `CHECK (quantity >= 0)` |
| `stock_movements` | **Unveränderliches Protokoll** jeder Bewegung (Einkauf, Verbrauch, Entnahme, Korrektur, Umlagern, Entsorgung) mit Person, Zeit, Preis |
| `purchases`, `purchase_items` | Einkäufe mit Händler, Datum, Summe und Quelle (Bon, Barcode, manuell, Liste) sowie Positionen mit Preisen |
| `receipts` | Bon-Entwürfe und -Status (Entwurf → bestätigt/verworfen) mit Bild-Prüfsumme und Inhalts-Fingerabdruck |
| `shopping_lists`, `shopping_items` | Listen (Supermarkt, Sortierung) und Einträge (benötigte Menge, „trotzdem kaufen“, abgehakt, Notiz) |
| `stores` | Supermärkte mit Laufweg (Kategoriereihenfolge) |
| `push_subscriptions`, `notification_log` | Push-Abos je Gerät, Schutz vor Mehrfachmeldungen |
| `idempotency_keys` | Schutz vor Doppelbuchungen bei Wiederholungen |

Abgeleitete Werte wie Gesamtbestand, letzter und durchschnittlicher Preis oder letzter Einkauf werden aus `stock_lots` und `purchase_items` berechnet und nicht doppelt gespeichert. Dadurch können sie nicht auseinanderlaufen.

## Zuverlässigkeit der Kette Einkauf → Inventar → Lagerort → Liste

1. **Eine Transaktion je Aktion.** Jede schreibende API-Anfrage läuft in `mutate()` als eine SQLite-Transaktion. Die Buchung, das Protokoll, das Schließen erledigter Listeneinträge und die Prüfung des Mindestbestands gelingen gemeinsam oder gar nicht.
2. **Keine negativen Bestände:** Prüfung im Code (Fehler 409 „Nicht genug Bestand“) und zusätzlich per `CHECK` in der Datenbank.
3. **Keine Doppelbuchungen:**
   - Jede Änderung trägt einen `Idempotency-Key`. Eine Wiederholung, z. B. nach einem Funkloch, liefert das gespeicherte Ergebnis statt einer zweiten Buchung.
   - Bons sind zusätzlich durch Bild-Prüfsumme, Statusübergang und Inhalts-Fingerabdruck geschützt.
   - Positionen, die gerade über Liste oder Scanner gebucht wurden, werden markiert.
4. **Live-Abgleich:** Nach jeder Transaktion erhöht sich die Version des Haushalts, und alle Geräte erhalten ein Ereignis. Die Liste berechnet ihre Hinweise („Bereits vorhanden – …“) immer aus dem aktuellen Bestand.
5. **Mindestbestand:** Nach jeder Bewegung wird geprüft. Je nach Einstellung erscheint eine Empfehlung oder das Produkt wird automatisch auf die Liste gesetzt, optional mit Push.

## Schnittstellen

| Zweck | Umsetzung | Ohne Verfügbarkeit |
|---|---|---|
| Bonerkennung (KI) | Claude-API (Anthropic) mit Bild und strukturierter JSON-Ausgabe (Schema) sowie Katalog der vorhandenen Produkte zur Zuordnung | automatische Rückfallebene: lokale OCR |
| Bonerkennung (OCR) | Tesseract.js mit deutschem Sprachmodell, Bildaufbereitung mit sharp, Regelparser für deutsche Bons | – |
| Barcode-Erkennung | Browser-API `BarcodeDetector` (Android/Chrome), sonst ZXing (iOS, Firefox). EAN-13, EAN-8, UPC-A/E, Code 128, Code 39, ITF, QR. Prüfziffern werden geprüft | Eintippen, Foto |
| Produktdatenbank & -bilder | Open Food Facts, Open Beauty Facts, Open Products Facts (kostenlos, nur die Barcode-Nummer wird gesendet, 24 h Cache) | manuelle Anlage |
| Push | Web-Push-Standard mit VAPID-Schlüsseln (Paket `web-push`) | Hinweise in der App |
| Sync | Server-Sent Events `/api/events` + ETag auf `/api/state` | Offline-Warteschlange |

## Sicherheit

- Passwörter mit scrypt. Sitzungs-Cookie `HttpOnly`, `SameSite=Lax`, `Secure` bei HTTPS. In der Datenbank liegt nur der SHA-256-Hash des Tokens.
- CSRF-Schutz über einen Pflicht-Header für alle Änderungen.
- Strenge Content-Security-Policy, HSTS, `X-Frame-Options: DENY`.
- Ratenbegrenzung für Anmeldung, Registrierung und Beitritt.
- Mandantentrennung: Jede Abfrage ist an die Haushalts-ID der Sitzung gebunden.
- Registrierung standardmäßig nur mit Einladungscode.

## Erweiterbarkeit

Die geplanten Erweiterungen bauen auf vorhandenen Daten auf, ohne das Grundsystem zu verändern:

| Erweiterung | Stand / Ansatzpunkt |
|---|---|
| Ablaufwarnungen | **vorhanden** (Übersicht, Filter, tägliche Erinnerung) |
| Erkennung von MHD-Daten | nicht umgesetzt. Ansatz: zusätzliches Foto → gleiche KI-Schnittstelle wie beim Bon, Ergebnis in `stock_lots.best_before` |
| Verbrauchsprognosen | nicht umgesetzt. Daten liegen in `stock_movements` (Verbrauch je Zeitraum) |
| Monatsauswertungen | teilweise: Ausgaben des Monats, meistverbrauchte Produkte (`/api/stats`). Ausbau über `purchases` |
| Preisvergleich zwischen Händlern | teilweise: Durchschnitts- und Mindestpreis je Händler auf der Produktseite |
| Preisentwicklung | Daten vorhanden (Einkaufshistorie). Diagramm nicht umgesetzt |
| Produktempfehlungen | Nachkaufempfehlungen vorhanden, darüber hinaus nicht umgesetzt |
| Rezeptvorschläge | nicht umgesetzt. Ansatz: Inventar-Endpunkt + KI |
| Sprachsteuerung | teilweise: Spracheingabe für die Einkaufsliste (Web Speech API, Chrome/Safari) |
