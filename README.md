# Mission Control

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

## Mission Control V2 on :3010: a build, updated when you say

The V2 app runs as a login service (`scripts/service/app-v2.sh`, launchd `com.opsjournal.mc-v2-app`) from the main checkout, as a **production build** (gh#189). A `git pull` on main changes nothing on the open page.

- **Update**: when main is ahead of what's serving, the header shows *New version ready · Update*. Pressing it, or `ops app update` in a terminal, builds the new version into `v2/.releases/<id>` beside the running one. Only once that build succeeds and the new version answers does the port move to it. A broken build leaves the running version serving and says why (log in `~/.ops/app/builds/`). The page reloads once, keeping the map's pan and zoom, the open seat, chat, side tab, doc and a half-typed message.
- `ops app status` shows which version serves and how far main is ahead. `ops app build` builds without swapping.
- **Never `launchctl kickstart` the app to pick up a merge.** The heartbeat still runs straight from main; restart it (`com.opsjournal.mc-v2-heartbeat`) for CLI and heartbeat changes.
- **Previews** for builders: `cd v2 && npm run dev` (port 3075) or `npx next dev -p <spare port>`. Never 3010.

## Moving to a new laptop

1. Push this repo to a private remote and clone it on the new machine.
2. `npm install && ./install.sh`. Fix anything `ops doctor` marks ✗ (`gh auth login`, `claude` on PATH, `~/.local/bin` on PATH).
3. `npm run up` in Terminal A.
4. Open Claude Code in this repo in Terminal B and say "read CLAUDE.md and start working on this project". It will run `ops doctor`, list tickets, and ask which one to start.
5. Register each repo you work in: `ops project create <name> --repo <absolute path>` (once per project).

`~/.ops/` is per machine and gitignored. To carry tickets and journal over too, run `scripts/pack.sh` after committing: it writes `ops-journal.bundle` (the repo) and `ops-store.tgz` (the store) to your Desktop. On the new machine: `git clone ops-journal.bundle ops-journal` and `tar xzf ops-store.tgz -C ~`. Transcript links inside carried-over segments point at the old machine, so their Conversation tab stays empty; everything else (journal, changelog, tokens, timeline) comes across intact. Project records carry the old machine's repo path too; re-run `ops project create <name> --repo <new absolute path>` for each one to repoint it.

## Reading the app

The app is a digest, not a dashboard. Each page answers one question.

| Page | Question it answers | What is on it |
|---|---|---|
| Today (`/`) | What happened today and what do I do next? | Running tickets with a live stop button, today's journal entries across every ticket in time order, your moves, the open ticket list |
| Ticket (`/ticket/<id>`) | What did we do on this, and what changed in the code? | One stream: your prompts, Claude's replies one line each, the work between them folded to "Claude ran N commands · touched N files · cost", journal entries with their code ledger. Chips filter to Journal, Code, or You & Claude. Click any line for the full text, tools, diff, or tokens in a drawer. The margin holds your move, the story (STAR, plain language, copyable), where we are, four numbers, and folded tables |
| Project (`/project/<id>`) | How is this repo going? | Tickets with source links, the project journal, working agreements and glossary; changelog and README folded |
| Timeline (`/timeline`) | Who worked on what, when, in parallel? | One lane per open ticket, grouped by project |

Every ticket pulled from GitHub or Jira carries a link back to the issue or task in its header, its sidebar row, and the project table.

## The four commands (from any Claude terminal, or plain shell)

| In Claude | Shell | What it does |
|---|---|---|
| create ticket … | `ops create "title" --situation "…" [--project X] [--alias PROJ-1] [--file shot.png]` | captures context; does not start the clock |
| start ticket 049 | `ops start 049` | opens a timed segment tied to this session, prints the ticket's memory |
| stop ticket | `ops stop [049]` | closes the segment (tokens, commits measured); Claude writes one closing entry |
| close ticket 049 | `ops close 049` | stops if running, marks closed, final entry with total cost |

**start and stop are usually automatic.** A `SessionStart` hook infers the ticket from the
directory and branch (`~/repos/nexus-820` on `feat/…-820` → the ticket aliased `gh#820`),
and the heartbeat retires a segment that has gone quiet, dating the end to the last real
activity rather than to whenever someone remembered. The explicit commands are the
override. See [docs/auto-binding.md](docs/auto-binding.md).

| Shell | What it does |
|---|---|
| `ops whoami` | what would bind in this directory, and why — read-only |
| `ops bind` | infer the ticket and open a segment (what the hook calls) |
| `ops sweep [--minutes N]` | expire idle segments now |

`ops pull [project]` turns the issues assigned to you into tickets, idempotently, and the heartbeat runs it every beat:

- **GitHub**: projects with `--repo` run `gh issue list --assignee @me` there; alias `gh#N`, so `ops start gh#734` works.
- **Jira** (Data Center): projects with `--jira KEY` search `assignee = currentUser() AND statusCategory != Done`, scoped to the board's saved filter when `--board N` is given (or your own `--jql`); alias is the issue key, so `ops start ENTAPPS-19` works.

```bash
ops project create entapps --jira ENTAPPS --board 160     # a project can have --repo, --jira, or both
echo https://jira.example.co > ~/.ops/jira.url             # or export JIRA_URL / JIRA_TOKEN
echo <personal-access-token>  > ~/.ops/jira.token          # Jira → your avatar → Personal Access Tokens
ops jira whoami                                            # proves the token before the first pull
ops pull entapps
```

A ticket you created by hand with `--alias ENTAPPS-19` is the same ticket: the pull attaches the browse URL instead of creating a twin, and leaves your title alone (only tickets the pull itself created follow the source title).

Also: `ops list`, `ops show 049`, `ops move 049 <project>`, `ops artifact 049 --file|--link|--note`, `ops note 049 …`, `ops where 049 "…"`, `ops star 049 --json '{"situation":..,"task":..,"action":..,"result":..,"status":"draft|final"}'` (or `ops star 049` to read, `--clear` to remove), `ops journal 049 --json '{…}'`, `ops project create <name>`.

## Heartbeat

```bash
npm run heartbeat            # every 600s, for every running ticket
npm run heartbeat -- --interval 300
npm run heartbeat:once       # one pass
npm run heartbeat -- --once --dry   # print the prompt, call nothing
```

Each beat first ingests new assigned issues, then closes any segment whose Ghostty window
is gone (the window named itself at start, so a missing window is a certain stop), then
expires any segment that has gone quiet for `OPS_IDLE_MINUTES` (default 300, five hours), then refreshes the running segment's live token count
and — if the transcript or git moved — asks `claude -p` (your own plan, no API key) for one
entry plus a refreshed "where we are". Quiet windows write nothing.

Expiry dates a segment's end to the newest of last transcript write, last commit, and
segment start, so a forgotten `ops stop` no longer bills a night or a weekend to the
ticket.

The diff the heartbeat reports counts the working tree, tracked and untracked, not just commits: under the review-first agreement most of a segment's work is uncommitted while it runs. A prompt re-sent within 30 seconds (Claude Code does this itself after a screenshot paste) collapses into one bubble marked ↻ re-sent, with the earlier wording kept in the detail panel.

## What the field journal brings, and where it lives

| Field-journal element | In the app |
|---|---|
| Journal entries (what happened · loop step · lesson · resolved · watch for · waiting on · code changes) | in the ticket stream and on Today, written by heartbeat and stop/close |
| Changelog (raw ledger) | `changelog` on each ticket: commits with stats, PRs opened/merged/closed, CI green/red, start/stop/close, docs changes. Facts only, from git and gh, never the model. Rendered on ticket and project pages, ticks on the timeline |
| PRs and CI | `prs` on each ticket, matched by the branches its segments ran on, refreshed every beat and on stop |
| Loop step pill (ticket → branch → work → commit → PR → review → merge) | derived from git/gh state, never stored; shown on ticket, timeline lanes, program map |
| Open flags table | every "watch for" becomes a flag with an id; stays visible until an entry (or you) resolves it; the heartbeat sees open flags and returns `resolves: [...]` |
| Where we are · waiting on you | rolling paragraph and list on the ticket, rolled up per project |
| The story (STAR) | `star` on each ticket: Situation, Task, Action, Result in plain language for a human reader. Drafted by the start skill from the situation, finalised by the close skill from what actually happened; the heartbeat never rewrites it. Top of the ticket margin with a copy button, and the final Result replaces "where we are" on the Today card |
| Hero tiles · program map · founding-document digest | `/project/<id>`: tiles, every ticket with its stage, cross-ticket changelog, README or PRD digest |
| All-tickets timeline | `/timeline`: one lane per open ticket grouped by project, running-now chips, parallel work visible |
| Code changes (what the terminal did to the repo) | right bar of every ticket: each file the session touched, +/- since segment start, one plain sentence on what changed and why; click for the diff. Files come from the transcript's tool calls, counts and diffs from git (working tree included), the sentence from the heartbeat as `code_notes` on the entry. Also per turn in the Conversation tab (✎ chip) |

| Working agreements | per project: `ops project agree <name> "<rule>"`, numbered A1…; the heartbeat checks each window against them and raises a "Broke agreement A<n>" flag; stop/close skills do the same |
| Glossary | per project: `ops project term <name> "<term>" "<definition>"`; the heartbeat proposes new terms it meets (marked "proposed"), you can remove or overwrite them |

Screenshots you paste into Claude Code are saved too: the transcript carries the image bytes, so each one is copied once into `~/.ops/artifacts/<ticket>/` as a screenshot artifact, shown as a thumbnail in its bubble, full size on click, and in the Context tab. The macOS temp file it came from is gone within minutes; the artifact is not.

Every bubble in the Conversation tab shows a one-line preview in a plain, friendly voice; click it for the full text. Previews are written by `claude -p` for turns longer than 120 characters, cached under `~/.ops/summaries/<session>.json`, and filled in by the heartbeat, on stop, or on demand with `ops summarize <id>`.

`ops sync [id]` re-harvests git and gh on demand. `ops flags <id> [resolve F1 F2]` lists or resolves flags by hand.

**Marks are automatic.** The desk renders `**double-asterisk**` phrases in a story field or where-we-are as the violet layer you land on first. The skills and the heartbeat are asked to mark as they write, but the store does not depend on it: `ops star` and `ops where` mark any flat field on write (one `claude -p` call, words unchanged or the marks are rejected), the heartbeat backfills the running ticket every beat, and `ops marks <id>` or `ops marks --all` backfills what is already stored. `--plain` on `star` or `where` skips it.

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

## How changes land

The repo is built the way Nexus is built, so the history explains itself when you come back to it.

1. **Issue first.** Every change starts as a GitHub issue on `lkhau-hadrian/ops-journal`. Put the Situation / Task in the body; the STAR story from the ops ticket is the right text. Retroactive issues #1 (MVP) and #2 (STAR) set the pattern.
2. **Ticket carries the issue.** `ops create ... --alias gh#N` (or `ops pull`) links the ops ticket to the issue, the same way Nexus tickets carry `gh#704`.
3. **Branch and PR per issue.** Work on a branch, open a PR whose body says `Closes #N`. Nothing lands on `main` except by merging a PR. This replaces the old "commit when Lannon says so" rule: now you say *merge*.
4. **History reads as a story.** `git log` shows one merge per issue; the PR shows the diff and the reasoning; the issue shows why it was worth doing.

Branch protection needs GitHub Pro or a public repo, so this is enforced by project agreement A4 and by habit.

## Roadmap

Jira ingestion of issues *not* assigned to you (a watch list); priority and urgency on the create form, per-project rollups (tokens per
commit, wall time vs active turns, cache hit ratio), screenshot capture hook.
