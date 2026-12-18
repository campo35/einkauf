#!/bin/bash
# Vorratsheld lokal starten
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js ist nicht installiert. Bitte Node.js 22 LTS installieren: https://nodejs.org"
  exit 1
fi
exec node scripts/start-local.mjs
