#!/usr/bin/env bash
# Start WaveBox inside Termux with a wake lock so Android doesn't suspend it.
#
# Usage: scripts/termux-start.sh [wavebox flags...]
#   WAVEBOX_MUSIC_DIRS  defaults to ~/storage/music
#   WAVEBOX_BIN         path to the binary (default: ./bin/wavebox, then $PATH)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

BIN="${WAVEBOX_BIN:-$ROOT_DIR/bin/wavebox}"
if [[ ! -x "$BIN" ]]; then
  if command -v wavebox >/dev/null 2>&1; then
    BIN="$(command -v wavebox)"
  else
    echo "wavebox binary not found. Build it first with: make build" >&2
    exit 1
  fi
fi

export WAVEBOX_MUSIC_DIRS="${WAVEBOX_MUSIC_DIRS:-$HOME/storage/music}"
export WAVEBOX_HOST="${WAVEBOX_HOST:-127.0.0.1}"
export WAVEBOX_PORT="${WAVEBOX_PORT:-8765}"

if [[ ! -d "$HOME/storage" ]]; then
  echo "note: ~/storage is missing — run 'termux-setup-storage' to grant access to shared music." >&2
fi

WAKE_LOCKED=0
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock && WAKE_LOCKED=1
  echo "wake lock acquired"
fi

PID=""
cleanup() {
  trap - INT TERM EXIT
  if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
    echo "stopping WaveBox…"
    kill -TERM "$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
  fi
  if [[ "$WAKE_LOCKED" == 1 ]] && command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock || true
    echo "wake lock released"
  fi
}
trap cleanup INT TERM EXIT

echo "starting WaveBox on http://$WAVEBOX_HOST:$WAVEBOX_PORT (music: $WAVEBOX_MUSIC_DIRS)"
"$BIN" "$@" &
PID=$!
# `wait` returns early when a trapped signal arrives; cleanup then stops the server.
wait "$PID"
