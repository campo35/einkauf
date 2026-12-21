# Laufende Kosten

Stand: Dezember 2026. Alle Preise sind Richtwerte. Aktuelle Preise bitte beim jeweiligen Anbieter prüfen.

## Handy-Modus (ohne Server): 0 €

| Posten | Kosten | Bemerkung |
|---|---|---|
| Bereitstellung der App über GitHub Pages | 0 € | kostenlos für öffentliche Repositories (dieses ist öffentlich). Nutzungsgrenzen laut GitHub: 1 GB Seitengröße, ca. 100 GB Datenverkehr pro Monat (weiche Grenze). Ein Haushalt braucht davon nur einen Bruchteil: einmalig ca. 2 MB App plus ca. 5 MB Texterkennung, danach nur Updates |
| HTTPS | 0 € | von GitHub Pages automatisch |
| Datenbank, Texterkennung | 0 € | laufen auf dem Handy |
| Produktdatenbank Open Food Facts | 0 € | offene Daten |
| GitHub Actions (Tests + Veröffentlichung) | 0 € | kostenlos für öffentliche Repositories |
| Datensicherung | 0 € | Datei, z. B. in vorhandenem Google Drive, iCloud oder per E-Mail |

Kosten entstehen nur durch den Datenverbrauch des eigenen Mobilfunktarifs, vor allem beim ersten Laden.

## Server-Betrieb: Übersicht für einen Familienhaushalt

| Posten | Pflicht? | Kosten | Bemerkung |
|---|---|---|---|
| Server (z. B. Hetzner Cloud, kleinste Instanz, Deutschland) | ja* | ca. 4–6 € / Monat | 2 vCPU, 4 GB RAM reichen für viele Haushalte |
| Domain (z. B. `.de`) | ja* | ca. 5–15 € / Jahr | oder eine kostenlose DynDNS-Subdomain |
| HTTPS-Zertifikat (Let's Encrypt über Caddy) | ja | 0 € | automatisch |
| Datenbank (SQLite) | ja | 0 € | läuft im selben Container |
| Lokale Texterkennung (Tesseract) | – | 0 € | läuft auf dem eigenen Server |
| Produktdatenbank Open Food Facts | – | 0 € | offene Daten (ODbL) |
| Web-Push (Google/Apple/Mozilla) | – | 0 € | |
| Backups | – | 0 € | auf dem Server. Externe Kopie optional (z. B. Speicherbox ca. 3–4 € / Monat) |
| **KI-Bonerkennung (Claude-API)** | nein | **nutzungsabhängig, siehe unten** | ohne Schlüssel wird die kostenlose lokale OCR verwendet |

\* Alternativ auf eigener Hardware zu Hause (Raspberry Pi, NAS): dann fallen nur Stromkosten an (Raspberry Pi 5: ca. 3–5 W, also ca. 1 € / Monat).

**Typische Summe:** ca. **5–7 € / Monat** ohne KI und ca. **6–10 € / Monat** mit KI-Bonerkennung bei etwa 30 Bons im Monat.

## KI-Bonerkennung im Detail

Abrechnung erfolgt nach Tokens (Text- und Bildeinheiten) über ein Prepaid-Konto bei Anthropic (console.anthropic.com). Es gibt keine Grundgebühr.

**Je Bon** werden gesendet:
- ein verkleinertes Foto (max. 1600 × 2400 Pixel)
- eine Anweisung
- die Liste der vorhandenen Produkte (max. 800, je Produkt ca. 20 Tokens) für die Zuordnung

Zurück kommt eine strukturierte Liste der Positionen.

| Modell (über `RECEIPT_AI_MODEL`) | Preis je 1 Mio. Tokens (Eingabe / Ausgabe) | Geschätzt je Bon** |
|---|---|---|
| Opus (Standard, höchste Genauigkeit) | 4 $ / 20 $ | ca. 3–12 Cent |
| Sonnet | 2 $ / 10 $ | ca. 2–6 Cent |
| Haiku | 0,10 $ / 0,50 $ | unter 1 Cent |

\*\* **Schätzung, nicht gemessen.** Annahme: 3.000–8.000 Eingabe-Tokens (Bild, Anweisung, Katalog bis ca. 200 Produkte; jede weiteren 100 Produkte kosten mit dem Standardmodell rund 0,8 Cent mehr) und 1.000–5.000 Ausgabe-Tokens (Positionsliste und interne Denkschritte, Gründlichkeit `medium`). Lange Bons und große Produktkataloge kosten mehr. Die tatsächlichen Kosten zeigt die Anthropic-Konsole unter *Usage*.

**Beispiel:** 30 Bons pro Monat mit dem Standardmodell kosten etwa 1–4 € pro Monat.

**Kosten begrenzen:**
- In der Anthropic-Konsole ein Ausgabenlimit festlegen.
- `RECEIPT_AI_MODEL` auf ein Sonnet- oder Haiku-Modell stellen. Das ist günstiger, kann aber bei schwierigen Bons ungenauer sein.
- `RECEIPT_AI_EFFORT=low` verringert die Denkschritte.
- KI je Haushalt unter *Einstellungen → Automatik & KI* abschalten, dann wird nur die kostenlose lokale OCR verwendet.

Ist die KI nicht erreichbar oder das Guthaben aufgebraucht, nutzt die App automatisch die lokale OCR und weist darauf hin.

## Was es nicht kostet

- keine Kosten pro Nutzer, Gerät oder Haushalt
- keine App-Store-Gebühren (PWA)
- keine Kosten pro Datenbankzugriff (anders als bei Firebase o. Ä.)
