#!/usr/bin/env bash
# Register the SessionStart hook in ~/.claude/settings.json.
#
# Kept out of install.sh and out of any agent's hands on purpose: this file decides
# what runs at the start of every Claude Code session, so a human should be the one
# to change it. --dry prints the diff and writes nothing.
#
#   ops-hook-install.sh --dry     # show the change
#   ops-hook-install.sh           # apply it (backs up to settings.json.bak first)
#   ops-hook-install.sh --remove  # take it back out
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="apply"
case "${1:-}" in
  --dry|-n) MODE="dry" ;;
  --remove) MODE="remove" ;;
  "") ;;
  *) echo "usage: $0 [--dry|--remove]" >&2; exit 2 ;;
esac

HOOK="$DIR/bin/ops-session-hook.sh"
[ -x "$HOOK" ] || { echo "not executable: $HOOK" >&2; exit 1; }

MODE="$MODE" HOOK="$HOOK" python3 <<'PY'
import json
import os
import shutil

mode = os.environ["MODE"]
hook = os.environ["HOOK"]
path = os.path.expanduser("~/.claude/settings.json")

cfg = {}
if os.path.exists(path):
    with open(path) as f:
        cfg = json.load(f)

before = json.dumps(cfg, indent=2, sort_keys=True)
arr = cfg.setdefault("hooks", {}).setdefault("SessionStart", [])
present = any(hook in h.get("command", "") for blk in arr for h in blk.get("hooks", []))

if mode == "remove":
    if not present:
        print("not registered; nothing to remove")
        raise SystemExit(0)
    for blk in list(arr):
        blk["hooks"] = [h for h in blk.get("hooks", []) if hook not in h.get("command", "")]
        if not blk["hooks"]:
            arr.remove(blk)
elif present:
    print("already registered:", hook)
    raise SystemExit(0)
else:
    # Append. Other SessionStart hooks (Orca's, anything else) keep running.
    arr.append({"hooks": [{"type": "command", "command": hook}]})

after = json.dumps(cfg, indent=2, sort_keys=True)

if mode == "dry":
    import difflib
    diff = list(difflib.unified_diff(
        before.splitlines(), after.splitlines(),
        fromfile="settings.json (now)", tofile="settings.json (after)", lineterm="", n=2,
    ))
    print("\n".join(diff) if diff else "(no change)")
    print(f"\nother SessionStart hooks preserved: {len(arr) - (0 if mode == 'remove' else 1)}")
    raise SystemExit(0)

if os.path.exists(path):
    shutil.copy(path, path + ".bak")
    print("backed up →", path + ".bak")
with open(path, "w") as f:
    json.dump(cfg, f, indent=2)
print(("removed" if mode == "remove" else "registered") + ":", hook)
print("takes effect on the next Claude Code session in a bound directory")
PY
