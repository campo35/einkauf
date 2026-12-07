# Familien-Einkauf: Einrichtung

Die App ist fertig gebaut im Ordner **`docs/`**. Damit eure Familie sie gemeinsam nutzen kann, braucht sie
einen kostenlosen Firebase-Zugang von Google (Speicher + Anmeldung) und eine Adresse im Internet.
Einmalig ca. 20–30 Minuten.

> **Ausprobieren ohne Einrichtung:** `docs/` an eine beliebige https-Adresse hochladen (Schritt 5) –
> solange `config.js` nicht ausgefüllt ist, läuft die App im **Demo-Modus** (Daten nur auf dem einen Gerät).

---

## 1. Firebase-Projekt anlegen

1. <https://console.firebase.google.com> öffnen, mit einem Google-Konto anmelden.
2. **Projekt erstellen** → Name z. B. `familien-einkauf` → Google Analytics ausschalten → **Projekt erstellen**.
3. Der kostenlose Tarif („Spark“) reicht für eine Familie völlig aus. Keine Kreditkarte nötig.

## 2. Anmeldung einschalten

1. Links **Erstellen → Authentication** → **Jetzt starten**.
2. Reiter **Anmeldemethode**:
   - **Google** → aktivieren → Support-E-Mail wählen → Speichern.
   - **E-Mail-Adresse/Passwort** → aktivieren → Speichern (für Familienmitglieder ohne Google-Konto).

## 3. Datenbank anlegen und Zugangsdaten eintragen

1. Links **Erstellen → Firestore Database** → **Datenbank erstellen**.
   - Standort: **`europe-west3 (Frankfurt)`**
   - **Im Produktionsmodus starten**
2. Zahnrad oben links → **Projekteinstellungen** → unten bei „Meine Apps“ das Symbol **`</>`** (Web) →
   Name `Einkauf` → **App registrieren** (Firebase Hosting hier *nicht* anhaken, das kommt in Schritt 5).
3. Es erscheint ein Block `const firebaseConfig = { ... }`. Die Werte in **`docs/config.js`** eintragen:

```js
window.FIREBASE_CONFIG = {
  apiKey: "AIza…",
  authDomain: "familien-einkauf-xxxx.firebaseapp.com",
  projectId: "familien-einkauf-xxxx",
  storageBucket: "familien-einkauf-xxxx.firebasestorage.app",
  messagingSenderId: "…",
  appId: "…"
};
```

Diese Werte sind nicht geheim. Geschützt werden die Daten durch die Sicherheitsregeln (nächster Schritt).

## 3b. Google-Anmeldung auf dem iPhone

In der installierten App auf dem iPhone funktioniert die Google-Anmeldung nur als **Weiterleitung**
(ein Pop-up-Fenster findet dort nicht zurück). Damit Safari die Weiterleitung zulässt, muss die Anmeldung
über **dieselbe Adresse wie die App** laufen. Dafür zwei Einstellungen:

1. In **`docs/config.js`** bei `authDomain` die **Adresse eurer App** eintragen statt `…firebaseapp.com`:
   - Weg A (Firebase Hosting): `authDomain: "<projekt-id>.web.app"`
   - Weg B (Netlify): `authDomain: "xyz.netlify.app"` (plus Schritt 3 bei Weg B unten)
2. In der Google Cloud Console die Rückkehr-Adresse erlauben:
   <https://console.cloud.google.com> → oben das Firebase-Projekt auswählen → **APIs und Dienste → Anmeldedaten** →
   unter „OAuth 2.0-Client-IDs“ den Eintrag **Web client (auto created by Google Service)** öffnen →
   bei **Autorisierte Weiterleitungs-URIs** → **URI hinzufügen**:
   `https://<eure-app-adresse>/__/auth/handler` (z. B. `https://familien-einkauf-1234.web.app/__/auth/handler`) → **Speichern**.
   Die Änderung kann ein paar Minuten dauern.

Die App entscheidet selbst: Auf dem iPhone und in installierten Apps nutzt sie die Weiterleitung, sonst ein Pop-up.
Ist Schritt 3b nicht erledigt, zeigt die installierte iPhone-App bei „Mit Google anmelden“ den Hinweis, sich mit
E-Mail anzumelden – das funktioniert immer.

> Gut zu wissen: Auf dem iPhone sind installierte App und Safari getrennt. Wer sich in Safari angemeldet hat,
> meldet sich in der App vom Home-Bildschirm noch einmal an.

## 4. Sicherheitsregeln setzen (wichtig!)

Firestore → Reiter **Regeln** → den gesamten Inhalt der Datei **`firestore.rules`** hineinkopieren → **Veröffentlichen**.

Damit gilt: Nur angemeldete Mitglieder einer Familie sehen und ändern deren Liste und Vorrat.
Beitreten kann nur, wer den Familien-Code kennt. (Bei Weg A in Schritt 5 passiert das automatisch.)

## 5. Online stellen (eine Möglichkeit wählen)

### Schon erledigt: GitHub Pages

Die App ist bereits über GitHub Pages online: **https://campo35.github.io/einkauf/**
Nach dem Eintragen der Firebase-Zugangsdaten in `docs/config.js` (direkt auf github.com bearbeitbar:
Datei öffnen → Stift-Symbol → Änderungen speichern) ist sie nach ca. 1 Minute für die ganze Familie bereit.
Zusätzlich nötig: Firebase → Authentication → **Einstellungen → Autorisierte Domains** → `campo35.github.io` hinzufügen,
und die Sicherheitsregeln aus Schritt 4 von Hand setzen.

Einschränkung: Auf GitHub Pages lässt sich Schritt 3b nicht einrichten. In der installierten App auf dem iPhone
melden sich Familienmitglieder deshalb mit **E-Mail und Passwort** an (in Safari selbst geht auch Google).
Wer Google auch in der iPhone-App möchte, nimmt zusätzlich Weg A.

### Weg A: Firebase Hosting (empfohlen, alles an einem Ort)

Braucht einmalig Node.js (<https://nodejs.org>, LTS-Version) auf einem Computer:

```bash
npm install -g firebase-tools
firebase login
cd einkauf-app            # dieser Ordner
firebase use --add        # Projekt aus Schritt 1 auswählen, Alias: default
firebase deploy           # lädt docs/ hoch UND setzt die Sicherheitsregeln
```

Die App ist dann erreichbar unter `https://<projekt-id>.web.app`.

### Weg B: Netlify Drop (ohne Installation)

1. <https://app.netlify.com/drop> öffnen, kostenloses Konto anlegen.
2. Den Ordner **`docs`** in das Fenster ziehen. Fertig – Netlify zeigt eine Adresse wie `https://xyz.netlify.app`.
3. **Wichtig:** In Firebase → Authentication → **Einstellungen → Autorisierte Domains** → **Domain hinzufügen** → `xyz.netlify.app`.
4. Für Google auf dem iPhone (Schritt 3b): Im Ordner `docs` eine Datei **`_redirects`** (ohne Endung) mit dieser
   einen Zeile anlegen und den Ordner erneut hochziehen:
   ```
   /__/auth/*  https://<projekt-id>.firebaseapp.com/__/auth/:splat  200
   ```
5. Sicherheitsregeln wie in Schritt 4 von Hand setzen.

## 6. Auf dem Handy installieren

- **iPhone (Safari, ab iOS 15):** Adresse in **Safari** öffnen → Teilen-Symbol → **Zum Home-Bildschirm**.
  Auf dem iPhone gibt es keine Taschenlampen-Taste und kein Vibrieren beim Scannen; die Kamera-Erlaubnis
  fragt iOS in der installierten App manchmal bei jedem Start neu ab.
- **Android (Chrome):** Adresse öffnen → Menü ⋮ → **App installieren** / **Zum Startbildschirm hinzufügen**.

Beim ersten Scannen fragt das Handy nach der Kamera-Erlaubnis → **Erlauben**.

## 7. Familie einladen

1. Eine Person meldet sich an und wählt **Neue Familie anlegen**.
2. Oben **Familie & Einladen** → **Einladung kopieren** → per WhatsApp o. ä. verschicken.
3. Die anderen öffnen den Link, melden sich an und geben den **Familien-Code** ein (z. B. `K9YG-H9XA`).

---

## Was die App kann

- **Einkaufswagen:** Produkte eintragen, jede Kachel zeigt sofort den Vorrat (grün: genug da, gelb: teilweise, rot: nicht da).
  Antippen = gekauft (wird auf Wunsch in den Vorrat gebucht).
- **Live-Scanner im Laden:** „Scannen und abhaken“ – bekannte Produkte werden sofort abgehakt, die Kamera bleibt
  für das nächste Produkt offen. Unbekannte Codes werden **live** bei Open Food Facts, Open Beauty Facts und
  Open Products Facts nachgeschlagen; passendes Produkt antippen, ab dann kennt die App den Code.
- **Vorrat:** Scannen zum Ein- und Ausbuchen, + / − Knöpfe, Mindestmengen, „Auf die Liste“.
- **Handscanner** (USB/Bluetooth) funktionieren im Feld „Code eintippen“.
- **Offline:** Im Laden ohne Netz weiterarbeiten – Änderungen werden übertragen, sobald wieder Empfang da ist.

## Änderungen an der App selbst

Quellcode liegt in `src/`. Nach Änderungen: `npm install` (einmalig), dann `npm run build` – erzeugt `docs/` neu
(eure `docs/config.js` bleibt dabei erhalten). Danach erneut hochladen bzw. `firebase deploy`.

## Kosten & Datenschutz

- Firebase Spark-Tarif: kostenlos bis 50.000 Lesevorgänge und 20.000 Schreibvorgänge **pro Tag** – eine Familie
  braucht davon nur einen Bruchteil.
- Daten liegen in eurem eigenen Firebase-Projekt (Standort Frankfurt). Beim Nachschlagen eines unbekannten Codes
  wird nur die Strichcode-Nummer an Open Food/Beauty/Products Facts geschickt.
