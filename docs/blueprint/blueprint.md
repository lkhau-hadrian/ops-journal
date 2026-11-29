# Mission Control blueprint

The whole app's system design, read from the code on `main` at `2293f41` (2026-11-29). Version 4. Written for gh#258 (257-1): the Director hands each epic's PM its part of this, and it is how the app is learned as it grows.

- **blueprint.md** (this): the reading version.
- **blueprint.json**: the data. `design` is #174's design-picture shape (`parts`, `links`, `machines`) and passes `checkPlan`'s shape rules, so `plan-view.tsx`'s `DesignPicture` draws it like any plan. Beside it: every part's files, tests, rules and owned `~/.ops` files; each link's reason and the files that carry it; the epics; the hot files; `history`.
- **blueprint.html**: the picture, clickable. Open it in a browser.

**17 parts · 283 source files (43,466 lines) · 146 tests and fixtures · 68 links · 49 `ops` commands · 6 open epics · 8 of 50 sub-issues open.**

## In one paragraph

Mission Control is a local app with no database. Every fact sits in a JSON file under `~/.ops`. Two runners change those files: the **heartbeat** (`src/cli/heartbeat.ts`), which reads transcripts, git and gh every 10 minutes, and the **`ops` CLI** (`src/cli/ops.ts`), which every seat, skill and app button goes through. The app never writes a crew, loop or plan file itself: its buttons run this checkout's `ops`. Facts come from transcripts, git and gh; the model writes narrative only. The rest is the work the runners drive (build loop, plans, reporting chain, docs, terminals) and the screens that draw it.

## The picture

```mermaid
flowchart LR
  subgraph Runsit["Runs it"]
    heartbeat["Heartbeat and field journal"]
    cli["The ops CLI"]
    app["App server and shell"]
  end
  subgraph Screens["Screens"]
    flowmap["Flow map"]
    ticket["Ticket page and stage map"]
    workshop["Workshops"]
    tracker["Jira tracker"]
  end
  subgraph Thework["The work"]
    plans["Plans"]
    loop["Build loop and crew"]
    prs["PRs and scoreboard"]
    terminal["Terminal, sessions and windows"]
    chain["Reporting chain and reports"]
    docs["Docs and ink"]
    inbox["Inbox, pings and questions"]
    blueprint["Blueprint"]
  end
  subgraph Keepsit["Keeps it"]
    store[("Store and data model")]
    desk["V1 desk helpers"]
  end
  subgraph Outside["Outside"]
    v1["V1 desk (src/app, src/components)"]
    github["GitHub (gh)"]
    jira["Jira Data Center"]
    claude["Claude (transcripts, claude -p)"]
    desktop["WezTerm and tmux"]
  end
  heartbeat -->|reads| claude
  heartbeat -->|reads| github
  heartbeat -->|writes| store
  heartbeat -->|beats| terminal
  heartbeat -->|beats| loop
  heartbeat -->|beats| chain
  heartbeat -->|beats| docs
  heartbeat -->|rings| inbox
  cli -->|writes| store
  cli -->|runs| loop
  cli -->|runs| plans
  cli -->|writes| chain
  cli -->|writes| docs
  cli -->|writes| inbox
  cli -->|opens| terminal
  cli -->|builds| app
  loop -->|writes| store
  loop -->|reads| github
  loop -->|calls| cli
  loop -->|asks| inbox
  loop -->|beats| plans
  plans -->|runs| loop
  plans -->|writes| store
  plans -->|asks| inbox
  plans -->|reads| prs
  prs -->|reads| github
  prs -->|reads| loop
  chain -->|writes| store
  chain -->|reads| docs
  chain -->|reads| tracker
  chain -->|reads| terminal
  chain -->|asks| inbox
  docs -->|writes| store
  docs -->|asks| inbox
  inbox -->|writes| store
  inbox -->|rings| terminal
  inbox -->|calls| cli
  inbox -->|reads| loop
  terminal -->|drives| desktop
  terminal -->|writes| store
  flowmap -->|draws| loop
  flowmap -->|draws| plans
  flowmap -->|draws| chain
  flowmap -->|reads| tracker
  flowmap -->|reads| github
  flowmap -->|opens| terminal
  flowmap -->|opens| docs
  flowmap -->|draws| inbox
  flowmap -->|calls| cli
  ticket -->|reads| tracker
  ticket -->|draws| loop
  ticket -->|draws| plans
  tracker -->|reads, writes| jira
  tracker -->|mounts| v1
  app -->|writes| store
  v1 -->|reads| desk
  desk -->|reads| store
  workshop -->|draws| plans
  workshop -->|reads| loop
  workshop -->|reads| prs
  workshop -->|opens| terminal
  workshop -->|shows| docs
  ticket -->|opens| workshop
  flowmap -->|opens| workshop
  cli -->|runs| blueprint
  blueprint -->|reads| github
  blueprint -->|reads| plans
  workshop -->|reads| github
```

## The parts

The issue named eleven parts. Four more came out of the code: the reporting chain, PRs and scoreboard, the ticket page, and the V1 desk helpers.

| Part | Kind | Files | Lines | Tests | What it is | Owns in `~/.ops` |
|---|---|---:|---:|---:|---|---|
| [Store and data model](#store) | store | 10 | 848 | 7 | Every fact Mission Control keeps is a plain JSON file under ~/.ops. | `tickets/` `projects.json` `events.jsonl` `artifacts/` `summaries/` `branches.json` `playbook.json` |
| [The ops CLI](#cli) | command | 1 | 3,483 | 1 | `ops`, the one command every skill, seat and app button goes through: tickets (create, start, stop, close), sessions (launch, resume, bind), the crew and loop (`ops agent`), plans (`ops plan`), the chain (`ops report`, `ops lead`, `ops tell`), docs (`ops doc`), pings, rules, digests and `ops app`. | `briefs/` `reports/ (delivery reports, via report.ts)` |
| [Heartbeat and field journal](#heartbeat) | module | 11 | 1,566 | 4 | The outside reader. | `tickets/<id>.json journal and changelog (through the store)` `summaries/` |
| [V1 desk helpers](#desk) | module | 11 | 778 | 0 | Server and client helpers that the V1 desk on :3002 (src/app, src/components) uses: Today, the standup, the notes pages, the reMarkable Library and the Stream Deck bus. | `days/` `standups/` |
| [Build loop and crew](#loop) | module | 16 | 3,020 | 14 | How a ticket gets built. | `crew/<KEY>.json` `review-labels.json` |
| [Plans](#plans) | module | 35 | 5,117 | 29 | A big ticket or issue starts with a Planner, not a Builder. | `plans/<KEY>.json (and <KEY>.r<N>.json history)` `drafts/` |
| [PRs and scoreboard](#prs) | module | 8 | 794 | 3 | Every pull request the work opened, across every repo a project works in, from gh only, tied to its ticket by the key in its title or branch. | – |
| [Docs and ink](#docs) | module | 38 | 6,017 | 24 | One running HTML doc per department or project that agents add sections to, instead of a new file per request. | `docs/<dept>/<doc>/ (doc.json, sections, ink.json)` `backups/` |
| [Reporting chain and reports](#chain) | seats | 17 | 2,409 | 10 | Who reports to whom: task leads to their project's PM (or their director), PMs and directors up to the VP, and Lannon can ask any of them. | `reports-chain/` `requests/` `reports/` `reports-on/` `digests/` |
| [Inbox, pings and questions](#inbox) | module | 11 | 1,028 | 3 | Everything that has to reach someone. | `inbox/` `pings.json` `decisions/<KEY>.jsonl` |
| [Terminal, sessions and windows](#terminal) | module | 30 | 3,537 | 25 | Where seats actually run. | `unsent.json` `undelivered.json` `revive.json` `resuming.json` |
| [Flow map](#flowmap) | screen | 30 | 4,414 | 7 | The whole org on one plane: Lannon, the VP, a director per department, each project (Jira epic), each ticket's task lead, and the seats under them, wired as they report, with every message a pulse on its wire. | `sketch.json` `sketch-archive/` |
| [Jira tracker](#tracker) | module | 17 | 2,074 | 5 | The departments' Gantt and board: a 1:1 TypeScript port of LITT's /pm (Hadrian-MTV/litt @ 19d4b1c) that talks to Jira Data Center directly with ~/.ops/jira.token. | `pm-reads.json` `pm-sessions.json` `jira.token / jira.url (read)` |
| [Ticket page and stage map](#ticket) | screen | 13 | 2,251 | 3 | /t/<dept>/<KEY>: one ticket's life cycle. | `manager/<KEY>.json` |
| [App server and shell](#app) | server | 13 | 3,224 | 6 | How V2 is served and framed. | `app/ (release state, update state)` |
| [Workshops](#workshop) | screen | 17 | 1,670 | 3 | One page per planned ticket and per epic (#193, #195): the plan's step graph and design, the agent graph (who is on each step, live, a click to its terminal), the timeline against the due date, the kick-off, Approve and Change, and the ticket's living write-up. | – |
| [Blueprint](#blueprint) | module | 5 | 1,236 | 2 | This blueprint as code (#261): it reads the code at a commit (files, lines, imports) and gh (epics and their sub-issues), checks the blueprint still matches, and folds a change in as the next version with a history line. | `docs/blueprint/ (in the repo, not ~/.ops)` |

### <a id="store"></a>Store and data model

Every fact Mission Control keeps is a plain JSON file under ~/.ops. This part is the model (tickets, segments, journal, projects), the safe way to write a file (whole or not at all, under a lock), and the small shared lists every other part reads: departments, hidden branches, the playbook.

**Rules it keeps**

- A write is atomic (atomic.ts) and read-change-save runs under a lock (lock.ts).
- No database: the inputs (transcripts, git, gh) already live on disk; ~/.ops is the index over them.
- Client components import only types.ts, format.ts, loop.ts and source.ts from here, never store.ts.

**Acted on by:** Heartbeat and field journal (writes), The ops CLI (writes), Build loop and crew (writes), Plans (writes), Reporting chain and reports (writes), Docs and ink (writes), Inbox, pings and questions (writes), Terminal, sessions and windows (writes), App server and shell (writes), V1 desk helpers (reads).

**Open work on it:** none.

<details><summary>10 files, 7 tests</summary>

- `src/lib/atomic.ts` (42)
- `src/lib/branches.ts` (31)
- `src/lib/departments.ts` (145)
- `src/lib/format.ts` (32)
- `src/lib/lock.ts` (70)
- `src/lib/loop.ts` (16)
- `src/lib/playbook.ts` (70)
- `src/lib/source.ts` (19)
- `src/lib/store.ts` (219)
- `src/lib/types.ts` (204)

Tests and fixtures:

- `src/lib/__tests__/atomic.test.ts`
- `src/lib/__tests__/branches.test.ts`
- `src/lib/__tests__/departments.test.ts`
- `src/lib/__tests__/lock-writer.ts`
- `src/lib/__tests__/lock.test.ts`
- `src/lib/__tests__/playbook.test.ts`
- `src/lib/__tests__/store-tickets.test.ts`

</details>

### <a id="cli"></a>The ops CLI

`ops`, the one command every skill, seat and app button goes through: tickets (create, start, stop, close), sessions (launch, resume, bind), the crew and loop (`ops agent`), plans (`ops plan`), the chain (`ops report`, `ops lead`, `ops tell`), docs (`ops doc`), pings, rules, digests and `ops app`. Every top-level command is in this one file.

**Rules it keeps**

- The app never writes the crew, loop or plan files itself: its buttons run this checkout's `ops` (api/answer, crew, loop, plan, launch, resume, lead, requests, docs pdf, app).
- Rules live in src/lib (loop-cli, plan-cli) with side effects handed in; ops.ts wires the real ones.

**It acts on**

- **writes** Store and data model: Tickets, segments, projects, artifacts, events. (`src/cli/ops.ts`, `lib/store.ts`)
- **runs** Build loop and crew: `ops agent hand|done|review|merge|tell|wake`: loop-cli's rules with ops.ts's side effects. (`lib/loop-cli.ts`)
- **runs** Plans: `ops plan start|propose|change|approve|next|wake`. (`lib/plan-cli.ts`)
- **writes** Reporting chain and reports: `ops report`, `ops lead`, `ops tell`, delivery reports, `ops digest`. (`lib/chain.ts`, `lib/report.ts`, `lib/digest.ts`)
- **writes** Docs and ink: `ops doc add|pdf`: a section into a running doc, or the doc as a PDF. (`lib/docs.ts`, `lib/doc-pdf.ts`)
- **writes** Inbox, pings and questions: `ops ping`, inbox files for seats, questions with options, the decision log. (`lib/pings.ts`, `lib/inbox.ts`, `lib/ask.ts`, `lib/decisions.ts`)
- **opens** Terminal, sessions and windows: `ops launch` and `ops resume` start a seat's tmux session and its window, typed into and checked. (`lib/tmux.ts`, `lib/surface.ts`)
- **builds** App server and shell: `ops app update` builds the next release beside the live one and asks app-serve to swap. (`lib/app-release.ts`)
- **runs** Blueprint: `ops blueprint check|show|render|fold`. (`lib/blueprint-cli.ts`)

**Acted on by:** Build loop and crew (calls), Inbox, pings and questions (calls), Flow map (calls).

**Open work on it:** none.

<details><summary>1 file, 1 test</summary>

- `src/cli/ops.ts` (3483)

Tests and fixtures:

- `src/cli/__tests__/ops-launch-env.test.ts`

</details>

### <a id="heartbeat"></a>Heartbeat and field journal

The outside reader. Every 10 minutes heartbeat.ts pulls new GitHub and Jira issues into tickets, retires quiet segments, reads each running ticket's transcript and repo, and asks `claude -p` for one journal entry and a fresh where-we-are. Then it runs every other part's beat in order: windows, crew and loop, reporting chain, docs facts, revive, inbox doorbells.

**Rules it keeps**

- Facts come from transcripts, git and gh (harvest.ts, repo.ts, changes.ts); the model writes narrative only (journal, where-we-are, previews, marks).
- Only the heartbeat restarts after a merge (com.opsjournal.mc-v2-heartbeat); the app never does.

**It acts on**

- **reads** Claude (transcripts, claude -p): Transcripts for tokens, turns and touched files; claude -p for the journal entry and where-we-are. (`lib/harvest.ts`, `lib/claude.ts`)
- **reads** GitHub (gh): Assigned issues become tickets; commits, PRs and CI become the changelog. (`lib/ingest.ts`, `lib/repo.ts`)
- **writes** Store and data model: Journal entries, where-we-are, changelog, segments closed when work went quiet. (`src/cli/heartbeat.ts`, `lib/segment.ts`)
- **beats** Terminal, sessions and windows: Names every window by its seat, catches unsent and undelivered text, revives seats that lost the model. (`src/cli/heartbeat.ts`)
- **beats** Build loop and crew: beatAllCrews: each crew's progress line, loop merges from GitHub, quiet seats, and each plan's beat. (`lib/crew-beat.ts`)
- **beats** Reporting chain and reports: Asks each due report, steps Lannon's requests down and back up the chain. (`lib/chain-beat.ts`, `lib/requests.ts`)
- **beats** Docs and ink: Keeps each doc's Jira facts current, snapshots the docs folder once a day. (`lib/docs.ts`)
- **rings** Inbox, pings and questions: Last in the beat: every seat with unread inbox files hears its doorbell. (`lib/inbox.ts`)

**Open work on it:** none.

<details><summary>11 files, 4 tests</summary>

- `src/cli/heartbeat.ts` (322)
- `src/lib/attachments.ts` (51)
- `src/lib/bind.ts` (166)
- `src/lib/changes.ts` (95)
- `src/lib/claude.ts` (40)
- `src/lib/harvest.ts` (416)
- `src/lib/ingest.ts` (132)
- `src/lib/marks.ts` (68)
- `src/lib/repo.ts` (90)
- `src/lib/segment.ts` (125)
- `src/lib/summarize.ts` (61)

Tests and fixtures:

- `src/lib/__tests__/bind.test.ts`
- `src/lib/__tests__/multi-session.test.ts`
- `src/lib/__tests__/open-window-idle.test.ts`
- `src/lib/__tests__/tail-turns.test.ts`

</details>

### <a id="desk"></a>V1 desk helpers

Server and client helpers that the V1 desk on :3002 (src/app, src/components) uses: Today, the standup, the notes pages, the reMarkable Library and the Stream Deck bus. V2 reaches one of them: Save as PDF (doc-pdf.ts) reads library.ts for the reMarkable folder.

**Rules it keeps**

- Kept apart so a V2 change rarely has to read them, and a V1 retirement knows what goes with it (library.ts stays while Save as PDF needs it).

**It acts on**

- **reads** Store and data model: Tickets and journal for the day and the standup; days/ and standups/ written back. (`lib/day.ts`, `lib/standup.ts`)

**Acted on by:** V1 desk (src/app, src/components) (reads).

**Open work on it:** none.

<details><summary>11 files, 0 tests</summary>

- `src/lib/day-types.ts` (32)
- `src/lib/day.ts` (172)
- `src/lib/library-types.ts` (4)
- `src/lib/library.ts` (57)
- `src/lib/note-doc.ts` (85)
- `src/lib/note-titles.ts` (68)
- `src/lib/notes-index.ts` (47)
- `src/lib/pad.ts` (33)
- `src/lib/standup-types.ts` (31)
- `src/lib/standup.ts` (224)
- `src/lib/upload.ts` (25)

</details>

### <a id="loop"></a>Build loop and crew

How a ticket gets built. A Builder and a Reviewer seat stay for the life of the ticket; its sub-tasks move through one cycle (queued, building, in review, changes, PR open, merged) on one branch and worktree. The crew file keeps the seats, the audit log and the loop. Its beat marks merges from GitHub, nudges quiet seats (90 min, then stuck), and sends stuck work to the task lead before Lannon.

**Rules it keeps**

- One writer per fact: only loop-beat marks an item merged (it asks GitHub).
- Criteria and do-not-touch come from the sub-task's two headings (criteria.ts); the Reviewer scores against them.
- Lannon's GitHub review is a label (review-labels.ts), since he can't approve his own PR.

**It acts on**

- **writes** Store and data model: crew/<KEY>.json: seats, loop, audit log, under a lock. (`lib/crew.ts`)
- **reads** GitHub (gh): Merged PRs, review labels, checks, how the branch stands against main. (`lib/loop-beat.ts`, `lib/loop-git.ts`, `lib/review-labels.ts`)
- **calls** The ops CLI: The beat's hands: runs this checkout's `ops` to wake a seat with its brief or send a ping. (`lib/loop-io.ts`)
- **asks** Inbox, pings and questions: A seat's question, triage to the task lead, the next item's brief, all as inbox files. (`lib/loop-beat.ts`, `lib/triage.ts`, `lib/ask.ts`)
- **beats** Plans: crew-beat runs each planned ticket's beat and its Reviewer desk. (`lib/crew-beat.ts`)

**Acted on by:** Heartbeat and field journal (beats), The ops CLI (runs), Plans (runs), PRs and scoreboard (reads), Inbox, pings and questions (reads), Flow map (draws), Ticket page and stage map (draws), Workshops (reads).

**Open work on it:** 288-4 (#292), 288-5 (#293), 288-6 (#294), 288-7 (#295).

<details><summary>16 files, 14 tests</summary>

- `src/lib/build-loop.ts` (380)
- `src/lib/crew-beat.ts` (438)
- `src/lib/crew.ts` (230)
- `src/lib/criteria.ts` (109)
- `src/lib/loop-beat.ts` (274)
- `src/lib/loop-cli.ts` (442)
- `src/lib/loop-git.ts` (140)
- `src/lib/loop-io.ts` (17)
- `src/lib/loop-read.ts` (131)
- `src/lib/quiet.ts` (82)
- `src/lib/review-labels.ts` (238)
- `src/lib/triage.ts` (102)
- `v2/src/app/api/crew/[key]/route.ts` (39)
- `v2/src/app/api/loop/[key]/route.ts` (51)
- `v2/src/components/loop-widget.tsx` (63)
- `v2/src/components/loop-workspace.tsx` (284)

Tests and fixtures:

- `src/cli/__tests__/ops-seat-deny.test.ts`
- `src/lib/__tests__/build-loop.test.ts`
- `src/lib/__tests__/crew-beat.test.ts`
- `src/lib/__tests__/crew-file.test.ts`
- `src/lib/__tests__/crew-resume.test.ts`
- `src/lib/__tests__/criteria.test.ts`
- `src/lib/__tests__/fixtures/litt-153.json`
- `src/lib/__tests__/loop-beat.test.ts`
- `src/lib/__tests__/loop-cli.test.ts`
- `src/lib/__tests__/loop-git.test.ts`
- `src/lib/__tests__/loop-read.test.ts`
- `src/lib/__tests__/quiet.test.ts`
- `src/lib/__tests__/review-labels.test.ts`
- `src/lib/__tests__/triage.test.ts`

</details>

### <a id="plans"></a>Plans

A big ticket or issue starts with a Planner, not a Builder. Its plan is steps (each with what it changes, what it waits on, its criteria and size) and a design picture (parts, links, state machines). Lannon approves a revision; then each step runs as its own one-item build loop, up to 3 at once, stacked on the steps it waits on, with one shared Reviewer desk. An epic's roadmap (#195) passes the same kind of check, and every live roadmap with who holds each hot file is one read for the PMs (257-2).

**Rules it keeps**

- checkPlan refuses a cycle, a missing depends_on, or a step with no criteria.
- A step over 600 lines is split before it starts (LOC_BUDGET).
- Auto mode's gate (`auto.ts`) is wired through `auto-held.ts` (#239): with auto mode on, a ping is held on the Workshop or let through to Needs you. It never approves a plan or merges.

**It acts on**

- **runs** Build loop and crew: Each step is its own one-item build loop on agent/<key>-s<n>. (`lib/plan-run.ts`, `lib/plan-desk.ts`)
- **writes** Store and data model: plans/<KEY>.json and each replaced revision as <KEY>.r<N>.json. (`lib/plan-store.ts`)
- **asks** Inbox, pings and questions: The Planner's question with its default, the approval waiting on Lannon. (`lib/plan-cli.ts`, `lib/plan-beat.ts`)
- **reads** PRs and scoreboard: The plan's scoreboard rows come from scoreboard.ts and each step's PR. (`lib/plan-score.ts`)

**Acted on by:** The ops CLI (runs), Build loop and crew (beats), Flow map (draws), Ticket page and stage map (draws), Workshops (draws), Blueprint (reads).

**Open work on it:** 195-6 (#246), 257-4 (#261), 288-4 (#292), 288-5 (#293), 288-6 (#294), 288-7 (#295), 288-8 (#296).

<details><summary>35 files, 29 tests</summary>

- `src/lib/auto-held.ts` (19)
- `src/lib/auto.ts` (93)
- `src/lib/check-evidence.ts` (123)
- `src/lib/check-shot.ts` (98)
- `src/lib/hot-files.ts` (127)
- `src/lib/kickoff-read.ts` (132)
- `src/lib/kickoff.ts` (109)
- `src/lib/peers.ts` (50)
- `src/lib/plan-agents.ts` (346)
- `src/lib/plan-beat.ts` (100)
- `src/lib/plan-check.ts` (172)
- `src/lib/plan-cli.ts` (401)
- `src/lib/plan-desk.ts` (140)
- `src/lib/plan-git.ts` (139)
- `src/lib/plan-issue.ts` (173)
- `src/lib/plan-restack.ts` (107)
- `src/lib/plan-run.ts` (169)
- `src/lib/plan-score.ts` (102)
- `src/lib/plan-stack.ts` (94)
- `src/lib/plan-store.ts` (56)
- `src/lib/plan-time.ts` (249)
- `src/lib/plan.ts` (498)
- `src/lib/pool-read.ts` (46)
- `src/lib/roadmap-cli.ts` (274)
- `src/lib/roadmap-store.ts` (58)
- `src/lib/roadmap.ts` (262)
- `src/lib/ticket-context.ts` (73)
- `v2/src/app/api/kickoff/[key]/route.ts` (83)
- `v2/src/app/api/plan/[key]/route.ts` (60)
- `v2/src/app/api/roadmap/[epic]/route.ts` (71)
- `v2/src/components/plan-score.tsx` (73)
- `v2/src/components/plan-view.tsx` (245)
- `v2/src/components/proposal.tsx` (57)
- `v2/src/lib/plan-layout.ts` (238)
- `v2/src/lib/plan-svg.ts` (80)

Tests and fixtures:

- `src/cli/__tests__/ops-hot.test.ts`
- `src/cli/__tests__/ops-plan.test.ts`
- `src/cli/__tests__/ops-stack.test.ts`
- `src/lib/__tests__/auto-gate.test.ts`
- `src/lib/__tests__/auto.test.ts`
- `src/lib/__tests__/check-evidence.test.ts`
- `src/lib/__tests__/hot-files.test.ts`
- `src/lib/__tests__/kickoff-read.test.ts`
- `src/lib/__tests__/kickoff.test.ts`
- `src/lib/__tests__/peers.test.ts`
- `src/lib/__tests__/plan-agents.test.ts`
- `src/lib/__tests__/plan-check.test.ts`
- `src/lib/__tests__/plan-cli.test.ts`
- `src/lib/__tests__/plan-desk.test.ts`
- `src/lib/__tests__/plan-git.test.ts`
- `src/lib/__tests__/plan-issue.test.ts`
- `src/lib/__tests__/plan-restack.test.ts`
- `src/lib/__tests__/plan-run.test.ts`
- `src/lib/__tests__/plan-score.test.ts`
- `src/lib/__tests__/plan-time.test.ts`
- `src/lib/__tests__/plan.test.ts`
- `src/lib/__tests__/pool-read.test.ts`
- `src/lib/__tests__/roadmap-cli.test.ts`
- `src/lib/__tests__/roadmap.test.ts`
- `src/lib/__tests__/ticket-context.test.ts`
- `v2/src/lib/__tests__/plan-layout.test.ts`
- `v2/src/lib/__tests__/plan-svg.test.ts`
- `v2/src/lib/__tests__/roadmap-gantt.test.ts`
- `v2/src/lib/__tests__/workshop.test.ts`

</details>

### <a id="prs"></a>PRs and scoreboard

Every pull request the work opened, across every repo a project works in, from gh only, tied to its ticket by the key in its title or branch. The PRs board sorts them by who they wait on; the retro scoreboard counts review rounds, CI cycles, lines and hours per item from facts already kept.

**Rules it keeps**

- No model writes a number here.
- shipped.ts caches gh for two minutes so the ticket map stays fast.

**It acts on**

- **reads** GitHub (gh): gh only: state, draft, checks, reviews, mergeability. (`lib/prs.ts`, `lib/shipped.ts`)
- **reads** Build loop and crew: Review rounds and CI cycles per item for the scoreboard. (`lib/scoreboard.ts`)

**Acted on by:** Plans (reads), Workshops (reads).

**Open work on it:** none.

<details><summary>8 files, 3 tests</summary>

- `src/lib/pr-groups.ts` (37)
- `src/lib/prs.ts` (261)
- `src/lib/scoreboard.ts` (166)
- `src/lib/shipped.ts` (39)
- `v2/src/app/api/prs/route.ts` (53)
- `v2/src/app/prs/page.tsx` (8)
- `v2/src/components/prs-board.tsx` (187)
- `v2/src/lib/pr-depts.ts` (43)

Tests and fixtures:

- `src/lib/__tests__/pr-groups.test.ts`
- `src/lib/__tests__/prs.test.ts`
- `src/lib/__tests__/scoreboard.test.ts`

</details>

### <a id="docs"></a>Docs and ink

One running HTML doc per department or project that agents add sections to, instead of a new file per request. The Docs tab reads it in a sandboxed frame; Every write-up has the same parts (#192), in his words where he edited them; Lannon's pen, highlighter and stickies are ink anchored to the blocks they were drawn on, on any view (#216); Save as PDF lays it out for the reMarkable. The heartbeat keeps each doc's Jira facts current and snapshots the folder daily.

**Rules it keeps**

- The stored page is never changed by the look: the skin is added on the way out (doc-skin.ts).
- A section's frame has scripts but no same-origin; it can load fonts and images only (doc-frame.ts).
- Ink is merged, never overwritten, when a doc is open in two places (#204).

**It acts on**

- **writes** Store and data model: docs/ (doc.json, sections, ink.json) and backups/, atomic and locked. (`lib/docs.ts`)
- **asks** Inbox, pings and questions: When Lannon ticks an item done (or undone) in a doc, the seat whose report it came from hears it in its inbox. (`lib/docs.ts`)

**Acted on by:** Heartbeat and field journal (beats), The ops CLI (writes), Reporting chain and reports (reads), Flow map (opens), Workshops (shows).

**Open work on it:** none.

<details><summary>38 files, 24 tests</summary>

- `src/lib/doc-brief.ts` (90)
- `src/lib/doc-ink.ts` (238)
- `src/lib/doc-kit.ts` (368)
- `src/lib/doc-pdf.ts` (315)
- `src/lib/doc-skin.ts` (91)
- `src/lib/doc-stamp.ts` (21)
- `src/lib/docs-types.ts` (141)
- `src/lib/docs.ts` (1011)
- `src/lib/framework-facts.ts` (269)
- `src/lib/framework.ts` (99)
- `src/lib/ink-anchor.ts` (343)
- `src/lib/ink-blocks.ts` (273)
- `src/lib/ink-store.ts` (76)
- `src/lib/plan-live.ts` (73)
- `src/lib/writeup-beat.ts` (150)
- `v2/src/app/api/docs/[dept]/[doc]/ink/route.ts` (25)
- `v2/src/app/api/docs/[dept]/[doc]/pdf/route.ts` (26)
- `v2/src/app/api/docs/[dept]/[doc]/route.ts` (60)
- `v2/src/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` (35)
- `v2/src/app/api/docs/route.ts` (83)
- `v2/src/app/api/docs/search/route.ts` (9)
- `v2/src/app/api/docs/waiting/route.ts` (12)
- `v2/src/app/api/ink/[...view]/route.ts` (28)
- `v2/src/app/docs/[dept]/[doc]/page.tsx` (9)
- `v2/src/app/docs/page.tsx` (8)
- `v2/src/app/docs/waiting/page.tsx` (8)
- `v2/src/components/doc-panel.tsx` (119)
- `v2/src/components/doc-poll.ts` (34)
- `v2/src/components/docs-reader.tsx` (814)
- `v2/src/components/docs-tab.tsx` (203)
- `v2/src/components/ink-layer.tsx` (607)
- `v2/src/components/last-thursday.tsx` (15)
- `v2/src/components/preview-frame.tsx` (98)
- `v2/src/components/suggest-band.tsx` (33)
- `v2/src/components/writeup-pane.tsx` (31)
- `v2/src/lib/doc-add.ts` (104)
- `v2/src/lib/doc-frame.ts` (68)
- `v2/src/lib/doc-stamp.ts` (30)

Tests and fixtures:

- `src/cli/__tests__/ops-doc-edit.test.ts`
- `src/cli/__tests__/ops-writeup.test.ts`
- `src/lib/__tests__/doc-brief.test.ts`
- `src/lib/__tests__/doc-done.test.ts`
- `src/lib/__tests__/doc-kit.test.ts`
- `src/lib/__tests__/doc-pdf.test.ts`
- `src/lib/__tests__/doc-stamp.test.ts`
- `src/lib/__tests__/docs.test.ts`
- `src/lib/__tests__/framework-facts.test.ts`
- `src/lib/__tests__/framework.test.ts`
- `src/lib/__tests__/ink-anchor.test.ts`
- `src/lib/__tests__/ink-blocks.test.ts`
- `src/lib/__tests__/ink-convert.test.ts`
- `src/lib/__tests__/ink-merge.test.ts`
- `src/lib/__tests__/ink-reflow.test.ts`
- `src/lib/__tests__/ink-store.test.ts`
- `src/lib/__tests__/ink-ticks.test.ts`
- `src/lib/__tests__/pdf-ink.test.ts`
- `src/lib/__tests__/plan-live.test.ts`
- `src/lib/__tests__/writeup-beat.test.ts`
- `src/lib/__tests__/writeup-views.test.ts`
- `v2/src/lib/__tests__/doc-add.test.ts`
- `v2/src/lib/__tests__/doc-frame.test.ts`
- `v2/src/lib/__tests__/preview-csp.test.ts`

</details>

### <a id="chain"></a>Reporting chain and reports

Who reports to whom: task leads to their project's PM (or their director), PMs and directors up to the VP, and Lannon can ask any of them. The chain's beat asks for a report when one is due; a request ("VP, where are we?") travels down and back up. Also here: the delivery report a sub-task ends with, Report on… a department or person, the weekly Teams digest, and the control room's read of every live agent.

**Rules it keeps**

- Report on… takes its facts from Jira and gh, its notes from the running docs, and only the narrative lines from the model; the weekly digest is written from the running docs.
- A hidden branch (branches.ts) leaves the map and the VP's questions but keeps reporting.

**It acts on**

- **writes** Store and data model: reports-chain/, requests/, reports/, reports-on/, digests/. (`lib/chain.ts`, `lib/requests.ts`, `lib/report-on.ts`)
- **reads** Docs and ink: Report on… and the weekly digest take their notes from the running docs; Add files a report into one. (`lib/report-on.ts`, `lib/digest.ts`)
- **reads** Jira tracker: Each project's status, due date and open tickets, from Jira. (`lib/report-on.ts`)
- **reads** Terminal, sessions and windows: agents-live reads every seat's window and transcript; chain-beat types into a lead's window. (`lib/agents-live.ts`, `lib/chain-beat.ts`)
- **asks** Inbox, pings and questions: A report ask or a request is an inbox file for the seat. (`lib/chain-beat.ts`, `lib/requests.ts`)

**Acted on by:** Heartbeat and field journal (beats), The ops CLI (writes), Flow map (draws).

**Open work on it:** 195-6 (#246), 257-4 (#261).

<details><summary>17 files, 10 tests</summary>

- `src/lib/agents-live.ts` (207)
- `src/lib/chain-beat.ts` (140)
- `src/lib/chain.ts` (143)
- `src/lib/digest.ts` (503)
- `src/lib/report-on.ts` (412)
- `src/lib/report.ts` (170)
- `src/lib/requests.ts` (161)
- `v2/src/app/api/agents/route.ts` (12)
- `v2/src/app/api/lead/[level]/[scope]/route.ts` (52)
- `v2/src/app/api/report-on/route.ts` (22)
- `v2/src/app/api/report/[...path]/route.ts` (29)
- `v2/src/app/api/requests/route.ts` (46)
- `v2/src/app/org/page.tsx` (19)
- `v2/src/components/ask-bar.tsx` (92)
- `v2/src/components/control-room.tsx` (248)
- `v2/src/components/lead.tsx` (66)
- `v2/src/components/report-on.tsx` (87)

Tests and fixtures:

- `src/cli/__tests__/ops-pm.test.ts`
- `src/lib/__tests__/agents-live.test.ts`
- `src/lib/__tests__/chain.test.ts`
- `src/lib/__tests__/digest.test.ts`
- `src/lib/__tests__/fixtures/digest/card-2026-11-19.json`
- `src/lib/__tests__/fixtures/digest/content-2026-11-19.json`
- `src/lib/__tests__/fixtures/digest/rules.md`
- `src/lib/__tests__/report-on.test.ts`
- `src/lib/__tests__/report.test.ts`
- `src/lib/__tests__/requests.test.ts`

</details>

### <a id="inbox"></a>Inbox, pings and questions

Everything that has to reach someone. Down to a seat: the heartbeat writes long messages to an inbox file and rings a one-line doorbell in its window. Up to Lannon: pings in the bell, the inbox queue (questions, stuck seats, approved work, decisions), and every seat's question as one record with options, a recommended one and a default that applies on time. Each answer goes in the decision log.

**Rules it keeps**

- The inbox file is the source of truth, never the doorbell's text (Trailboss TE-25).
- A question is answered once: an already answered or defaulted one is refused (api/answer).

**It acts on**

- **writes** Store and data model: inbox/, pings.json, decisions/<KEY>.jsonl. (`lib/inbox.ts`, `lib/pings.ts`, `lib/decisions.ts`)
- **rings** Terminal, sessions and windows: A doorbell line typed into the seat's window, checked for delivery. (`lib/inbox.ts`)
- **calls** The ops CLI: Pressing an option runs `ops agent tell` (api/answer). (`v2/app/api/answer/route.ts`)
- **reads** Build loop and crew: Lannon's queue: seats that need him and approved work, from the crew files. (`v2/lib/inbox.ts`)

**Acted on by:** Heartbeat and field journal (rings), The ops CLI (writes), Build loop and crew (asks), Plans (asks), Reporting chain and reports (asks), Docs and ink (asks), Flow map (draws).

**Open work on it:** none.

<details><summary>11 files, 3 tests</summary>

- `src/lib/ask.ts` (147)
- `src/lib/decisions.ts` (83)
- `src/lib/inbox.ts` (238)
- `src/lib/pings.ts` (73)
- `v2/src/app/api/answer/route.ts` (40)
- `v2/src/app/api/inbox/route.ts` (15)
- `v2/src/app/api/pings/route.ts` (17)
- `v2/src/components/ask-options.tsx` (40)
- `v2/src/components/bell.tsx` (84)
- `v2/src/components/inbox-panel.tsx` (125)
- `v2/src/lib/inbox.ts` (166)

Tests and fixtures:

- `src/cli/__tests__/ops-ask.test.ts`
- `src/lib/__tests__/ask.test.ts`
- `src/lib/__tests__/inbox.test.ts`

</details>

### <a id="terminal"></a>Terminal, sessions and windows

Where seats actually run. Each seat's Claude lives in a tmux session on Mission Control's own server (`tmux -L mc`), shown in a WezTerm window and in the app's live terminal at once. This part finds which window is which, types into them and checks the message went, names windows by seat, catches unsent and undelivered text, revives seats that lost the model, and draws a session as a chat.

**Rules it keeps**

- The terminal server listens on 127.0.0.1 only and attaches by Mission Control's record, never by guess (term-target.ts, local-only.ts).
- Never two windows on one conversation (resume-guard.ts).

**It acts on**

- **drives** WezTerm and tmux: tmux -L mc sessions, WezTerm windows, keystrokes and screen reads. (`lib/tmux.ts`, `lib/surface.ts`, `lib/term-server.ts`)
- **writes** Store and data model: unsent.json, undelivered.json, revive.json, screenshots as ticket artifacts. (`lib/unsent.ts`, `lib/undelivered.ts`, `lib/life.ts`, `lib/shots.ts`)

**Acted on by:** Heartbeat and field journal (beats), The ops CLI (opens), Reporting chain and reports (reads), Inbox, pings and questions (rings), Flow map (opens), Workshops (opens).

**Open work on it:** none.

<details><summary>30 files, 25 tests</summary>

- `src/lib/chat-status.ts` (209)
- `src/lib/life.ts` (57)
- `src/lib/resume-guard.ts` (42)
- `src/lib/revive-beat.ts` (128)
- `src/lib/revive.ts` (315)
- `src/lib/shot-rules.ts` (19)
- `src/lib/shots.ts` (32)
- `src/lib/surface.ts` (528)
- `src/lib/term-app.ts` (28)
- `src/lib/term-server.ts` (197)
- `src/lib/term-target.ts` (67)
- `src/lib/tmux.ts` (235)
- `src/lib/undelivered.ts` (184)
- `src/lib/unsent.ts` (87)
- `src/lib/windows.ts` (117)
- `v2/src/app/api/files/[ticket]/[...path]/route.ts` (58)
- `v2/src/app/api/resume/route.ts` (23)
- `v2/src/app/api/session/[ticket]/[segment]/route.ts` (144)
- `v2/src/app/api/session/[ticket]/[segment]/status/route.ts` (45)
- `v2/src/app/api/term/[ticket]/[segment]/route.ts` (24)
- `v2/src/app/api/term/[ticket]/[segment]/shots/route.ts` (26)
- `v2/src/app/api/undelivered/route.ts` (25)
- `v2/src/app/api/unsent/route.ts` (31)
- `v2/src/app/api/windows/route.ts` (24)
- `v2/src/components/conversation.tsx` (417)
- `v2/src/components/terminal.tsx` (291)
- `v2/src/components/windows-panel.tsx` (58)
- `v2/src/lib/chat-slice.ts` (43)
- `v2/src/lib/local-only.ts` (11)
- `v2/src/lib/term-pane.ts` (72)

Tests and fixtures:

- `src/cli/__tests__/ops-open.test.ts`
- `src/cli/__tests__/ops-resume.test.ts`
- `src/lib/__tests__/chat-status.test.ts`
- `src/lib/__tests__/delivery.test.ts`
- `src/lib/__tests__/fixtures/chat-status/done.txt`
- `src/lib/__tests__/fixtures/chat-status/permission-bash.txt`
- `src/lib/__tests__/fixtures/chat-status/permission-write.txt`
- `src/lib/__tests__/fixtures/chat-status/thinking.txt`
- `src/lib/__tests__/fixtures/chat-status/transcript.jsonl`
- `src/lib/__tests__/fixtures/chat-status/writing-scrolled.txt`
- `src/lib/__tests__/fixtures/chat-status/writing.txt`
- `src/lib/__tests__/resume-guard.test.ts`
- `src/lib/__tests__/revive-plain.test.ts`
- `src/lib/__tests__/revive-stuck.test.ts`
- `src/lib/__tests__/revive.test.ts`
- `src/lib/__tests__/shots.test.ts`
- `src/lib/__tests__/surface-prompt.test.ts`
- `src/lib/__tests__/surface-suggestion.test.ts`
- `src/lib/__tests__/surface-window.test.ts`
- `src/lib/__tests__/surface.test.ts`
- `src/lib/__tests__/term-server.test.ts`
- `src/lib/__tests__/tmux.test.ts`
- `src/lib/__tests__/unsent.test.ts`
- `v2/src/lib/__tests__/chat-slice.test.ts`
- `v2/src/lib/__tests__/term-pane.test.ts`

</details>

### <a id="flowmap"></a>Flow map

The whole org on one plane: Lannon, the VP, a director per department, each project (Jira epic), each ticket's task lead, and the seats under them, wired as they report, with every message a pulse on its wire. Mission Control's own GitHub issues are the leaves of its own branch. The map also holds the sketch workshop, meeting mode, the Gantt tab, the branch filter and the drawer where a seat's chat, terminal, doc and plan open.

**Rules it keeps**

- One shared answer per poll for every open tab (shared.ts): the picture is built once, not per request.
- In the app, a session starts only from the map (api/launch runs `ops launch`).

**It acts on**

- **draws** Build loop and crew: Each task lead's loop and seats. (`v2/lib/flow.ts`)
- **draws** Plans: A planned ticket's step graph and design in the drawer. (`v2/components/flow-map.tsx`, `v2/components/plan-view.tsx`)
- **draws** Reporting chain and reports: The org tree and every message as a pulse: agents-live and the chain's reports. (`v2/lib/flow.ts`)
- **reads** Jira tracker: Epics as projects, sub-tasks per card, from the tracker's service. (`v2/lib/flow.ts`, `v2/lib/subtasks.ts`)
- **reads** GitHub (gh): Mission Control's own open issues as its branch's leaves. (`lib/gh-issues.ts`)
- **opens** Terminal, sessions and windows: The drawer's chat and live terminal for the seat picked. (`v2/components/flow-map.tsx`)
- **opens** Docs and ink: The seat's running doc beside its chat (doc-panel). (`v2/components/flow-map.tsx`)
- **draws** Inbox, pings and questions: The inbox panel and a seat's question as buttons. (`v2/components/flow-map.tsx`)
- **calls** The ops CLI: Sessions start only from the map: api/launch runs `ops launch`. (`v2/app/api/launch/route.ts`)
- **opens** Workshops: The Workshop in the drawer, from a task lead's or a PM's card. (`v2/components/flow-map.tsx`)

**Open work on it:** 195-5 (#245), 257-4 (#261).

<details><summary>30 files, 7 tests</summary>

- `src/lib/gh-issues.ts` (70)
- `v2/src/app/api/branches/route.ts` (16)
- `v2/src/app/api/flow/route.ts` (20)
- `v2/src/app/api/launch/route.ts` (31)
- `v2/src/app/api/seat/[id]/peek/route.ts` (16)
- `v2/src/app/api/sketch/archive/route.ts` (24)
- `v2/src/app/api/sketch/route.ts` (31)
- `v2/src/app/flow/page.tsx` (8)
- `v2/src/components/branch-filter.tsx` (57)
- `v2/src/components/drawer.tsx` (105)
- `v2/src/components/flow-map.tsx` (1136)
- `v2/src/components/gantt-tab.tsx` (108)
- `v2/src/components/mc-epic.tsx` (89)
- `v2/src/components/meeting-end.tsx` (151)
- `v2/src/components/seat-peek.tsx` (143)
- `v2/src/components/sketch-layer.tsx` (639)
- `v2/src/components/verify-mark.tsx` (11)
- `v2/src/lib/flow-layout.ts` (151)
- `v2/src/lib/flow-parse.ts` (129)
- `v2/src/lib/flow-projects.ts` (74)
- `v2/src/lib/flow.ts` (624)
- `v2/src/lib/mc-epics.ts` (57)
- `v2/src/lib/meeting.ts` (79)
- `v2/src/lib/order.ts` (85)
- `v2/src/lib/peek-read.ts` (157)
- `v2/src/lib/peek.ts` (39)
- `v2/src/lib/people.ts` (47)
- `v2/src/lib/sketch-archive.ts` (60)
- `v2/src/lib/sketch.ts` (223)
- `v2/src/lib/subtasks.ts` (34)

Tests and fixtures:

- `src/lib/__tests__/gh-issues.test.ts`
- `v2/src/lib/__tests__/flow.test.ts`
- `v2/src/lib/__tests__/mc-epics.test.ts`
- `v2/src/lib/__tests__/meeting.test.ts`
- `v2/src/lib/__tests__/peek-read.test.ts`
- `v2/src/lib/__tests__/sketch-archive.test.ts`
- `v2/src/lib/__tests__/sketch.test.ts`

</details>

### <a id="tracker"></a>Jira tracker

The departments' Gantt and board: a 1:1 TypeScript port of LITT's /pm (Hadrian-MTV/litt @ 19d4b1c) that talks to Jira Data Center directly with ~/.ops/jira.token. It loads each board, caches it briefly, and writes plans, moves, status, owners, sub-tasks and comments back. V2's home page and every department tab are this tracker; its UI lives in V1's src/components/pm.

**Rules it keeps**

- Jira is the source for tickets, sub-tasks, due dates and Blocks links; Mission Control keeps its own judgements in ~/.ops, never in Jira.
- jira.ts makes one write only: the sub-tasks a plan's Approve creates.

**It acts on**

- **reads, writes** Jira Data Center: Boards, epics, plans, moves, status, owners, sub-tasks, comments. (`lib/pm/jira.ts`, `lib/pm/service.ts`, `lib/jira.ts`)
- **mounts** V1 desk (src/app, src/components): V2's board mounts V1's Gantt (src/components/pm/tracker.tsx) and its pm API handlers. (`v2/components/board.tsx`, `v2/app/api/pm/[...path]/route.ts`)

**Acted on by:** Reporting chain and reports (reads), Flow map (reads), Ticket page and stage map (reads).

**Open work on it:** none.

<details><summary>17 files, 5 tests</summary>

- `src/lib/board-cache.ts` (24)
- `src/lib/jira.ts` (135)
- `src/lib/pm/jira.ts` (326)
- `src/lib/pm/reads.ts` (51)
- `src/lib/pm/service.ts` (864)
- `src/lib/pm/sessions.ts` (119)
- `src/lib/pm/sources.ts` (33)
- `src/lib/pm/task.ts` (249)
- `src/lib/pm/types.ts` (175)
- `v2/src/app/api/pm-sessions/route.ts` (3)
- `v2/src/app/api/pm/[...path]/route.ts` (3)
- `v2/src/app/d/[dept]/page.tsx` (11)
- `v2/src/app/page.tsx` (3)
- `v2/src/components/board.tsx` (34)
- `v2/src/lib/depts-live.ts` (10)
- `v2/src/lib/depts.ts` (23)
- `v2/src/lib/since.ts` (11)

Tests and fixtures:

- `src/lib/__tests__/board-cache.test.ts`
- `src/lib/pm/__tests__/reads.test.ts`
- `src/lib/pm/__tests__/service.test.ts`
- `src/lib/pm/__tests__/sessions.test.ts`
- `src/lib/pm/__tests__/task.test.ts`

</details>

### <a id="ticket"></a>Ticket page and stage map

/t/<dept>/<KEY>: one ticket's life cycle. Its story from Jira, its sub-tasks as a tree with their status history, every terminal session aimed at each, the stage map (Needs, Build, Check, Ship on a true calendar), and the tabs for its loop and its plan. The manager agent's judgements (which row each sub-task belongs on) sit in ~/.ops/manager. Its Workshop tab is the Workshops part.

**Rules it keeps**

- Everything joins on the Jira key, so the page reads the same whichever Mission Control ticket points at it.
- The lab (/lab) is a fake ticket for designing the map; it is never sent to Jira.

**It acts on**

- **reads** Jira tracker: The ticket's story, sub-task tree and status history from Jira. (`v2/lib/lifecycle.ts`)
- **draws** Build loop and crew: The Loop tab: loop-workspace, large. (`v2/app/t/[dept]/[key]/page.tsx`)
- **draws** Plans: The Plan tab: plan-view and plan-score. (`v2/app/t/[dept]/[key]/page.tsx`)
- **opens** Workshops: The ticket page's Workshop: a planned ticket's, or an epic's roadmap. (`v2/app/t/[dept]/[key]/page.tsx`)

**Open work on it:** none.

<details><summary>13 files, 3 tests</summary>

- `src/lib/manager.ts` (113)
- `v2/src/app/api/manager/[dept]/[key]/route.ts` (36)
- `v2/src/app/lab/page.tsx` (28)
- `v2/src/app/t/[dept]/[key]/page.tsx` (116)
- `v2/src/components/canvas.tsx` (255)
- `v2/src/components/live-map.tsx` (72)
- `v2/src/components/stage-map.tsx` (694)
- `v2/src/components/ticket-map.tsx` (310)
- `v2/src/lib/canvas.ts` (155)
- `v2/src/lib/lab-ticket.ts` (204)
- `v2/src/lib/lifecycle.ts` (117)
- `v2/src/lib/map-ticket.ts` (141)
- `v2/src/lib/ticket-view.ts` (10)

Tests and fixtures:

- `src/lib/__tests__/manager.test.ts`
- `v2/src/lib/__tests__/canvas.test.ts`
- `v2/src/lib/__tests__/ticket-view.test.ts`

</details>

### <a id="app"></a>App server and shell

How V2 is served and framed. app-serve.ts holds :3010 and hands requests to one `next start` of a built release in v2/.releases/<id>; `ops app update` builds the next one beside it and swaps only when it answers, so a pull on main changes nothing Lannon sees. The shell is the layout, the one top bar, the stylesheet, the status LED table and the hand-over that keeps his place across the one reload an update needs.

**Rules it keeps**

- The live app on :3010 updates only on Lannon's word, from the header's chip; nothing here watches the checkout.
- CLAUDE.md asks for "Console": graphite bar, white workspace, 1px rules, system fonts, no radii. globals.css on main disagrees in two ways: it loads DM Sans and Manrope from Google Fonts, and it rounds corners in many places.
- Every diagram and Workshop takes its look from `lib/blueprint.ts` and `components/blueprint.tsx` (#272), never from styles of its own.

**It acts on**

- **writes** Store and data model: Release and update state under ~/.ops/app. (`lib/app-release.ts`)

**Acted on by:** The ops CLI (builds).

**Open work on it:** none.

<details><summary>13 files, 6 tests</summary>

- `src/cli/app-serve.ts` (203)
- `src/lib/app-release.ts` (188)
- `v2/src/app/api/app/route.ts` (35)
- `v2/src/app/globals.css` (2238)
- `v2/src/app/layout.tsx` (22)
- `v2/src/components/blueprint.tsx` (18)
- `v2/src/components/nav.tsx` (153)
- `v2/src/components/status-dot.tsx` (10)
- `v2/src/lib/app-version.ts` (36)
- `v2/src/lib/blueprint.ts` (143)
- `v2/src/lib/shared.ts` (50)
- `v2/src/lib/status-dot.ts` (44)
- `v2/src/lib/view-keep.ts` (84)

Tests and fixtures:

- `src/cli/__tests__/ops-app.test.ts`
- `src/lib/__tests__/app-release.test.ts`
- `v2/src/lib/__tests__/app-version.test.ts`
- `v2/src/lib/__tests__/shared.test.ts`
- `v2/src/lib/__tests__/status-dot.test.ts`
- `v2/src/lib/__tests__/view-keep.test.ts`

</details>

### <a id="workshop"></a>Workshops

One page per planned ticket and per epic (#193, #195): the plan's step graph and design, the agent graph (who is on each step, live, a click to its terminal), the timeline against the due date, the kick-off, Approve and Change, and the ticket's living write-up. An epic's Workshop is its roadmap as a Gantt, with done tickets kept green. It opens from the ticket page and from the map; The Director's Workshop (#260) sits one level up: every Mission Control epic as a lane on one Gantt, the links across lanes, and a light on each PM whose roadmap waits on Lannon.

**Rules it keeps**

- One read per Workshop (`api/workshop/<KEY>`, `lib/workshop.ts`), so the page asks once and draws everything from that answer.
- Drawn in the blueprint look of `docs/ticket-workshop-wireframes.html`; #272 makes those styles shared.

**It acts on**

- **draws** Plans: The plan's step graph, design, scoreboard and Approve/Change; an epic's roadmap as a Gantt. (`v2/components/workshop.tsx`, `v2/lib/workshop.ts`, `v2/lib/roadmap-gantt.ts`)
- **reads** Build loop and crew: Each started step's loop, in brief, for the agent graph. (`v2/app/api/workshop/[key]/route.ts`)
- **reads** PRs and scoreboard: Each step's PR and the scoreboard's rows for the timeline's history. (`v2/app/api/workshop/[key]/route.ts`)
- **opens** Terminal, sessions and windows: A click on an agent opens its live terminal and its chat. (`v2/components/workshop.tsx`)
- **shows** Docs and ink: The ticket's living write-up, and ink on the plan. (`v2/components/workshop.tsx`)
- **reads** GitHub (gh): The Director's Workshop: every open epic and its sub-issues, open and closed, from one gh issue list. (`v2/lib/director-read.ts`)

**Acted on by:** Ticket page and stage map (opens), Flow map (opens).

**Open work on it:** none.

<details><summary>17 files, 3 tests</summary>

- `v2/src/app/api/auto/[key]/route.ts` (32)
- `v2/src/app/api/director/route.ts` (12)
- `v2/src/app/api/workshop/[key]/route.ts` (63)
- `v2/src/components/director-workshop.tsx` (134)
- `v2/src/components/roadmap-gantt.tsx` (195)
- `v2/src/components/workshop-auto.tsx` (43)
- `v2/src/components/workshop-edit.tsx` (97)
- `v2/src/components/workshop-graph.tsx` (53)
- `v2/src/components/workshop-kickoff.tsx` (116)
- `v2/src/components/workshop-time.tsx` (65)
- `v2/src/components/workshop.tsx` (271)
- `v2/src/lib/director-read.ts` (73)
- `v2/src/lib/director-workshop.ts` (101)
- `v2/src/lib/roadmap-gantt.ts` (211)
- `v2/src/lib/timeline.ts` (86)
- `v2/src/lib/workshop-doors.ts` (20)
- `v2/src/lib/workshop.ts` (98)

Tests and fixtures:

- `v2/src/lib/__tests__/director-workshop.test.ts`
- `v2/src/lib/__tests__/timeline.test.ts`
- `v2/src/lib/__tests__/workshop-doors.test.ts`

</details>

### <a id="blueprint"></a>Blueprint

This blueprint as code (#261): it reads the code at a commit (files, lines, imports) and gh (epics and their sub-issues), checks the blueprint still matches, and folds a change in as the next version with a history line. The Director runs it; `docs/blueprint/` is what it writes, and the app serves the page at `/blueprint`. The blueprint also holds the hot-file board's list (`board`), so changing which files a Builder waits on is a version of its own.

**Rules it keeps**

- A source file is never placed by guess: a fold refuses until each new file has a part, and offers the likely one from its imports.
- What a person wrote (parts, links, machines, the beat) changes only by a fold; lines, tests, epics and hot files are derived each time.

**It acts on**

- **reads** GitHub (gh): Every issue with its parent: the open epics, their sub-issues, the loose issues. (`lib/blueprint-read.ts`)
- **reads** Plans: checkPlan's shape rules on the design, and plan-layout for the renderer's view. (`lib/blueprint.ts`, `lib/blueprint-render.ts`)

**Acted on by:** The ops CLI (runs).

**Open work on it:** none.

<details><summary>5 files, 2 tests</summary>

- `src/lib/blueprint-cli.ts` (74)
- `src/lib/blueprint-read.ts` (149)
- `src/lib/blueprint-render.ts` (652)
- `src/lib/blueprint.ts` (343)
- `v2/src/app/blueprint/route.ts` (18)

Tests and fixtures:

- `src/cli/__tests__/ops-blueprint.test.ts`
- `src/lib/__tests__/blueprint.test.ts`

</details>

## How a beat runs

The heartbeat's tick, in its own order (`src/cli/heartbeat.ts`), every 10 minutes and again when the machine wakes. Each step is its own try, so one failing never stops the rest.

1. **Pull** (Heartbeat and field journal): New GitHub issues assigned to Lannon, and Jira issues, become tickets. `ingest.ts`
2. **Retire** (Heartbeat and field journal): Segments that went quiet are closed, dated to their last real activity; one idle closed while its tmux session stayed open gets a new one. `segment.ts`
3. **Windows** (Terminal, sessions and windows): Unsent text in any input box and late receipts become inbox lines; every window is named by its seat. `unsent.ts, undelivered.ts, windows.ts`
4. **Crew and loop** (Build loop and crew): Each working seat reports a line; merged PRs leave the loop and the next item starts; quiet seats are nudged, then stuck; each plan's beat and Reviewer desk run. `crew-beat.ts → loop-beat.ts, plan-beat.ts, plan-desk.ts`
5. **Chain** (Reporting chain and reports): Each department's board is read once; reports that are due are asked for; Lannon's requests step down and back up. `chain-beat.ts, requests.ts`
6. **Docs** (Docs and ink): Each running doc's Jira facts are refreshed (written only when a fact changed); once a day the docs folder is snapshotted, the newest 14 kept. `docs.ts`
7. **Revive** (Terminal, sessions and windows): Every live seat that can't reach the model, or was woken and never answered, gets a carry-on typed, or Lannon is told. `revive-beat.ts`
8. **Doorbells** (Inbox, pings and questions): Every seat with unread inbox files hears its one-line doorbell. `inbox.ts`
9. **Journal** (Heartbeat and field journal): For each running ticket: harvest transcript, git and gh since the last beat, refresh tokens, and if anything happened ask claude -p for one journal entry and a fresh where-we-are. `harvest.ts, repo.ts, claude.ts, marks.ts`

## How things move

**A loop item** (`src/lib/build-loop.ts (ItemState; enqueue, done, review, openPr, sentBack, repushed, merged, close)`): `queued` → `building` → `in review` → `changes` → `pr-open` → `merged`

- queued → building: its turn
- building → in review: Builder: done
- in review → changes: Reviewer: changes
- changes → in review: Builder: done
- in review → pr-open: approved, PR opened
- pr-open → changes: sent back on GitHub
- pr-open → merged: GitHub: merged

Any item still in the loop can also be closed as already done (close): it leaves the loop as closed, and the next queued item starts.

**A plan** (`src/lib/plan.ts (Plan.status), src/lib/plan-cli.ts (propose, change, approve)`): `drafting` → `proposed` → `changes` → `approved`

- drafting → proposed: passes checkPlan
- proposed → changes: Change + his note
- changes → proposed: redrawn
- proposed → approved: Approve + his words

Nothing is built before approved; each Change is kept as the next revision's history.

**A plan step** (`src/lib/plan.ts (BoxState, stepState)`): `waiting` → `ready` → `building` → `in review` → `approved` → `done` → `stuck`

- waiting → ready: inputs approved
- ready → building: a Builder is free
- building → in review: Builder: done
- in review → building: changes
- in review → approved: Reviewer approves
- approved → done: merged
- building → stuck: can't go on

A step waits until every step it depends on is approved by the Reviewer (it stacks on their heads); stuck means it couldn't start or can't go on, with the reason on the box.

**An app update** (`src/lib/app-release.ts (UpdateState; updateApp)`): `building` → `swapping` → `done` → `failed`

- building → swapping: release built
- swapping → done: new version answers
- building → failed: build fails
- swapping → failed: won't start

A failed update leaves the running version serving; nothing Lannon has open reloads.

## Epics on the parts

Every sub-issue of every open epic, and the parts its named files sit in (main part first). Closed ones are struck through.

### #190 Ink that stays on its words at every size: a toggle layer on every HTML view, and pages that still condense in the middle panel

Ink hooks on the block it was drawn over, so a page reflows in the middle panel and the marks follow; one ink layer for any HTML view. **On main already:** Closed: F1 Ink is never lost when the doc is open in two places; 190-3 An inked page reflows in the middle panel, and the marks follow their words; 190-4 Old ink shows where it did; 190-5 Marks too small to read become margin ticks; 190-6 The pen draws, a finger scrolls; 190-7 One ink layer for any view, starting with the plan; 190-8 Ink on the Report on… preview carries into the doc on Add; 190-10 The PDF follows the blocks, and the three sizes are proven end to end.

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#204 F1 Ink is never lost when the doc is open in two places~~ (closed) | Docs and ink | `lib/docs.ts`, `lib/doc-ink.ts`, `v2/app/api/docs/[dept]/[doc]/ink/route.ts` |
| ~~#212 190-3 An inked page reflows in the middle panel, and the marks follow their words~~ (closed) | Docs and ink | `lib/ink-anchor.ts`, `v2/components/docs-reader.tsx` |
| ~~#213 190-4 Old ink shows where it did~~ (closed) | Docs and ink | `lib/docs.ts`, `v2/components/docs-reader.tsx`, `v2/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` |
| ~~#214 190-5 Marks too small to read become margin ticks~~ (closed) | Docs and ink, App server and shell | `v2/components/docs-reader.tsx`, `lib/ink-anchor.ts`, `v2/app/globals.css` |
| ~~#215 190-6 The pen draws, a finger scrolls~~ (closed) | Docs and ink, App server and shell | `v2/app/globals.css` |
| ~~#216 190-7 One ink layer for any view, starting with the plan~~ (closed) | Docs and ink, Plans, Ticket page and stage map | `lib/docs.ts`, `v2/components/plan-view.tsx`, `v2/components/plan-score.tsx`, new `lib/ink-store.ts`, new `v2/app/api/ink/[...view]/route.ts`, new `v2/components/ink-layer.tsx (rename of doc-ink-layer.tsx)` |
| ~~#217 190-8 Ink on the Report on… preview carries into the doc on Add~~ (closed) | Reporting chain and reports, Docs and ink, Flow map, Inbox, pings and questions, Ticket page and stage map | `lib/report-on.ts`, `v2/components/report-on.tsx`, `v2/components/doc-panel.tsx`, `v2/components/meeting-end.tsx`, `v2/components/inbox-panel.tsx`, `v2/components/stage-map.tsx` |
| ~~#218 190-10 The PDF follows the blocks, and the three sizes are proven end to end~~ (closed) | Docs and ink | `lib/doc-pdf.ts`, new `v2/e2e/ink.spec.ts` |

### #192 One reporting framework: every write-up has the same parts (stands, needs you, plan, design, changes, decisions, risks, scoreboard)

Every write-up (ticket, project, department) has the same eight parts in the same order, read from the same facts; his edits win. **On main already:** Closed: F3 A section changes in front of him, with no page reload; 192-0 Design note for the framework; 192-1 Every write-up has the same eight parts, in the same order; 192-2 The facts behind each part, read the same way everywhere; 192-3 A planned ticket's doc section shows its live step graph and design; 192-4 One living write-up per ticket, project and department; 192-5 His edits win; the agent suggests beside them; 192-6 Thursday snapshots, by name, in the history; 192-7 He edits a part by telling the agent in its terminal; 192-8 "Report on…" fills the write-up instead of adding a dated section; 192-9 A ticket's completion report and its ticket page show the same parts; #300 Write-ups keep themselves current: the heartbeat refreshes their facts, and owners' reports update their words.

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#205 F3 A section changes in front of him, with no page reload~~ (closed) | Docs and ink | `lib/docs.ts`, `v2/app/api/docs/[dept]/[doc]/route.ts`, `v2/components/docs-reader.tsx` |
| ~~#223 192-0 Design note for the framework~~ (closed) | Docs and ink | – |
| ~~#224 192-1 Every write-up has the same eight parts, in the same order~~ (closed) | Docs and ink | new `lib/framework.ts` |
| ~~#225 192-2 The facts behind each part, read the same way everywhere~~ (closed) | Reporting chain and reports, Docs and ink | new `lib/framework-facts.ts` |
| ~~#226 192-3 A planned ticket's doc section shows its live step graph and design~~ (closed) | Docs and ink, Plans | `lib/docs.ts`, `v2/app/api/docs/[dept]/[doc]/s/[sid]/route.ts`, new `v2/lib/plan-svg.ts` |
| ~~#227 192-4 One living write-up per ticket, project and department~~ (closed) | Docs and ink, The ops CLI | `lib/docs-types.ts`, `lib/docs.ts`, `src/cli/ops.ts` |
| ~~#228 192-5 His edits win; the agent suggests beside them~~ (closed) | Docs and ink | `lib/docs-types.ts`, `lib/docs.ts`, `v2/components/docs-reader.tsx`, `v2/app/api/docs/[dept]/[doc]/route.ts` |
| ~~#229 192-6 Thursday snapshots, by name, in the history~~ (closed) | Docs and ink, Heartbeat and field journal | `lib/docs.ts`, `lib/docs-types.ts`, `src/cli/heartbeat.ts`, `v2/components/docs-reader.tsx` |
| ~~#230 192-7 He edits a part by telling the agent in its terminal~~ (closed) | The ops CLI, Docs and ink | `src/cli/ops.ts`, `lib/docs.ts`, agents/*.md (four) |
| ~~#231 192-8 "Report on…" fills the write-up instead of adding a dated section~~ (closed) | Reporting chain and reports | `lib/report-on.ts`, `v2/components/report-on.tsx` |
| ~~#232 192-9 A ticket's completion report and its ticket page show the same parts~~ (closed) | Ticket page and stage map, Reporting chain and reports, The ops CLI | `v2/app/t/[dept]/[key]/page.tsx`, `src/cli/ops.ts`, new `v2/components/workshop.tsx (from #208)`, agents/task-lead.md |
| ~~#300 #300 Write-ups keep themselves current: the heartbeat refreshes their facts, and owners' reports update their words~~ (closed) | Docs and ink | `lib/framework-facts.ts` |

### #193 The ticket Workshop: a formal kick-off, the plan's agent graph and timeline, a red dot to verify, editable orchestration, and auto mode

A formal kick-off, the plan's agent graph and timeline, a red dot to verify, orchestration he can edit before approving, and auto mode. **On main already:** Closed: F5 The plan says who runs it: runner, Builder cap and extra checks; F6a A red "Plan to verify" dot on the task lead, the issue leaf and the Gantt row; F6b The Workshop shell: one page per ticket, also used for the PM's epic; F8 How long things take: one estimate rule for steps and tickets; 193-1 The kick-off payload and the auto-mode gate, as rules; 193-2 The agent graph: who's on each step, live, with a click to its terminal; 193-3 The timeline: when each step should finish, against the due date; 193-4 The kick-off, two ways in, one trigger; 193-5 He reshapes the orchestration before approving; 193-6 The checks he added run, and the cap holds; 193-7 Auto mode, per ticket.

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#206 F5 The plan says who runs it: runner, Builder cap and extra checks~~ (closed) | Plans, The ops CLI | `lib/plan-agents.ts`, `lib/plan.ts`, `lib/plan-cli.ts`, `src/cli/ops.ts` |
| ~~#207 F6a A red "Plan to verify" dot on the task lead, the issue leaf and the Gantt row~~ (closed) | Flow map, Plans, App server and shell | `lib/plan.ts`, `v2/lib/flow.ts`, `v2/components/flow-map.tsx`, `v2/components/gantt-tab.tsx`, `v2/app/globals.css` |
| ~~#208 F6b The Workshop shell: one page per ticket, also used for the PM's epic~~ (closed) | Ticket page and stage map, Plans, Flow map, App server and shell | `v2/app/t/[dept]/[key]/page.tsx`, `v2/components/plan-view.tsx`, `v2/components/flow-map.tsx`, `v2/app/globals.css`, new `v2/components/workshop.tsx`, new `v2/app/api/workshop/[key]/route.ts` |
| ~~#209 F8 How long things take: one estimate rule for steps and tickets~~ (closed) | Plans, PRs and scoreboard | `lib/plan-time.ts`, new `lib/pool-read.ts` |
| ~~#233 193-1 The kick-off payload and the auto-mode gate, as rules~~ (closed) | Plans | `lib/kickoff.ts`, `lib/auto.ts`, `lib/plan-cli.ts` |
| ~~#234 193-2 The agent graph: who's on each step, live, with a click to its terminal~~ (closed) | Ticket page and stage map, Plans | `v2/lib/plan-layout.ts`, new `v2/components/workshop-graph.tsx` |
| ~~#235 193-3 The timeline: when each step should finish, against the due date~~ (closed) | Ticket page and stage map, Plans | new `v2/components/workshop-time.tsx` |
| ~~#236 193-4 The kick-off, two ways in, one trigger~~ (closed) | Plans, The ops CLI, Flow map, Ticket page and stage map | `src/cli/ops.ts`, `lib/plan-cli.ts`, `v2/components/flow-map.tsx`, new `lib/kickoff-read.ts`, new `v2/app/api/kickoff/[key]/route.ts`, agents/project-manager.md, agents/task-lead.md |
| ~~#237 193-5 He reshapes the orchestration before approving~~ (closed) | Plans, The ops CLI, Ticket page and stage map | `src/cli/ops.ts`, `lib/plan-cli.ts`, `v2/app/api/plan/[key]/route.ts` |
| ~~#238 193-6 The checks he added run, and the cap holds~~ (closed) | Plans, Build loop and crew, The ops CLI, Flow map | `lib/plan-run.ts`, `lib/plan.ts`, `lib/plan-beat.ts`, `lib/plan-score.ts`, `src/cli/ops.ts`, `lib/loop-git.ts`, `v2/lib/flow.ts` |
| ~~#239 193-7 Auto mode, per ticket~~ (closed) | Plans, Build loop and crew, The ops CLI, Flow map, Ticket page and stage map | `lib/auto.ts`, `lib/crew.ts`, `src/cli/ops.ts`, `lib/plan-beat.ts`, `v2/components/flow-map.tsx`, new `v2/app/api/auto/[key]/route.ts` |

### #195 The PM's Workshop: each epic's roadmap as a Gantt and a tree, done tickets kept as green leaves, and requirement changes from the chat

A PM per epic proposes a roadmap (order, dependencies, dates) that passes the same check as a plan; its Workshop shows the epic's Gantt with done tickets kept green. **On main already:** Closed: 195-0 Design note with HTML wireframes; 195-1 Roadmap rules: an order, dependencies and dates that pass the same check as a plan; 195-2 ops roadmap: the PM proposes, he approves, and Jira is written once; 195-3 The PM's Workshop: the epic's Gantt, with done tickets kept green; 195-4 The roadmap tree, what moved, and Approve/Change.

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#240 195-0 Design note with HTML wireframes~~ (closed) | Plans, Ticket page and stage map | docs/pm-workshop.md |
| ~~#241 195-1 Roadmap rules: an order, dependencies and dates that pass the same check as a plan~~ (closed) | Plans | new `lib/roadmap.ts` |
| ~~#242 195-2 ops roadmap: the PM proposes, he approves, and Jira is written once~~ (closed) | Plans, The ops CLI, Jira tracker | `lib/pm/service.ts`, `src/cli/ops.ts`, new `lib/roadmap-store.ts`, new `lib/roadmap-cli.ts` |
| ~~#243 195-3 The PM's Workshop: the epic's Gantt, with done tickets kept green~~ (closed) | Ticket page and stage map, Plans, Jira tracker, Flow map, App server and shell | `v2/app/t/[dept]/[key]/page.tsx`, `v2/components/flow-map.tsx`, `v2/app/globals.css`, new `v2/components/roadmap-gantt.tsx`, new `v2/app/api/roadmap/[epic]/route.ts`, src/components/pm/timeline.ts, tracker.tsx (V1 Gantt, read) |
| ~~#244 195-4 The roadmap tree, what moved, and Approve/Change~~ (closed) | Ticket page and stage map, Plans | `v2/components/plan-view.tsx`, new `v2/components/roadmap-gantt.tsx` |
| #245 195-5 On the map: the PM's card shows done, in progress and planned, and the red dot | Flow map | `v2/lib/flow-projects.ts`, `v2/lib/flow.ts`, `v2/components/flow-map.tsx` |
| #246 195-6 He changes requirements in the PM's chat, and the roadmap follows | Plans, Reporting chain and reports | new `lib/roadmap-cli.ts`, agents/project-manager.md |

### #257 Director → a PM per epic → builders: a master blueprint of the app, PMs that know each other's plans, and a Director's Workshop

This blueprint; a PM per GitHub epic that reads the others' roadmaps; a hot-file board; the Director's Workshop; and the blueprint kept current as epics merge. **On main already:** Closed: 257-1 The master blueprint, written down from the code; 257-2 PMs know each other's plans: ops roadmap all, and a hot-file board; 257-3 The Director's Workshop: the blueprint live, every epic's lanes, who waits on him.

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#258 257-1 The master blueprint, written down from the code~~ (closed) | docs only | docs/blueprint/ (this) |
| ~~#259 257-2 PMs know each other's plans: ops roadmap all, and a hot-file board~~ (closed) | The ops CLI, Plans, Reporting chain and reports, Store and data model | `src/cli/ops.ts`, new `~/.ops/hot-files.json (data, from this blueprint's hot files)` |
| ~~#260 257-3 The Director's Workshop: the blueprint live, every epic's lanes, who waits on him~~ (closed) | Ticket page and stage map, Flow map, Plans, Reporting chain and reports | – |
| #261 257-4 The blueprint stays current: each epic folds its change in, with history | Plans, Reporting chain and reports, Flow map | docs/blueprint/blueprint.json |

### #288 More kinds of agent, the ones the evidence supports: test writer, strict verifier, security reviewer, integration check, requirements tracer, routed by rule

Checks that bring in outside evidence, routed by rule: a test writer, a strict verifier, a security reviewer, an integration check and a requirements tracer. **On main already:** Closed: 288-1 Check kinds and positions: tests, security, integrate; before a step or after the end; 288-2 A strict verifier: a pass needs evidence per criterion; 288-3 One context file per ticket, in every brief.

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#289 288-1 Check kinds and positions: tests, security, integrate; before a step or after the end~~ (closed) | Plans | `lib/plan-agents.ts` |
| ~~#290 288-2 A strict verifier: a pass needs evidence per criterion~~ (closed) | Build loop and crew, The ops CLI | – |
| ~~#291 288-3 One context file per ticket, in every brief~~ (closed) | Plans, The ops CLI | `lib/plan-issue.ts`, `lib/plan-run.ts`, `lib/plan.ts`, `src/cli/ops.ts`, new `lib/ticket-context.ts` |
| #292 288-4 Routing by rule, and a 3-round cap into triage | Build loop and crew, Plans | – |
| #293 288-5 Test writer: failing tests from the criteria, before the Builder starts | Plans, Build loop and crew | – |
| #294 288-6 Security reviewer, added by path rule, citing file and line | Plans, Build loop and crew | – |
| #295 288-7 Integration check before the merge: the whole stack, the story's criteria, steps side by side | Plans, Build loop and crew | – |
| #296 288-8 Requirements tracer on the plan, before Lannon sees it | Plans | – |

**Open issues outside an epic:** .

## Hot files

Files that many epics share: named by three or more sub-issues of the open epics, or by two or more of those epics. Open sub-issues are in bold; two Builders on one of those at once means a merge fight. This is the seed for 257-2's hot-file board. *Planned* files don't exist on main yet; another sub-issue adds them.

| File | Part | Open | All | Sub-issues | Epics | Commits, 30 days | Lines |
|---|---|---:|---:|---|---|---:|---:|
| `src/cli/ops.ts` | The ops CLI | 0 | 11 | #227 #230 #232 #206 #236 #237 #238 #239 #242 #259 #291 | #192 #193 #195 #257 #288 | 50 | 3,483 |
| `v2/src/app/globals.css` | App server and shell | 0 | 5 | #214 #215 #207 #208 #243 | #190 #193 #195 | 59 | 2,238 |
| `v2/src/app/t/[dept]/[key]/page.tsx` | Ticket page and stage map | 0 | 3 | #232 #208 #243 | #192 #193 #195 | 10 | 116 |
| `v2/src/components/plan-view.tsx` | Plans | 0 | 3 | #216 #208 #244 | #190 #193 #195 | 9 | 245 |
| `v2/src/components/flow-map.tsx` | Flow map | 1 | 6 | #207 #208 #236 #239 #243 **#245** | #193 #195 | 31 | 1,136 |
| `v2/src/lib/flow.ts` | Flow map | 1 | 3 | #207 #238 **#245** | #193 #195 | 16 | 624 |
| `src/lib/docs.ts` | Docs and ink | 0 | 9 | #204 #213 #216 #205 #226 #227 #228 #229 #230 | #190 #192 | 20 | 1,011 |
| `v2/src/components/docs-reader.tsx` | Docs and ink | 0 | 6 | #212 #213 #214 #205 #228 #229 | #190 #192 | 20 | 814 |
| `src/lib/plan.ts` | Plans | 0 | 4 | #206 #207 #238 #291 | #193 #288 | 18 | 498 |
| `v2/src/components/workshop.tsx` | Workshops | 0 | 2 | #232 #208 | #192 #193 | 10 | 271 |
| `v2/src/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` | Docs and ink | 0 | 2 | #213 #226 | #190 #192 | 7 | 35 |
| `src/lib/plan-agents.ts` | Plans | 0 | 2 | #206 #289 | #193 #288 | 6 | 346 |
| `src/lib/plan-run.ts` | Plans | 0 | 2 | #238 #291 | #193 #288 | 6 | 169 |
| `src/lib/report-on.ts` | Reporting chain and reports | 0 | 2 | #217 #231 | #190 #192 | 3 | 412 |
| `v2/src/components/report-on.tsx` | Reporting chain and reports | 0 | 2 | #217 #231 | #190 #192 | 3 | 87 |
| `src/lib/plan-cli.ts` | Plans | 0 | 4 | #206 #233 #236 #237 | #193 | 8 | 401 |
| `src/lib/docs-types.ts` | Docs and ink | 0 | 3 | #227 #228 #229 | #192 | 9 | 141 |

## Keeping it true

`ops blueprint check` says `"ok": true` while every file under `src/lib`, `src/cli` and `v2/src` is in exactly one part, every link's parts and files are there, and every machine's states are still in its source; otherwise it names each mismatch. `ops blueprint fold --by gh#N --what "…" --change <file> --assign <file>=<part>` makes the next version, refusing while any new file has no part. `ops blueprint show --since <n>` says what each version since then added.

How it grows (257-4): an epic's plan proposes its blueprint change (parts added, links changed); on merge the Director folds it in as a new version with a `history` line, and the weekly report says what changed in the architecture.

**Left out:** V1's own pages and components (`src/app`, `src/components`), the skills, `agents/*.md` and `scripts/` sit outside the three folders; they appear only as the outside boxes links land on. 76 smaller import pairs between parts (shared helpers and types) are in `blueprint.json` as `minor_links`, not drawn.

## History

Newest first. Each version is the blueprint read again from the code after PRs merged (`ops blueprint fold`).

- **v4** · 2026-11-29 · gh#290, gh#317, gh#325, gh#320, gh#261 · `2293f41` · PRs #334 #335 #336 #337 #338 #339: gh#290, gh#317, gh#325, gh#320, gh#261: 6 files placed. The hot-file board's list now lives in the blueprint (`board`), still the three #259 named, and the app serves this page at /blueprint.
- **v3** · 2026-11-29 · gh#193, gh#218, gh#263, gh#300, gh#291, gh#289, gh#272, gh#311, gh#244, gh#260, gh#261, gh#310 · `9f7cc5e` · PRs #299 #307 #309 #312 #314 #315 #316 #318 #319 #321 #322 #313 #323 #332: gh#193, gh#218, gh#263, gh#300, gh#291, gh#289, gh#272, gh#311, gh#244, gh#260, gh#261, gh#310: 24 files placed; 1 link added. The Workshops part takes in the Director's Workshop (#260) and auto mode's switch (#239), auto mode's gate is wired, and #272's shared blueprint look sits in the app shell.
- **v2** · 2026-11-29 · gh#261 · `500a95d`: Caught up with main since v1 (34 commits): the Workshops (#193, #195) and the blueprint itself (#261) are parts of their own, 45 source files and 29 tests are placed, and doc-ink-layer.tsx is gone (renamed ink-layer.tsx by #216). New parts: workshop, blueprint.
- **v1** · 2026-11-29 · gh#258 (257-1) · `054b3ce`: First version: 14 parts, every file under src/lib, src/cli and v2/src in one, the links between them, four state machines, and every open epic's sub-issues mapped to parts.
