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
