# Mission Control blueprint

The whole app's system design, read from the code on `main` at `054b3ce` (2026-11-29). Version 1. Written for gh#258 (257-1): the Director hands each epic's PM its part of this, and it is how the app is learned as it grows.

- **blueprint.md** (this): the reading version.
- **blueprint.json**: the data. `design` is #174's design-picture shape (`parts`, `links`, `machines`) and passes `checkPlan`'s shape rules, so `plan-view.tsx`'s `DesignPicture` draws it like any plan. Beside it: every part's files, tests, rules and owned `~/.ops` files; each link's reason and the files that carry it; the epics; the hot files; `history`.
- **blueprint.html**: the picture, clickable. Open it in a browser.

**15 parts · 220 source files (34,333 lines) · 106 tests and fixtures · 57 links · 46 `ops` commands · 7 open epics · 39 of 47 sub-issues open.**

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
  end
  subgraph Keepsit["Keeps it"]
    store[("Store and data model")]
    desk["V1 desk helpers"]
  end
  subgraph Outside["Outside"]
    claude["Claude (transcripts, claude -p)"]
    github["GitHub (gh)"]
    jira["Jira Data Center"]
    desktop["WezTerm and tmux"]
    v1["V1 desk (src/app, src/components)"]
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
```

## The parts

The issue named eleven parts. Four more came out of the code: the reporting chain, PRs and scoreboard, the ticket page, and the V1 desk helpers.

| Part | Kind | Files | Lines | Tests | What it is | Owns in `~/.ops` |
|---|---|---:|---:|---:|---|---|
| [Store and data model](#store) | store | 10 | 848 | 7 | Every fact Mission Control keeps is a plain JSON file under ~/.ops. | `tickets/` `projects.json` `events.jsonl` `artifacts/` `summaries/` `branches.json` `playbook.json` |
| [The ops CLI](#cli) | command | 1 | 3,021 | 1 | `ops`, the one command every skill, seat and app button goes through: tickets (create, start, stop, close), sessions (launch, resume, bind), the crew and loop (`ops agent`), plans (`ops plan`), the chain (`ops report`, `ops lead`, `ops tell`), docs (`ops doc`), pings, rules, digests and `ops app`. | `briefs/` `reports/ (delivery reports, via report.ts)` |
| [Heartbeat and field journal](#heartbeat) | module | 11 | 1,531 | 4 | The outside reader. | `tickets/<id>.json journal and changelog (through the store)` `summaries/` |
| [V1 desk helpers](#desk) | module | 11 | 778 | 0 | Server and client helpers that the V1 desk on :3002 (src/app, src/components) uses: Today, the standup, the notes pages, the reMarkable Library and the Stream Deck bus. | `days/` `standups/` |
| [Build loop and crew](#loop) | module | 16 | 2,985 | 14 | How a ticket gets built. | `crew/<KEY>.json` `review-labels.json` |
| [Plans](#plans) | module | 18 | 2,761 | 14 | A big ticket or issue starts with a Planner, not a Builder. | `plans/<KEY>.json (and <KEY>.r<N>.json history)` `drafts/` |
| [PRs and scoreboard](#prs) | module | 8 | 780 | 3 | Every pull request the work opened, across every repo a project works in, from gh only, tied to its ticket by the key in its title or branch. | – |
| [Docs and ink](#docs) | module | 25 | 4,079 | 10 | One running HTML doc per department or project that agents add sections to, instead of a new file per request. | `docs/<dept>/<doc>/ (doc.json, sections, ink.json)` `backups/` |
| [Reporting chain and reports](#chain) | seats | 17 | 2,316 | 10 | Who reports to whom: task leads to their project's PM (or their director), PMs and directors up to the VP, and Lannon can ask any of them. | `reports-chain/` `requests/` `reports/` `reports-on/` `digests/` |
| [Inbox, pings and questions](#inbox) | module | 11 | 1,028 | 3 | Everything that has to reach someone. | `inbox/` `pings.json` `decisions/<KEY>.jsonl` |
| [Terminal, sessions and windows](#terminal) | module | 30 | 3,509 | 24 | Where seats actually run. | `unsent.json` `undelivered.json` `revive.json` `resuming.json` |
| [Flow map](#flowmap) | screen | 23 | 3,753 | 5 | The whole org on one plane: Lannon, the VP, a director per department, each project (Jira epic), each ticket's task lead, and the seats under them, wired as they report, with every message a pulse on its wire. | `sketch.json` `sketch-archive/` |
| [Jira tracker](#tracker) | module | 16 | 2,026 | 4 | The departments' Gantt and board: a 1:1 TypeScript port of LITT's /pm (Hadrian-MTV/litt @ 19d4b1c) that talks to Jira Data Center directly with ~/.ops/jira.token. | `pm-reads.json` `pm-sessions.json` `jira.token / jira.url (read)` |
| [Ticket page and stage map](#ticket) | screen | 12 | 2,192 | 2 | /t/<dept>/<KEY>: one ticket's life cycle. | `manager/<KEY>.json` |
| [App server and shell](#app) | server | 11 | 2,726 | 5 | How V2 is served and framed. | `app/ (release state, update state)` |

### <a id="store"></a>Store and data model

Every fact Mission Control keeps is a plain JSON file under ~/.ops. This part is the model (tickets, segments, journal, projects), the safe way to write a file (whole or not at all, under a lock), and the small shared lists every other part reads: departments, hidden branches, the playbook.

**Rules it keeps**

- A write is atomic (atomic.ts) and read-change-save runs under a lock (lock.ts).
- No database: the inputs (transcripts, git, gh) already live on disk; ~/.ops is the index over them.
- Client components import only types.ts, format.ts, loop.ts and source.ts from here, never store.ts.

**Acted on by:** Heartbeat and field journal (writes), The ops CLI (writes), Build loop and crew (writes), Plans (writes), Reporting chain and reports (writes), Docs and ink (writes), Inbox, pings and questions (writes), Terminal, sessions and windows (writes), App server and shell (writes), V1 desk helpers (reads).

**Open work on it:** 257-2 (#259).

<details><summary>10 files, 7 tests</summary>

- `src/lib/types.ts` (204)
- `src/lib/store.ts` (219)
- `src/lib/atomic.ts` (42)
- `src/lib/lock.ts` (70)
- `src/lib/departments.ts` (145)
- `src/lib/branches.ts` (31)
- `src/lib/playbook.ts` (70)
- `src/lib/format.ts` (32)
- `src/lib/loop.ts` (16)
- `src/lib/source.ts` (19)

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

`ops`, the one command every skill, seat and app button goes through: tickets (create, start, stop, close), sessions (launch, resume, bind), the crew and loop (`ops agent`), plans (`ops plan`), the chain (`ops report`, `ops lead`, `ops tell`), docs (`ops doc`), pings, rules, digests and `ops app`. 46 top-level commands in one file.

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

**Acted on by:** Build loop and crew (calls), Inbox, pings and questions (calls), Flow map (calls).

**Open work on it:** 191-3 (#221), 192-4 (#227), 192-7 (#230), 192-9 (#232), F5 (#206), 193-4 (#236), 193-5 (#237), 193-6 (#238), 193-7 (#239), 195-2 (#242), 257-2 (#259).

<details><summary>1 file, 1 test</summary>

- `src/cli/ops.ts` (3021)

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

**Open work on it:** 192-6 (#229).

<details><summary>11 files, 4 tests</summary>

- `src/cli/heartbeat.ts` (287)
- `src/lib/harvest.ts` (416)
- `src/lib/repo.ts` (90)
- `src/lib/changes.ts` (95)
- `src/lib/segment.ts` (125)
- `src/lib/summarize.ts` (61)
- `src/lib/marks.ts` (68)
- `src/lib/attachments.ts` (51)
- `src/lib/bind.ts` (166)
- `src/lib/ingest.ts` (132)
- `src/lib/claude.ts` (40)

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

- `src/lib/day.ts` (172)
- `src/lib/day-types.ts` (32)
- `src/lib/standup.ts` (224)
- `src/lib/standup-types.ts` (31)
- `src/lib/notes-index.ts` (47)
- `src/lib/note-doc.ts` (85)
- `src/lib/note-titles.ts` (68)
- `src/lib/upload.ts` (25)
- `src/lib/library.ts` (57)
- `src/lib/library-types.ts` (4)
- `src/lib/pad.ts` (33)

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

**Acted on by:** Heartbeat and field journal (beats), The ops CLI (runs), Plans (runs), PRs and scoreboard (reads), Inbox, pings and questions (reads), Flow map (draws), Ticket page and stage map (draws).

**Open work on it:** 191-3 (#221), 193-6 (#238), 193-7 (#239).

<details><summary>16 files, 14 tests</summary>

- `src/lib/build-loop.ts` (380)
- `src/lib/crew.ts` (227)
- `src/lib/crew-beat.ts` (417)
- `src/lib/loop-beat.ts` (274)
- `src/lib/loop-cli.ts` (442)
- `src/lib/loop-git.ts` (129)
- `src/lib/loop-io.ts` (17)
- `src/lib/loop-read.ts` (131)
- `src/lib/criteria.ts` (109)
- `src/lib/triage.ts` (102)
- `src/lib/quiet.ts` (82)
- `src/lib/review-labels.ts` (238)
- `v2/src/components/loop-widget.tsx` (63)
- `v2/src/components/loop-workspace.tsx` (284)
- `v2/src/app/api/loop/[key]/route.ts` (51)
- `v2/src/app/api/crew/[key]/route.ts` (39)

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

A big ticket or issue starts with a Planner, not a Builder. Its plan is steps (each with what it changes, what it waits on, its criteria and size) and a design picture (parts, links, state machines). Lannon approves a revision; then each step runs as its own one-item build loop, up to 3 at once, stacked on the steps it waits on, with one shared Reviewer desk.

**Rules it keeps**

- checkPlan refuses a cycle, a missing depends_on, or a step with no criteria.
- A step over 600 lines is split before it starts (LOC_BUDGET).
- On main and tested but not yet wired into ops or the app: kickoff.ts, auto.ts, plan-time.ts (they wait on #193's sub-issues).

**It acts on**

- **runs** Build loop and crew: Each step is its own one-item build loop on agent/<key>-s<n>. (`lib/plan-run.ts`, `lib/plan-desk.ts`)
- **writes** Store and data model: plans/<KEY>.json and each replaced revision as <KEY>.r<N>.json. (`lib/plan-store.ts`)
- **asks** Inbox, pings and questions: The Planner's question with its default, the approval waiting on Lannon. (`lib/plan-cli.ts`, `lib/plan-beat.ts`)
- **reads** PRs and scoreboard: The plan's scoreboard rows come from scoreboard.ts and each step's PR. (`lib/plan-score.ts`)

**Acted on by:** The ops CLI (runs), Build loop and crew (beats), Flow map (draws), Ticket page and stage map (draws).

**Open work on it:** 190-7 (#216), 191-3 (#221), 192-3 (#226), F5 (#206), F6a (#207), F6b (#208), F8 (#209), 193-1 (#233), 193-2 (#234), 193-3 (#235), 193-4 (#236), 193-5 (#237), 193-6 (#238), 193-7 (#239), 195-0 (#240), 195-1 (#241), 195-2 (#242), 195-3 (#243), 195-4 (#244), 195-6 (#246), 257-2 (#259), 257-3 (#260), 257-4 (#261).

<details><summary>18 files, 14 tests</summary>

- `src/lib/plan.ts` (445)
- `src/lib/plan-agents.ts` (273)
- `src/lib/plan-beat.ts` (93)
- `src/lib/plan-cli.ts` (302)
- `src/lib/plan-desk.ts` (140)
- `src/lib/plan-git.ts` (139)
- `src/lib/plan-restack.ts` (107)
- `src/lib/plan-run.ts` (152)
- `src/lib/plan-score.ts` (93)
- `src/lib/plan-stack.ts` (94)
- `src/lib/plan-store.ts` (45)
- `src/lib/plan-time.ts` (191)
- `src/lib/kickoff.ts` (91)
- `src/lib/auto.ts` (53)
- `v2/src/components/plan-view.tsx` (240)
- `v2/src/components/plan-score.tsx` (73)
- `v2/src/lib/plan-layout.ts` (171)
- `v2/src/app/api/plan/[key]/route.ts` (59)

Tests and fixtures:

- `src/cli/__tests__/ops-plan.test.ts`
- `src/cli/__tests__/ops-stack.test.ts`
- `src/lib/__tests__/auto.test.ts`
- `src/lib/__tests__/kickoff.test.ts`
- `src/lib/__tests__/plan-agents.test.ts`
- `src/lib/__tests__/plan-cli.test.ts`
- `src/lib/__tests__/plan-desk.test.ts`
- `src/lib/__tests__/plan-git.test.ts`
- `src/lib/__tests__/plan-restack.test.ts`
- `src/lib/__tests__/plan-run.test.ts`
- `src/lib/__tests__/plan-score.test.ts`
- `src/lib/__tests__/plan-time.test.ts`
- `src/lib/__tests__/plan.test.ts`
- `v2/src/lib/__tests__/plan-layout.test.ts`

</details>

### <a id="prs"></a>PRs and scoreboard

Every pull request the work opened, across every repo a project works in, from gh only, tied to its ticket by the key in its title or branch. The PRs board sorts them by who they wait on; the retro scoreboard counts review rounds, CI cycles, lines and hours per item from facts already kept.

**Rules it keeps**

- No model writes a number here.
- shipped.ts caches gh for two minutes so the ticket map stays fast.

**It acts on**

- **reads** GitHub (gh): gh only: state, draft, checks, reviews, mergeability. (`lib/prs.ts`, `lib/shipped.ts`)
- **reads** Build loop and crew: Review rounds and CI cycles per item for the scoreboard. (`lib/scoreboard.ts`)

**Acted on by:** Plans (reads).

**Open work on it:** F8 (#209).

<details><summary>8 files, 3 tests</summary>

- `src/lib/prs.ts` (252)
- `src/lib/pr-groups.ts` (37)
- `src/lib/scoreboard.ts` (166)
- `src/lib/shipped.ts` (39)
- `v2/src/components/prs-board.tsx` (187)
- `v2/src/app/prs/page.tsx` (8)
- `v2/src/app/api/prs/route.ts` (48)
- `v2/src/lib/pr-depts.ts` (43)

Tests and fixtures:

- `src/lib/__tests__/pr-groups.test.ts`
- `src/lib/__tests__/prs.test.ts`
- `src/lib/__tests__/scoreboard.test.ts`

</details>

### <a id="docs"></a>Docs and ink

One running HTML doc per department or project that agents add sections to, instead of a new file per request. The Docs tab reads it in a sandboxed frame; Lannon's pen, highlighter and stickies are ink anchored to the blocks they were drawn on; Save as PDF lays it out for the reMarkable. The heartbeat keeps each doc's Jira facts current and snapshots the folder daily.

**Rules it keeps**

- The stored page is never changed by the look: the skin is added on the way out (doc-skin.ts).
- A section's frame has scripts but no same-origin; it can load fonts and images only (doc-frame.ts).
- Ink is merged, never overwritten, when a doc is open in two places (#204).

**It acts on**

- **writes** Store and data model: docs/ (doc.json, sections, ink.json) and backups/, atomic and locked. (`lib/docs.ts`)
- **asks** Inbox, pings and questions: When Lannon ticks an item done (or undone) in a doc, the seat whose report it came from hears it in its inbox. (`lib/docs.ts`)

**Acted on by:** Heartbeat and field journal (beats), The ops CLI (writes), Reporting chain and reports (reads), Flow map (opens).

**Open work on it:** 190-3 (#212), 190-4 (#213), 190-5 (#214), 190-6 (#215), 190-7 (#216), 190-8 (#217), 190-10 (#218), F3 (#205), 192-2 (#225), 192-3 (#226), 192-4 (#227), 192-5 (#228), 192-6 (#229), 192-7 (#230).

<details><summary>25 files, 10 tests</summary>

- `src/lib/docs.ts` (766)
- `src/lib/docs-types.ts` (129)
- `src/lib/doc-brief.ts` (90)
- `src/lib/doc-ink.ts` (238)
- `src/lib/doc-kit.ts` (348)
- `src/lib/doc-pdf.ts` (279)
- `src/lib/doc-skin.ts` (91)
- `src/lib/ink-anchor.ts` (240)
- `src/lib/ink-blocks.ts` (270)
- `v2/src/components/docs-tab.tsx` (203)
- `v2/src/components/docs-reader.tsx` (610)
- `v2/src/components/doc-panel.tsx` (109)
- `v2/src/components/doc-ink-layer.tsx` (287)
- `v2/src/lib/doc-add.ts` (104)
- `v2/src/lib/doc-frame.ts` (57)
- `v2/src/app/docs/page.tsx` (8)
- `v2/src/app/docs/[dept]/[doc]/page.tsx` (9)
- `v2/src/app/docs/waiting/page.tsx` (8)
- `v2/src/app/api/docs/route.ts` (83)
- `v2/src/app/api/docs/search/route.ts` (9)
- `v2/src/app/api/docs/waiting/route.ts` (12)
- `v2/src/app/api/docs/[dept]/[doc]/route.ts` (49)
- `v2/src/app/api/docs/[dept]/[doc]/ink/route.ts` (25)
- `v2/src/app/api/docs/[dept]/[doc]/pdf/route.ts` (26)
- `v2/src/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` (29)

Tests and fixtures:

- `src/lib/__tests__/doc-brief.test.ts`
- `src/lib/__tests__/doc-done.test.ts`
- `src/lib/__tests__/doc-kit.test.ts`
- `src/lib/__tests__/doc-pdf.test.ts`
- `src/lib/__tests__/docs.test.ts`
- `src/lib/__tests__/ink-anchor.test.ts`
- `src/lib/__tests__/ink-blocks.test.ts`
- `src/lib/__tests__/ink-merge.test.ts`
- `v2/src/lib/__tests__/doc-add.test.ts`
- `v2/src/lib/__tests__/doc-frame.test.ts`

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

**Open work on it:** 190-8 (#217), 192-2 (#225), 192-8 (#231), 192-9 (#232), 195-6 (#246), 257-2 (#259), 257-3 (#260), 257-4 (#261).

<details><summary>17 files, 10 tests</summary>

- `src/lib/chain.ts` (143)
- `src/lib/chain-beat.ts` (138)
- `src/lib/requests.ts` (161)
- `src/lib/report.ts` (170)
- `src/lib/report-on.ts` (344)
- `src/lib/digest.ts` (494)
- `src/lib/agents-live.ts` (207)
- `v2/src/components/ask-bar.tsx` (92)
- `v2/src/components/lead.tsx` (66)
- `v2/src/components/report-on.tsx` (75)
- `v2/src/components/control-room.tsx` (248)
- `v2/src/app/org/page.tsx` (19)
- `v2/src/app/api/agents/route.ts` (12)
- `v2/src/app/api/lead/[level]/[scope]/route.ts` (51)
- `v2/src/app/api/requests/route.ts` (46)
- `v2/src/app/api/report/[...path]/route.ts` (29)
- `v2/src/app/api/report-on/route.ts` (21)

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

**Open work on it:** 190-8 (#217).

<details><summary>11 files, 3 tests</summary>

- `src/lib/inbox.ts` (238)
- `src/lib/pings.ts` (73)
- `src/lib/ask.ts` (147)
- `src/lib/decisions.ts` (83)
- `v2/src/lib/inbox.ts` (166)
- `v2/src/components/inbox-panel.tsx` (125)
- `v2/src/components/bell.tsx` (84)
- `v2/src/components/ask-options.tsx` (40)
- `v2/src/app/api/inbox/route.ts` (15)
- `v2/src/app/api/pings/route.ts` (17)
- `v2/src/app/api/answer/route.ts` (40)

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

**Acted on by:** Heartbeat and field journal (beats), The ops CLI (opens), Reporting chain and reports (reads), Inbox, pings and questions (rings), Flow map (opens).

**Open work on it:** none.

<details><summary>30 files, 24 tests</summary>

- `src/lib/tmux.ts` (235)
- `src/lib/surface.ts` (528)
- `src/lib/term-app.ts` (28)
- `src/lib/term-server.ts` (197)
- `src/lib/term-target.ts` (67)
- `src/lib/windows.ts` (117)
- `src/lib/unsent.ts` (87)
- `src/lib/undelivered.ts` (184)
- `src/lib/life.ts` (55)
- `src/lib/revive.ts` (302)
- `src/lib/revive-beat.ts` (128)
- `src/lib/resume-guard.ts` (42)
- `src/lib/shots.ts` (32)
- `src/lib/shot-rules.ts` (19)
- `src/lib/chat-status.ts` (209)
- `v2/src/components/terminal.tsx` (278)
- `v2/src/components/conversation.tsx` (417)
- `v2/src/components/windows-panel.tsx` (58)
- `v2/src/lib/term-pane.ts` (72)
- `v2/src/lib/chat-slice.ts` (43)
- `v2/src/lib/local-only.ts` (11)
- `v2/src/app/api/term/[ticket]/[segment]/route.ts` (24)
- `v2/src/app/api/term/[ticket]/[segment]/shots/route.ts` (26)
- `v2/src/app/api/session/[ticket]/[segment]/route.ts` (144)
- `v2/src/app/api/session/[ticket]/[segment]/status/route.ts` (45)
- `v2/src/app/api/windows/route.ts` (24)
- `v2/src/app/api/unsent/route.ts` (31)
- `v2/src/app/api/undelivered/route.ts` (25)
- `v2/src/app/api/resume/route.ts` (23)
- `v2/src/app/api/files/[ticket]/[...path]/route.ts` (58)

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

**Open work on it:** 190-8 (#217), 191-3 (#221), F6a (#207), F6b (#208), 193-4 (#236), 193-6 (#238), 193-7 (#239), 195-3 (#243), 195-5 (#245), 257-3 (#260), 257-4 (#261).

<details><summary>23 files, 5 tests</summary>

- `src/lib/gh-issues.ts` (59)
- `v2/src/components/flow-map.tsx` (1093)
- `v2/src/lib/flow.ts` (540)
- `v2/src/lib/flow-layout.ts` (151)
- `v2/src/lib/flow-parse.ts` (126)
- `v2/src/lib/flow-projects.ts` (74)
- `v2/src/lib/subtasks.ts` (34)
- `v2/src/lib/people.ts` (47)
- `v2/src/lib/order.ts` (85)
- `v2/src/lib/sketch.ts` (223)
- `v2/src/lib/sketch-archive.ts` (60)
- `v2/src/lib/meeting.ts` (79)
- `v2/src/components/sketch-layer.tsx` (639)
- `v2/src/components/meeting-end.tsx` (150)
- `v2/src/components/gantt-tab.tsx` (103)
- `v2/src/components/branch-filter.tsx` (57)
- `v2/src/components/drawer.tsx` (105)
- `v2/src/app/flow/page.tsx` (8)
- `v2/src/app/api/flow/route.ts` (18)
- `v2/src/app/api/sketch/route.ts` (31)
- `v2/src/app/api/sketch/archive/route.ts` (24)
- `v2/src/app/api/branches/route.ts` (16)
- `v2/src/app/api/launch/route.ts` (31)

Tests and fixtures:

- `src/lib/__tests__/gh-issues.test.ts`
- `v2/src/lib/__tests__/flow.test.ts`
- `v2/src/lib/__tests__/meeting.test.ts`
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

**Open work on it:** 195-2 (#242), 195-3 (#243).

<details><summary>16 files, 4 tests</summary>

- `src/lib/jira.ts` (116)
- `src/lib/pm/jira.ts` (326)
- `src/lib/pm/reads.ts` (51)
- `src/lib/pm/service.ts` (861)
- `src/lib/pm/sessions.ts` (119)
- `src/lib/pm/sources.ts` (33)
- `src/lib/pm/task.ts` (249)
- `src/lib/pm/types.ts` (173)
- `v2/src/components/board.tsx` (34)
- `v2/src/app/page.tsx` (3)
- `v2/src/app/d/[dept]/page.tsx` (11)
- `v2/src/app/api/pm/[...path]/route.ts` (3)
- `v2/src/app/api/pm-sessions/route.ts` (3)
- `v2/src/lib/depts.ts` (23)
- `v2/src/lib/depts-live.ts` (10)
- `v2/src/lib/since.ts` (11)

Tests and fixtures:

- `src/lib/pm/__tests__/reads.test.ts`
- `src/lib/pm/__tests__/service.test.ts`
- `src/lib/pm/__tests__/sessions.test.ts`
- `src/lib/pm/__tests__/task.test.ts`

</details>

### <a id="ticket"></a>Ticket page and stage map

/t/<dept>/<KEY>: one ticket's life cycle. Its story from Jira, its sub-tasks as a tree with their status history, every terminal session aimed at each, the stage map (Needs, Build, Check, Ship on a true calendar), and the tabs for its loop and its plan. The manager agent's judgements (which row each sub-task belongs on) sit in ~/.ops/manager. #193's Workshop will be built here.

**Rules it keeps**

- Everything joins on the Jira key, so the page reads the same whichever Mission Control ticket points at it.
- The lab (/lab) is a fake ticket for designing the map; it is never sent to Jira.

**It acts on**

- **reads** Jira tracker: The ticket's story, sub-task tree and status history from Jira. (`v2/lib/lifecycle.ts`)
- **draws** Build loop and crew: The Loop tab: loop-workspace, large. (`v2/app/t/[dept]/[key]/page.tsx`)
- **draws** Plans: The Plan tab: plan-view and plan-score. (`v2/app/t/[dept]/[key]/page.tsx`)

**Open work on it:** 190-7 (#216), 190-8 (#217), 192-9 (#232), F6b (#208), 193-2 (#234), 193-3 (#235), 193-4 (#236), 193-5 (#237), 193-7 (#239), 195-0 (#240), 195-3 (#243), 195-4 (#244), 257-3 (#260).

<details><summary>12 files, 2 tests</summary>

- `src/lib/manager.ts` (113)
- `v2/src/app/t/[dept]/[key]/page.tsx` (67)
- `v2/src/components/stage-map.tsx` (694)
- `v2/src/components/ticket-map.tsx` (310)
- `v2/src/components/canvas.tsx` (255)
- `v2/src/components/live-map.tsx` (72)
- `v2/src/app/lab/page.tsx` (28)
- `v2/src/lib/lab-ticket.ts` (204)
- `v2/src/lib/map-ticket.ts` (141)
- `v2/src/lib/lifecycle.ts` (117)
- `v2/src/lib/canvas.ts` (155)
- `v2/src/app/api/manager/[dept]/[key]/route.ts` (36)

Tests and fixtures:

- `src/lib/__tests__/manager.test.ts`
- `v2/src/lib/__tests__/canvas.test.ts`

</details>

### <a id="app"></a>App server and shell

How V2 is served and framed. app-serve.ts holds :3010 and hands requests to one `next start` of a built release in v2/.releases/<id>; `ops app update` builds the next one beside it and swaps only when it answers, so a pull on main changes nothing Lannon sees. The shell is the layout, the one top bar, the stylesheet, the status LED table and the hand-over that keeps his place across the one reload an update needs.

**Rules it keeps**

- The live app on :3010 updates only on Lannon's word, from the header's chip; nothing here watches the checkout.
- CLAUDE.md asks for "Console": graphite bar, white workspace, 1px rules, system fonts, no radii. globals.css on main disagrees in two ways: it loads DM Sans and Manrope from Google Fonts, and it has 205 border-radius rules.

**It acts on**

- **writes** Store and data model: Release and update state under ~/.ops/app. (`lib/app-release.ts`)

**Acted on by:** The ops CLI (builds).

**Open work on it:** 190-5 (#214), 190-6 (#215), F6a (#207), F6b (#208), 195-3 (#243).

<details><summary>11 files, 5 tests</summary>

- `src/cli/app-serve.ts` (203)
- `src/lib/app-release.ts` (188)
- `v2/src/app/layout.tsx` (19)
- `v2/src/app/globals.css` (1961)
- `v2/src/components/nav.tsx` (153)
- `v2/src/components/status-dot.tsx` (10)
- `v2/src/lib/status-dot.ts` (26)
- `v2/src/lib/app-version.ts` (36)
- `v2/src/lib/view-keep.ts` (45)
- `v2/src/lib/shared.ts` (50)
- `v2/src/app/api/app/route.ts` (35)

Tests and fixtures:

- `src/cli/__tests__/ops-app.test.ts`
- `src/lib/__tests__/app-release.test.ts`
- `v2/src/lib/__tests__/app-version.test.ts`
- `v2/src/lib/__tests__/shared.test.ts`
- `v2/src/lib/__tests__/status-dot.test.ts`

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

### #189 Mission Control stops reloading under him

Serve V2 as a production build on :3010 and update only when he presses Update. **On main already:** The build-and-swap server and `ops app update` (557f268, #211).

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#210 189-2 Update keeps his place in the doc, the ticket page and the terminal~~ (closed) | App server and shell, Docs and ink, Terminal, sessions and windows, Ticket page and stage map | `v2/lib/view-keep.ts`, `v2/components/docs-reader.tsx`, `v2/components/doc-panel.tsx`, `v2/components/terminal.tsx` |
| ~~#211 189-3 Only his word updates the app: the rule lives in the repo~~ (closed) | The ops CLI, App server and shell | `src/cli/ops.ts` |

### #190 Ink that stays on its words at every size

Ink hooks on the block it was drawn over, so a page reflows in the middle panel and the marks follow; one ink layer for any HTML view. **On main already:** Anchors (ink-anchor.ts), block positions (ink-blocks.ts, doc-frame.ts), and ink merge by mark (#204).

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#204 F1 Ink is never lost when the doc is open in two places~~ (closed) | Docs and ink | `lib/docs.ts`, `lib/doc-ink.ts`, `v2/components/doc-ink-layer.tsx`, `v2/app/api/docs/[dept]/[doc]/ink/route.ts` |
| #212 190-3 An inked page reflows in the middle panel, and the marks follow their words | Docs and ink | `lib/ink-anchor.ts`, `v2/components/docs-reader.tsx`, `v2/components/doc-ink-layer.tsx` |
| #213 190-4 Old ink shows where it did | Docs and ink | `lib/docs.ts`, `v2/components/docs-reader.tsx`, `v2/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` |
| #214 190-5 Marks too small to read become margin ticks | Docs and ink, App server and shell | `v2/components/docs-reader.tsx`, `v2/components/doc-ink-layer.tsx`, `lib/ink-anchor.ts`, `v2/app/globals.css` |
| #215 190-6 The pen draws, a finger scrolls | Docs and ink, App server and shell | `v2/components/doc-ink-layer.tsx`, `v2/app/globals.css` |
| #216 190-7 One ink layer for any view, starting with the plan | Docs and ink, Plans, Ticket page and stage map | `lib/docs.ts`, `v2/components/doc-ink-layer.tsx`, `v2/components/plan-view.tsx`, `v2/components/plan-score.tsx`, new `lib/ink-store.ts`, new `v2/app/api/ink/[...view]/route.ts`, new `v2/components/ink-layer.tsx (rename of doc-ink-layer.tsx)`, `v2/components/workshop.tsx` (planned) |
| #217 190-8 Ink on the Report on… preview carries into the doc on Add | Reporting chain and reports, Docs and ink, Flow map, Inbox, pings and questions, Ticket page and stage map | `lib/report-on.ts`, `v2/components/report-on.tsx`, `v2/components/doc-panel.tsx`, `v2/components/meeting-end.tsx`, `v2/components/inbox-panel.tsx`, `v2/components/stage-map.tsx` |
| #218 190-10 The PDF follows the blocks, and the three sizes are proven end to end | Docs and ink | `lib/doc-pdf.ts`, new `v2/e2e/ink.spec.ts` |

### #191 See how an agent will tackle it: plan first for Mission Control's own issues

A big GitHub issue starts with a Planner, and "Plan this" works on any ticket. **On main already:** gh#N plan keys (#219), `ops launch gh#N --plan` (#220), Plan this on a small Jira ticket (#222).

| Sub-issue | Parts | Files it names |
|---|---|---|
| ~~#219 191-1 A plan's key can be a GitHub issue~~ (closed) | Plans, Build loop and crew, The ops CLI | `lib/plan.ts`, `lib/plan-store.ts`, `lib/crew.ts`, `lib/plan-cli.ts`, `src/cli/ops.ts` |
| ~~#220 191-2 ops launch gh#N --plan, "Plan first" in the app, big issues plan by default~~ (closed) | The ops CLI, Flow map, Inbox, pings and questions | `src/cli/ops.ts`, `lib/gh-issues.ts`, `v2/app/api/launch/route.ts`, `v2/lib/flow.ts`, `v2/components/flow-map.tsx`, `v2/lib/inbox.ts` |
| #221 191-3 Approve hands the steps to the issue's Builder in order | Plans, The ops CLI, Build loop and crew, Flow map | `src/cli/ops.ts`, `lib/plan-beat.ts`, `lib/crew-beat.ts`, `v2/lib/flow.ts`, new `lib/plan-issue.ts` |
| ~~#222 191-4 "Plan this" on a small Jira ticket's task lead~~ (closed) | Flow map, Plans | `v2/components/flow-map.tsx`, `v2/app/api/plan/[key]/route.ts` |

### #192 One reporting framework: every write-up has the same parts

Every write-up (ticket, project, department) has the same eight parts in the same order, read from the same facts; his edits win. **On main already:** The design note, docs/one-reporting-framework.md (#223).

| Sub-issue | Parts | Files it names |
|---|---|---|
| #205 F3 A section changes in front of him, with no page reload | Docs and ink | `lib/docs.ts`, `v2/app/api/docs/[dept]/[doc]/route.ts`, `v2/components/docs-reader.tsx`, `v2/components/doc-ink-layer.tsx` |
| ~~#223 192-0 Design note for the framework~~ (closed) | Docs and ink | – |
| ~~#224 192-1 Every write-up has the same eight parts, in the same order~~ (closed) | Docs and ink | new `lib/framework.ts` |
| #225 192-2 The facts behind each part, read the same way everywhere | Reporting chain and reports, Docs and ink | new `lib/framework-facts.ts` |
| #226 192-3 A planned ticket's doc section shows its live step graph and design | Docs and ink, Plans | `lib/docs.ts`, `v2/app/api/docs/[dept]/[doc]/s/[sid]/route.ts`, new `v2/lib/plan-svg.ts` |
| #227 192-4 One living write-up per ticket, project and department | Docs and ink, The ops CLI | `lib/docs-types.ts`, `lib/docs.ts`, `src/cli/ops.ts` |
| #228 192-5 His edits win; the agent suggests beside them | Docs and ink | `lib/docs-types.ts`, `lib/docs.ts`, `v2/components/docs-reader.tsx`, `v2/app/api/docs/[dept]/[doc]/route.ts` |
| #229 192-6 Thursday snapshots, by name, in the history | Docs and ink, Heartbeat and field journal | `lib/docs.ts`, `lib/docs-types.ts`, `src/cli/heartbeat.ts`, `v2/components/docs-reader.tsx` |
| #230 192-7 He edits a part by telling the agent in its terminal | The ops CLI, Docs and ink | `src/cli/ops.ts`, `lib/docs.ts`, agents/*.md (four) |
| #231 192-8 "Report on…" fills the write-up instead of adding a dated section | Reporting chain and reports | `lib/report-on.ts`, `v2/components/report-on.tsx` |
| #232 192-9 A ticket's completion report and its ticket page show the same parts | Ticket page and stage map, Reporting chain and reports, The ops CLI | `v2/app/t/[dept]/[key]/page.tsx`, `src/cli/ops.ts`, new `v2/components/workshop.tsx (from #208)`, agents/task-lead.md |

### #193 The ticket Workshop

A formal kick-off, the plan's agent graph and timeline, a red dot to verify, orchestration he can edit before approving, and auto mode. **On main already:** Piece 1, the rules only (b35f46d): kickoff.ts, auto.ts, plan-agents.ts, plan-time.ts and their tests. Nothing in ops or the app calls kickoff, auto or plan-time yet.

| Sub-issue | Parts | Files it names |
|---|---|---|
| #206 F5 The plan says who runs it: runner, Builder cap and extra checks | Plans, The ops CLI | `lib/plan-agents.ts`, `lib/plan.ts`, `lib/plan-cli.ts`, `src/cli/ops.ts` |
| #207 F6a A red "Plan to verify" dot on the task lead, the issue leaf and the Gantt row | Flow map, Plans, App server and shell | `lib/plan.ts`, `v2/lib/flow.ts`, `v2/components/flow-map.tsx`, `v2/components/gantt-tab.tsx`, `v2/app/globals.css` |
| #208 F6b The Workshop shell: one page per ticket, also used for the PM's epic | Ticket page and stage map, Plans, Flow map, App server and shell | `v2/app/t/[dept]/[key]/page.tsx`, `v2/components/plan-view.tsx`, `v2/components/flow-map.tsx`, `v2/app/globals.css`, new `v2/components/workshop.tsx`, new `v2/app/api/workshop/[key]/route.ts` |
| #209 F8 How long things take: one estimate rule for steps and tickets | Plans, PRs and scoreboard | `lib/plan-time.ts`, new `lib/pool-read.ts` |
| #233 193-1 The kick-off payload and the auto-mode gate, as rules | Plans | `lib/kickoff.ts`, `lib/auto.ts`, `lib/plan-cli.ts` |
| #234 193-2 The agent graph: who's on each step, live, with a click to its terminal | Ticket page and stage map, Plans | `v2/lib/plan-layout.ts`, new `v2/components/workshop-graph.tsx`, `v2/components/workshop.tsx` (planned), `v2/app/api/workshop/[key]/route.ts` (planned) |
| #235 193-3 The timeline: when each step should finish, against the due date | Ticket page and stage map, Plans | new `v2/components/workshop-time.tsx`, `v2/components/workshop.tsx` (planned), `v2/app/api/workshop/[key]/route.ts` (planned) |
| #236 193-4 The kick-off, two ways in, one trigger | Plans, The ops CLI, Flow map, Ticket page and stage map | `src/cli/ops.ts`, `lib/plan-cli.ts`, `v2/components/flow-map.tsx`, new `lib/kickoff-read.ts`, new `v2/app/api/kickoff/[key]/route.ts`, `v2/components/workshop.tsx` (planned), agents/project-manager.md, agents/task-lead.md |
| #237 193-5 He reshapes the orchestration before approving | Plans, The ops CLI, Ticket page and stage map | `src/cli/ops.ts`, `lib/plan-cli.ts`, `v2/app/api/plan/[key]/route.ts`, `v2/components/workshop.tsx` (planned), `v2/components/workshop-graph.tsx` (planned) |
| #238 193-6 The checks he added run, and the cap holds | Plans, Build loop and crew, The ops CLI, Flow map | `lib/plan-run.ts`, `lib/plan.ts`, `lib/plan-beat.ts`, `lib/plan-score.ts`, `src/cli/ops.ts`, `lib/loop-git.ts`, `v2/lib/flow.ts` |
| #239 193-7 Auto mode, per ticket | Plans, Build loop and crew, The ops CLI, Flow map, Ticket page and stage map | `lib/auto.ts`, `lib/crew.ts`, `src/cli/ops.ts`, `lib/plan-beat.ts`, `v2/components/flow-map.tsx`, new `v2/app/api/auto/[key]/route.ts`, `v2/components/workshop.tsx` (planned) |

### #195 The PM's Workshop: each epic's roadmap as a Gantt and a tree

A PM per epic proposes a roadmap (order, dependencies, dates) that passes the same check as a plan; its Workshop shows the epic's Gantt with done tickets kept green. **On main already:** Nothing yet.

| Sub-issue | Parts | Files it names |
|---|---|---|
| #240 195-0 Design note with HTML wireframes | Plans, Ticket page and stage map | docs/pm-workshop.md |
| #241 195-1 Roadmap rules: an order, dependencies and dates that pass the same check as a plan | Plans | new `lib/roadmap.ts` |
| #242 195-2 ops roadmap: the PM proposes, he approves, and Jira is written once | Plans, The ops CLI, Jira tracker | `lib/pm/service.ts`, `src/cli/ops.ts`, new `lib/roadmap-store.ts`, new `lib/roadmap-cli.ts` |
| #243 195-3 The PM's Workshop: the epic's Gantt, with done tickets kept green | Ticket page and stage map, Plans, Jira tracker, Flow map, App server and shell | `v2/app/t/[dept]/[key]/page.tsx`, `v2/components/flow-map.tsx`, `v2/app/globals.css`, new `v2/components/roadmap-gantt.tsx`, new `v2/app/api/roadmap/[epic]/route.ts`, src/components/pm/timeline.ts, tracker.tsx (V1 Gantt, read) |
| #244 195-4 The roadmap tree, what moved, and Approve/Change | Ticket page and stage map, Plans | `v2/components/plan-view.tsx`, new `v2/components/roadmap-gantt.tsx`, `v2/components/workshop.tsx` (planned) |
| #245 195-5 On the map: the PM's card shows done, in progress and planned, and the red dot | Flow map | `v2/lib/flow-projects.ts`, `v2/lib/flow.ts`, `v2/components/flow-map.tsx` |
| #246 195-6 He changes requirements in the PM's chat, and the roadmap follows | Plans, Reporting chain and reports | new `lib/roadmap-cli.ts`, agents/project-manager.md |

### #257 Director → a PM per epic → builders: a master blueprint

This blueprint; a PM per GitHub epic that reads the others' roadmaps; a hot-file board; the Director's Workshop; and the blueprint kept current as epics merge. **On main already:** Nothing yet (this is 257-1).

| Sub-issue | Parts | Files it names |
|---|---|---|
| #258 257-1 The master blueprint, written down from the code | docs only | docs/blueprint/ (this) |
| #259 257-2 PMs know each other's plans: ops roadmap all, and a hot-file board | The ops CLI, Plans, Reporting chain and reports, Store and data model | `src/cli/ops.ts`, new `~/.ops/hot-files.json (data, from this blueprint's hot files)` |
| #260 257-3 The Director's Workshop: the blueprint live, every epic's lanes, who waits on him | Ticket page and stage map, Flow map, Plans, Reporting chain and reports | – |
| #261 257-4 The blueprint stays current: each epic folds its change in, with history | Plans, Reporting chain and reports, Flow map | docs/blueprint/blueprint.json |

**Open issues outside an epic:** #248 Mission Control's issues as epics on the map (Flow map); #201 Hover a seat on the map to see what it's working on (Flow map, Reporting chain and reports); #151 Keep working when the laptop closes: hand builder sessions to QM and back (Terminal, sessions and windows, Flow map).

## Hot files

Files that more than one open sub-issue names (three or more sub-issues, or two or more epics). Two Builders on one of these at once means a merge fight. This is the seed for 257-2's hot-file board. *Planned* files don't exist on main yet; another sub-issue adds them.

| File | Part | Open subs | Sub-issues | Epics | Nov commits | Lines |
|---|---|---:|---|---|---:|---:|
| `src/cli/ops.ts` | The ops CLI | 11 | #221 #227 #230 #232 #206 #236 #237 #238 #239 #242 #259 | #191 #192 #193 #195 #257 | 28 | 3,021 |
| `v2/src/components/workshop.tsx` (planned) | Ticket page and stage map | 9 | #216 #232 #208 #234 #235 #236 #237 #239 #244 | #190 #192 #193 #195 | 0 | – |
| `v2/src/app/globals.css` | App server and shell | 5 | #214 #215 #207 #208 #243 | #190 #193 #195 | 32 | 1,961 |
| `v2/src/lib/flow.ts` | Flow map | 4 | #221 #207 #238 #245 | #191 #193 #195 | 9 | 540 |
| `v2/src/app/t/[dept]/[key]/page.tsx` | Ticket page and stage map | 3 | #232 #208 #243 | #192 #193 #195 | 3 | 67 |
| `v2/src/components/plan-view.tsx` | Plans | 3 | #216 #208 #244 | #190 #193 #195 | 2 | 240 |
| `src/lib/docs.ts` | Docs and ink | 8 | #213 #216 #205 #226 #227 #228 #229 #230 | #190 #192 | 10 | 766 |
| `v2/src/components/flow-map.tsx` | Flow map | 6 | #207 #208 #236 #239 #243 #245 | #193 #195 | 17 | 1,093 |
| `v2/src/components/docs-reader.tsx` | Docs and ink | 6 | #212 #213 #214 #205 #228 #229 | #190 #192 | 11 | 610 |
| `v2/src/components/doc-ink-layer.tsx` | Docs and ink | 5 | #212 #214 #215 #216 #205 | #190 #192 | 3 | 287 |
| `src/lib/plan-beat.ts` | Plans | 3 | #221 #238 #239 | #191 #193 | 1 | 93 |
| `v2/src/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` | Docs and ink | 2 | #213 #226 | #190 #192 | 5 | 29 |
| `src/lib/report-on.ts` | Reporting chain and reports | 2 | #217 #231 | #190 #192 | 1 | 344 |
| `v2/src/components/report-on.tsx` | Reporting chain and reports | 2 | #217 #231 | #190 #192 | 1 | 75 |
| `src/lib/plan-cli.ts` | Plans | 4 | #206 #233 #236 #237 | #193 | 3 | 302 |
| `src/lib/plan.ts` | Plans | 3 | #206 #207 #238 | #193 | 10 | 445 |
| `src/lib/docs-types.ts` | Docs and ink | 3 | #227 #228 #229 | #192 | 5 | 129 |
| `v2/src/app/api/workshop/[key]/route.ts` (planned) | Ticket page and stage map | 3 | #208 #234 #235 | #193 | 0 | – |

## Keeping it true

Every file under `src/lib`, `src/cli` and `v2/src` is in exactly one part. This prints nothing while that holds:

```sh
node -e 'const b=require("./docs/blueprint/blueprint.json"),c={};
for(const p of b.parts)for(const f of [...p.files.map(x=>x.path),...p.tests])c[f]=(c[f]||0)+1;
const all=require("child_process").execSync("git ls-files src/lib src/cli v2/src").toString().trim().split("\n");
for(const f of all)if(c[f]!==1)console.log(c[f]?"twice":"missing",f);
for(const f in c)if(!all.includes(f))console.log("gone",f)'
```

How it grows (257-4): an epic's plan proposes its blueprint change (parts added, links changed); on merge the Director folds it in as a new version with a `history` line, and the weekly report says what changed in the architecture.

**Left out:** V1's own pages and components (`src/app`, `src/components`), the skills, `agents/*.md` and `scripts/` sit outside the three folders; they appear only as the outside boxes links land on. 51 smaller import pairs between parts (shared helpers and types) are in `blueprint.json` as `minor_links`, not drawn.

### History

- **v1** · 2026-11-29 · gh#258 (257-1) · `054b3ce`: First version: 14 parts, every file under src/lib, src/cli and v2/src in one, the links between them, four state machines, and every open epic's sub-issues mapped to parts.
