#!/usr/bin/env bash
# Starts the Chess Coach with the LIVE Stockfish 19 analysis engine enabled.
# (Double-clicking "Open Chess Coach.command" opens the static app offline with
#  no engine; run this instead when you want live "Analyze position".)
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${1:-8765}"
echo "Starting Saumitra's Personal Chess Coach at http://localhost:${PORT}"
echo "Press Ctrl+C to stop."
exec python3 "$DIR/scripts/serve.py" "$PORT"
