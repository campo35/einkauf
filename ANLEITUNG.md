# Vorratsheld – Installations- und Bedienungsanleitung

## Teil A: Installation

Vorratsheld gibt es in zwei Betriebsarten:

- **Handy-Modus** (ohne Server): Die App läuft komplett auf dem Handy. Alle Daten liegen nur auf diesem einen Gerät.
- **Server-Betrieb**: Ein Programm ist Server und App zugleich. Die Daten liegen in einer SQLite-Datenbankdatei auf dem Server, und die ganze Familie nutzt sie gemeinsam.

| Weg | Für wen | Kosten |
|---|---|---|
| **A0. Handy-Modus über GitHub Pages** (ohne Server) | Eine Person, ein Handy. Sofort loslegen, nichts installieren | **0 €** |
| **A1. Mietserver mit Docker** | Familie, mehrere Geräte, Zugriff von überall | ca. 4–6 € / Monat + Domain |
| **A2. Heimserver** (Raspberry Pi, NAS, alter PC) | Familie, technisch Versierte mit eigener Hardware | nur Strom |
| **A3. Lokaler Testbetrieb auf dem eigenen PC** (Startskript per Doppelklick) | Server-Betrieb ausprobieren | **0 €** |

> Wichtig: Kamera (Scanner, Bonfoto), Installation als App und Push-Benachrichtigungen funktionieren im Browser nur über **HTTPS**. A0, A1 und A2 haben HTTPS automatisch. Lokal funktioniert `http://localhost` ebenfalls.

### A0. Handy-Modus: ohne Server und kostenlos

**Adresse: <https://campo35.github.io/einkauf/>**

Die komplette App läuft im Browser des Handys:
- Inventar, Lagerorte, Einkaufsliste mit Inventarprüfung, Mindestbestand und Verbrauch
- Barcode-Scanner mit Open Food Facts
- Kassenbon-Erkennung (Texterkennung direkt auf dem Handy)
- Export und Import

Die Datenbank liegt im Speicher des Browsers auf dem Gerät. GitHub liefert nur die App-Dateien aus und sieht keine Daten.

**Einrichten (einmalig):**

1. Die Adresse oben auf dem Handy öffnen:
   - Android: in **Chrome**
   - iPhone: in **Safari**
2. Als App installieren:
   - **Android:** Menü ⋮ → *App installieren* (oder *Zum Startbildschirm hinzufügen*).
   - **iPhone:** Teilen-Symbol → *Zum Home-Bildschirm*.

   > **Wichtig auf dem iPhone:** Die installierte App hat einen **eigenen Speicher**, getrennt von Safari. Deshalb erst installieren und dann nur noch über das App-Symbol öffnen. Daten, die vorher in Safari eingegeben wurden, sind in der App nicht zu sehen. Sie lassen sich per Sicherung übertragen (siehe unten).
3. Die App vom Startbildschirm öffnen und loslegen. Es gibt keine Anmeldung. Der Haushalt mit Küche, Kühlschrank, Gefrierschrank und Vorratsschrank ist schon angelegt.

**Gut zu wissen:**

- **Ohne Internet:** Nach dem ersten Öffnen startet und funktioniert die App auch ohne Netz. Internet brauchen nur:
  - das Nachschlagen unbekannter Barcodes bei Open Food Facts
  - beim **allerersten** Kassenbon das einmalige Laden der Texterkennung (ca. 5 MB)
- **Datensicherung ist Pflicht:** Die Daten liegen nur auf diesem Handy. Bei Verlust, Defekt oder gelöschten Browserdaten sind sie weg.
  - So sicherst du: *Einstellungen → Daten & Sicherung → Sicherung teilen* (z. B. nach Google Drive, iCloud Drive oder per E-Mail) bzw. *Sicherung herunterladen*.
  - Die App erinnert auf der Übersicht, wenn die letzte Sicherung älter als 14 Tage ist.
- **Wiederherstellen** (z. B. auf einem neuen Handy): *Einstellungen → Daten & Sicherung → Sicherung (JSON) wiederherstellen*.
- **Daten aus der alten App „Familien-Einkauf“:** Wurde die alte App unter derselben Adresse im selben Browser benutzt, bietet die Übersicht einmalig *Daten aus der alten App gefunden → Jetzt übernehmen* an.
  - Der Vorrat kommt in den Lagerort „Vorrat“ (mit Barcode und Mindestbestand).
  - Die offene Einkaufsliste kommt auf die Einkaufsliste.
  - Auf dem iPhone geht das nur, wenn die alte App ebenfalls in Safari bzw. ebenfalls als installierte App genutzt wurde.
- **Updates** kommen automatisch: Beim nächsten Öffnen mit Internet wird die neue Version geladen. Die Daten bleiben erhalten.
- **Mehrere Personen bzw. Geräte:** Der Handy-Modus gleicht nichts zwischen Geräten ab. Für die Familie später auf den Server-Betrieb (A1–A3) umziehen:
  - Im Handy-Modus eine *Sicherung (JSON)* erstellen.
  - Auf dem Server als Verwalter unter *Daten & Sicherung → Sicherung (JSON) wiederherstellen* einspielen.
- **Nicht verfügbar im Handy-Modus:**
  - Konten und Familien-Haushalt
  - Abgleich zwischen Geräten
  - Push-Benachrichtigungen: Hinweise auf niedrigen Bestand und Ablaufdaten erscheinen in der App auf der Übersicht.
  - KI-Bonerkennung: Sie bräuchte einen kostenpflichtigen Schlüssel.
  - Automatische Server-Sicherungen

**Veröffentlichung:** Bei jeder Änderung im Hauptzweig `main` baut GitHub Actions den Handy-Modus. Sind alle Tests grün, veröffentlicht GitHub Actions ihn im Branch `gh-pages`, aus dem GitHub Pages die Seite ausliefert. Zum Ausprobieren am PC:
- `npm run build:handy`
- `node scripts/serve-handy.mjs`
- dann <http://localhost:4174/einkauf/> öffnen

### A1. Mietserver mit Docker und automatischem HTTPS

**Voraussetzungen:**
- Ein kleiner Linux-Server (z. B. Hetzner Cloud, kleinste Instanz, Standort Deutschland), Ubuntu 24.04
- Eine Domain oder Subdomain (z. B. `vorrat.familie-mueller.de`), deren **A-Record** auf die IP des Servers zeigt
- Offene Ports 80 und 443

**Schritt für Schritt:**

```bash
# 1. Docker installieren (offizielles Skript)
curl -fsSL https://get.docker.com | sh

# 2. Quellcode holen
git clone https://github.com/campo35/einkauf.git vorratsheld
cd vorratsheld

# 3. Konfiguration anlegen
cp .env.example .env
nano .env          # mindestens DOMAIN, APP_URL und VAPID_SUBJECT eintragen

# 4. Starten (baut das Image, holt das HTTPS-Zertifikat automatisch)
docker compose up -d --build

# 5. Prüfen
docker compose ps
docker compose logs -f app
```

Dann `https://<deine-domain>` im Handy-Browser öffnen und das erste Konto anlegen. **Das erste Konto wird Verwalter der Installation.**

**Optional: KI-Kassenbonerkennung.** Unter https://console.anthropic.com ein Konto anlegen, Guthaben aufladen und einen API-Schlüssel erstellen. Den Schlüssel in `.env` als `ANTHROPIC_API_KEY=…` eintragen und mit `docker compose up -d` neu starten. Ohne Schlüssel arbeitet die App mit lokaler Texterkennung (siehe Teil B, „Kassenbon“).

**Updates einspielen:**

```bash
cd vorratsheld
git pull
docker compose up -d --build
```

Die Datenbank-Migrationen laufen beim Start automatisch.

**Wo liegen die Daten?** Im Docker-Volume `vorratsheld_vorratsheld-data`, im Container unter `/data`:
- `vorratsheld.sqlite`: die Datenbank
- `backups/`: automatische tägliche Sicherungen, standardmäßig die letzten 14
- `vapid.json`: Schlüssel für Push-Benachrichtigungen (nicht löschen, sonst müssen alle Geräte Push neu aktivieren)

**Sicherung zusätzlich außerhalb des Servers ablegen** (empfohlen, z. B. per Cronjob auf einem anderen Rechner):

```bash
docker compose cp app:/data/backups ./vorratsheld-backups
```

**Wiederherstellen aus einer Sicherung:**

```bash
docker compose stop app
docker compose cp ./vorratsheld-backups/<datei>.sqlite app:/data/vorratsheld.sqlite
docker compose start app
```

Alternativ in der App unter *Einstellungen → Daten & Sicherung* eine JSON-Sicherung des Haushalts wiederherstellen (nur Haushaltsverwalter).

**Verwaltung per Kommandozeile:**

```bash
docker compose exec app node server/admin.js users                         # Konten auflisten
docker compose exec app node server/admin.js reset-password <email> <neu>  # Passwort setzen
docker compose exec app node server/admin.js backup                        # Sicherung jetzt
```

### A2. Heimserver (Raspberry Pi 4/5, NAS mit Docker, alter PC)

Wie A1. Zusätzlich muss der Server von außen erreichbar sein:
1. Im Router die Ports 80 und 443 auf den Heimserver weiterleiten.
2. Einen DynDNS-Namen einrichten (bei vielen Routern eingebaut, z. B. MyFRITZ!) und diesen als `DOMAIN` verwenden.

Hat der Anschluss keine öffentliche IPv4-Adresse (DS-Lite), ist ein Tunnel nötig, z. B. Cloudflare Tunnel oder Tailscale. Wer die App nur im heimischen WLAN nutzen will, braucht trotzdem ein gültiges HTTPS-Zertifikat für Kamera und App-Installation. Am einfachsten geht das ebenfalls über eine Domain mit Caddy.

Das Image läuft auf x86-64 und ARM64 (Raspberry Pi 4/5 mit 64-Bit-System).

### A3. Lokaler Testbetrieb auf dem eigenen PC (kostenlos)

Ideal zum Ausprobieren: Die App läuft auf deinem Windows-PC, Mac oder Linux-Rechner und kostet nichts. Kassenbons liest die eingebaute Texterkennung, ein KI-Schlüssel ist nicht nötig. Später kannst du ohne Datenverlust auf einen Server umziehen (siehe unten).

#### Schritt 1: Einmalig vorbereiten

1. **Node.js 22 (LTS)** von https://nodejs.org herunterladen und installieren. Die Standardeinstellungen passen.
2. **Vorratsheld herunterladen**, auf eine der beiden Arten:
   - Mit Git: `git clone https://github.com/campo35/einkauf.git vorratsheld`
   - Ohne Git: auf GitHub *Code → Download ZIP* wählen und die Datei entpacken.

#### Schritt 2: Starten per Doppelklick

| System | Datei im Ordner doppelklicken |
|---|---|
| Windows | `start-windows.bat` |
| macOS | `start-mac.command` |
| Linux | `start-linux.sh` (oder im Terminal `./start-linux.sh`) |

Das Skript erledigt alles selbst:
- **Beim ersten Start** installiert es die benötigten Bausteine (1–3 Minuten, Internet nötig) und baut die Oberfläche.
- Bei jedem Start öffnet es danach den Browser mit `http://localhost:3000`.
- **Nach einem Update** (`git pull` oder neue ZIP-Datei) installiert und baut es automatisch neu.
- **Doppelklick bei laufender App** öffnet nur den Browser, ein zweiter Server wird nicht gestartet.

Im Browser legst du das erste Konto an; es wird Verwalter. Das Fenster mit den Meldungen muss offen bleiben, solange die App laufen soll. **Beenden:** Fenster schließen oder `Strg+C` drücken.

Hinweise zu den Systemen:
- **Windows:** Erscheint „Der Computer wurde durch Windows geschützt“, auf *Weitere Informationen → Trotzdem ausführen* klicken. Fragt die Windows-Firewall nach Netzwerkzugriff für Node.js, *Private Netzwerke* erlauben. Das ist nur nötig, wenn Handys im WLAN zugreifen sollen.
- **macOS:** Beim ersten Mal *Rechtsklick → Öffnen → Öffnen* wählen, weil die Datei aus dem Internet stammt. Startet sie per Doppelklick gar nicht (nach ZIP-Download fehlt manchmal das Ausführungsrecht), im Terminal `bash start-mac.command` im Ordner eingeben.
- Alternativ geht auf jedem System im Terminal: `npm run lokal`.

Die **Daten** liegen im Unterordner `data/`: Datenbank `vorratsheld.sqlite`, automatische Sicherungen in `backups/` und Push-Schlüssel. Den Ordner nicht löschen, beim Update bleibt er erhalten.

#### Schritt 3: Mit dem Handy verbinden

Kamera (Scanner, Bonfoto), App-Installation und Push-Benachrichtigungen erlauben Browser nur über **HTTPS**. Über die normale WLAN-Adresse (`http://192.168.…:3000`, wird beim Start angezeigt) öffnet sich die App zwar, aber ohne Kamera. Es gibt drei kostenlose Wege:

**a) Tailscale (empfohlen für die Familie):** ein privates, verschlüsseltes Netz zwischen deinen Geräten mit echtem HTTPS. Die Adresse bleibt immer gleich, und es funktioniert auch unterwegs im Supermarkt.
1. Tailscale auf dem PC installieren (https://tailscale.com/download), anmelden. Für den privaten Gebrauch ist es kostenlos.
2. In der Tailscale-Verwaltung (https://login.tailscale.com/admin/dns) **MagicDNS** und **HTTPS Certificates** einschalten.
3. Auf dem PC einmalig im Terminal bzw. in der Eingabeaufforderung eingeben: `tailscale serve --bg 3000`. Die Einstellung bleibt auch nach einem Neustart bestehen.
4. Vorratsheld neu starten. Das Startskript erkennt Tailscale und zeigt die Adresse an, z. B. `https://mein-pc.tailabc123.ts.net`.
5. Im Vorratsheld-Ordner eine Datei `.env` mit dieser Zeile anlegen, damit Passwort-Links stimmen: `APP_URL=https://mein-pc.tailabc123.ts.net`
   Unter Windows im Editor beim Speichern *Dateityp: Alle Dateien* wählen und als Namen `.env` eingeben, sonst entsteht `.env.txt`.
6. Auf jedem Familienhandy die Tailscale-App installieren und mit demselben Tailscale-Konto anmelden. Alternativ den PC unter *Machines → Share* für die Konten der Familie freigeben.
7. Auf dem Handy die Adresse öffnen und die App installieren (siehe Teil B, „App aufs Handy holen“).

**b) Cloudflare Quick Tunnel (für einen schnellen Einzeltest):** `cloudflared` installieren (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) und eingeben: `cloudflared tunnel --url http://localhost:3000`. Die angezeigte `https://….trycloudflare.com`-Adresse funktioniert sofort, auch ohne Konto. Nachteile: Die Adresse ändert sich bei jedem Start (eine installierte App funktioniert dann nicht mehr), und die Daten laufen über Cloudflare.

**c) USB-Kabel (nur Android, nur ein Gerät):**
1. Auf dem Handy die Entwickleroptionen und *USB-Debugging* einschalten und das Handy per USB anschließen.
2. Am PC in Chrome `chrome://inspect/#devices` öffnen, *Port forwarding* aktivieren und `3000` → `localhost:3000` eintragen.
3. Auf dem Handy in Chrome `http://localhost:3000` öffnen. Alles funktioniert, solange das Kabel steckt.

#### Gut zu wissen

- Die App ist nur erreichbar, **solange der PC läuft und das Startfenster offen ist**. Ist der PC aus, zeigen die Handys den zuletzt geladenen Stand. Abhaken und Hinzufügen werden gemerkt und später übertragen.
- Eine andere Portnummer oder weitere Einstellungen (siehe Tabelle „Konfiguration“) gehören in die Datei `.env`, z. B. `PORT=3001`.
- **Später umziehen auf Server oder Raspberry Pi:** entweder den Ordner `data/` mitnehmen oder in der App unter *Einstellungen → Daten & Sicherung* eine vollständige Sicherung (JSON) exportieren und auf dem neuen System wiederherstellen.
- Für Entwickler: `npm run dev` startet Server und Oberfläche mit automatischem Neuladen bei Codeänderungen.

### Konfiguration (Umgebungsvariablen)

| Variable | Standard | Bedeutung |
|---|---|---|
| `APP_URL` | `http://localhost:3000` | Öffentliche Adresse (für Links in Einladungen und Passwort-Links) |
| `REGISTRATION` | `invite` | `invite`: nach dem ersten Konto nur mit Einladungscode. `open`: jeder darf sich registrieren |
| `ANTHROPIC_API_KEY` | leer | Schlüssel für die KI-Bonerkennung (optional) |
| `RECEIPT_AI_MODEL` / `RECEIPT_AI_EFFORT` | Opus-Modell / `medium` | Modell und Gründlichkeit der KI-Bonerkennung |
| `PRODUCT_LOOKUP` | `true` | Barcodes in Open Food Facts nachschlagen |
| `BACKUP_HOUR` / `BACKUP_KEEP` | `3` / `14` | Uhrzeit der täglichen Sicherung / Anzahl aufbewahrter Sicherungen |
| `TZ_APP` | `Europe/Berlin` | Zeitzone für Erinnerungen und Sicherungen |
| `VAPID_SUBJECT` | – | Kontakt-Adresse für Web-Push (`mailto:…`) |
| `SESSION_DAYS` | `60` | Wie lange man angemeldet bleibt (verlängert sich bei Nutzung) |
| `LOGIN_RATE_LIMIT` | `10` | Anmeldeversuche je 15 Minuten (Schutz vor Passwort-Raten) |
| `DATA_DIR` | `./data` | Speicherort für Datenbank, Sicherungen und Schlüssel |
| `PORT` | `3000` | Port des Servers |

---

## Teil B: Bedienung

### App aufs Handy holen

Für den Handy-Modus: siehe [A0](#a0-handy-modus-ohne-server-und-kostenlos). Für den Server-Betrieb:

- **Android (Chrome):** Adresse öffnen → Menü ⋮ → *App installieren* bzw. *Zum Startbildschirm hinzufügen*.
- **iPhone (Safari):** Adresse öffnen → Teilen-Symbol → *Zum Home-Bildschirm*. Push-Benachrichtigungen gibt es auf dem iPhone erst ab iOS 16.4 und nur, wenn die App so installiert wurde.

### Konto und Familie (nur Server-Betrieb)

Im Handy-Modus gibt es kein Konto. Die App startet direkt mit „Mein Haushalt“.

1. Die erste Person legt ein Konto an und gibt dem Haushalt einen Namen.
2. Unter **Einstellungen (Zahnrad) → Haushalt & Mitglieder → Einladung teilen** den Link bzw. Code an die Familie schicken.
3. Familienmitglieder öffnen den Link, wählen *Konto anlegen* und geben den Einladungscode ein. Schon gehören sie zum Haushalt.
4. Passwort vergessen? Der Haushaltsverwalter erzeugt unter *Haushalt & Mitglieder* einen **Passwort-Link** (24 Stunden gültig). E-Mails verschickt die App nicht.

Alle Änderungen erscheinen sofort auf allen Geräten.

### Lagerorte (Tab „Lagerorte“)

Beim Start gibt es bereits *Küche → Kühlschrank, Gefrierschrank, Vorratsschrank*.
- **+ Raum** legt einen neuen Raum an (z. B. Garage, Keller).
- Das **+** neben einem Ort legt einen Unterort an (Regal, Schublade, Fach, Kiste …), beliebig tief.
- Ein Tipp auf einen Ort zeigt alles, was darin und in seinen Unterorten liegt.
- Über den **Stift** wird ein Ort umbenannt, verschoben (*Liegt in*) oder gelöscht. Liegt dort noch etwas, fragt die App, wohin der Bestand umgelagert werden soll. So geht nichts verloren.

### Einkauf erfassen (mittlerer Knopf „Erfassen“)

**Kassenbon fotografieren**
1. Den Bon glatt hinlegen, vollständig und scharf fotografieren (oder ein Foto aus der Galerie wählen).
2. Die App erkennt Händler, Datum, Summe und alle Positionen. Jede Position wird:
   - einem vorhandenen Produkt zugeordnet (*zugeordnet*),
   - als neues Produkt vorgeschlagen (*neues Produkt*) oder
   - zur Prüfung markiert (*bitte prüfen*).
3. Alles kontrollieren: Produkt, Menge, Preis, **Lagerort** und optional das MHD. Pfand, Rabatte und Summenzeilen werden automatisch herausgefiltert bzw. verrechnet.
4. Erst **„… Positionen buchen“** übernimmt alles ins Inventar. Passende Einträge der Einkaufsliste werden dabei abgehakt bzw. entfernt.
5. Wird derselbe Bon noch einmal erfasst, lehnt die App ihn ab. Ein anderer Bon mit gleichem Händler, Datum und Betrag löst eine Warnung aus. Positionen, die kurz vorher schon über Liste oder Scanner gebucht wurden, sind abgewählt.

Die App merkt sich deine Zuordnungen: Beim nächsten Bon wird „JA! H-MILCH 1,5%“ automatisch deiner „Milch“ zugeordnet.

**Barcode scannen**
- Modus wählen: *Einkauf einbuchen*, *Verbrauch ausbuchen* oder *Nur nachschlagen*.
- **Scanner starten** und Produkte nacheinander vor die Kamera halten. Im Einkaufsmodus landen sie im Korb. Danach Menge und Lagerort prüfen und **Einkauf buchen**.
- Bei unbekanntem Barcode schlägt die App Name, Marke, Größe und Bild aus Open Food Facts vor. Ist das Produkt dort nicht bekannt, legst du es von Hand an. Der Barcode wird gespeichert und ab dann sofort erkannt.
- Ohne Kamera: *Eintippen* oder *Foto* eines Barcodes wählen. Bei Dunkelheit hilft die Taschenlampe (wenn das Gerät sie unterstützt).

**Manuell eingeben:** Name, Kategorie, Marke, Einheit, Verpackungsgröße, Barcode, Mindestbestand, Menge, Lagerort, MHD und Preis. Existiert das Produkt schon, schlägt die App es vor und erhöht nur den Bestand.

### Einkaufsliste (Tab „Einkaufen“)

- **Schnell hinzufügen:** oben tippen, z. B. `Milch`, `6 Wasser` oder `2 kg Mehl`, und mit Enter bestätigen. Vorschläge aus dem Inventar zeigen gleich, was da ist. 🎤 = Spracheingabe („zwei Milch und Brot“), nur in Browsern mit Spracherkennung (Chrome, Safari).
- **Inventarprüfung bei jedem Eintrag:**
  - 🟢 *Bereits vorhanden – 2 Packungen im Kühlschrank 1.*
  - 🟠 *Teilweise vorhanden – 3 von 6 Flaschen. Es fehlen noch 3 Flaschen.* (Kaufmenge = Fehlmenge)
  - 🔴 *Nicht vorhanden – bitte einkaufen.*
- **Antippen** öffnet Details: Menge, Notiz, Kategorie, auf andere Liste verschieben. Bei vorhandenen Produkten gibt es **„Trotzdem kaufen“** für den bewussten Nachkauf.
- **Abhaken** (Kreis links) legt den Artikel in den Wagen. **Scannen & abhaken** (Barcode-Symbol) hakt bekannte Produkte per Scan ab.
- **Einkauf abschließen:**
  1. Für jeden Artikel im Wagen Menge, Lagerort und optional Preis und MHD bestätigen.
  2. **Ins Inventar buchen** wählen. Der Bestand ist sofort aktuell.
  3. Artikel, die nicht ins Inventar sollen (z. B. Blumen), vorher bei „ins Inventar“ abwählen.
- **Mehrere Listen:** **+** neben den Listen-Reitern. Über **⋮** lässt sich die Liste umbenennen, ein Supermarkt zuordnen, die Sortierung wählen (Kategorie, Laufweg des Supermarkts, alphabetisch, zuletzt hinzugefügt) oder die Liste löschen.
- **Laufweg je Supermarkt:** *Einstellungen → Supermärkte → Laufweg*: Kategorien in der Reihenfolge der Gänge sortieren.

### Inventar (Tab „Inventar“)

- **Suche** nach Name, Marke oder Barcode. **Filter:** vorrätig, niedrig, läuft ab, leer. Dazu Filter nach Kategorie und Lagerort.
- Jede Zeile zeigt Gesamtmenge und alle Lagerorte. **−** bucht aus, **+** bucht zu.
- **Produktseite** (Zeile antippen):
  - **Lagerorte:** Bestand je Ort und MHD-Charge. Je Charge gibt es *Ausbuchen*, *Umlagern* und *Bestand korrigieren* (Inventur).
  - **Preise:** letzter Preis, Durchschnitt, Preis nach Händler, Einkaufshistorie.
  - **Verlauf:** jede Bestandsbewegung mit Person und Zeitpunkt.
  - **Stift:** alle Stammdaten bearbeiten.

**Ausbuchen:**
1. *Verbraucht*, *Entnommen* oder *Entsorgt* wählen.
2. Liegt das Produkt an mehreren Orten, den Ort auswählen.
3. Bei Produkten mit Verpackungsgröße lässt sich auch in g/ml ausbuchen (z. B. 500 g Mehl von einer 1-kg-Packung).

Mehr als vorhanden kann nicht ausgebucht werden. Innerhalb eines Lagerorts wird zuerst die Charge mit dem frühesten MHD ausgebucht.

### Übersicht (Tab „Übersicht“)

- Kennzahlen: vorrätige Produkte, niedrige Bestände, offene Listeneinträge, Ausgaben des Monats.
- **Nachkaufen empfohlen:** *„Bestand niedrig – Kaffee zur Einkaufsliste hinzufügen?“* **Zur Liste** übernimmt die fehlende Menge.
- **Läuft bald ab** (Vorwarnzeit einstellbar) mit direktem Ausbuchen.
- Offene Listen, letzte Einkäufe, meistverbrauchte Produkte.

### Einstellungen (Zahnrad)

| Bereich | Inhalt |
|---|---|
| Haushalt & Mitglieder | Name, Einladung, Mitglieder entfernen, Passwort-Links, Haushalt verlassen |
| Mein Konto | Name, Passwort, Abmelden, Konto löschen |
| Benachrichtigungen | Push je Gerät aktivieren. Meldung bei niedrigem Bestand. Tägliche Erinnerung mit Uhrzeit |
| Automatik & KI | Automatisch auf die Liste setzen, Ablauf-Vorwarnzeit, KI-Bonerkennung an/aus |
| Kategorien | Anlegen, umbenennen, Symbol, Reihenfolge, löschen |
| Supermärkte | Laufweg (Kategoriereihenfolge) je Markt |
| Mindestbestände | Alle Mindestbestände in einer Tabelle bearbeiten |
| Daten & Sicherung | Export JSON (vollständig) und CSV (Excel), CSV-Import, Wiederherstellen. Für den Verwalter der Installation zusätzlich Server-Sicherungen |
| Datenschutz | Welche Daten wohin gehen |

**CSV-Import** (z. B. für eine Erstinventur in Excel), Semikolon-getrennt:

```
Produkt;Kategorie;Marke;Barcode;Menge;Einheit;Lagerort;MHD;Mindestbestand;Verpackungsgröße;Verpackungseinheit
Mineralwasser;Getränke;;;6;Fl;Keller › Regal links;;4;1,5;l
```

Fehlende Kategorien und Lagerorte (auch Pfade wie `Keller › Regal links`) werden angelegt. Bei vorhandenen Produkten wird der Bestand am angegebenen Ort auf die Menge gesetzt.

### Ohne Netz

Liste, Inventar und Lagerorte bleiben lesbar (letzter Stand). Abhaken, Hinzufügen und Ausbuchen werden gemerkt und automatisch übertragen, sobald wieder Netz da ist (oben erscheint dann ein Hinweis). Jede Änderung wird garantiert nur einmal gebucht. Kassenbon-Erkennung und Barcode-Nachschlagen brauchen eine Verbindung.

### Problemlösung

| Problem | Lösung |
|---|---|
| Kamera startet nicht | Seite muss per HTTPS laufen. Kamerazugriff in den Browser-Einstellungen erlauben. Alternativ *Foto* oder *Eintippen* |
| Barcode wird nicht erkannt | Näher ran, Licht/Taschenlampe, Barcode waagerecht in den Rahmen. Auf iPhones liest die App per Software – etwas Geduld |
| Bon schlecht erkannt | Ohne KI-Schlüssel nutzt die App lokale Texterkennung: Bon glatt, ohne Schatten, formatfüllend fotografieren. Mit KI-Schlüssel ist die Erkennung deutlich robuster. Alles bleibt vor dem Buchen korrigierbar |
| Keine Push-Nachrichten | In *Benachrichtigungen* „Test“ drücken. iPhone: App über „Zum Home-Bildschirm“ installieren, iOS ≥ 16.4 |
| „Nicht genug Bestand“ | Es wird mehr ausgebucht als vorhanden – Bestand ggf. über *Bestand korrigieren* anpassen |
