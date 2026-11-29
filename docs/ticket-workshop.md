# The ticket Workshop (gh#193)

One page per ticket where Lannon puts his attention. It has a formal **kick-off** that starts the
Planner with everything the project manager knows, an **agent graph** of who will do the work,
the **steps**, and a **timeline** against the due date. A **Plan to verify** mark on the task lead (#207: the blinking-blue needs-you LED, since red now means stuck) marks a
plan waiting for him to verify. He can **edit the orchestration** before he approves, and an
**auto mode** runs an approved plan to "PRs ready" without stopping for him.

This is the design note the issue asks for. It has no code. It was read against `main` at
e2bf7e3, Saturday 28 Nov 2026. The wireframes are in
[`ticket-workshop-wireframes.html`](ticket-workshop-wireframes.html): the middle panel, 1512 and
1920, in light and dark, for each state of the page.

It builds on #174 and doesn't redesign it. The plan file, `checkPlan`, `stepState`, the
scheduler, the Reviewer desk, stacking and the per-step scoreboard all stay as built
(`src/lib/plan*.ts`, `v2/src/components/plan-view.tsx`, `plan-score.tsx`,
[`plans-on-the-map.md`](plans-on-the-map.md)). Two issues are being built at the same time, each in
its own worktree:

- **#191** (plan first for Mission Control's own issues, and "Plan this" on any ticket). The
  kick-off is #191's "Plan this" with a payload. Section 2.5 says how the two meet.
- **#190** (ink at every size). The Workshop is one of the HTML views that gets #190's ink layer,
  and its middle-panel and full-page sizes are #190's small view and full view. See section 10.

---

## 1. Where we start from

| Today | File |
|---|---|
| A plan per ticket: steps, `depends_on`, criteria, size, a design picture, revisions, Approve and Change | `src/lib/plan.ts`, `plan-cli.ts`, `plan-store.ts` |
| `ops plan start` opens a Planner with a brief made from Jira, the repo's guides, the playbook and the decision log | `src/cli/ops.ts` `plannerBrief` |
| Steps run as one-item loops, at most `CAP` = 3 at once, critical path first; one Reviewer serves them in turn | `plan-run.ts` (`startSteps`, `CAP`), `plan-desk.ts` |
| A step starts once what it waits on is approved by the Reviewer, stacked on that work | `plan-stack.ts`, `plan-git.ts`, `plan-restack.ts` |
| Each box's state from one function, drawn the same everywhere | `plan.ts` `stepState`, `plan-view.tsx` `PlanGraph`, `DesignPicture`, `PlanStrip`, `PlanCard` |
| The per-step scoreboard (rounds, hours, lines against the estimate, time in the Reviewer's line) | `plan-score.ts`, from #81's `scoreboard.ts` `rowOf` |
| Questions with options and a default; a decision log per ticket | `ask.ts`, `decisions.ts` (#171) |
| A stuck seat goes to its task lead for triage first | `triage.ts`, `loop-cli.ts` (#172) |
| A seat's real terminal in the drawer's slot, colour-coded | `v2/src/components/terminal.tsx` `TerminalPane` (#152) |
| The ticket page: three tabs, Plan, Workspace (the loop) and Stage map | `v2/src/app/t/[dept]/[key]/page.tsx` |
| The plan in the map's middle panel: clicking a planned task lead opens `PlanSlot` | `v2/src/components/flow-map.tsx` |

Three things are missing:

- **A kick-off.** Today the PM types instructions into the task lead's window, and the Planner's
  brief has nothing from the PM.
- **The agents.** The plan shows steps, not who will build them, who checks them, or how many run
  at once.
- **Time.** Nothing says when the plan will be done or whether that's before the due date.

The rule for this design, as in #174: **everything new sits on top of what runs.** The Workshop
draws from `stepState` and the crew file. Checks are seats driven by the same loop commands. Auto
mode is a gate in front of `ping`, not a change to the loop.

---

## 2. The kick-off

### 2.1 Two ways in, one trigger

```
"let's work on ENTAPPS-117"                       the Workshop → Kick off
 in the PM's chat or terminal                       (from the map or /t/legal/ENTAPPS-117)
          │                                                     │
          ▼                                                     ▼
 ops kickoff ENTAPPS-117 --by pm                    POST /api/kickoff/ENTAPPS-117 { words }
   --because "<his words>"                            → ops kickoff ENTAPPS-117 --by workshop
          │                                                     │
          └──────────────────────┬──────────────────────────────┘
                                 ▼
              kickoffPayload(KEY): one reader, the same for both (2.2)
                                 ▼
              ~/.ops/plans/<KEY>.kickoff.json   ← the payload, as sent
                                 ▼
  the task lead's inbox (kind "kickoff")  +  plan-cli.start(c, { kickoff })  → one Planner
```

- **The same payload either way.** `ops kickoff` is the only path. The Workshop's button runs it,
  as `/api/plan/<KEY>` runs `ops plan`. Both call one function, `kickoffPayload(KEY)`, which reads
  every part from disk. Nobody types the context, so the two ways can't differ (AC-1). They differ
  only in `by` (`pm`, `task-lead` or `workshop`) and in his words.
- **The Planner starts by itself.** "The task lead starts a Planner" happens in `ops kickoff`, as
  the task lead's act (`by task lead, on the kick-off from the PM`). It doesn't wait for the task
  lead's model to read its inbox. A trigger that depends on a window being open isn't a trigger.
  The task lead gets the payload in its inbox so it knows what was asked. The log line it writes
  ("Kick-off for ENTAPPS-117 from the PM: …") is parsed by `flow-parse.ts`, so the map shows the
  message travelling PM → task lead → Planner.
- **One Planner.** Each case:
  - *A Planner is already drawing, or a plan waits on him:* a second kick-off starts nothing. His
    new words go to the open Planner as a note ("Lannon also said: …") and are added to the
    payload file as `also`.
  - *The plan is approved and running:* the kick-off is refused with "ENTAPPS-117's plan r2 is
    running: send a Change".
  - *The ticket is already on the build loop:* refused, as `ops plan start` refuses it today.
- **Size doesn't matter.** A kick-off always plans, even below the 3-sub-task bar. It is #191's
  "Plan this" with the payload (Q3).
- **Who may run it.**
  - The project manager, for tickets in its own epic. It uses the same scope check `ops tell`
    uses, so another epic's ticket is refused.
  - The task lead, on its own ticket.
  - The Workshop button. A PM or task lead needs `--because "<his words>"`. The button's words
    are "Lannon pressed Kick off in the Workshop", plus anything he typed in its box.
- **No task lead yet.** Kick off on a ticket with no task lead opens one first (`ops launch <KEY>
  --task-lead`, what the map's Start button runs today), then kicks off (Q2).

### 2.2 The payload's shape and where each part comes from

```ts
// src/lib/kickoff.ts — client-safe type and the pure assembler; kickoff-read.ts gathers the parts (server)
export type Kickoff = {
  key: string;                         // ENTAPPS-117
  at: string;                          // ISO, when it was sent
  by: "pm" | "task-lead" | "workshop"; // who pulled the trigger
  words: string;                       // Lannon's words: --because, or the Workshop's box
  also?: { at: string; by: Kickoff["by"]; words: string }[];   // later kick-offs while the Planner drew
  ticket: { key: string; title: string; status: string; due: string | null; url: string; description: string };
  subtasks: { key: string; title: string; status: string; open: boolean; criteria: string[] }[];
  pm: {
    epic: string | null;               // the project it sits in; null = "No project"
    doc: { title: string; chapter: ChapterId; line: string; at: string; by: string; url: string }[];
    standing: { headline: string; outlook?: Outlook; at: string } | null;
    waiting: { what: string; on: string; from: "doc" | "needs-you" }[];
    decisions: string[];               // #171's decisionLine for each of the last 20
    prs: { repo: string; number: number; title: string; url: string; waits: string }[];
    report: string[];                  // lines of the PM's latest report that name the ticket
  };
  hash: string;                        // a stable hash of ticket + subtasks + pm (cyrb53, pure, so the app and the CLI agree): equal for the same context (AC-1)
};
```

| Part | Read from | Rule |
|---|---|---|
| `ticket`, `subtasks` | Jira, as `plannerBrief` reads it today (`ticketPicture`, `subtasksOfKey`, `parseContract` for criteria) | The same calls, moved into `kickoff-read.ts`; the brief reads the payload, not Jira again |
| `pm.doc` | The project's running doc, `runningDoc(dept, epic)`, the PM's own (`ownerSeat`) | Sections whose `key` is the ticket or one of its sub-tasks, then sections whose title or `line` names it; newest first, at most 8, each its `line` (one line, not the HTML) |
| `pm.standing` | That doc's "Where things stand" (`setStand`) | Its headline and outlook, as the PM last wrote them |
| `pm.waiting` | The doc's standing `waiting` list, and `pings.json` | The doc's items that name the ticket (`docs.ts` `sameItem` refs), and unseen pings with `key` = the ticket |
| `pm.decisions` | `~/.ops/decisions/<KEY>.jsonl` (#171) | `decisionLine` of the last 20, the lines every brief already carries; ask and answer, not the whole record |
| `pm.prs` | `readPrs` (gh, cached two minutes) | `openPrsOf(prs, [KEY, ...subtasks])`, as the ticket page's header does, each with its `waits.why` |
| `pm.report` | The PM's latest `ops report pm <epic>` (`chain.ts` `readReport`) | Lines of `moved`, `next`, `blocked` and `needsLannon` that name the ticket |

- **Nothing in the payload is typed by hand or written by a model.** It is all the PM's own
  records. If the PM knows something that isn't in its doc, the way to say it is
  `ops doc append` first. The PM's instructions get that line (section 9).
- **An empty part is said, not hidden.** For example: "The project manager's doc has nothing on
  this ticket." The Planner should know the PM had nothing to add.
- **Size.** `assemble(parts)` caps each list as above. The rendered section (`kickoffSection`) is at
  most about 4 kB: it leaves out the oldest decisions, then the last doc lines, and says how many.
  The full payload is in the file, and the brief points to it. The hash ignores the order of its lists.

### 2.3 What the Planner's brief gains

`plannerBrief` (`ops.ts`) gets two sections, and nothing else in it changes:

1. **"The kick-off"**, right after the ticket. It has his words, who sent the kick-off, and the
   PM's parts in the order of the table above. Each part has its heading even when it is empty.
2. **"The agents"**, after "How to draw it". It asks the Planner to propose the orchestration
   (section 3) beside the steps and design: how many Builders at once and why, and any checks with
   a brief and criteria. For example, a verifier after a UI step that checks the screens at
   1512 and 1920 in light and dark. Or a second reviewer on a step that touches money, people's
   data or production. It also says what gets refused (section 3.4). The default is no checks and
   a cap that matches how many steps can actually run side by side.

AC-1's test builds the payload from a fixture through both entry points (`--by pm` and the
route's `--by workshop`). It checks that the two hashes are equal and that the Planner's brief
contains the PM's doc lines, the waiting items, the decisions and the PRs.

### 2.4 What the PM's instructions say

`agents/project-manager.md` §4 gains one paragraph:

> When Lannon says "let's work on <KEY>", "kick off <KEY>" or "start <KEY>" for a ticket in your
> epic, run `{ops} kickoff <KEY> --because "<his words>"`. It hands the task lead the ticket, its
> sub-tasks and your context for it: your doc's sections on it, what's waiting, the decisions,
> its PRs, and your latest report's lines. Then it starts the Planner. Put anything you know that
> isn't in your doc there first (`{ops} doc append`). Tell him in one line that the Planner is
> drawing, and that a Plan to verify mark will show on the task lead when the plan is ready for him.

`agents/task-lead.md` gets the same paragraph for its own ticket. Its "A big ticket starts with
a plan" paragraph learns that `ops kickoff` is how a plan starts from now on. `ops plan start`
stays, for a plan with no PM context, and the kick-off calls it.

### 2.5 How it meets #191

#191 adds `ops launch gh#N --plan` for Mission Control's own issues, and "Plan this" on a task
lead below the bar. Both end in `plan-cli.start`. The kick-off doesn't add a second way to start
a Planner. It adds one optional argument, `start(c, b, io, kickoff?)`, which stores the payload
and gives it to the brief.

- **"Plan this" becomes "Kick off".** The button on the task lead's card opens the Workshop's
  kick-off view, with the payload shown before it's sent (wireframe state 1). Pressing Kick off
  there runs `ops kickoff`.
- **Mission Control's own issues** (`gh#N`). The PM is Mission Control's manager
  (`agents/mc-manager.md`), and its doc is Mission Control's running doc. The Workshop for an
  issue shows what #191 runs: one Planner, one Builder working the steps in order on one branch,
  and no shared Reviewer (#191 keeps that Jira-only). The cap is fixed at 1, and checks and auto
  mode aren't offered on issues (Q6), so his rule that he reviews every Mission Control diff in
  GitHub Desktop holds.
- **Order.** Piece 5 (the kick-off) waits for #191 to merge and builds on its `start`. If #191
  renames or moves anything, piece 5 follows it.

---

## 3. The orchestration in the plan file

### 3.1 What it adds

The Planner already proposes steps and a design. Now it also proposes **who runs them**. Most of
that is fixed by how #174 runs, so the plan carries only what can vary:

| Agent | Fixed or proposed | Seat |
|---|---|---|
| The task lead | fixed, one per ticket | `mgr:<KEY>` (today's) |
| The Planner | fixed, one per plan | `seat:<KEY>:planner` (today's) |
| Builders | **the cap is proposed**: 1, 2 or 3 at once; one seat per step, as today | `seat:<KEY>:S<n>:builder` (today's) |
| The Reviewer | fixed, one per ticket, shared in turn (the desk) | `seat:<KEY>:reviewer` (today's) |
| **Checks** | **proposed**: a verifier after a step, or a second reviewer on it | `seat:<KEY>:C<n>:check` (new) |

```ts
// src/lib/plan-agents.ts — client-safe; plan.ts's Plan gains `agents` and `kickoff`
export type CheckId = string;                      // "C1", "C2", … unique in the plan
export type Check = {
  id: CheckId;
  kind: string;                                    // its role, an open list (CHECK_ROLE): verify and review are known (a verifier with its own brief, a second reviewer scoring the step's criteria); researcher, architect, test-writer, security-review… pass as their own names
  after: StepId;                                   // it runs once this step is approved by the Reviewer, on that approved head
  brief: string;                                   // what it does, in words; he can edit it
  criteria: string[];                              // what it passes on; a "review" check starts from the step's own
  blocks: boolean;                                 // true (default): the steps waiting on `after` wait for it to pass too
  by: "planner" | "lannon";                        // who put it there
};
export type Orchestration = {
  runner: "steps" | "one-branch";                  // steps: #174's loops and shared Reviewer; one-branch: a GitHub issue's (gh#191), one Builder in turn, no checks
  cap: 1 | 2 | 3;                                  // Builders at once; replaces CAP for this plan
  checks: Check[];
  why?: string;                                    // the Planner's one line on the shape ("2 at once: S2 and S3 share nothing")
};

// plan.ts
export type Plan = {
  /* … everything #174 has, unchanged … */
  agents?: Orchestration;                          // absent on a plan from before #193: cap 3, no checks (today's behaviour)
  kickoff?: { at: string; by: Kickoff["by"]; hash: string };   // the payload it was drawn from (~/.ops/plans/<KEY>.kickoff.json)
  changes: { at: string; revision: number; note: string; by?: "lannon-edit"; edits?: Edit[] }[];   // an edit (§5) is recorded with what it did
};
```

- **Edges aren't stored.** `agentGraph(plan, run)` draws them from the steps, the cap and the
  checks, as the step graph is drawn from `depends_on`. The picture can't disagree with what runs.
  It's the same reason #174 had no `P-DAG-SYNC`.
- **An old plan reads as today's.** `agentsOf(plan)` gives a plan with no `agents` the runner
  `steps`, cap 3 and no checks, so every plan on disk runs exactly as before. A `gh#<n>` plan (#191)
  reads as `one-branch`, cap 1, no checks, and a check or a cap over 1 on one is refused (`O-RUNNER`, `O-CAP`).

### 3.2 The agent graph, drawn from the plan

```
            ┌──────────┐ kick-off payload ┌──────────┐
   PM ─────▶│ Task lead│─────────────────▶│ Planner  │
            │  ● (dot) │◀── plan r2 ──────│ proposed │
            └────┬─────┘                  └──────────┘
                 │ step brief, as each step may start
     ┌───────────┴────────────┐
┌────┴──────────────┐ ┌───────┴───────────┐      Builders: 2 at once (cap)
│ Builder 1         │ │ Builder 2         │      a lane is a slot; it takes steps in the
│ S1 → S2 → S4      │ │ S3                │      order the timeline's forecast gives (§4)
└────┬──────────────┘ └───────┬───────────┘
     │ diff of Sn             │
     └──────────┬─────────────┘
          ┌─────┴──────┐  approved S2 @head  ┌────────────────────┐
          │ Reviewer   │────────────────────▶│ C1 · verifier      │── passes: S4 may start
          │ S3 · 1 in  │◀── changes ── (to the step's Builder)    │── fails: S2 back to its
          │ line       │                     │ after S2           │   Builder, then review again
          └─────┬──────┘                     └────────────────────┘
                │ approved, PR ready
                ▼
          ┌────────────┐
          │ You: merge │   always his
          └────────────┘
```

- **Nodes.** The task lead, the Planner, a Builder **lane** per slot (cap), the Reviewer, each
  check, and **You** at the end, where the merge is. A lane isn't a seat: each step keeps its own
  Builder seat, as #174 runs it. The lane shows which step's Builder is in that slot now and which
  come next. That matches "3 builders spun up". Clicking a lane opens the terminal of the step
  that is in it (section 6.4).
- **Edges, each labelled with what it carries:**
  - task lead → Planner: the kick-off payload;
  - Planner → task lead: plan r*n*;
  - task lead → a lane: the step brief;
  - a lane → the Reviewer: the diff of S*n*;
  - Reviewer → a lane: changes, drawn as a dashed return;
  - Reviewer → a check: approved S*n* @head;
  - a check → the lane of `after`: fails, drawn dashed;
  - a check → the lanes of the steps that wait on `after`: passes;
  - Reviewer → You: PR ready.
- **Live states.** `agentStates(plan, run)` gives each node one of the step boxes' states, so a
  node and a box can't disagree:
  - a lane takes the state of the step in it (building, in review…);
  - the Planner: drafting, proposed or done;
  - the Reviewer: reviewing S*n* · *k* in line, or idle;
  - a check: waiting, running, passed or failed;
  - You: nothing, "1 PR to merge", or "3 PRs to merge".

  The same breathe animation as the live seat dot shows a node at work. A state is always a word
  as well as a colour.

### 3.3 Where a check runs, and what its verdict does

- **When.** A check starts when its step is approved by the Reviewer (`approved(i)`). It runs on
  that approved head (`rounds.at(-1).head`). Checks don't hold a Builder slot (Q5), and at most
  one runs per step at a time.
- **Where.** It runs in its own worktree, `~/repos/<repo>-<key>-c<n>`, made from the approved head
  with `npm ci`, because a verifier usually runs the app or the tests. It has today's
  `SEAT_DENY`, and its brief says it is read only. The one place it writes is
  `~/.ops/drafts/<KEY>/checks/C<n>/`, for screenshots and notes.
- **Its verdict.** It reports with `ops agent check <KEY> C1 pass|fail --notes "<what it
  found>" --evidence <evidence.json>`. A pass, like the `approved` label, holds only for the head it was
  given. The evidence is required (gh#290, `check-evidence.ts`): one entry per criterion, the command
  and its output or a screenshot, for any kind of check in any place. A pass without it is refused,
  and so is a fail with none. On a `ui` or `route` step the brief has the check run
  `ops agent shoot <KEY> C1 --criterion <n> --url <path>` (`check-shot.ts`). That starts the app from
  the check's worktree on a free port and screenshots the page at 1512 and 1920, light and dark,
  into `~/.ops/drafts/<KEY>/checks/C1/`. It also keeps the browser console and the app's own errors.
  An error in that console refuses a pass, and the console goes to the Builder with the fail.
  - **pass:** the check is done for that head. If it `blocks`, the steps waiting on S*n* may start
    now. `doneForDependents` learns one thing: an approved item whose blocking checks haven't
    passed on its head isn't done yet. That is an addition to `plan.ts`. `build-loop.ts` doesn't
    change.
  - **fail:** S*n* goes back to its Builder as a "changes" round through today's `review()`,
    with notes starting "Check C1 (verifier after S2): …". The Builder fixes it, and the Reviewer
    looks again. The check runs again on the new approved head.
- **A second reviewer** (`kind: "review"`) is a check whose brief is the review sheet. It scores
  the step's criteria (`criteria.ts`), with any criteria he adds. It runs in its own fresh
  conversation after the shared Reviewer, so it is a second look, not a second turn in the desk.
- **Stuck.** A quiet check goes through the same rules and the same triage (#172) as a Builder.
- **The scoreboard.** `plan-score.ts` counts a check's send-backs on their own, as "check rounds",
  never as the Reviewer's. The same rule applies to Mission Control's restack rounds.

### 3.4 What the check refuses

`checkPlan` calls `checkAgents(plan)` after its own rules. These findings join the plan's, under
the same rules: any error refuses, and warnings are shown and kept.

| Rule | Level | Refuses when | Reason given |
|---|---|---|---|
| `O-SHAPE` | error | `agents` isn't `{ cap, checks }`, or a check is missing a field | `C1's criteria isn't a list of text` |
| `O-CAP` | error | the cap isn't 1, 2 or 3 | `the cap is 5: Builders at once is 1, 2 or 3` |
| `O-IDS` | error | a check id isn't `C<n>`, or repeats | `two checks are called C1` |
| `O-AT` | error | a check's `after` isn't a step | `C1 runs after S9, which isn't a step` |
| `O-CRITERIA` | error | a check has no criteria, or only blank ones | `C1 has no criteria: say what it passes on` |
| `O-BRIEF` | error | a check's brief is blank | `C2 has no brief: say what it does` |
| `D-ACYCLIC`, `D-IDS` | error | (today's) a dragged dependency makes a circle, or names no step | `the steps go round in a circle: S2 → S4 → S2` |
| `O-IDLE` | warn | the cap is higher than the most steps that can ever run side by side | `cap 3, but at most 2 steps can run at once: the third Builder never starts` |
| `O-LATE` | warn | the forecast's "PRs ready" is after the Jira due date (§4) | `PRs ready Fri 4 Dec 18:00, after the due date (Thu 3 Dec)` |

The issue's "a cycle or a missing criterion is refused" is `D-ACYCLIC`, `P-CRITERIA` for a step
and `O-CRITERIA` for a check, each tested with its reason text (AC-4).

---

## 4. The timeline and its estimate rule

### 4.1 What we have to estimate from

The #81 scoreboard's rows (`rowOf`) across every ticket's loop and every plan step. As of today,
`~/.ops/crew` has 15 loops and 78 items, and 57 of them have a start and a first "finished":

| Measured (hours) | n | median | p75 |
|---|---|---|---|
| building (start → the Builder's first done) | 57 | 0.33 | 0.87 |
| in review (first done → first approval) | 52 | 0.15 | 0.24 |
| to ready (start → first approval, send-backs included) | 52 | 0.6 | 2.5 |
| Lannon (approval → merge) | 45 | 1.0 | 16.2 |

So a step usually takes under an hour to approve, and the wait on his merge varies most. The
timeline shows both and keeps them apart.

### 4.2 The rule

`forecast(plan, run, pool, now) → { rows, lanes, ready, merged, due }` lives in
`src/lib/plan-time.ts`. It is pure and tested.

```
each step's estimate, to "approved" (to ready):
  pool    = every scoreboard row with hours.ready measured (loops and plan steps, all tickets)
  similar = pool rows of the same size class and the same repo
            size class: the plan's est (S/M/L); for a row with no est, its PR's net lines
            (S ≤ 150, M ≤ 400, L > 400), and a row with neither is in no class
  if similar has fewer than 5 rows: drop the repo; then drop the size; then use the fixed
            fallback S 1h · M 2h · L 4h, labelled "no history"
  bar     = median(similar); whisker = p25 … p75; the review part = median(review) of the same rows
each check: the median of past checks of its kind once 5 exist; until then twice the step's
            review part, labelled "no history yet"

the schedule (the scheduler, simulated):
  the order nextSteps uses (longest chain ahead first, then plan order), the plan's cap,
  one Reviewer (two reviews never overlap: the desk), checks beside it (no slot),
  a step starts when what it waits on is approved and its blocking checks have passed (Q1 (a))
  a started step: its real start; still running: ends at max(now, start + estimate); finished: its real end
  an open must-ask question on a step: that step's bar stops and shows "waits on you"; it isn't guessed

the marks:
  PRs ready = when the last step is approved (and its checks passed): the plan's projected finish
  merged    = PRs ready + his median approval → merge, per PR in stacking order: a lighter second mark,
              "if you merge at your usual pace"
  due       = the ticket's Jira due date (the Gantt's planEnd), drawn as a line; "1 day 4 h to spare" or "late by 6 h"
```

- **Wall clock, all day.** Agents don't keep office hours. Lannon does, and the merge mark is his.
  It moves only by his median, never by a guess about tonight.
- **Lanes.** The simulation says which slot each step builds in. That is the lane the agent graph
  draws (3.2), so hovering a lane lights its rows, and hovering a row lights its lane. One
  function drives both pictures.
- **As steps run,** the solid part of each bar is what happened (start, first done, approval)
  and the hatched part is the estimate. The finish moves as real times replace estimates.
- **Where the numbers come from is shown.** Every bar's tooltip says which rows it used, for
  example "median of 9 M steps in litt, 0.8h (p25 0.4 · p75 1.6)". "No history" is said, never
  hidden: unknown is not zero, the same rule as #81.
- **The pool.** `pool-read.ts` (`readPool`, `poolOf`) reads it from the crew files (32 small JSON
  files) and the PR histories already in the app's cache (`prs.ts` `cachedHistory`, which never
  starts a gh read). It is kept for 60 seconds. A row whose PR history isn't cached has no line
  count (null), so it's sized by its plan step's estimate or left out of the size tiers.
- **A whole ticket** (#195): `ticketEstimate` uses the plan's forecast when it has one, else its open
  sub-tasks one after another, each at the median of items in its repo.

---

## 5. Editable before approve

### 5.1 What he can change

| He does | On the page | The edit |
|---|---|---|
| Adds a verifier after S3 | The "+ check" handle on the Reviewer → S3 edge, or "Add a check" in the inspector | `{ op: "add-check", check: { kind: "verify", after: "S3", brief, criteria, blocks: true } }`; the new check's id is the next `C<n>` |
| Adds a second reviewer on S5 | The same, with kind "second reviewer" | `{ op: "add-check", check: { kind: "review", after: "S5", criteria: <S5's>, … } }` |
| Edits a check's brief or criteria | Click it, then edit in the inspector | `{ op: "check", id, brief?, criteria?, blocks? }` |
| Removes a check | × on its node | `{ op: "remove-check", id }` |
| Changes the Builder cap | Builders at once: 1 · 2 · 3 | `{ op: "cap", cap }` |
| Drags a step's dependency | Drag from S2's right edge onto S4 (S4 waits on S2); drag an arrow off to remove it | `{ op: "depends", step: "S4", depends_on: ["S1", "S2"] }` |

The task lead, the Planner and the shared Reviewer are fixed and can't be removed. He removes
an agent by removing a check or lowering the cap. Steps themselves (titles, criteria, sizes) are
still the Planner's: to change one, he sends a Change, as today.

### 5.2 How an edit is saved

- **Edits pile up, then one save.** In edit mode, every change shows at once on the graph, the
  steps and the timeline. Each is checked as it's made, so a cycle shows its reason the moment he
  drops the arrow. Nothing is saved until he writes a change note and presses "Save as r3".
- **The save.** It is `POST /api/plan/<KEY> { action: "edit", revision: 2, edits, note }`, which
  runs `ops plan edit <KEY> --revision 2 --edits <file> --note "<his note>"`. `plan-cli.edit`
  then:
  1. Refuses unless r2 is the current revision and it is `proposed`. An edit on a picture he
     didn't see is refused, the same rule as Approve. While the Planner is redrawing (`changes`),
     an edit is refused with "the Planner is redrawing r2: edit r3 when it comes".
  2. Applies the edits with `applyEdits(plan, edits)`, which is pure.
  3. Runs `checkPlan`. Any error refuses the save with every reason, and nothing is saved.
  4. Saves the result as **r3**, status `proposed`, with `changes` gaining `{ revision: 2, note,
     by: "lannon-edit", edits }`. r2 is kept as `<KEY>.r2.json`, as for any revision.
  5. Tells the Planner, through its inbox (`plan-change` kind): "Lannon edited r2 into r3: <his
     note>. Start from r3 if he sends a Change." The Planner's window stays closed if it is
     closed.
- **His edit isn't his approval.** After saving r3 he still presses Approve r3. The Plan to verify mark stays
  on until then, with the words "Your r3 · approve to start" (DNT-2).
- **After approval,** edits go through Change, as today. That includes the cap and checks on
  steps that haven't started (Q9).

### 5.3 Approve runs what's drawn

`approve` already pins a revision. On top of that, the scheduler takes the cap from
`plan.agents.cap` (`startSteps(c, p, io, p.agents?.cap ?? CAP)`). The plan beat starts each
check when its step is approved (3.3). AC-4's test:

1. adds a verifier after S2;
2. approves r3;
3. approves S2 at the Reviewer;
4. sees C1's seat start on S2's approved head, and S4 not start;
5. sees C1 pass, and S4 start.

A second test adds an arrow that closes a circle, then deletes a check's criteria. It checks that
each save is refused with its reason and that nothing is written.

---

## 6. The Workshop: one page per ticket

### 6.1 Where it opens

| From | Opens |
|---|---|
| A task lead's card on the flow map, or its Plan to verify mark | the Workshop in the drawer's middle slot, where `PlanSlot` opens today (it replaces `PlanSlot`) |
| "Open full ↗" in the middle panel | `/t/<dept>/<KEY>` |
| The Gantt (a ticket's row), a Needs-you plan line, or a link | `/t/<dept>/<KEY>` |

It replaces the three tabs at `/t/<dept>/<KEY>`:

- **Plan** is now the steps and design view.
- **Workspace**'s panels (branch and worktree, PR and checks, review rounds, report) become the
  **inspector** for a step or a lane. `LoopWorkspace`'s parts are reused, not rewritten.
- **Stage map** moves behind a "Jira stages ↗" link in the header (`?view=stages`). It stays until
  the Workshop covers what it shows (Q10).

**A ticket with no plan** opens the Workshop on its kick-off view (wireframe state 1). It shows
the payload as it would be sent, and Kick off. **A ticket on today's build loop** (no plan) shows
its loop as a one-lane graph: the task lead, one Builder, the Reviewer and You. Its items become
steps in a chain, and the timeline estimates the same way. The three views work for it as well.

### 6.2 The three views, linked

One React component, `Workshop`, in `v2/src/components/workshop.tsx`, takes `size: "panel" |
"page"`. It draws from one read, `GET /api/workshop/<KEY>`, which returns:

```
{ ticket, plan, states, findings, graph, forecast, seats, auto, kickoff }
```

`seats` maps each agent node to its session (`{ ticketId, segmentId, live, state }`), from the
same records the flow map uses. It polls the way the map does: 4 seconds after the last answer,
never while one is on its way, and not while the tab is hidden.

- **The agent graph** (3.2): inline SVG, laid out by a new `layoutAgents` in `plan-layout.ts`,
  in the map's way of drawing (`linkPath` curves). In a page it runs left to right. In the middle
  panel it runs top to bottom, so it fits 400 to 600 px.
- **The steps.** #174's `PlanGraph` and `DesignPicture` exactly as built, beside the agent graph,
  or under it in the middle panel.
- **The timeline** (4): a row per step and a column of hours or days, with today and the due
  date as lines. The finish marks sit on the axis. Built from `forecast`, in the same SVG way.
- **Linked by hover.** One `lit` state: `linked(focus, graph, forecast)` returns the steps, nodes
  and rows to light, and it is pure and tested.
  - Hovering a step lights its lane, the Reviewer while it's in review, its checks, and its row.
  - Hovering a lane lights its steps and their rows.
  - Hovering a check lights its step.
  - Hovering a row lights its step and lane.
  - Keyboard focus does the same, so the linking isn't mouse-only.
- **The inspector.** Clicking a node or a step selects it.
  - *A step:* its criteria, size, PR and rounds (Workspace's panels).
  - *A check:* its brief and criteria, editable in edit mode.
  - *The Planner:* the kick-off payload it was given.
  - *The task lead:* the ticket's log.

### 6.3 Layout at each size

The wireframe page has every state at every size, at the real pixel width.

| | Middle panel (the drawer's slot: 400 to 900 px, 560 by default) | 1512 (a 15" MacBook, the page) | 1920 (a monitor, the page) |
|---|---|---|---|
| Header | Key and title on one line, then the Plan to verify mark and status; actions on a second line (Approve · Change · Edit); Auto on the right; "Open full ↗" | One line: ← Gantt, key, title, plan r2, status, dot, due date, PRs; actions and Auto at the right | The same as 1512 |
| Body | One column that scrolls: agent graph (top to bottom), then steps, then design (folded), then timeline | Two columns: agent graph \| steps and design; the timeline full width under both | Three columns: agent graph \| steps and design \| inspector (560 px, the middle panel's width); the timeline under the first two |
| Clicking a node | Its terminal takes the whole slot, with "← Workshop" (the Chat/Terminal toggle as today) | The right column is tabbed (Steps and design · the thing picked): its terminal opens in a tab there, and the agent graph stays in view | Its terminal opens in the inspector column; nothing else moves |
| Edit mode | The handles; the check form opens under the agent graph; the change note and Save as a bar pinned to the bottom of the slot | The handles; the check form in the right column's tab; the change note and Save in a bar under the header | The same as 1512; the check form in the inspector |

- **No page scroll sideways.** Each picture has a `viewBox`. One that is wider than its box
  scrolls inside its own frame (`.pv-frame`, as #174 does).
- **The look is Console:** square boxes, 1px rules, system fonts, and the `:root` tokens that
  `globals.css` already redefines for dark mode. Plan to verify is #207's `VerifyMark`, the blinking-blue needs-you LED (red now means stuck), and it always has its
  words, "Plan to verify". Auto mode on is `--ok`, with the word "Auto".

### 6.4 A terminal in place (#152)

Clicking a node opens that agent's seat in `TerminalPane` as it is. It uses the same
`/api/term/<ticketId>/<segmentId>` check, the same colour and header, and the same Chat toggle.

- **A lane** opens the Builder of the step in it now.
- **A check** opens its own seat.
- **The Planner** opens its seat.
- **The task lead** opens its seat.
- **The Reviewer** opens the step it's on.

A node whose seat isn't running shows, in the inspector, what it will get when it starts (its
brief and criteria) and "Not running". There's no terminal to show, and no Start button, because
seats start from the plan, not by hand (#174 §2).

---

## 7. The red dot (now #207's Plan to verify mark)

- **When.** The plan is `proposed`, so a revision waits on his approval. `plan.ts` gets one pure
  helper, `toVerify(p) → { revision, since, words } | null`. The words are "Plan to verify" for
  the Planner's revision, and "Your r3 · approve to start" after his own edit.
- **Where.** `flow.ts` puts it on the task lead's seat as `verify`, a few bytes from the plan
  summary it already reads. It is drawn:
  - on the task lead's **card on the flow map**: the mark at the card's corner with "Plan to
    verify", beside the plan strip;
  - on the ticket's **row in the side panel's Gantt tab** (`GanttRow` has its `seat`): the mark
    before the key;
  - on the ticket's line in the **Control room**, if Lannon wants it there too (Q1);
  - in the Workshop's header.

  The Needs-you line #174 already raises ("The plan for … waits on you") stays. It is the same
  fact, and it clears at the same moment.
- **Clicking it** opens the Workshop in the middle panel, on that revision, with the agent graph
  in view and Approve at the top.
- **It clears** when the status leaves `proposed`. Approve makes it `approved`, and Change makes it
  `changes`. Both already call `answered("manager")`, which marks the Needs-you line seen. The
  next poll draws no dot, because the plan file is the only source. AC-2's test proposes a plan,
  checks that `verify` is on the task lead's seat and on its Gantt row, approves, and checks that
  both are gone.

---

## 8. Auto mode, per ticket

### 8.1 What it allows and what it never does

A switch on the Workshop, **off** by default. With auto mode on, a proposed plan with no error is
approved for him (gh#345), and an approved plan runs to "PRs ready" without stopping for him.

| | Off (today's behaviour) | On |
|---|---|---|
| **Plan approval** | His | **Approved for him the moment it's proposed, on that revision, if it has no error, no sub-task left out (P-SUBTASKS-LEFT) and no must-ask open; otherwise his, as off. Other warnings go through, never silently: on the plan, in the decision-log line and in one FYI line in his bell. That line names his switch (`autoWords`) and the revision; the Workshop shows "Approved by Auto"** (gh#345, decided 29 Nov) |
| A step starts | When what it waits on is approved by the Reviewer (already automatic) | The same |
| A step's question that has a default (#171) | Needs you and the bell; the default applies at `--by` | No bell. It goes on the Workshop's "Going with defaults" list and in the decision log; the default applies at `--by` |
| A `--must-ask` question | Needs you; never defaults | **The same: Needs you, never defaults** |
| "Has waited on you a day" re-raise (#115) | Yes | Only for a must-ask question or a PR to merge |
| A stuck seat | The task lead triages (#172); not triaged in 30 min, Lannon is pinged | The task lead triages; at 30 min it's told once more; at 60 min, the stall ping below |
| Triage `escalate` with a question that has a default | Needs you | Defaults at `--by`, like any step question, unless it's a must-ask |
| A `rewrite` or `split` that would drop uncommitted work | A must-ask (#172) | **The same: a must-ask** |
| "S*n* complete · report ready" | A ping | No ping; on the Workshop |
| **Opening a step's PR** | The task lead, on his word (`ops agent merge`, which opens a PR and has never merged one) | The plan beat opens it once the step is approved, its checks have passed and what it's built on is on main. The words are "Auto mode, switched on by Lannon at 14:02 (decision log)". Q8 |
| **"PR #212 ready to merge"** | A ping per PR | **A ping per PR. That's his merge** |
| **Merging** | His | **His. Never by auto mode** |
| A login, or a permission dialog only he can clear | A ping | A ping (it can't go on without him) |
| Nothing moved on the ticket for 3 hours | Nothing | One ping: "Auto mode stalled on ENTAPPS-117: S3 stuck since 14:40, the task lead hasn't settled it" |

So with auto mode on, the pings he can get are a must-ask question, a PR to merge, and a seat that
can't go on without him. Nothing else rings his bell for that ticket. That's AC-5.

**As built in 193-7 (#239):** the switch and the gate, with no PRs. Opening a step's PR under auto
mode is split out and waits on Lannon's explicit yes; until then an approved step waits on his word
as today, and its "approved by the Reviewer, has waited on you" ping goes through. "Not triaged in
30 min" also goes through for now: holding it waits on the stall ping, which isn't run yet.
`pingCase` (auto.ts) places each raised ping on a row from the words its raiser writes; anything
it can't place goes through. `gatePing` (auto-held.ts) wraps the five ping sites (`loopIo` and
`planIo` in ops.ts, the loop, plan and checks beats in crew-beat.ts).

### 8.2 How it's built without touching the loop

- **Its record.** `Crew` gains `auto?: { on: boolean; at: string; by: string; words: string }`.
  It's per ticket, and it can be set before the kick-off.
- **One gate.** `src/lib/auto.ts` has `autoGate(crew, plan, case) → "ping" | "workshop"`, a pure
  table of the rows above (`PING_CASES`), tested row by row. It holds a ping only when `autoOn`: the
  ticket may have auto mode (`autoAllowed`, never a `gh#` issue), the switch is on, and the plan is approved. `ops.ts` wraps the `ping` it hands to `loop-cli`,
  `loop-beat`, `plan-cli` and `plan-beat` with it. A ping the gate holds goes to the ticket's
  Workshop list (`~/.ops/crew/<KEY>.json` `held`), not to `pings.json`. The loop files don't
  change, the same seam #174 used for the desk.
- **PRs.** `plan-beat` gains one step: with auto mode on, it finds each step that is approved,
  has every blocking check passed on its head, has no PR, and is built only on main
  (`prBaseRefusal` is null). For each, it runs `execOps(["agent", "merge", SUB, "--by",
  "task-lead", "--because", autoWords])`. Today's rules still apply: a stale review and a base not
  on main are refused, as for a PR opened by hand. The task lead is told.
- **The switch.** The Workshop calls `POST /api/auto/<KEY> { on }`, which runs `ops auto <KEY>
  on|off --because "Lannon switched auto mode on in the Workshop"`. A PM or task lead may run it
  on his word.
  - Each switch writes a decision-log line through `addDecision`: question "Auto mode on
    ENTAPPS-117", options on and off, the answer, by Lannon, and his words. That records who
    turned it on and when, and every brief's "Already decided" shows it.
  - The switch shows on the map's task lead card as **Auto** next to the plan strip, and in the
    Workshop's header with "on since 14:02, by you".
- **Off mid-run.** From then on, pings are as today. A PR that hasn't opened waits for his word.
  Defaults that already applied stay applied.
- **What can't happen.**
  - Auto mode approves only in `plan-cli.propose`, through `autoHold` and `autoApprove` (gh#345):
    a plan with an error or a sub-task left out, or a must-ask open, waits on him. No beat approves.
  - No code path merges. `gh pr merge` stays in `SEAT_DENY`, and there's no merge in any `Io`.
  - The tests check both: a plan auto mode left for him stays proposed through ten beats, and no
    code on the auto path merges, opens a PR or runs `gh` (`auto-gate.test.ts`).
- **Mission Control's own issues** never take auto mode (Q6). Their PRs stay his to open, after
  he reviews the diff in GitHub Desktop.

---

## 9. What existing files take

Everything below is additive. With no plan, no checks and auto mode off, every path runs as
today.

| File | Change |
|---|---|
| `src/lib/plan.ts` | `Plan.agents?`, `Plan.kickoff?`, `changes[].by/edits`; `checkPlan` calls `checkAgents`; `doneForDependents` learns blocking checks; `toVerify` |
| `src/lib/plan-cli.ts` | `start(…, kickoff?)`; `edit`; `approve` refuses auto words |
| `src/lib/plan-run.ts` | `startSteps` gets the cap from the plan; starting a check when its step is approved |
| `src/lib/plan-beat.ts` | Checks' quiet clocks; auto mode's PR step |
| `src/lib/plan-score.ts` | Check rounds counted apart |
| `src/lib/crew.ts` | `Crew.auto?`, `held?` |
| `src/cli/ops.ts` | `ops kickoff`, `ops plan edit`, `ops agent check`, `ops auto`; `plannerBrief`'s two sections; the gate around `ping` |
| `v2/src/lib/flow.ts`, `flow-map.tsx` | `verify` and `auto` on the task lead's seat; the dot and the Auto tag on its card and its Gantt-tab row; check leaves (`kind: "check"`); the Workshop replaces `PlanSlot` |
| `v2/src/app/t/[dept]/[key]/page.tsx` | The Workshop instead of the tabs |
| `agents/project-manager.md`, `agents/task-lead.md`, `agents/mc-manager.md` | The kick-off paragraph |

New files:

- `src/lib/kickoff.ts`, `kickoff-read.ts`
- `src/lib/plan-agents.ts`
- `src/lib/plan-time.ts`, `pool-read.ts`
- `src/lib/auto.ts`
- `v2/src/components/workshop.tsx`, `workshop-graph.tsx`, `workshop-time.tsx`
- `v2/src/app/api/workshop/[key]`, `api/kickoff/[key]`, `api/auto/[key]`

Every route is off in preview (`OPS_PREVIEW`), as `/api/plan` is. The client components import
only types and pure helpers (`plan.ts`, `plan-agents.ts`, `plan-time.ts`, `plan-layout.ts`),
never the store, git or fs (CLAUDE.md).

---

## 10. Working beside #190 and #191

- **#191.**
  - Piece 5 (the kick-off) starts once #191 has merged. It adds an argument to #191's `start`.
  - "Plan this" on the card becomes "Kick off", which opens the Workshop's kick-off view.
  - `ops launch gh#N --plan` stays #191's. An issue's Workshop shows #191's one-Builder run
    (2.5).
  - Until #191 merges, pieces 1 to 4 touch nothing #191 touches: no `plan-cli.start`, no
    `plannerBrief`, no task lead card button.
- **#190.**
  - #190 puts one ink layer on "a plan's pictures … the ticket page's Plan tab". Once the
    Workshop replaces that tab, the Workshop is the view that gets it.
  - The Workshop marks its blocks the way #190's design note settles: each step box, agent node,
    timeline row and the header are one block each. Then a stroke drawn on the Workshop at 1920
    sits on the same box in the middle panel.
  - The middle panel and the full page are #190's small view and full view, at the same sizes.
    Piece 2 reads #190's note first and uses its block attribute rather than inventing one.
  - Neither issue writes the other's files. If #190's layer lands first, piece 2 adds the
    Workshop to its list of views. If it lands later, #190 adds the Workshop instead of the Plan
    tab.

---

## 11. The build pieces, in order

Each piece is one PR under the 600-line budget, safe to merge on its own, with screenshots of
every screen it changes. The screens are checked at the middle panel, 1512 and 1920, light and
dark.

| # | Piece | Files (mostly new) | Shows | Size |
|---|---|---|---|---|
| 1 | **The rules, pure.** `Orchestration`, `Check`, `Edit`; `checkAgents` and its rules; `applyEdits`; `agentGraph`, `agentStates`, `linked`; `forecast` with the estimate rule and fallbacks; `toVerify`; `autoGate`; the `Kickoff` type and its hash. No wiring. | `plan-agents.ts`, `plan-time.ts`, `auto.ts`, `kickoff.ts`, `plan.ts`, tests | AC-4's refusals and AC-2's rule by unit test | about 550 |
| 2 | **The Workshop, read-only.** `/api/workshop/<KEY>`, `pool-read.ts`; `Workshop` with the agent graph (`layoutAgents`), #174's steps and design, the inspector, hover linking, a terminal in place; it replaces `PlanSlot` and the ticket page's tabs (stages behind a link). | `workshop.tsx`, `workshop-graph.tsx`, `plan-layout.ts`, the route, the page, `flow-map.tsx`, `globals.css` | AC-3 (graph, steps, terminal), AC-6 at 3 sizes × 2 themes | about 580 |
| 3 | **The timeline.** `workshop-time.tsx` from `forecast`: bars, whiskers, actuals, the PRs-ready and merge marks, the due date, the tooltips that name their rows; linked to the other two views. | `workshop-time.tsx`, `pool-read.ts`, tests | AC-3 (timeline, hover), AC-6 | about 350 |
| 4 | **Plan to verify.** `verify` on the task lead's seat; the dot on the card, the Gantt-tab row and the Workshop header; clicking opens the Workshop; it clears on Approve and Change. | `flow.ts`, `flow-map.tsx`, `gantt-tab.tsx`, tests | AC-2 | about 200 |
| 5 | **The kick-off** (after #191 merges). `kickoff-read.ts`; `ops kickoff` with its scope rules; the payload file; `start(…, kickoff)`; the brief's two sections; the task lead's inbox; the log line on the map; `/api/kickoff/<KEY>` and the Workshop's kick-off view; the three agents' paragraphs. | `kickoff-read.ts`, `ops.ts`, `plan-cli.ts`, `flow-parse.ts`, `workshop.tsx`, the route, `agents/*.md`, tests | AC-1 | about 500 |
| 6 | **Editing.** Edit mode (the handles, the cap, dragging a dependency, the check form, the change note, refusals inline); `ops plan edit`; the revision with its note; the Planner told. | `workshop*.tsx`, `plan-cli.ts`, `ops.ts`, `/api/plan`, tests | AC-4 (refused with reasons; saved as r+1) | about 550 |
| 7 | **Checks that run.** The check seat and worktree; `ops agent check`; `doneForDependents` with blocking checks; starting a check on approval; its quiet clock and triage; check leaves on the map; check rounds on the scoreboard; the cap from the plan. | `plan-run.ts`, `plan-beat.ts`, `plan.ts`, `plan-score.ts`, `ops.ts`, `loop-git.ts` (a check worktree), `flow.ts`, tests on a temp repo | AC-4 (a verifier after a step starts when it finishes) | about 550 |
| 8 | **Auto mode.** `Crew.auto`; `ops auto` and the decision-log line; the gate around every `ping`; the held list on the Workshop; the PR step in the plan beat; the stall ping; the switch and the Auto tag; approve's refusal. | `auto.ts`, `ops.ts`, `plan-beat.ts`, `plan-cli.ts`, `crew.ts`, `workshop.tsx`, `flow-map.tsx`, the route, tests | AC-5, DNT-1, DNT-2 | about 450 |

- After piece 2, every ticket has the Workshop, and a planned one shows its agents.
- After 3, it has a timeline. After 4, a proposed plan calls him with a dot.
- After 5, the PM's "let's work on …" starts it all.
- After 6, he can shape the orchestration. After 7, the checks he adds run.
- After 8, an approved plan runs on its own to his merge.

Pieces 1 to 4 can be built while #191 is still open.

---

## 12. Edge cases

| Case | What happens |
|---|---|
| He says "let's work on 117" to the PM and also presses Kick off | One Planner. The second kick-off's words go to it as a note and into the payload's `also` |
| Kick-off on a ticket outside the PM's epic | Refused, with the epic it's in (`ops tell`'s scope rule) |
| Kick-off on a running plan | Refused: "send a Change" |
| The PM's doc has nothing on the ticket | The payload says so; the Planner draws from Jira and the decisions |
| The Planner's window closed while drafting | Today's rules: its conversation resumes on the next wake (`wakePlanner`) |
| He edits while the Planner proposes r3 | His save pinned to r2 is refused: "r3 is on the map now: look at it, then edit r3" |
| He removes the only check after a step that others wait on | Allowed; they then wait only on the Reviewer's approval (Q1 (a)) |
| A check fails three times | It's a send-back each time; the second send-back goes to the task lead's triage (#172), as for the Reviewer's |
| A check can't run (the app won't start in its worktree) | It's stuck with the reason, and goes to triage; its step's dependents wait, since it blocks |
| No history yet (a new repo, or the first L step) | The fixed fallback, labelled "no history"; the tooltip says so |
| No Jira due date | No due line; the finish shows alone, with "no due date in Jira" |
| He merges S3 before S1 with auto mode on | Nothing changes for him: restacking (#174 §4.4) moves S3's dependents; PRs keep opening as their bases reach main |
| Auto mode on, and a step's Builder asks a must-ask question | Needs you, as today; that step's bar shows "waits on you"; other steps go on |
| Auto mode turned on before the kick-off | Kept; it applies once he approves |
| A Mission Control issue (`gh#N`) | Its Workshop shows one Builder; the cap, checks and auto mode aren't offered (Q6) |

---

## 13. Open questions, each with a default (#171 style)

1. **"The tree": where does the Plan to verify mark show?**
   - (a) **the task lead's card on the flow map, the ticket's row in the side panel's Gantt tab, and
     the Workshop header** (recommended: the map is the tree he watches)
   - (b) (a), and the Control room's line for the ticket

   *Default: (a).*
2. **Kick-off on a ticket with no task lead:**
   - (a) **opens the task lead first, then kicks off** (recommended: one press does it)
   - (b) refused with the command to open one

   *Default: (a).*
3. **Kick-off on a small ticket (under 3 open sub-tasks):**
   - (a) **always plans: a kick-off is "plan first"** (recommended: the issue says either way
     starts a Planner, and #191's Plan this is the same)
   - (b) under the bar it goes straight to the build loop

   *Default: (a).*
4. **Where can he add an agent?**
   - (a) **after a step or on a step (a verifier, a second reviewer)** (recommended: each has a clear
     head to look at and a clear verdict)
   - (b) also before a step, such as a researcher whose notes go into the Builder's brief

   *Default: (a).* (b) can come later as a check `kind`.
5. **Does a running check hold a Builder slot?**
   - (a) **no; at most one check per step at once** (recommended: a check reads, and the cap
     bounds Builders)
   - (b) yes, it counts toward the cap

   *Default: (a).*
6. **Auto mode, checks and the cap on Mission Control's own issues:**
   - (a) **not offered** (recommended: his rule that he reviews every Mission Control diff in GitHub
     Desktop first)
   - (b) offered like Jira tickets

   *Default: (a).*
7. **The timeline's finish:**
   - (a) **"PRs ready" is the projected finish, with a lighter "merged at your usual pace" mark**
     (recommended: one is the agents', the other is his)
   - (b) one finish that includes his merges

   *Default: (a).*
8. **With auto mode on, who opens a step's PR?**
   - (a) **the plan beat, once it's approved, checked and built only on main** (recommended: that is
     what "runs to PRs ready" means; the merge stays his)
   - (b) still the task lead on his word, and auto mode only quiets the pings

   *Default: (a).*
9. **Editing after approval:**
   - (a) **not in this issue: a running plan changes through Change, as today** (recommended)
   - (b) the cap and checks on steps not started can be edited directly while it runs

   *Default: (a).*
10. **The stage map:**
    - (a) **kept behind a "Jira stages ↗" link until the Workshop covers it** (recommended)
    - (b) dropped with the tabs

    *Default: (a).*

---

## 14. The acceptance criteria, and which piece shows each

| | Shown by |
|---|---|
| AC-1 | Piece 5: a test that `ops kickoff --by pm` and the route's `--by workshop` build payloads with the same hash from one fixture, start one Planner between them (the second becomes a note), and that the Planner's brief carries the PM's doc lines, waiting items, decisions and PRs. Screenshots of the kick-off view and the map's message. |
| AC-2 | Piece 1: `toVerify` against every status. Piece 4: a test that a proposed plan puts `verify` on the task lead's seat and its Gantt row, and Approve (and Change) takes it off; screenshots of the dot on the card and the row, and the Workshop it opens. |
| AC-3 | Piece 2: the Workshop for a planned ticket with the agent graph and the steps, a node clicked open on its terminal; piece 3: the timeline; a test of `linked` for each hover; screenshots of each. |
| AC-4 | Piece 1: `D-ACYCLIC`, `P-CRITERIA`, `O-CRITERIA` and the rest with their reason text. Piece 6: a test that a save with a cycle or no criterion is refused and writes nothing, and that a good one is r+1 with his note. Piece 7: the temp-repo test in 5.3 (C1 starts when S2 is approved; S4 waits for C1's pass). |
| AC-5 | Piece 8: a run through fake `Io`s with auto mode on, from approval to every step approved and the PRs that can open opened, where the only pings are a must-ask question and "ready to merge"; `autoGate` tested row by row. |
| AC-6 | Every piece: `npm test` and both typechecks; pieces 2 to 6 and 8 checked at the middle panel, 1512 and 1920, light and dark, with screenshots in the PR. |
| DNT-1 | Section 8.2: no merge in any `Io`; `gh pr merge` stays in `SEAT_DENY`; a test that the auto path has no merge. |
| DNT-2 | Sections 5.2 and 8.2: an edit saves a proposed revision, never an approved one; `approve` refuses auto mode's words; a test that a proposed plan stays proposed through ten auto beats. |
