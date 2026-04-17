@echo off
setlocal

echo [YT Vault] Installing helper dependencies...

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ is required. Install Node.js first.
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm is required. Install Node.js/npm first.
  exit /b 1
)

cd /d "%~dp0"
call npm install
if errorlevel 1 (
  echo npm install failed.
  exit /b 1
)

where yt-dlp >nul 2>nul
if errorlevel 1 (
  echo [YT Vault] Installing yt-dlp via winget...
  winget install --id yt-dlp.yt-dlp -e
) else (
  echo [YT Vault] yt-dlp already installed.
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [YT Vault] Installing ffmpeg via winget...
  winget install --id Gyan.FFmpeg -e
) else (
  echo [YT Vault] ffmpeg already installed.
)

echo [YT Vault] Helper setup complete.
echo Run: node server.js
exit /b 0
