# Sports Heads: Football Championship (HTML5 + Cheats + Modder)

Play directly in your browser (PC & Mobile):  
**https://thang2023xd.github.io/spfcheats/**

## Features
- **HTML5 Port (Ruffle WASM)**: Runs natively in modern browsers without Flash Player.
- **Cheat Edition**:
  - Free shop upgrades (works even with `0` cash).
  - Buying an upgrade **adds cash** instead of subtracting.
  - **Classic Players / World Cup Stars** unlocked by default (28 teams in 2-Player mode).
- **Client-Side SWF Modder (`swf-modder.js`, no backend required)**:
  - **Team & Kit Mod**: Edit team names, AI skill (1–10), kit patterns, primary/secondary colors, and chants.
  - **Custom Head / Flag**: Upload any PNG/JPG image to replace a team's head sprite in-game.
  - **Stadium Themes**: 6 visual pitch presets (Classic, Night, Snow, Sunset, Neon, Inferno).
  - **Gameplay & Bot Mod**: Customize match duration (5s–255s) and freeze Bot AI (`AI = 0`).
  - **Language Toggle**: Switch in-game strings between English and Vietnamese.
  - **Download Modded SWF**: Export your customized `.swf` directly from the browser.
- **Autoplay & Auto-Win**: Automated ground rush/kick loop (automatically disabled when entering 2-Player mode or pressing `W A S D`).
- **Mobile Support**: Responsive 800:540 viewport with multi-touch virtual gamepad for both **1P** and **1v1 (2P)**.

## Static host pack (no Node.js)
Upload the **`static/`** folder as-is to your host (Nginx, Cloudflare Pages, Netlify, itch.io, …).  
See [`static/README.md`](static/README.md). GitHub Pages uses the same files under `docs/`.

## Run Locally (Windows, optional Node helper)
1. Install [Node.js](https://nodejs.org/) **only if** you want the LAN helper server.
2. Run `start.bat` (or `node web/server.js`), then open `http://127.0.0.1:8130` on PC or `http://<LAN-IP>:8130` on mobile over the same Wi-Fi.
3. Or skip Node: `cd static` → `python -m http.server 8080`.

## Controls
- **1 Player**: Arrow Keys + `Space`
- **2 Player (1v1)**: P1 `W A S D` + `Space` | P2 Arrow Keys + `P`
