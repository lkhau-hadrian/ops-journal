# Auto-binding: why `ops start` stopped being mandatory

## The problem it fixes

The heartbeat does nearly everything: it harvests the transcript, reads git and `gh`,
writes journal entries, refreshes `where_we_are`, ingests new GitHub issues as tickets.
It needs exactly one thing from a human — to know *which ticket* a terminal is working
on. That was `ops start`.

On 2026-09-29 the cost of that one requirement was measured:

- The heartbeat (PID 2011) had been up since Sep 22, ticking every 600s.
- The last `ticket.stop` was Sep 28 00:38, a batch of five.
- Nothing was started after it, so every tick since printed `heartbeat: nothing running`
  — roughly 300 in a row, across 51 hours of real work.

Forgetting `ops start` doesn't lose a timestamp. It loses everything, because the
writer has no subject.

The segments that *did* exist had the mirror problem. `ops stop` stamps "now", so a stop
typed days late bills the gap: 122h on 027, 103h on 052, 94h on 054, 92h on 056, 79h on
047. Those numbers include nights and a weekend.

## What changed

**Binding is inferred, not declared.** A `SessionStart` hook runs `ops bind`, which looks
at the directory and branch and opens a segment when it is confident.

**Segments end at the last thing that actually happened.** The heartbeat expires any
running segment idle longer than `OPS_IDLE_MINUTES` (default 45) and dates the end to the
newest of: last transcript write, last commit, segment start. `stop_reason` is `"idle"`.

`ops start` and `ops stop` still work and still win. They are the override now, not the
ritual.

## How inference decides

`guessTickets(cwd, branch)` returns every candidate, best first. `inferTicket` returns one
only when it is confident.

| # | Evidence | Confidence |
|---|---|---|
| 1 | A ticket already running in this exact cwd | `exact` |
| 2 | Branch matches a branch this ticket has worked on | `exact` |
| 3 | Trailing number in branch or directory matches a `gh#<n>` alias | `strong` |
| 4 | Same cwd as an earlier segment | `weak` |
| 5 | Project repo matches and exactly one open ticket belongs to it | `weak` |

Rule 3 is what makes this work in practice: the worktrees are already named after their
issue. `~/repos/nexus-820` on `feat/activity-capture-support-request-820` → ticket 027,
alias `gh#820`. Thirteen numbered worktrees follow the convention.

**Two refusals are deliberate:**

- A `weak` match never auto-binds. A segment on the wrong ticket is worse than no segment,
  because it attributes work that never happened and the journal then reasons from it.
- Two candidates at the same confidence never auto-bind. Ambiguity is not a binding.

So `~/repos/nexus` on `main` — three open tickets, no distinguishing evidence — stays
unbound, and that is the correct answer. Run `ops start <id>` there.

## Commands

```bash
ops whoami           # what would bind here, and why. Read-only.
ops bind             # infer and open a segment (what the hook calls)
ops sweep [--minutes N]   # expire idle segments now
ops start <id>       # explicit binding; always wins
ops stop             # explicit stop; always wins
```

`ops whoami` is the one to reach for when a session didn't pick up the ticket you expected.
It prints the candidates and the reason each one scored.

## Installing the hook

Registration is a separate, human-run step, because this file decides what runs at the
start of every Claude Code session:

```bash
bin/ops-hook-install.sh --dry     # show the diff
bin/ops-hook-install.sh           # apply (backs up settings.json first)
bin/ops-hook-install.sh --remove  # take it back out
```

It **appends** to `hooks.SessionStart`. Any hook already there keeps running.

The hook is silent when nothing binds — a terminal that isn't ticket work should feel like
a plain terminal. When something does bind, it prints the ticket's memory as
`additionalContext`: `where_we_are`, `waiting_on`, open flags, PRs with CI state, and the
last three journal entries.

## What is still manual, on purpose

`ticket-create` is real capture — a situation, who asked, what's due — and GitHub
ingestion already creates tickets on its own. `ticket-close` is a real decision with a
final story attached. Neither is a pointer, so neither is inferred.

## Tuning

- `OPS_IDLE_MINUTES` — silence before a segment is considered abandoned. Default 45.
- Inference reads only open tickets, so closing a ticket removes it from consideration.

## Clicking a ticket to find its terminal

Clicking a **live** sidebar row jumps the screen to the terminal that ticket runs in —
across Spaces, which is the whole point when the work is spread over five of them. The
whole row, not a target you have to aim at: one click opens the ticket page *and* puts the
screen where the work is.

Rows that are not running do nothing extra; they just navigate. A live row carries the red
dot and shows a red edge on hover.

How it works, and why it works this way:

- Ghostty's scripting dictionary exposes every window, tab and **terminal**, each with a
  stable UUID and a live `working directory`. So a segment's `cwd` is enough to find the
  exact split.
- `activate window` moves macOS to the window's Space. System Events cannot do this — it
  only sees windows on the *current* Space, so an AXRaise-based approach silently finds
  nothing when the target is elsewhere. This was the one thing that had to be tested before
  the feature was worth building.
- Matching is on `cwd`, not on window title. Titles are transient: Claude Code sets one per
  session, and Ghostty's shell integration overwrites it with the directory when the
  session goes idle. A cwd is stable for as long as the shell lives there.
- Exact cwd match first, then the deepest terminal whose cwd sits *under* the segment's —
  a shell that cd'd into a subdirectory of the worktree is still that worktree's terminal.

When no terminal is open in the ticket's directory any more, the row flashes grey twice and
nothing moves.

```bash
bin/ops-focus.sh --list     # every terminal: uuid, cwd, window
bin/ops-focus.sh "" <surface-id>   # focus that exact window
bin/ops-focus.sh <cwd>             # legacy: the terminal in that directory
```

### One ticket per window, and the window names itself

Every earlier rule *inferred* which window a ticket lived in, and each inference failed on
the same night:

- **Session id**: several windows share one Claude session id, so starting a ticket in one
  window stopped the ticket in another.
- **`TERM_SESSION_ID`**: a nested Claude session inherits its parent's, so two real windows
  looked like one and each `ops start` stopped the other.
- **Focused terminal**: whatever you last clicked. Ticket 060 recorded 059's window because
  059 was focused when 060 started.
- **Working directory**: every shell here sits at home while Claude runs its tools in a
  worktree, so Ghostty reports `/Users/lannon.khau` for every window and no directory ever
  matches.

So identity is no longer inferred. At `ops start` (and `ops bind`), `currentSurface()` in
`src/lib/surface.ts` walks up from the process to its controlling tty, writes a one-off
marker into the window title through that tty, asks Ghostty which surface now carries the
marker, and puts the title back. Exactly one surface answers: this window. Its UUID is
recorded as `surface_id` and is the segment's identity for everything:

- **Focus.** The click targets `surface_id` and nothing else. Directory matching remains
  only for segments recorded before surfaces existed.
- **One ticket per window.** Starting a ticket stops another only when their `surface_id`
  matches (`sameSurface`). Segments without a surface fall back to the session id.
- **Liveness.** The heartbeat (and `ops sweep`) closes any running segment whose surface
  Ghostty no longer lists, dated to its last real activity (`expireVanished`). A closed
  window drops its dot on the next beat instead of waiting out the idle timer.

`term_id` and `session_id` are still recorded for the transcript lookup and as the
fallback; neither decides identity any more.

### Known limits

- **Selecting a specific *tab* is not possible.** `selected tab` is read-only in Ghostty
  1.3.1 (`set selected tab` fails with -10006), so focus lands on the window and the
  terminal, and if the target is in a background tab of a multi-tab window you may still
  need one ⌘⇧[ or ]. Window and split are exact.
- **Segments recorded before `surface_id` existed** still focus by directory, which is a
  guess. Restart the ticket from its window once and it is exact from then on.
- Ghostty only. Terminal.app and iTerm expose different dictionaries.
