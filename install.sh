#!/usr/bin/env bash
# Install the `ops` command and the four ticket skills for the current user.
# Safe to re-run. Works on a fresh machine with Node ≥ 22.6 and Claude Code.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$HOME/.local/bin" "$HOME/.claude/skills" "${OPS_HOME:-$HOME/.ops}"
ln -sfn "$DIR/bin/ops" "$HOME/.local/bin/ops"
for s in ticket-create ticket-start ticket-stop ticket-close; do
  ln -sfn "$DIR/skills/$s" "$HOME/.claude/skills/$s"
done
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22||(a===22&&b<6)){console.error("Node ≥ 22.6 required");process.exit(1)}'
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "note: add ~/.local/bin to PATH";; esac
"$DIR/bin/ops" doctor || true
echo "installed: ops → $DIR/bin/ops ; skills → ~/.claude/skills/ticket-{create,start,stop,close} ; store → ${OPS_HOME:-$HOME/.ops}"
echo
echo "one more step, run it yourself so you can see the diff first:"
echo "  $DIR/bin/ops-hook-install.sh        # registers the SessionStart hook"
echo "  $DIR/bin/ops-hook-install.sh --dry  # show what it would change"
