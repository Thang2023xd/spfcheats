# Sports Heads FC — Static Host Pack (no Node.js)

Upload **this entire `static/` folder** to any static host. No Node, no build, no backend.

## What’s included
- `index.html` + `swf-modder.js` — UI, cheats, client-side SWF modder
- `sports_heads_football_championship*.swf` — original + cheat SWF
- `ruffle/` — Ruffle WASM player
- `portraits/` — league preset captain heads

## Host examples
- **Nginx / Apache / Caddy** — point document root at this folder
- **Cloudflare Pages / Netlify / GitHub Pages / itch.io** — drag-and-drop or git deploy this folder
- **Any file host** that serves static files over HTTPS/HTTP

Open `index.html` via the host URL (do **not** double-click `file://` — browsers block WASM/`fetch`).

## MIME tips (if WASM fails to load)
Ensure the server serves:
| Extension | MIME |
| --- | --- |
| `.wasm` | `application/wasm` |
| `.js` | `application/javascript` |
| `.swf` | `application/octet-stream` or `application/x-shockwave-flash` |

## Local preview without Node
Any static server works, e.g. Python:

```bat
cd static
python -m http.server 8080
```

Then open `http://127.0.0.1:8080`.

## Note
Save data uses browser `localStorage` (Ruffle SharedObject). Clearing site data resets career progress.
