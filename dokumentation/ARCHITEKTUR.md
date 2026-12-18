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
