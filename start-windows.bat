@echo off
chcp 65001 >nul
title Vorratsheld
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js ist nicht installiert. Bitte Node.js 22 LTS installieren:
  echo https://nodejs.org  -  danach diese Datei erneut doppelklicken.
  start "" https://nodejs.org
  pause
  exit /b 1
)
node scripts\start-local.mjs
pause
