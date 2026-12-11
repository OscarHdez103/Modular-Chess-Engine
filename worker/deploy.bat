@echo off
rem Publishes the Modular Chess connection service to your Cloudflare account (free plan).
rem It does not host the game; only needed again if the connection service itself changes.
rem Keys are read from the folder NEXT TO the project ("Modular Chess - private keys"), which is
rem outside the Git repository on purpose so they can never be committed.
cd /d "%~dp0"
set "KEYS=%~dp0..\..\Modular Chess - private keys"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this again.
  pause
  exit /b 1
)
if exist "%KEYS%\cloudflare.env" (
  for /f "usebackq tokens=1,* delims==" %%a in ("%KEYS%\cloudflare.env") do set "%%a=%%b"
) else (
  echo No keys found in "%KEYS%". Wrangler will ask you to log in to Cloudflare in your browser.
)
call npm install --no-audit --no-fund
call npx wrangler deploy
if errorlevel 1 (
  echo.
  echo Publishing failed: see the messages above.
  pause
  exit /b 1
)
if exist "%KEYS%\worker-secrets.json" call npx wrangler secret bulk "%KEYS%\worker-secrets.json"
echo.
echo Done. Connection service: https://modular-chess.seccuenta50.workers.dev (the game itself stays on your devices)
pause
