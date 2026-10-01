#!/bin/sh
# ops-focus — jump to the terminal a ticket is running in.
#
# Ghostty's scripting dictionary exposes every window, tab and terminal with a stable
# UUID and a working directory, and `activate window` crosses Spaces (System Events
# cannot — it only sees the current Space). So: match a segment's cwd to a terminal,
# then activate its window and focus the terminal itself.
#
#   ops-focus.sh <cwd> [surface-id]   # focus a terminal: by Ghostty surface id, else by cwd
#   ops-focus.sh --list               # every Ghostty terminal, with window and cwd
#
# The surface id is Ghostty's own UUID for the terminal, captured at bind time by asking
# Ghostty which terminal was focused (see currentSurfaceId in harvest.ts). It is exact.
# The directory is the fallback, and it only guesses: Ghostty lists windows in z-order, so
# several shells in one directory means "whichever you touched last" wins.
#
# Exits 0 and says so when there is nothing to focus: a miss is not an error.
set -u

case "${1:-}" in
  --list|-l)
    exec osascript <<'AS'
tell application "Ghostty"
  set out to ""
  repeat with w in every window
    repeat with t in every tab of w
      repeat with s in every terminal of t
        set out to out & (id of s as text) & "\t" & (working directory of s) & "\t" & (name of w) & linefeed
      end repeat
    end repeat
  end repeat
  return out
end tell
AS
    ;;
  "") [ -n "${2:-}" ] || { echo "usage: $0 <cwd> [surface-id] | --list" >&2; exit 2; } ;;
esac

TARGET="$1"
TERMID="${2:-}"

# Surface id first (exact), then exact cwd, then a prefix match (a shell that cd'd into a
# subdirectory of the worktree is still that worktree's terminal).
osascript - "$TARGET" "$TERMID" <<'AS'
on run argv
  set target to item 1 of argv
  set wantId to item 2 of argv
  tell application "Ghostty"
    set hit to missing value
    set hitWin to missing value
    -- a recorded terminal id is exact: no guessing between shells in the same directory
    if wantId is not "" then
      repeat with w in every window
        repeat with t in every tab of w
          repeat with s in every terminal of t
            if (id of s as text) is wantId then
              set hit to s
              set hitWin to w
              exit repeat
            end if
          end repeat
          if hit is not missing value then exit repeat
        end repeat
        if hit is not missing value then exit repeat
      end repeat
    end if
    -- exact cwd match next
    if hit is missing value then repeat with w in every window
      repeat with t in every tab of w
        repeat with s in every terminal of t
          if target is not "" and (working directory of s) is target then
            set hit to s
            set hitWin to w
            exit repeat
          end if
        end repeat
        if hit is not missing value then exit repeat
      end repeat
      if hit is not missing value then exit repeat
    end repeat
    -- otherwise the deepest terminal whose cwd sits under the target
    if hit is missing value then
      repeat with w in every window
        repeat with t in every tab of w
          repeat with s in every terminal of t
            set d to working directory of s
            if target is not "" and d starts with (target & "/") then
              set hit to s
              set hitWin to w
              exit repeat
            end if
          end repeat
          if hit is not missing value then exit repeat
        end repeat
        if hit is not missing value then exit repeat
      end repeat
    end if
    if hit is missing value then return "no-terminal"
    -- Read the names before activating: `w in every window` is an index reference, and
    -- activation reorders windows by z-order, so reading afterwards names a stranger.
    set winName to name of hitWin
    set hitCwd to working directory of hit
    -- activate window moves macOS to the window's Space; focus lands on the split.
    activate window hitWin
    focus hit
    return "focused" & "\t" & winName & "\t" & hitCwd
  end tell
end run
AS
