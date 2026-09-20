#!/usr/bin/env bash
# Pack everything that moves to another laptop. Run AFTER committing:
# a git bundle (all commits, all branches) and a tarball of the ~/.ops store.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$HOME/Desktop}"
cd "$DIR"
if [ -n "$(git status --porcelain)" ]; then echo "uncommitted changes — commit first, the bundle carries commits only"; exit 1; fi
git bundle create "$OUT/ops-journal.bundle" --all
tar czf "$OUT/ops-store.tgz" -C "$HOME" .ops
echo "→ $OUT/ops-journal.bundle   (git clone ops-journal.bundle ops-journal)"
echo "→ $OUT/ops-store.tgz        (tar xzf ops-store.tgz -C ~   restores ~/.ops: tickets, projects, journal)"
