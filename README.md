# WaveBox

A personal, self-hosted local audio player (PWA) that runs on **Android Termux** and desktop Linux/macOS. One static Go binary serves the library API, streams audio with HTTP `Range` support, and embeds the React frontend — no external runtime dependencies, no CGO/NDK needed.

## Features

- 📁 Scans your local music folders (MP3, FLAC, M4A/AAC, OGG, Opus, WAV) — embedded tags first, filename/folder fallback, cached cover art
- ▶️ Full player: queue, shuffle (non-destructive), repeat off/all/one, seek/scrub, playback speed 0.75x–2x, sleep timer (15/30/45/60 min or end-of-track), volume/mute
- 🔒 Optional PIN protection + `Range`/`206` streaming on Android Chrome
- 📱 Media Session API → lock-screen / notification / Bluetooth controls with artwork
- 🎨 Dual UI: mobile bottom-nav + mini-player + full-screen Now Playing; desktop sidebar + dense track table + 80px player bar + queue drawer
- 💾 Resumes where you left off (track, queue, position, volume persisted locally)
- 📲 Installable PWA (`display: standalone`)

## 1. Termux prerequisites

```bash
pkg update && pkg upgrade
pkg install golang nodejs
termux-setup-storage      # grants ~/storage access; allow the permission prompt
```

- Create your music folder if needed: `mkdir -p ~/storage/music` and copy music there (via `cp`, `adb push`, Syncthing, …).
- **Disable battery optimization for Termux** (Android Settings → Apps → Termux → Battery → Unrestricted), otherwise Android may kill long scans/playback. The launcher script also takes a wake lock.

## 2. Build & run (one command)

```bash
git clone <this-repo> wavebox && cd wavebox
make build                # builds frontend, embeds it, compiles CGO_ENABLED=0 binary
./scripts/termux-start.sh # or: ./wavebox
```

Then open **http://localhost:8765**. On first start WaveBox scans `~/storage/music` in the background; hit the ↻ button in the app to rescan later.

Desktop (Linux/macOS) works the same: `make build && ./wavebox`.

### Configuration (env vars, flags mirror them)

| Variable | Default | Meaning |
|---|---|---|
| `WAVEBOX_HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` for LAN access |
| `WAVEBOX_PORT` | `8765` | Port |
| `WAVEBOX_MUSIC_DIRS` | `~/storage/music` (else `~/Music`) | Colon- or comma-separated music folders |
| `WAVEBOX_DATA_DIR` | `~/.wavebox` | DB (`wavebox.db`) + artwork cache |
| `WAVEBOX_PIN` | *(unset)* | When set, API/stream require this PIN (login modal + cookie / `X-WaveBox-Pin` header) |

Example LAN + PIN:

```bash
WAVEBOX_HOST=0.0.0.0 WAVEBOX_PIN=1234 ./scripts/termux-start.sh
# → http://<phone-LAN-IP>:8765 from other devices; also localhost:8765 on the phone
```

## 3. Install as an app on Android

1. Open `http://localhost:8765` in Chrome.
2. Menu ⋮ → **Install app** (or “Add to Home screen”).
3. Launch WaveBox from your home screen — it opens full-screen (`standalone`) with its own icon, and playback keeps working with the screen off / from the notification shade.

## 4. Development

```bash
make dev        # backend on :8765 (CGO_ENABLED=0 go run ./cmd/wavebox)
# in another shell:
cd web && npm install && npm run dev   # Vite on :5173, proxies /api → :8765
make test       # Go tests (scanner/range/traversal) + tsc --noEmit
make build      # production single binary ./wavebox
```

## 5. Keyboard shortcuts (desktop)

Disabled while typing in a field: `Space` play/pause · `→`/`L` +10s · `←`/`J` −10s · `Shift+→` or `N` next · `Shift+←` or `P` previous · `↑`/`↓` volume ±5% · `M` mute · `/` focus search · `Esc` close overlay.

## Notes

- **Streaming safety:** track IDs are hashes of canonical paths; the server refuses paths outside `WAVEBOX_MUSIC_DIRS`. The service worker never intercepts `/api/` or `Range` requests, so seeking/206 works in Android Chrome.
- **Persistence:** database and art cache live in `~/.wavebox`; delete that folder to reset the library.
- **Termux storage gotcha:** files under `~/storage/` are symlinks to shared storage — permissions follow Android media rules; run `termux-setup-storage` once.
