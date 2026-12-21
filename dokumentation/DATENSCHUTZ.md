# Datenschutz (DSGVO)

Dieses Dokument beschreibt die Datenverarbeitung durch Vorratsheld als Grundlage für den Betreiber. Es ersetzt keine Rechtsberatung. Wer die App nur für die eigene Familie betreibt, fällt in der Regel unter die Ausnahme für ausschließlich persönliche oder familiäre Tätigkeiten (Art. 2 Abs. 2 lit. c DSGVO). Wer sie Dritten anbietet, ist Verantwortlicher und braucht unter anderem eine Datenschutzerklärung und gegebenenfalls Auftragsverarbeitungsverträge.

## Handy-Modus (ohne Server)

Im Handy-Modus (<https://campo35.github.io/einkauf/>) gibt es weder Server noch Konto. Alle Daten werden ausschließlich im Speicher des Browsers auf dem Gerät abgelegt:
- Inventar
- Lagerorte
- Listen
- Einkäufe mit Preisen
- Bestandsprotokoll

| Empfänger | Wann | Was |
|---|---|---|
| GitHub (Pages, USA) | beim Laden und Aktualisieren der App | übliche Verbindungsdaten eines Webseitenabrufs (IP-Adresse, Zeitpunkt, Browserkennung). Keine Inventardaten |
| Open Food Facts | beim Nachschlagen eines unbekannten Barcodes und beim Anzeigen von Produktbildern | Barcode-Nummer bzw. Bildabruf, direkt vom Handy (IP-Adresse des Handys) |

**Weitere Merkmale:**
- Kassenbons werden auf dem Handy gelesen. Das Foto wird nicht gespeichert, nur seine Prüfsumme (für den Schutz vor Doppelerfassung).
- Es gibt keine KI-Übertragung, keine Push-Dienste und kein Tracking.

**Rechte der Betroffenen:**
- Auskunft und Übertragbarkeit: über *Daten & Sicherung*.
- Löschung: Website-Daten der App im Browser löschen bzw. die installierte App entfernen.

Die Sicherungsdateien, die du selbst erstellst und z. B. in einer Cloud ablegst, unterliegen den Bedingungen des gewählten Speicherorts.

Die folgenden Abschnitte gelten für den **Server-Betrieb**.

## Welche Daten werden gespeichert?

| Daten | Zweck | Speicherort |
|---|---|---|
| Name, E-Mail, Passwort-Hash (scrypt) | Anmeldung, Anzeige im Haushalt | eigene Datenbank |
| Sitzungen (Hash des Tokens, Browserkennung, Zeitpunkte) | angemeldet bleiben | eigene Datenbank |
| Haushalt, Inventar, Lagerorte, Listen, Einkäufe mit Preisen und Händlern, Bestandsprotokoll mit Person | Kernfunktion | eigene Datenbank |
| Push-Abonnement (Endpunkt-URL des Push-Dienstes, Schlüssel) | Benachrichtigungen | eigene Datenbank |
| Kassenbon: erkannte Positionen und SHA-256-Prüfsumme des Fotos | Prüfung vor dem Buchen, Schutz vor Doppelerfassung | eigene Datenbank. **Das Foto selbst wird nicht gespeichert** |
| Sicherungskopien | Wiederherstellung | eigener Server (`/data/backups`), rotierend |

Es gibt keine Werbung, kein Tracking, keine Analyse-Dienste, keine externen Schriften und keine CDNs. Die App lädt alles vom eigenen Server.

## Datenübermittlung an Dritte

| Empfänger | Wann | Was | Ort |
|---|---|---|---|
| **Anthropic (Claude-API)** | nur wenn ein API-Schlüssel hinterlegt **und** die KI im Haushalt eingeschaltet ist, beim Erfassen eines Bons | Bonfoto, Namen, Marken und interne IDs der vorhandenen Produkte (max. 800, für die Zuordnung), Kategorienamen | USA. Anthropic bietet Datenschutz-Nachtrag (DPA) mit Standardvertragsklauseln. API-Daten werden laut Anbieter nicht zum Training verwendet. Bons können Filialadresse und ggf. die letzten Ziffern einer Kartenzahlung enthalten |
| **Open Food Facts** (gemeinnütziger Verein, Frankreich) | beim Nachschlagen eines unbekannten Barcodes | nur die Barcode-Nummer (vom Server, nicht vom Handy) | EU |
| Bilder von Open Food Facts | beim Anzeigen eines Produktbilds | Abruf des Bilds durch das Handy (IP-Adresse des Handys wird übertragen) | EU |
| Push-Dienst des Browsers (Google FCM, Apple, Mozilla) | nur wenn Push auf dem Gerät aktiviert ist | Ende-zu-Ende-verschlüsselte Benachrichtigung | je nach Hersteller, auch USA |
| Hoster (z. B. Hetzner) | dauerhaft | alle Daten (Auftragsverarbeitung) | Deutschland |

Ohne KI-Schlüssel und mit `PRODUCT_LOOKUP=false` verlassen **keine** Inventardaten den eigenen Server.

## Technische und organisatorische Maßnahmen

- Transportverschlüsselung über HTTPS (TLS, automatisch über Caddy/Let's Encrypt), HSTS
- Passwörter nur als scrypt-Hash. Sitzungstoken nur als SHA-256-Hash gespeichert
- Strikte Trennung der Haushalte auf Datenbankebene (jede Abfrage an den Haushalt gebunden)
- Ratenbegrenzung gegen Passwort-Raten. Registrierung nur mit Einladungscode (Standard)
- Tägliche Datensicherung. Empfehlung: zusätzlich verschlüsselte Kopie außerhalb des Servers
- Empfehlung: Festplattenverschlüsselung des Servers bzw. Hoster mit verschlüsselten Datenträgern

## Rechte der Betroffenen

| Recht | Umsetzung |
|---|---|
| Auskunft / Datenübertragbarkeit (Art. 15, 20) | *Einstellungen → Daten & Sicherung → Vollständige Sicherung (JSON)* |
| Berichtigung (Art. 16) | alle Daten in der App bearbeitbar. Name unter *Mein Konto* |
| Löschung (Art. 17) | *Mein Konto → Konto löschen* entfernt Konto, Sitzungen und Push-Abos. Ist man das letzte Mitglied, werden alle Haushaltsdaten gelöscht. Bleibt der Haushalt bestehen, bleiben dessen Einkäufe und das Bestandsprotokoll erhalten; der Verweis auf das gelöschte Konto zeigt danach ins Leere (kein Name mehr). **Hinweis:** In den rotierenden Sicherungen bleiben Daten bis zum Überschreiben erhalten (Standard: 14 Tage) |
| Widerspruch gegen KI-Verarbeitung | KI-Bonerkennung je Haushalt abschaltbar |

## Speicherdauer

- Sitzungen: 60 Tage nach letzter Nutzung (einstellbar)
- Passwort-Links: 24 Stunden
- Idempotenz-Schlüssel: werden nach 14 Tagen aufgeräumt
- Bon-Entwürfe ohne Bestätigung: bleiben bis zum Verwerfen (Prüfsumme für Duplikatschutz)
- Inventar, Einkäufe, Protokoll: bis zur Löschung durch den Haushalt
