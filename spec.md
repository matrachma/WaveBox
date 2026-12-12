# Project Specification: WaveBox (Self-Hosted Local Audio Player PWA for Android Termux & Desktop)

## 1. Objective & Core Constraints
Build **WaveBox**, a personal, self-hosted local audio player Progressive Web App (PWA) designed to run inside **Android Termux** (as well as Linux/macOS desktops) over `localhost` or a trusted LAN, and install on Android Chrome with a native app feel (`display: standalone`).

### Non-Negotiable Constraints
1. **Termux ARM64 First-Class Support (Zero-CGO):** The Go backend MUST compile cleanly on Android Termux without CGO or Android NDK dependencies. Use pure-Go libraries (e.g., `modernc.org/sqlite`, `github.com/dhowden/tag`).
2. **Single-Binary Deployment:** Embed the compiled frontend production build (`dist/`) into the Go binary via `embed.FS` so the entire app runs from a single executable with zero external runtime dependencies.
3. **Flawless Audio Streaming & Seeking:** Audio streaming MUST support HTTP `Range` requests (`206 Partial Content`) so scrubbing, seeking, and mobile browser buffering work reliably across MP3, FLAC, M4A/AAC, OGG, Opus, and WAV files.
4. **Native-Like Mobile Playback:** Implement the browser **Media Session API** so lock-screen controls, Android notification shade artwork/buttons, and Bluetooth/headset media keys work seamlessly.
5. **Dual-First Responsive UI:** The interface must feel like a native mobile music app on phones (thumb-friendly bottom navigation, mini-player, full-screen Now Playing sheet) and like a polished desktop player on wide screens (sidebar, dense sortable track tables, persistent bottom bar, keyboard shortcuts).

---

## 2. Tech Stack

### Backend
- **Language:** Go 1.22+ (standard `net/http` with enhanced routing, minimal dependencies)
- **Database:** SQLite via `modernc.org/sqlite` (pure Go, WAL mode enabled, foreign keys enabled)
- **Metadata Extraction:** `github.com/dhowden/tag` (pure Go) with graceful fallback to filename/folder parsing when tags are missing
- **Configuration:** Environment variables + optional CLI flags (`WAVEBOX_PORT`, `WAVEBOX_HOST`, `WAVEBOX_MUSIC_DIRS`, `WAVEBOX_DATA_DIR`, `WAVEBOX_PIN`)

### Frontend
- **Framework:** React 18+ with TypeScript and Vite
- **Styling:** Tailwind CSS (dark-mode-first aesthetic with clean OLED-friendly surfaces, optional light mode toggle)
- **State Management:** Zustand (decoupled `AudioEngine` store managing a single persistent `HTMLAudioElement` instance)
- **Icons:** `lucide-react`
- **PWA:** Valid `manifest.json` + custom minimal Service Worker (explicitly bypassing `/api/` and `/stream/` routes)

---

## 3. Repository Structure

```text
wavebox/
├── cmd/wavebox/
│   └── main.go                 # Entrypoint, flags/env config, graceful shutdown
├── internal/
│   ├── config/                 # Env & flag parsing
│   ├── db/                     # SQLite init, migrations, queries
│   ├── scanner/                # Recursive incremental music scanner & cover art cache
│   ├── server/                 # HTTP router, middleware (CORS, PIN auth, logging), embed.FS handler
│   └── api/                    # REST handlers (tracks, albums, artists, playlists, stream, art, scan)
├── web/                        # React + Vite + TS frontend
│   ├── public/
│   │   ├── manifest.json
│   │   ├── sw.js               # Safe Service Worker (shell-only cache, no Range interception)
│   │   └── icons/              # 192x192, 512x512, maskable PWA icons
│   └── src/
│       ├── audio/              # AudioEngine wrapper + Media Session API integration
│       ├── store/              # Zustand stores (player, queue, library, ui)
│       ├── api/                # Typed API client
│       ├── components/         # Mobile/Desktop shells, PlayerBar, FullPlayerSheet, QueueDrawer, TrackRow
│       ├── pages/              # Library (Tracks/Albums/Artists/Folders), Playlists, Search, Settings
│       └── hooks/              # Media queries, keyboard shortcuts, swipe gestures
├── scripts/
│   └── termux-start.sh         # Helper using termux-wake-lock & clean trap exit
├── Makefile                    # Targets: build-web, build-go, build, dev, test
└── README.md                   # Termux setup, storage permissions, PWA install guide
```

---

## 4. Backend Architecture & Detailed Requirements

### 4.1 Configuration
- `WAVEBOX_HOST`: default `127.0.0.1` (set `0.0.0.0` for LAN access)
- `WAVEBOX_PORT`: default `8765`
- `WAVEBOX_MUSIC_DIRS`: colon-separated (or comma-separated) list of music directories (default: `~/storage/music` if exists, else `~/Music`)
- `WAVEBOX_DATA_DIR`: default `~/.wavebox` (stores `wavebox.db` and `cache/art/`)
- `WAVEBOX_PIN`: optional numeric/string PIN. When set, require a valid HTTP-only session cookie or `X-WaveBox-Pin` header for API/stream endpoints (plus a simple login modal on the frontend). When unset, allow direct access for frictionless `localhost` use.

### 4.2 Database Schema (SQLite)
Enable `PRAGMA journal_mode=WAL;`, `PRAGMA foreign_keys=ON;`, and `PRAGMA busy_timeout=5000;`.
Create auto-migrated tables:
1. `tracks`:
   - `id` (TEXT/UUID or stable SHA-256 hash of relative/canonical path, PRIMARY KEY)
   - `file_path` (TEXT UNIQUE NOT NULL)
   - `file_size` (INTEGER), `mtime` (INTEGER), `format` (TEXT: mp3/flac/m4a/ogg/opus/wav)
   - `title` (TEXT), `artist` (TEXT), `album` (TEXT), `album_artist` (TEXT)
   - `track_num` (INTEGER), `disc_num` (INTEGER), `year` (INTEGER), `genre` (TEXT)
   - `duration_sec` (REAL — extract accurately if possible, or update/persist from client metadata fallback)
   - `art_hash` (TEXT — references cached cover art file)
   - `play_count` (INTEGER DEFAULT 0), `last_played_at` (INTEGER), `is_favorite` (INTEGER DEFAULT 0)
   - `created_at` (INTEGER), `updated_at` (INTEGER)
   - Indexes on `artist`, `album`, `title`, `is_favorite`, `file_path`.
2. `playlists`:
   - `id` (TEXT PRIMARY KEY), `name` (TEXT NOT NULL), `created_at` (INTEGER), `updated_at` (INTEGER)
3. `playlist_tracks`:
   - `playlist_id` (TEXT REFERENCES playlists(id) ON DELETE CASCADE)
   - `track_id` (TEXT REFERENCES tracks(id) ON DELETE CASCADE)
   - `position` (INTEGER NOT NULL)
   - PRIMARY KEY (`playlist_id`, `track_id`, `position`)
4. `play_history`:
   - `id` (INTEGER PRIMARY KEY AUTOINCREMENT), `track_id` (TEXT REFERENCES tracks(id) ON DELETE CASCADE), `played_at` (INTEGER)

### 4.3 Library Scanner & Cover Art Pipeline
- Support concurrent-safe background scanning triggered on startup (optional/non-blocking) and manually via `POST /api/scan`.
- **Incremental Scanning:** Compare each file's `mtime` and `file_size` against SQLite. Skip unchanged files; insert new files; update modified files; prune DB entries whose files no longer exist on disk.
- **Fallback Metadata:** If a file lacks ID3/Vorbis tags, derive `title` from filename (stripped of extension and leading track numbers), `album` from parent directory name, and `artist` as `"Unknown Artist"`.
- **Cover Art Extraction & Caching:**
  - Extract embedded picture from audio tags. If absent, check the track's directory for `cover.jpg`, `cover.png`, `folder.jpg`, or `front.jpg` (case-insensitive).
  - Deduplicate artwork by SHA-256 hash and save to `<DATA_DIR>/cache/art/<hash>.<ext>`.
  - Serve artwork via `GET /api/art/{hash}` with `Cache-Control: public, max-age=31536000, immutable`.
- Expose scan status (`idle`, `scanning`, `scanned_count`, `total_count`, `last_scan_at`) via `GET /api/scan/status`.

### 4.4 Streaming & Security
- `GET /api/stream/{track_id}`:
  - Look up `file_path` by `track_id` in SQLite (never accept raw filesystem paths from query params).
  - Verify the canonical resolved path resides strictly within one of the configured `WAVEBOX_MUSIC_DIRS` (path traversal protection).
  - Set explicit `Content-Type` based on extension/format and use `http.ServeFile` / `http.ServeContent` so `Accept-Ranges: bytes` and `206 Partial Content` work out of the box.
- **API Endpoints:**
  - `GET /api/health`
  - `POST /api/auth/verify` (when `WAVEBOX_PIN` is enabled)
  - `GET /api/tracks` (supports `?q=`, `?artist=`, `?album=`, `?favorite=1`, `?folder=`, `?sort=`, `?limit=`, `?offset=`)
  - `GET /api/albums` & `GET /api/albums/{album}`
  - `GET /api/artists` & `GET /api/artists/{artist}`
  - `GET /api/folders` (browse directory tree relative to configured music dirs)
  - `POST /api/tracks/{id}/favorite` (toggle favorite)
  - `POST /api/tracks/{id}/played` (increment play count & log history; optionally accept `duration_sec` if backend couldn't determine it)
  - `GET /api/playlists`, `POST /api/playlists`, `PATCH /api/playlists/{id}`, `DELETE /api/playlists/{id}`
  - `POST /api/playlists/{id}/tracks`, `DELETE /api/playlists/{id}/tracks/{trackId}`, `PUT /api/playlists/{id}/reorder`
  - `POST /api/scan`, `GET /api/scan/status`

---

## 5. Frontend Architecture & Audio Engine

### 5.1 Decoupled Audio Engine
- Maintain a single `HTMLAudioElement` instance outside React component lifecycles so navigation never interrupts playback.
- **Playback Features:**
  - Play, Pause, Next, Previous (if currentTime > 3s, Previous restarts current track; otherwise goes to previous track).
  - Seek/scrub with smooth local slider state while dragging (commit seek on release so audio doesn't stutter).
  - Repeat modes: `off`, `all`, `one`.
  - Shuffle mode (non-destructive: preserve original queue order so un-shuffling restores it).
  - Playback speed control (0.75x, 1x, 1.25x, 1.5x, 2x — useful for podcasts/audiobooks).
  - Volume slider & mute toggle (desktop).
  - **Queue Management:** Play Now, Play Next, Add to Queue, Clear Queue, Remove from Queue, Reorder Queue.
  - **State Persistence:** Save current track ID, queue IDs, playback position (throttled every ~5s), shuffle, repeat, and volume to `localStorage` so reopening the PWA resumes cleanly.
  - **Sleep Timer:** Built-in timer (15m, 30m, 45m, 60m, End of Track) that pauses playback automatically.

### 5.2 Media Session API Integration
Bind `navigator.mediaSession` whenever the active track or playback state changes:
- Set `MediaMetadata`: `title`, `artist`, `album`, and `artwork` (pointing to `/api/art/{hash}` with fallback to the app icon).
- Register action handlers: `play`, `pause`, `previoustrack`, `nexttrack`, `seekbackward` (-10s), `seekforward` (+10s), `seekto`, and `stop`.
- Call `navigator.mediaSession.setPositionState({ duration, playbackRate, position })` on metadata load, seek, and state changes (guarding against `NaN` or `Infinity` duration).

### 5.3 PWA Configuration
- `manifest.json`:
  - `name`: `"WaveBox"`, `short_name`: `"WaveBox"`
  - `display`: `"standalone"`, `orientation`: `"any"`
  - `start_url`: `"/"`, `scope`: `"/"`
  - `theme_color` & `background_color` matching the dark surface palette (`#09090b`)
  - Generate clean SVG-derived PNG icons (`192x192`, `512x512`, `maskable`).
- **Service Worker (`sw.js`) Critical Rule:**
  - Cache only the static app shell (HTML, JS, CSS, icons).
  - **NEVER intercept or cache `/api/stream/*` or any request with a `Range` header.** Immediately `return;` for `/api/` routes so the browser handles streaming natively without breaking Android Chrome `206 Partial Content` responses.

---

## 6. UI/UX & Accessibility Design System

### 6.1 Visual Direction
- **Aesthetic:** Clean, modern, dark-mode-first (`zinc-950` / `neutral-950` base, subtle elevated cards, crisp typography, restrained accent color). Optionally tint the Full-Screen Now Playing backdrop softly using the current album artwork (blurred CSS background with dark scrim for guaranteed text legibility).
- **Accessibility:**
  - WCAG AA contrast ratios on all text and controls.
  - Minimum `44x44px` touch targets for all mobile interactive buttons.
  - Proper `aria-label`, `aria-pressed`, `role="slider"`, and focus-visible rings for keyboard navigation.
  - Respect `prefers-reduced-motion`.

### 6.2 Responsive Layouts
1. **Mobile Layout (`< 768px`):**
   - **Bottom Navigation Bar:** 4 primary tabs (`Library`, `Playlists`, `Search`, `Settings`) with safe-area padding (`env(safe-area-inset-bottom)`).
   - **Persistent Mini-Player:** Sits cleanly above the bottom nav bar when a track is loaded. Shows album art, scrolling/truncated title & artist, Play/Pause button, and a thin top progress bar. Tapping it opens the **Full-Screen Now Playing Sheet**.
   - **Full-Screen Now Playing Sheet:** Slide-up overlay with large album art, track info, favorite heart, large scrubbable progress bar with elapsed/remaining timestamps, primary transport controls (Shuffle, Prev, Play/Pause, Next, Repeat), and secondary row (Queue drawer trigger, Sleep Timer, Playback Speed, Add to Playlist).
   - **Track Context Menu:** `...` button on each track opens a clean mobile bottom sheet (Play Next, Add to Queue, Add to Playlist, Toggle Favorite, Track Info).

2. **Desktop Layout (`>= 768px`):**
   - **Left Sidebar (`240px` fixed):** App logo, primary navigation (Tracks, Albums, Artists, Folders, Favorites, Recently Played, Search), and quick-access Playlists list + "New Playlist" button.
   - **Main Content Area:** Sticky header with search/filter, view controls, and a responsive sortable track table (columns: `#`, Title/Artist with mini cover, Album, Format badge, Duration, Favorite, Actions) or responsive Album/Artist card grid.
   - **Persistent Bottom Player Bar (`80px`):** 3-column layout — Left (Artwork, Title, Artist, Favorite), Center (Transport controls + wide scrubbable progress bar), Right (Sleep Timer, Speed, Queue toggle sidebar, Volume slider).
   - **Right Slide-Over Queue Drawer:** View and reorder upcoming tracks without leaving the current library view.

### 6.3 Desktop Keyboard Shortcuts
(Disabled automatically when focus is inside `<input>`, `<textarea>`, or `<select>`):
- `Space`: Play / Pause
- `ArrowRight` / `L`: Seek forward 10s (`Shift+ArrowRight` or `N`: Next track)
- `ArrowLeft` / `J`: Seek backward 10s (`Shift+ArrowLeft` or `P`: Previous track)
- `ArrowUp` / `ArrowDown`: Volume +5% / -5%
- `M`: Mute / Unmute
- `/`: Focus global search input
- `Esc`: Close modals / drawers / Full-Screen Now Playing

---

## 7. Termux Operations & Documentation
Create `scripts/termux-start.sh`:
- Acquire `termux-wake-lock` (if command exists) before starting WaveBox.
- Trap `SIGINT` and `SIGTERM` to gracefully stop WaveBox and call `termux-wake-unlock`.
- Support launching with sensible defaults (`WAVEBOX_MUSIC_DIRS="$HOME/storage/music"`).

Create a clear `README.md` covering:
1. Termux prerequisites (`pkg install golang nodejs`, `termux-setup-storage`, disabling Android battery optimization for Termux).
2. One-command build (`make build`) and run instructions.
3. How to install WaveBox as a standalone PWA from Android Chrome (`http://localhost:8765` -> "Add to Home screen" / "Install app").
4. Optional LAN access with `WAVEBOX_HOST=0.0.0.0` and `WAVEBOX_PIN`.

---

## 8. Execution Plan & Verification
Build the project systematically and verify each layer before finishing:
1. Initialize Go module and database schema + migrations.
2. Implement incremental library scanner, cover art extraction, REST API, and Range-capable streaming endpoint. Write Go unit tests for path traversal prevention, Range request headers (`206 Partial Content`), and incremental scanner logic.
3. Scaffold Vite + React + TypeScript + Tailwind frontend, AudioEngine, Media Session API, PWA manifest + safe Service Worker, and full Mobile + Desktop responsive UI.
4. Build the frontend (`npm run build`), embed into Go via `embed.FS`, and verify `CGO_ENABLED=0 go build ./cmd/wavebox` succeeds cleanly.
5. Run all Go tests and TypeScript typechecks (`tsc --noEmit`), and confirm there are no broken imports, missing icons, or console errors.

