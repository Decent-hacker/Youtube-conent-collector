# YT Vault

![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)
![Chrome MV3](https://img.shields.io/badge/Chrome-MV3-blue.svg)
![Built with yt-dlp](https://img.shields.io/badge/Built%20with-yt--dlp-ff0000.svg)
![GitHub stars](https://img.shields.io/github/stars/YOUR_USERNAME/yt-vault?style=social)

Download YouTube videos in original quality and save thumbnails with one click.

## Banner

```text
__   _______   __     __          _ _
\ \ / /_   _|  \ \   / /_ _ _   _| | |_
 \ V /  | |____ \ \ / / _` | | | | | __|
  | |   | |____| \ V / (_| | |_| | | |_
  |_|   |_|       \_/ \__,_|\__,_|_|\__|
```

## Screenshot

- Extension panel placeholder: `assets/screenshot-panel.png`
- Popup placeholder: `assets/screenshot-popup.png`

## Features

- Detects YouTube watch pages (`youtube.com/watch?v=...`) including SPA navigation.
- Injects a floating `YT Vault` panel below the player.
- Downloads videos through a secure local `yt-dlp` helper.
- Uses sanitized real video title as filename.
- One-click thumbnail downloader with `maxresdefault.jpg` fallback to `hqdefault.jpg`.
- Progress bar and status updates for active downloads.
- Closed Shadow DOM panel + isolated world content script for tamper resistance.
- Localhost-only helper (`127.0.0.1:9863`) with video ID validation and spawn-safe command execution.

## Requirements

- Google Chrome 100+
- Node.js 18+ (for helper server)
- yt-dlp installed: <https://github.com/yt-dlp/yt-dlp>
- ffmpeg installed (required by `yt-dlp` for stream merge)

## Installation

1. Step 1: Clone the repo

```bash
git clone https://github.com/YOUR_USERNAME/yt-vault.git
```

2. Step 2: Install helper dependencies

```bash
cd yt-vault/helper && npm install
```

3. Step 3: Install yt-dlp

Linux/macOS:

```bash
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
sudo chmod +x /usr/local/bin/yt-dlp
```

Windows:

```powershell
winget install yt-dlp
```

4. Step 4: Load extension in Chrome

- Open `chrome://extensions`
- Enable **Developer Mode**
- Click **Load Unpacked**
- Select the `yt-vault/` folder

5. Step 5: Start helper server

```bash
cd helper && node server.js
```

6. Step 6: Go to any YouTube video and use the YT Vault panel.

## Usage

1. Open a YouTube video page.
2. In the injected `YT Vault` panel, verify thumbnail preview and title.
3. Choose quality and output format.
4. Click **Download Video** and monitor progress.
5. Click **Download Thumbnail** to save the video thumbnail immediately.

## Troubleshooting

- Helper not running:
  Start helper with `cd helper && node server.js`.
- `yt-dlp` not found:
  Install `yt-dlp` and confirm `yt-dlp --version` works in terminal.
- `ffmpeg` missing:
  Install `ffmpeg` and confirm `ffmpeg -version`.
- Download stalls or fails:
  Check helper terminal output for network errors, private/age-restricted restrictions, or unavailable formats.

## Contributing

- Fork the repository and create a feature branch.
- Keep changes scoped and include tests or reproducible verification steps.
- Run lint before opening a PR: `npm run lint` inside `helper/`.
- Open pull requests with clear summaries, security impact, and screenshots if UI-related.

Issue templates and conduct policy:

- `SECURITY.md`
- `CODE_OF_CONDUCT.md`

## License

MIT License. See [LICENSE](LICENSE).

## Disclaimer

This tool is for personal, non-commercial use only. Respect YouTube's Terms of Service. Do not download copyrighted content you do not have rights to.
