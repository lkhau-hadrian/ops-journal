# Ops Journal

Terminal sessions, tickets, and the field journal that writes itself.

You get work from Jira, GitHub, Slack, or a hallway ask. You create a ticket
with its context, then `start` it from any Claude Code terminal. A timed
segment opens, linked to that exact Claude session. A heartbeat reads the
session transcript and git on a cadence and writes dated, lesson-bearing
journal entries in the field-journal voice. `stop` pauses, `close` finishes.
The app draws every segment on a live timeline, colored by project, with
duration, commits, and a deterministic token bill per segment.

No database. Everything lives as JSON under `~/.ops/` (override with `OPS_HOME`).
The inputs already exist on disk: Claude transcripts, git, gh, screenshots.

## Install (any machine with Node ≥ 22.6, git, gh, Claude Code)

```bash
git clone <this repo> && cd ops-journal
npm install
./install.sh          # links `ops` into ~/.local/bin and the four skills into ~/.claude/skills, runs `ops doctor`
npm run up            # Terminal A: app on :3002 + heartbeat every 10 min
```

## The two-terminal setup

| Terminal | What runs there | What you do |
|---|---|---|
| A | `npm run up` in this repo | leave it; watch http://localhost:3002 |
| B | any Claude Code session, in whatever repo you are working on | "create ticket …", "start ticket 049", work, "stop ticket", "close ticket 049" |

The heartbeat in A reads B's transcript and repo every 10 minutes and writes the journal. Nothing to do by hand.

## Moving to a new laptop

1. Push this repo to a private remote and clone it on the new machine.
2. `npm install && ./install.sh`. Fix anything `ops doctor` marks ✗ (`gh auth login`, `claude` on PATH, `~/.local/bin` on PATH).
3. `npm run up` in Terminal A.
4. Open Claude Code in this repo in Terminal B and say "read CLAUDE.md and start working on this project". It will run `ops doctor`, list tickets, and ask which one to start.
5. Register each repo you work in: `ops project create <name> --repo <absolute path>` (once per project).

`~/.ops/` is per machine and gitignored. To carry tickets and journal over too, run `scripts/pack.sh` after committing: it writes `ops-journal.bundle` (the repo) and `ops-store.tgz` (the store) to your Desktop. On the new machine: `git clone ops-journal.bundle ops-journal` and `tar xzf ops-store.tgz -C ~`. Transcript links inside carried-over segments point at the old machine, so their Conversation tab stays empty; everything else (journal, changelog, tokens, timeline) comes across intact.

## The four commands (from any Claude terminal, or plain shell)

| In Claude | Shell | What it does |
|---|---|---|
| create ticket … | `ops create "title" --situation "…" [--project X] [--alias PROJ-1] [--file shot.png]` | captures context; does not start the clock |
| start ticket 049 | `ops start 049` | opens a timed segment tied to this session, prints the ticket's memory |
| stop ticket | `ops stop [049]` | closes the segment (tokens, commits measured); Claude writes one closing entry |
| close ticket 049 | `ops close 049` | stops if running, marks closed, final entry with total cost |

Also: `ops list`, `ops show 049`, `ops move 049 <project>`, `ops artifact 049 --file|--link|--note`, `ops note 049 …`, `ops where 049 "…"`, `ops journal 049 --json '{…}'`, `ops project create <name>`.

## Heartbeat

```bash
npm run heartbeat            # every 600s, for every running ticket
npm run heartbeat -- --interval 300
npm run heartbeat:once       # one pass
npm run heartbeat -- --once --dry   # print the prompt, call nothing
```

Each beat refreshes the running segment's live token count, then if the
transcript or git moved, asks `claude -p` (your own plan, no API key) for one
entry plus a refreshed "where we are". Quiet windows write nothing.

## What the field journal brings, and where it lives

| Field-journal element | In the app |
|---|---|
| Journal entries (what happened · loop step · lesson · resolved · watch for · waiting on) | ticket page, written by heartbeat and stop/close |
| Changelog (raw ledger) | `changelog` on each ticket: commits with stats, PRs opened/merged/closed, CI green/red, start/stop/close, docs changes. Facts only, from git and gh, never the model. Rendered on ticket and project pages, ticks on the timeline |
| PRs and CI | `prs` on each ticket, matched by the branches its segments ran on, refreshed every beat and on stop |
| Loop step pill (ticket → branch → work → commit → PR → review → merge) | derived from git/gh state, never stored; shown on ticket, timeline lanes, program map |
| Open flags table | every "watch for" becomes a flag with an id; stays visible until an entry (or you) resolves it; the heartbeat sees open flags and returns `resolves: [...]` |
| Where we are · waiting on you | rolling paragraph and list on the ticket, rolled up per project |
| Hero tiles · program map · founding-document digest | `/project/<id>`: tiles, every ticket with its stage, cross-ticket changelog, README or PRD digest |
| All-tickets timeline | `/timeline`: one lane per open ticket grouped by project, running-now chips, parallel work visible |

| Working agreements | per project: `ops project agree <name> "<rule>"`, numbered A1…; the heartbeat checks each window against them and raises a "Broke agreement A<n>" flag; stop/close skills do the same |
| Glossary | per project: `ops project term <name> "<term>" "<definition>"`; the heartbeat proposes new terms it meets (marked "proposed"), you can remove or overwrite them |

`ops sync [id]` re-harvests git and gh on demand. `ops flags <id> [resolve F1 F2]` lists or resolves flags by hand.

## Token accounting

Claude Code writes every assistant turn with `model` and `usage` (input,
output, cache write, cache read). A segment's bill is the sum over its window,
de-duplicated by `requestId`. The UI shows raw counters and one comparable
"weighted" number: `in + 5·out + 1.25·cache-write + 0.1·cache-read`.

## Layout

```
src/lib/types.ts      data model
src/lib/store.ts      JSON store under ~/.ops
src/lib/harvest.ts    transcript + git harvesting
src/cli/ops.ts        the `ops` command
src/cli/heartbeat.ts  the outside reader
src/app, src/components   Next.js UI (timeline, sidebar, ticket panel, journal)
skills/               ticket-create, ticket-start, ticket-stop, ticket-close
```

## Roadmap

Jira and GitHub ingestion into the same ticket shape (aliases already exist),
priority and urgency on the create form, per-project rollups (tokens per
commit, wall time vs active turns, cache hit ratio), screenshot capture hook.
