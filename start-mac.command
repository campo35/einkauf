#!/bin/bash
# Vorratsheld lokal starten (Doppelklick im Finder)
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo
  echo "Node.js ist nicht installiert. Bitte Node.js 22 LTS von https://nodejs.org installieren"
  echo "und diese Datei danach erneut doppelklicken."
  open "https://nodejs.org"
  read -r -p "Eingabetaste zum Schließen …"
  exit 1
fi
node scripts/start-local.mjs
read -r -p "Eingabetaste zum Schließen …"
