#!/usr/bin/env bash
# Terminal A: the app and the heartbeat, together. Ctrl-C stops both.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-3002}"
INTERVAL="${HEARTBEAT_INTERVAL:-600}"
cd "$DIR"
node --no-warnings src/cli/ops.ts doctor || true
echo "── app on http://localhost:$PORT · heartbeat every ${INTERVAL}s ──"
trap 'kill 0' EXIT INT TERM
node --no-warnings src/cli/heartbeat.ts --interval "$INTERVAL" &
npx next dev -p "$PORT"
