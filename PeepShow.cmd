@echo off
cd /d "%~dp0"
if not exist node_modules\esbuild\package.json (
  echo Run npm ci and npm run setup first.
  pause
  exit /b 1
)
if not exist face.task (
  echo Run npm run setup first.
  pause
  exit /b 1
)
call npm.cmd run setup
if errorlevel 1 (
  pause
  exit /b 1
)
start "" http://127.0.0.1:4784
node server.js
