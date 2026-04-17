#!/usr/bin/env bash
set -euo pipefail

echo "[YT Vault] Installing helper dependencies..."

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18+ is required. Install Node.js first."
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required. Install Node.js/npm first."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

npm install

if ! command -v yt-dlp >/dev/null 2>&1; then
  echo "[YT Vault] Installing yt-dlp to /usr/local/bin (sudo required)..."
  sudo curl -L "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" -o /usr/local/bin/yt-dlp
  sudo chmod +x /usr/local/bin/yt-dlp
else
  echo "[YT Vault] yt-dlp already installed."
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg is not installed. Install it with your package manager:"
  echo "  macOS (Homebrew): brew install ffmpeg"
  echo "  Ubuntu/Debian: sudo apt-get install ffmpeg"
else
  echo "[YT Vault] ffmpeg already installed."
fi

echo "[YT Vault] Helper setup complete."
echo "Run: node server.js"
