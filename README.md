# WaveBox

A personal, self-hosted audio player that runs as a **single binary** — on an
Android phone inside **Termux**, or on a Linux/macOS desktop — and installs on
Android Chrome as a full-screen **PWA** with lock-screen controls.

- Pure-Go backend (no CGO, no NDK): SQLite via `modernc.org/sqlite`, tags via `github.com/dhowden/tag`
- React + TypeScript + Tailwind frontend embedded into the binary with `embed.FS`
- HTTP `Range` streaming (`206 Partial Content`) for reliable seeking in MP3, FLAC, M4A/AAC, OGG, Opus and WAV
- Media Session API: notification shade artwork, lock-screen and Bluetooth/headset buttons
- Mobile layout (bottom tabs, mini-player, full-screen Now Playing) and desktop layout (sidebar, sortable track table, bottom bar, keyboard shortcuts)
- Incremental library scanner with cover-art extraction and de-duplicated art cache
- Playlists, favorites, play history, queue with Play Next/reorder, shuffle, repeat, speed, sleep timer
- Queue, position and settings persist across restarts of the app

---

## 1. Termux setup (Android)

1. Install **Termux** from F-Droid or GitHub (the Play Store build is outdated).
   Optionally install **Termux:API** too (not required).
2. Install the toolchain:

   ```sh
   pkg update && pkg upgrade
   pkg install golang nodejs git make
   ```

3. Grant Termux access to shared storage, which creates `~/storage/music`
   pointing at your phone's `Music` folder:

   ```sh
   termux-setup-storage
   ```

4. **Disable battery optimization for Termux** so Android doesn't kill the
   server in the background: *Settings → Apps → Termux → Battery →
   Unrestricted* (wording varies by vendor). The start script below also takes
   a Termux wake lock.

## 2. Build and run

```sh
git clone https://github.com/matrachma/wavebox.git
cd wavebox
make build                 # builds web/dist, then bin/wavebox with the UI embedded
./scripts/termux-start.sh  # wake lock + defaults (music: ~/storage/music)
```

Open <http://localhost:8765> in Chrome. The first start scans your library in
the background; rescan any time from **Settings → Scan now**.

On a desktop just run the binary:

```sh
make build
WAVEBOX_MUSIC_DIRS="$HOME/Music" ./bin/wavebox
```

`bin/wavebox` has no runtime dependencies — copy it anywhere. To build an
Android binary from a desktop: `make build-android-arm64`.

### Configuration

Environment variables (CLI flags in brackets override them):

| Variable | Default | Description |
| --- | --- | --- |
| `WAVEBOX_HOST` (`-host`) | `127.0.0.1` | Listen address. `0.0.0.0` exposes WaveBox on your LAN. |
| `WAVEBOX_PORT` (`-port`) | `8765` | Listen port. |
| `WAVEBOX_MUSIC_DIRS` (`-music-dirs`) | `~/storage/music` if it exists, else `~/Music` | Colon- or comma-separated list of music folders. |
| `WAVEBOX_DATA_DIR` (`-data-dir`) | `~/.wavebox` | Holds `wavebox.db` and `cache/art/`. |
| `WAVEBOX_PIN` (`-pin`) | *(unset)* | Optional PIN required for the API and streams. |
| `WAVEBOX_CORS_ORIGINS` | *(unset)* | Optional comma-separated origins allowed to call the API cross-origin. |

Other flags: `-no-scan` (skip the startup scan), `-version`.

## 3. Install as an app (PWA)

1. Start WaveBox and open `http://localhost:8765` in **Chrome on Android**.
2. Tap **⋮ → Install app** (or **Add to Home screen**).
3. Launch WaveBox from the home screen: it opens full-screen (standalone),
   and playback shows up in the notification shade, on the lock screen and
   responds to Bluetooth/headset media keys.

`localhost` counts as a secure context, so installation and the service
worker work without HTTPS. The service worker only caches the app shell; it
never touches `/api/` requests (streams, artwork) or any request with a
`Range` header, so seeking keeps working.

## 4. LAN access and PIN

To listen to your phone's library from a laptop on the same Wi-Fi:

```sh
WAVEBOX_HOST=0.0.0.0 WAVEBOX_PIN=4321 ./scripts/termux-start.sh
```

WaveBox prints the LAN URLs on startup (e.g. `http://192.168.1.20:8765`).
With `WAVEBOX_PIN` set, the browser asks for the PIN once and keeps an
HTTP-only session cookie; scripts can send an `X-WaveBox-Pin` header instead.
Only expose WaveBox on networks you trust: it serves plain HTTP. (Chrome only
offers PWA installation on `localhost` or HTTPS origins.)

## Keyboard shortcuts (desktop)

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `→` / `L` | Seek forward 10 s |
| `←` / `J` | Seek back 10 s |
| `Shift+→` / `N` | Next track |
| `Shift+←` / `P` | Previous track (restarts the track if > 3 s in) |
| `↑` / `↓` | Volume ±5 % |
| `M` | Mute / unmute |
| `/` | Focus search |
| `Esc` | Close dialogs, drawers and Now Playing |

Shortcuts are ignored while typing in an input, textarea or select.

## Development

```sh
make dev     # Go backend on :8765 + Vite on http://localhost:5173 (proxies /api)
make test    # go vet + go test + tsc --noEmit
```

Project layout:

```text
cmd/wavebox/          entrypoint, config, graceful shutdown
internal/config/      env + flag parsing
internal/db/          SQLite (WAL, foreign keys), migrations, queries
internal/scanner/     incremental scanner, tag/duration parsing, cover-art cache
internal/api/         REST handlers, Range streaming with path-traversal checks
internal/server/      router, middleware (logging, CORS, PIN auth), embedded SPA
web/                  React + Vite + TypeScript + Tailwind frontend
scripts/termux-start.sh
```

### API overview

`GET /api/health` · `GET /api/info` · `GET /api/auth/status` · `POST /api/auth/verify` · `POST /api/auth/logout`
`GET /api/tracks?q=&artist=&album=&favorite=1&recent=1&folder=&sort=&limit=&offset=` · `GET /api/tracks/{id}` · `POST /api/tracks/lookup`
`POST /api/tracks/{id}/favorite` · `POST /api/tracks/{id}/played`
`GET /api/albums` · `GET /api/albums/{album}?artist=` · `GET /api/artists` · `GET /api/artists/{artist}` · `GET /api/folders?path=`
`GET|POST /api/playlists` · `GET|PATCH|DELETE /api/playlists/{id}` · `POST /api/playlists/{id}/tracks` · `DELETE /api/playlists/{id}/tracks/{trackId}?position=` · `PUT /api/playlists/{id}/reorder`
`POST /api/scan` · `GET /api/scan/status` · `GET /api/stream/{id}` · `GET /api/art/{hash}`

Track sort keys: `artist` (default), `title`, `album`, `added`, `duration`, `plays`, `recent`, `year`, `path`, `track`; prefix with `-` to reverse.
