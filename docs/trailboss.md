# Trailboss in Mission Control

Trailboss (Hadrian-MTV/cowboy-scripts `trailboss/`, plan in Hadrian-MTV/cowboy-trailboss-planning
`plans/trailboss-1/plan.md`) is Hadrian's AI SDLC orchestrator: a planner turns a problem into
small steps, a non-LLM daemon launches one executor per step and runs the review loop off
GitHub, and a retro scores how it went. Mission Control already does much of the same work its
own way (task leads, the build loop, the heartbeat). This page is the map between the two, and
what Mission Control takes from Trailboss: the ideas, ported to Mission Control's stack, not a
second copy of the system. Each "Take" below is one leaf issue, one PR.

Read on 8 Nov 2026, against cowboy-scripts `main`.

## The two, side by side

| Trailboss | Mission Control | |
|---|---|---|
| Planner (frontier model, grills the user, writes the plan) | Task lead / project manager (advise, hand out on Lannon's word) | Same seat; MC's has no plan file |
| Plan: `plan.md` + `steps/NNN-*.md`, a DAG of steps | A Jira ticket and its sub-tasks; order from Jira Blocks links (`orderOf`) | MC's plan lives in Jira |
| Step contract: acceptance criteria, interfaces, do-not-touch, LOC budget, profile | `Acceptance criteria` and `Do not touch` headings in a Jira sub-task or issue (criteria.ts) | Done (#80) |
| Orchestrator: launchd daemon, every 120 s, no LLM | The heartbeat, every 10 min, no LLM (`src/cli/heartbeat.ts`) | Same idea |
| Executor: one per step, own branch and worktree, OpenCode | Builder seat: one per ticket, items in turn on `agent/<key>` (build-loop.ts) | MC chose fewer agents (#70) |
| Judge: scores a PR against its step's criteria | Reviewer seat | Scores each criterion (#80) |
| Events in (`events/*.json`), inbox out (`inbox/<step>/<seq>-*.md`), doorbell | Crew log, `ops tell` typing into the window, Needs you | MC types the message itself |
| Human review = PR labels, polled; auto-merge on the approve label at head SHA | Lannon merges by hand; PRs page shows who a PR waits on (#77) | **Gap** |
| Stuck: 90 min quiet → nudge, +30 → blocked + triage | Stuck = logged out, echo loop, prompt (agents-live.ts) | **Gap**: no "quiet too long" |
| Escalation: vuln / blocked / failed → triage session | Ask Lannon in the chat | Fine as is |
| Model by capability profile, ranked, price table | Claude, one model | Later |
| Retro: scoreboard per step (rounds, CI cycles, LOC vs budget, hours) | Review rounds kept per item, never totalled | **Gap** |
| Atomic writes, O_EXCL locks, state.json the one truth | `fs.writeFileSync` straight over the file | **Bug**: 67 torn reads in the log |
| Sessions: aoe / herdr, read the pane | WezTerm, read the pane (surface.ts) | Same idea |

## Rules worth adopting as written

- **BR-4** "One step == one executor agent == one Jira ticket == one PR == one branch/worktree
  == one repo. Two agents never share a branch or worktree." Mission Control already holds
  this per ticket (one branch for the loop); issues on this repo get one each (`ops launch gh#N`).
- **BR-5** "PRs are <=600 net LOC added and <=600 net LOC deleted, excluding generated code";
  a step estimated at 510–690 is split before it starts.
- **BR-9** "The user's GitHub review reaches the executor without any LLM polling GitHub."
- **TE-25** "Never act on the wake message's text alone; the inbox file is the source of truth."
- **TE-19** Executors never review, approve or label their own PR.
- **Stuck** 90 minutes with nothing new is a nudge; 30 more is blocked and goes to someone.

## What Mission Control takes, in order

1. **Atomic writes** · done 8 Nov (`src/lib/atomic.ts`) (Trailboss `lib/atomic.ts`, `lib/lock.ts`). Every `~/.ops` JSON file is
   written to a temp file and renamed into place, so a reader never sees half a file.
   Fixes the "Unexpected end of JSON input" crashes. Small, no behaviour change.
2. **PR size budget** (BR-5) · done 8 Nov (`src/lib/prs.ts` sizeOf). The PRs page and each leaf show a PR's net lines against 600
   (gh's additions/deletions, generated files left out), and flag one over budget. Facts only.
3. **Quiet-too-long** (stuck detection) · done 8 Nov (`src/lib/quiet.ts`, in loop-beat). A seat with an item in flight and nothing new for 90
   minutes gets one nudge; 30 more and it's in Needs you as stuck, with what it last did.
4. **Review by label** (BR-9) · #79 (`src/lib/review-labels.ts`, in loop-beat). Lannon puts
   `changes-requested` on a PR in GitHub; the heartbeat reads the PR (one gh call, no LLM), writes
   his comments into the Builder's inbox and moves the item back to changes on the same PR. Red
   checks on the head and a conflict with main reach the Builder the same way, each fact once.
   Once the Reviewer approves the fix, it's pushed to that PR and the label comes off (Lannon's
   go-ahead, 10 Nov: pushing yes, merging never). `approved` at the current head, green, no open
   threads squash-merges only on a repo he turns on himself (`ops labels automerge <repo> on`;
   off everywhere by default); a push after it makes it stale and it comes off. The labels go on
   a repo with `ops labels create <repo>`, only when Lannon says.
5. **Step contract on an item** · done 12 Nov (`src/lib/criteria.ts`). `ops agent hand` reads the
   `Acceptance criteria` and `Do not touch` headings from the sub-task's description onto the
   item, and warns when there are none. Both seats' briefs list them. The Reviewer scores each
   one (`--criterion "AC-1 pass: <evidence>"`; pass, fail or n/a, evidence required, JR-3), and
   approve is refused while one fails or isn't scored (JR-4). A do-not-touch path the diff
   touches is found from the changed files, not by the model, and a pass on it has to name the
   file. The round keeps the commit it reviewed. A commit after an approval makes it stale, and
   no PR opens from it (JR-2). n/a criteria go to Lannon. The workspace shows the sheet on the
   item. An issue session (`ops launch gh#N`) gets the issue body's two headings the same way.
6. **Scoreboard** · #81: per ticket, every item's review rounds, CI cycles, LOC against budget, and
   hours to ready and to merge; a line per ticket on the PRs page and in the retro report.
7. **Inbox files, not typing** (TE-25) · #82: the heartbeat writes each event to a file the seat
   reads and acks, and the window only gets a one-line doorbell. A message can't be lost to a
   busy input box, and the record of what a seat was told is a file, not a transcript.
8. **Trailboss plans on the map** (read-only) · #83. Once Trailboss runs on this Mac, every plan in
   `~/.trailboss/<slug>/state.json` draws as a branch: steps as leaves with their status and
   PR, the DAG as wires. Mission Control shows it; Trailboss keeps running it.

Not taken: OpenCode and aoe/herdr (Mission Control runs Claude Code in WezTerm), the Confluence
FSpec, model ranking by capability (one model today; revisit with #70), Bun.
