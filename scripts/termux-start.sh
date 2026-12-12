#!/data/data/com.termux/files/usr/bin/bash
# WaveBox launcher for Termux: keeps CPU awake while running, cleans up on exit.
set -u

cd "$(dirname "$0")/.." || exit 1

export WAVEBOX_HOST="${WAVEBOX_HOST:-127.0.0.1}"
export WAVEBOX_PORT="${WAVEBOX_PORT:-8765}"
export WAVEBOX_MUSIC_DIRS="${WAVEBOX_MUSIC_DIRS:-$HOME/storage/music}"
export WAVEBOX_DATA_DIR="${WAVEBOX_DATA_DIR:-$HOME/.wavebox}"
# WAVEBOX_PIN stays unset unless you export it yourself.

BIN="${WAVEBOX_BIN:-./wavebox}"
if [ ! -x "$BIN" ]; then
  echo "WaveBox binary not found at $BIN — run 'make build' first." >&2
  exit 1
fi

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock
  echo "Wake lock acquired."
fi

cleanup() {
  if command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock
    echo "Wake lock released."
  fi
}
trap cleanup INT TERM EXIT

echo "WaveBox → http://$WAVEBOX_HOST:$WAVEBOX_PORT  (Ctrl+C to stop)"
"$BIN" &
PID=$!
wait "$PID" 2>/dev/null
exit $?
