#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${1:-8765}"
echo "Starting Saumitra's Personal Chess Coach at http://localhost:${PORT}"
cd "$DIR/site"
exec python3 -m http.server "$PORT" --bind 127.0.0.1
