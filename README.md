# Vorratsheld

**Einkaufsliste, Haushaltsinventar und Lagerorte in einem System.** Jeder Einkauf, jede Entnahme und jeder Listeneintrag aktualisiert automatisch die anderen Bereiche.

- **Intelligente Einkaufsliste:** Beim Eintragen wird sofort das Inventar geprüft, z. B. *„Bereits vorhanden – 2 Packungen im Kühlschrank 1.“* oder *„Teilweise vorhanden – 3 von 6 Flaschen. Es fehlen noch 3 Flaschen.“* Die fehlende Menge wird als Kaufmenge vorgeschlagen.
- **Einkäufe erfassen auf drei Wegen:**
  - Kassenbon fotografieren (KI oder lokale Texterkennung, Prüfung vor dem Buchen, Schutz vor Doppelerfassung)
  - Barcode mit der Handykamera scannen (mit Produktdatenbank Open Food Facts)
  - Manuell eingeben
- **Lagerorte beliebig verschachtelt**, z. B. Garage → Regal 1 → Schublade B. Ein Produkt kann an mehreren Orten liegen, die Gesamtmenge wird berechnet.
- **Inventar mit Protokoll:** Jede Bewegung wird festgehalten (Einkauf, Verbrauch, Entnahme, Korrektur, Umlagern, Entsorgung). Negative Bestände und Doppelbuchungen sind technisch ausgeschlossen.
- **Nachkaufempfehlungen** bei Unterschreiten des Mindestbestands, mit einem Klick übernehmen. Optional wird automatisch nachbestellt, auch per Push-Benachrichtigung.
- **Für die ganze Familie:**
  - Gemeinsamer Haushalt per Einladungscode
  - Live-Synchronisation zwischen allen Geräten
  - Funktioniert bei Funkloch weiter (Änderungen werden nachgereicht)
- **Installierbar als App (PWA)** auf Android und iPhone, ohne App-Store.
- **Eigene Datenhoheit:** Server in Deutschland oder zu Hause, tägliche automatische Datensicherung, Export und Import (JSON/CSV).

## Schnellstart

**Ohne Server und kostenlos, nur auf dem Handy:** <https://campo35.github.io/einkauf/> öffnen und als App installieren.
- Alle Daten bleiben auf dem Gerät.
- Für eine Person mit einem Handy.
- Details stehen in [ANLEITUNG.md, A0](ANLEITUNG.md#a0-handy-modus-ohne-server-und-kostenlos).

**Server-Betrieb kostenlos auf dem eigenen PC ausprobieren:**
1. Node.js 22 installieren.
2. `start-windows.bat`, `start-mac.command` oder `start-linux.sh` doppelklicken.

Handy-Anbindung siehe [ANLEITUNG.md, A3](ANLEITUNG.md#a3-lokaler-testbetrieb-auf-dem-eigenen-pc-kostenlos).

```bash
# Produktionsbetrieb mit eigener Domain und automatischem HTTPS
cp .env.example .env        # DOMAIN, APP_URL usw. eintragen
docker compose up -d --build
```

Danach `https://<deine-domain>` öffnen. Das **erste Konto** wird Verwalter. Alle weiteren Familienmitglieder treten mit dem Einladungscode bei.

Entwicklung (Node.js 22):

```bash
npm install
npm run dev          # Server :3000 + Oberfläche :5173 mit Hot Reload
npm test             # Server-Tests (17)
npm run test:sqljs   # dieselben Server-Tests mit der Browser-Datenbank des Handy-Modus
npm run test:e2e     # Browser-Tests der 12 QA-Abläufe (Playwright)
npx playwright test -c playwright.handy.config.js   # Browser-Tests im Handy-Modus
npm run build:handy  # Handy-Modus bauen (Ordner dist-handy, für GitHub Pages)
```

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [ANLEITUNG.md](ANLEITUNG.md) | Installation (Server, Heimserver, lokal) und Bedienung |
| [dokumentation/ARCHITEKTUR.md](dokumentation/ARCHITEKTUR.md) | Aufbau, Datenmodell, Schnittstellen, Erweiterbarkeit |
| [dokumentation/KOSTEN.md](dokumentation/KOSTEN.md) | Laufende Kosten |
| [dokumentation/DATENSCHUTZ.md](dokumentation/DATENSCHUTZ.md) | DSGVO, Datenflüsse, externe Dienste |
| [dokumentation/TESTBERICHT.md](dokumentation/TESTBERICHT.md) | Was getestet ist und bekannte Einschränkungen |

## Projektstruktur

```
server/          Node.js-Server (Express, SQLite)
  services/      Inventar-Logik, Bonerkennung (KI + OCR), Produktdatenbank, Push, Backup, Export
  migrations/    Datenbankschema
client/          Oberfläche (React-PWA)
  src/local/     Handy-Modus: Datenbank im Browser (SQLite/WebAssembly), Speicherung auf dem Gerät, Texterkennung
shared/          Logik, die Server und App gemeinsam nutzen (Inventarprüfung, Einheiten, Lagerortpfade)
tests/           Server-Tests (node:test) und Browser-Tests (Playwright)
deploy/          Caddy-Konfiguration (HTTPS)
```

## Hinweis zur alten Version

Dieses Repository enthielt vorher den Prototyp „Familien-Einkauf“ (Firebase, GitHub Pages). Er wurde vollständig durch Vorratsheld ersetzt.
- Unter derselben Pages-Adresse läuft jetzt der Handy-Modus von Vorratsheld.
- Daten der alten App, die noch im Browser gespeichert sind, bietet die App beim ersten Start zur Übernahme an.
