#!/bin/sh
# SessionStart hook — bind this terminal to a ticket without anyone typing anything.
#
# Asks `ops bind` what ticket belongs to this directory and, when it finds one, prints
# the ticket's memory as additionalContext. Silent when nothing matches: a terminal
# that isn't ticket work should feel like a plain terminal.
#
# Never fails a session. Any problem exits 0 with an empty object.
set -u
cat >/dev/null 2>&1 || :   # drain the hook payload; cwd comes from the process

HERE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
OPS="${OPS_BIN:-}"
if [ -z "$OPS" ] || [ ! -x "$OPS" ]; then OPS="$(command -v ops 2>/dev/null || true)"; fi
if [ -z "$OPS" ] || [ ! -x "$OPS" ]; then OPS="$HOME/.local/bin/ops"; fi
if [ ! -x "$OPS" ]; then printf '{}\n'; exit 0; fi

OUT="$("$OPS" bind 2>/dev/null)" || { printf '{}\n'; exit 0; }
printf '%s' "$OUT" | python3 "$HERE/ops-session-brief.py" 2>/dev/null || printf '{}\n'
