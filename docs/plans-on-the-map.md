# Plans on the map (gh#174)

A big ticket gets a **Planner** first. It writes a plan: the steps, what each one waits on, and
a design picture. Lannon sees the plan on the flow map and in the chat, and approves it or
sends it back with a note. Only then do **Builders** start, one per step, each in its own
worktree. Steps that don't wait on each other run at the same time, at most 3 at once. One
Reviewer takes the steps' diffs in turn. A small ticket runs exactly as it does today.

This is the design note the issue asks for. There is no code yet. Read against `main` at
db2ce1c, 25 Nov 2026. It borrows from Trailboss (`Hadrian-MTV/cowboy-scripts` `trailboss/`:
`lib/validate/rules/plan.ts`, `rules/dag.ts`, `lib/launch-gate.ts`, `templates/plan.md` §9)
and supersedes #83.

It builds on #171 (questions with options and a default, and the decision log), which is being
built at the same time in its own worktree. Wherever the Planner asks Lannon something or reads
what's been decided, it uses #171's `Ask` record (`src/lib/ask.ts`) and decision log
(`src/lib/decisions.ts`, `decidedLines`). Nothing here redesigns those. #172 (triage before
Lannon) applies to a stuck Planner and to every stuck step the same way it applies to a stuck
loop item.

---

## 1. Where we start from

| Today | File |
|---|---|
| One `Loop` per ticket: one branch `agent/<key>`, one worktree, a Builder seat and a Reviewer seat, sub-tasks as items taken one at a time in Jira rank order | `src/lib/build-loop.ts` |
| Every command (`hand`, `done`, `review`, `merge`, `close`, `ask`, `tell`, `wake`), with the outside world passed in through `Io` | `src/lib/loop-cli.ts` |
| The heartbeat's watcher: merges, closed windows, quiet → nudge → stuck, waiting on Lannon, review by label, telling the task lead | `src/lib/loop-beat.ts`, wired up in `src/lib/crew-beat.ts` |
| Branch and worktree: made from `origin/main`, reset to main after a squash merge, `prBaseRefusal` (a PR always goes against main) | `src/lib/loop-git.ts` |
| Each item's step contract: criteria and do-not-touch, scored by the Reviewer | `src/lib/criteria.ts` |
| The map: a task lead card with the loop ring (`LoopWidget`) and two seat leaves, Builder and Reviewer | `v2/src/lib/flow.ts`, `v2/src/components/flow-map.tsx`, `loop-widget.tsx` |
| "Depth" ordering from Blocks links (longest chain of waits, loops reported) | `v2/src/lib/order.ts` |

What's missing is a design step anyone sees before the work, dependencies between sub-tasks,
and more than one Builder on a ticket.

The rule for the whole design: **a step is a loop.** Each step gets today's `Loop` with one
item (its sub-task), its own Builder seat, its own branch and its own worktree. The same
`loop-cli` commands and the same `beatLoop` run it. Everything new sits above the loop:

- the plan;
- the scheduler that decides which step starts;
- the Reviewer desk that shares one Reviewer among the steps;
- the restacking of branches that depend on each other.

That is DNT-1 in practice (section 9 lists the few additive changes the loop files take).

---

## 2. When a ticket gets a Planner (the bar)

```
ops agent hand <SUB> on a ticket with no loop and no plan
        │
        ├─ under the bar ─────────────▶ today's path, untouched (crew.loop, one Builder, one Reviewer)
        │
        └─ big ───────────────────────▶ refused: "ENTAPPS-221 is big (5 open sub-tasks):
                                         it starts with a Planner. ops plan start ENTAPPS-221 --because …"
```

- **Big** means 3 or more open sub-tasks, or the task lead says so (`ops plan start <KEY>`
  works on any ticket; starting a Planner is the task lead saying so).
- The bar is checked **only on a ticket with no loop and no plan**. A ticket already on the
  loop keeps running as it is, whatever its size, so nothing in flight changes under anyone.
- `ops plan skip <KEY> --because "<his words>"` puts a big ticket on today's path when Lannon
  says it doesn't need a plan. It's recorded as `crew.plan.skipped`, and `hand` then works as
  today. (Open question Q4.)
- On a planned ticket, `ops agent hand` is refused once the plan exists. Before approval:
  "nothing is built until Lannon approves the plan". After approval: "S2 starts by itself
  when S1 is approved". For a sub-task that isn't in the plan: "not in plan r2: Change the
  plan to add it". The scheduler is the only thing that starts a step.

The task lead's instructions (`agents/task-lead.md`) gain one paragraph: on a big ticket, Lannon's
"go" means `ops plan start <KEY> --by task-lead --because "<his words>"`, not `hand`.

---

## 3. The plan file

### 3.1 Where it lives

- `~/.ops/plans/<KEY>.json` is the current plan, keyed by the Jira ticket, as the loop is.
- `~/.ops/plans/<KEY>.r<N>.json` holds each earlier revision, kept when a newer one replaces it,
  so the Change history can be read later. The map and the chat only ever show the current file.
- It's written atomically (`atomic.ts`) and only by `ops plan …`. The Planner never writes the
  plan file itself: it writes a draft to `~/.ops/drafts/<KEY>/plan.json` and runs
  `ops plan propose <KEY> --file …`, which checks the draft and refuses it or saves it.

The plan file is the Planner's work and Lannon's approval. Running the plan (step loops, the
Reviewer desk) is crew state and lives in the ticket's crew file (section 4.1), under the same
lock and rebase as the loop does today.

### 3.2 Its shape

```ts
// src/lib/plan.ts — client-safe types and pure rules (no node imports)
export type StepId = string;                       // "S1", "S2", … unique in the plan

export type PlanStep = {
  id: StepId;
  title: string;                                   // what it delivers, in words Lannon would use
  subtask: string | null;                          // the Jira sub-task it is; null = to be created on approve (Q2)
  changes: string[];                               // files or areas it changes: "src/lib/plan.ts", "the flow map's task lead card"
  depends_on: StepId[];                            // the steps it waits on ([] = can start at once)
  criteria: string[];                              // acceptance criteria: each one a command or check and the result expected
  do_not_touch?: string[];                         // paths or areas it must leave alone (criteria.ts reads paths out of these)
  size: { est: "S" | "M" | "L"; loc?: number };    // rough size; loc against the 600 budget (BR-5)
};

export type Part = { id: string; label: string; kind: "file" | "module" | "route" | "ui" | "store" | "cli" | "seat" | "external"; steps?: StepId[] };
export type Link = { from: string; to: string; label?: string };            // "writes", "reads", "calls", "draws"
export type Machine = { of: string; start: string; states: string[]; moves: { from: string; to: string; on: string }[] };

export type Plan = {
  key: string;                                     // ENTAPPS-221
  revision: number;                                // 1, 2, … a Change makes the next one
  status: "drafting" | "proposed" | "changes" | "approved";
  written: string;                                 // ISO, when this revision was proposed
  summary: string;                                 // two or three sentences: what the plan builds and why
  steps: PlanStep[];
  design: { parts: Part[]; links: Link[]; machines: Machine[] };
  questions: string[];                             // ids of #171 Asks the Planner raised for this plan (their answers are in the decision log)
  approved: { at: string; revision: number; words: string } | null;
  changes: { at: string; revision: number; note: string }[];   // every Change Lannon sent, newest last
  refused?: { at: string; findings: Finding[] };   // the Planner's last proposal that the check refused, for the map to say why
};
```

The status moves like this:

```
drafting ──propose (check passes)──▶ proposed ──Approve──▶ approved
   ▲                                    │
   └───────── Change (note) ◀───────────┘       (approve pins a revision: approving r2 when r3 exists is refused)
```

A proposal the check refuses changes no status. Its findings go to `refused` and back to the
Planner. Once a plan is approved, the steps it runs are fixed: a later Change may edit steps
that haven't started, and is refused if it removes or rewrites one that has (Trailboss's
launched-edit rule). Approval never defaults. A plan is always a must-ask in #171's sense,
because nothing builds until he says so.

### 3.3 An example

```json
{
  "key": "ENTAPPS-999", "revision": 2, "status": "proposed", "written": "2026-11-25T17:40:00Z",
  "summary": "Adds a filter for matter type to My Legal Requests. The API learns the filter first, then the list and the saved views use it.",
  "steps": [
    { "id": "S1", "title": "The requests API filters by matter type", "subtask": "ENTAPPS-1001",
      "changes": ["src/app/api/requests/route.ts", "src/lib/requests.ts"], "depends_on": [],
      "criteria": ["npm test: requests.test.ts filters by one type and by several", "GET /api/requests?type=nda returns only NDAs"],
      "size": { "est": "S", "loc": 120 } },
    { "id": "S2", "title": "The list shows a matter-type filter", "subtask": "ENTAPPS-1002",
      "changes": ["src/components/requests-list.tsx"], "depends_on": ["S1"],
      "criteria": ["Picking NDA shows only NDAs, at 1512 px and 1920, light and dark"],
      "do_not_touch": ["src/lib/requests.ts"], "size": { "est": "M", "loc": 260 } },
    { "id": "S3", "title": "Saved views remember the filter", "subtask": null,
      "changes": ["src/lib/views.ts"], "depends_on": ["S1"],
      "criteria": ["npm test: views.test.ts round-trips a view with a type filter"], "size": { "est": "S", "loc": 90 } }
  ],
  "design": {
    "parts": [
      { "id": "api", "label": "GET /api/requests", "kind": "route", "steps": ["S1"] },
      { "id": "list", "label": "Requests list", "kind": "ui", "steps": ["S2"] },
      { "id": "views", "label": "Saved views", "kind": "store", "steps": ["S3"] }
    ],
    "links": [ { "from": "list", "to": "api", "label": "reads" }, { "from": "list", "to": "views", "label": "saves to" } ],
    "machines": []
  },
  "questions": ["q_m3x9a1"], "approved": null,
  "changes": [ { "at": "2026-11-25T16:58:00Z", "revision": 1, "note": "Saved views are their own step, not part of the list" } ]
}
```

### 3.4 The check (AC-2)

`checkPlan(plan, ctx) → Finding[]` is pure and lives in `src/lib/plan.ts`. A finding is
`{ rule, level: "error" | "warn", step?, text }`. Any error refuses the proposal, and the
refusal names every error in one line each. Warnings are shown and saved, but don't refuse.

| Rule | Level | Refuses when | Reason given |
|---|---|---|---|
| `P-SHAPE` | error | the JSON isn't a plan: steps isn't a list, a step has no id or title, a list holds something that isn't text | `S2's criteria isn't a list of text` |
| `P-IDS` | error | an id is empty, repeats, or isn't `S<n>` | `two steps are called S2` |
| `D-IDS` | error | a `depends_on` names something that isn't a step (Trailboss D-IDS) | `S3 waits on S9, which isn't a step` |
| `D-ACYCLIC` | error | the steps go round in a circle, including a step that waits on itself (Trailboss D-ACYCLIC) | `the steps go round in a circle: S2 → S4 → S2` |
| `P-CRITERIA` | error | a step has no criteria, or only blank ones | `S3 has no acceptance criteria` |
| `P-STEPS` | error | the plan has no steps | `the plan has no steps` |
| `P-SUBTASK` | error | a step names a sub-task that isn't this ticket's, or two steps name the same one | `S2 and S5 are both ENTAPPS-1002` |
| `P-DESIGN` | error | a link or a part's `steps` names a part or step that doesn't exist; a machine's move names a state it doesn't list | `the link list → cache names a part that isn't drawn` |
| `P-LAUNCHED` | error | a revision after approval removes or rewrites a step that has started | `S1 is already building: a Change can't rewrite it` |
| `P-OVERLAP` | warn | two steps with no path between them (so they may run at once) both name the same file in `changes` | `S2 and S3 both change src/lib/views.ts but don't wait on each other: they'll conflict` |
| `P-SIZE` | warn | a step's `loc` is over 600, or estimated L with no `loc` (BR-5) | `S2 is estimated at 720 lines: split it` |
| `P-SUBTASKS-LEFT` | warn | an open sub-task of the ticket is in no step | `ENTAPPS-1004 is in no step: it won't be built` |

The cycle check is the depth walk from `order.ts`, which already detects loops, with the cycle's
path recorded so the reason can name it. The rules are tested one by one in
`src/lib/__tests__/plan.test.ts`.

Trailboss also has a rule that its drawing and its step table agree (`P-DAG-SYNC`). We don't need
it, because the step graph is drawn from `depends_on` and from nothing else. The picture can't
disagree with the table. That is the reason the plan is JSON and not markdown with a mermaid block.

---

## 4. Steps as loops, worktrees and stacked branches

### 4.1 What the crew file holds

```ts
// crew.ts: Crew gains one optional field, beside `loop` (a ticket has one or the other, never both)
plan?: {
  revision: number;                    // the approved revision this run follows
  planner: Seat;                       // seat:<KEY>:planner, its window and session (resumable for a Change)
  steps: Record<StepId, Loop>;         // one Loop per started step, made by the scheduler
  desk: Desk;                          // the one Reviewer, shared (section 5)
  cap: number;                         // Builders at once, default 3
  stacks: Record<StepId, Stack>;       // what each step's branch is built on (4.4)
  skipped?: { at: string; because: string };   // Lannon said this big ticket doesn't need a plan
};
```

A step's `Loop` is made with today's `newLoop`, with two names changed (section 9): branch
`agent/<key>-s<n>` (`agent/<key>/s<n>` would clash with the ref `agent/<key>`), and seat ids
`seat:<KEY>:S<n>:builder`. The Reviewer is ticket-wide: `seat:<KEY>:reviewer`. The worktree
is `~/repos/<repo>-<key>-s<n>`. Each step loop holds exactly one item, the step's sub-task.

When a Builder in a step window runs `ops agent done ENTAPPS-1002`, `ops` resolves the
sub-task to its step and hands `loop-cli.done` a view of the crew with that step's loop in it
(`{ ...crew, loop: crew.plan.steps.S2 }`). That view shares the crew's `log` array, so log lines
land in the one log. Every `loop-cli` command and its checks (criteria sheet, stale review, PR
base, report validation) run unchanged.

### 4.2 Which step starts, and when (AC-3)

```
on Approve, on a step's approval by the Reviewer, on a merge, and every beat:

  for each step with no loop yet, in order (longest chain still ahead of it first, then plan order):
      every step it waits on is "done for its dependents" ──no──▶ waiting
              │ yes
      Builders at work < cap ──────────────────────────────no──▶ ready (waits for a slot)
              │ yes
      make its branch and worktree (4.3) → newLoop → enqueue its sub-task → wake its Builder
```

- **"Done for its dependents"** means the Reviewer approved it (`approved` or `pr-open`), it
  merged, or its Builder closed it as already done. A step closed as *blocked*, or whose PR was
  closed without merging, is stuck. The steps waiting on it stay waiting, and it goes to triage
  (#172). Unblocking on the Reviewer's approval, not on the merge, is what lets the graph move
  while PRs wait on Lannon. It also means dependents build on branches that aren't merged yet,
  which section 4.4 handles. (Open question Q1: merge-only unblocking is the simpler and slower
  alternative.)
- **A Builder at work** is a step in `building`, `changes` or `in review`. A step frees its slot
  when the Reviewer approves it: its Builder window closes, and the seat's session is kept, so
  a send-back later resumes the same conversation (today's `wake`). A send-back from GitHub
  (#79) takes a slot again. When none is free, it goes first in line, ahead of new steps.
  So at most 3 Builder windows are open at once, plus the Reviewer, plus the task lead.
- **Order among ready steps.** The step with the longest chain of steps still waiting behind it
  goes first, the critical path (Trailboss's launch depth). Ties go in plan order.
- **One writer.** Starting steps (`ops plan next <KEY>`) runs under the crew file's lock and
  never starts a step that already has a loop. `ops plan approve` and `ops agent review … approve`
  on a step call it at once, so dependents start within seconds, not at the next 10-minute beat.
  The beat calls it too, as a backstop. The beat starts steps through `execOps(["plan", "next",
  KEY])`, the same way it wakes seats today, because the CLI owns briefs and worktrees.

### 4.3 A step's branch and worktree

The base is made once, when the step starts:

| The step waits on | Its branch starts from |
|---|---|
| nothing | `origin/main` (as `ensureWorktree` does today) |
| steps that have all merged | `origin/main` |
| one step not merged yet | that step's approved head (`rounds.at(-1).head`, the commit the Reviewer approved) |
| several steps, some not merged | the first unmerged step's approved head, then `git merge --no-edit` of each other unmerged step's approved head (and `origin/main` if a dependency has merged), committed as Mission Control |

- **The base is the loop's `base`.** `reviewerBriefLoop` already shows the Reviewer
  `git diff <base>...HEAD`, so a stacked step's review shows only that step's own work, not
  the commits it was built on. That comes free from the loop as it is.
- **If the steps it waits on don't merge cleanly**, the merge is aborted and nothing starts.
  The step is stuck ("S2 and S3 don't merge cleanly: src/lib/views.ts") and goes to the task
  lead's triage (#172). The likely fix is a Change to the plan. `P-OVERLAP` warns about this at
  propose time, so Lannon sees the risk before he approves.
- **Packages.** A new worktree gets its own `node_modules` the way issue worktrees do today
  (`needsInstall` and `npm ci` before Claude starts, gh#87). That's three `npm ci` runs at most
  at once, so it costs disk and a minute, not a dialog.
- **Clean-up.** A step's worktree is removed once its PR merges and its loop has nothing left,
  exactly as `crew-beat`'s reset does now.

### 4.4 Stacked branches and how they merge (DNT-2)

Every step gets **its own PR, against main, opened on Lannon's word, merged by Lannon.** Three
ways were weighed:

| | One PR per step, against main, opened once its dependencies merge | One PR per step against its dependency's branch (a GitHub stack) | One PR for the whole ticket |
|---|---|---|---|
| Review on GitHub | per step, small | per step | one huge diff, past the 600 budget |
| Merge order | the plan's order; GitHub never sees a stale base | breaks with squash merges: a child PR keeps its parent's pre-squash commits (the LITT #82 stale-base merge) | n/a |
| Fits today's rules | `prBaseRefusal` already enforces it | fights `prBaseRefusal` | loses per-step review and the scoreboard |
| **Chosen** | **yes** | no | no |

How it runs:

1. A step whose dependencies are all merged works like today's item: the Reviewer approves it,
   the task lead opens its PR on Lannon's word (`ops agent merge <SUB>`), and Lannon merges.
2. A step approved while something it's built on hasn't merged yet waits. The map says
   "approved · its PR opens after S1's #212 merges". `ops agent merge` on it is refused by
   today's `prBaseRefusal` ("based on work that isn't on main yet (agent/entapps-999-s1)"),
   with the plan's clearer reason in front of it.
3. **Restacking.** When something a step is built on changes, the step is moved onto the new
   base with `git rebase --onto <new base> <old base> <branch>`. That happens when the
   dependency squash-merges (the new base is `origin/main`) or when it gets new commits that the
   Reviewer approves again (the new base is its new approved head). After a squash merge, this
   replays only the step's own commits, which is the standard recipe for a stack.
   - *The step is building or fixing:* nothing moves under a working Builder. Its next
     `ops agent done` restacks first (the worktree is clean by then, since `done` refuses a
     dirty one). If that conflicts, the rebase is aborted and `done` is refused with the
     command for the Builder to run and resolve itself (seats may rebase locally; SEAT_DENY only
     stops a push).
   - *The step is approved or waiting for a PR:* the beat restacks it. If the patches are the
     same (`git range-diff old-base..old-head new-base..new-head` pairs every commit as equal),
     the approval carries over. That's recorded as a new approved round by Mission Control on the
     new head ("restacked onto main after #212 merged; same patches, approval carried"), so
     `staleReview` stays true to what was reviewed. If the patches differ or the rebase
     conflicts, the step goes back to its Builder as a "changes" round with that reason, using
     the existing `review()`, and its Reviewer looks again after.
4. **After its PR opens**, a step is an ordinary open PR. A conflict with main, or being behind
   it, goes back to the Builder through #79's review by label, as today.

Nothing here merges. A plan's approval is not a merge approval: each PR still waits on his word.

---

## 5. The Reviewer desk: one Reviewer for every step

There is one Reviewer seat per ticket. It looks at one step at a time, and a fresh conversation
per step keeps each review a real second look, as today, where the Reviewer is fresh per item.

```ts
type Desk = {
  seat: Seat;                                   // seat:<KEY>:reviewer: the one window, when open
  on: StepId | null;                            // the step it's reviewing now
  since: string | null;
  line: { step: StepId; at: string; note?: string; msg?: Msg }[];   // steps waiting for it, oldest first
  sessions: Record<StepId, string>;             // each step's own review conversation, for its later rounds
};
```

- **How it plugs in, without changing the loop.** When a step's Builder says done,
  `loop-cli.done` calls `wake(c, "reviewer", item, io, note, msg)`, as today. Before the call,
  the step loop's `seats.reviewer` is filled from the desk: the desk's window if it's on this
  step, else none; that step's own session. After the call, it's written back. The step's `Io`
  routes the Reviewer:
  - If the desk is free, or already on this step, `spawn`, `resume` and `tell` go through, and
    the desk is now on this step.
  - Otherwise the wake is put on the desk's line, with its note and inbox message, and nothing
    opens.
- **When the desk frees.** It frees when the step it's on gets its verdict: `changes` sends the
  step back to its Builder, and an approval ends it. The Reviewer's window closes, and the
  step's session is kept in `sessions`. The next step in line is woken with the exact note and
  message that were held for it. A step that comes back for another round rejoins the line at
  the end and resumes its own review conversation (today's `resume`). The Reviewer then
  remembers what it asked for on that step and has never seen the others.
- **Quiet clock.** A step waiting in line is waiting on the desk, not quiet. The step's
  `LoopIo.lastActive("reviewer")` returns now while it's in line, so `quietStep` never nudges a
  Reviewer that hasn't got to that step yet. The desk's own quiet runs on the step it's on, as
  today.
- **What Lannon sees.** On the map, the Reviewer leaf shows "S2 · reviewing · 2 in line (S3, S5)",
  and a step's box in line shows "in review · 2nd in line".

---

## 6. The Planner seat

- **Its window** opens in a read-only worktree, `~/repos/<repo>-<key>-plan`, detached at
  `origin/main` with no `npm ci` (it reads and never builds). It is removed on approval.
  Claude starts with today's `SEAT_DENY` plus a brief that says read only. Its one writable
  place is `~/.ops/drafts/<KEY>/`.
- **Its brief**, written by `ops plan start` the way `builderBrief` is written today, carries:
  - the ticket and every sub-task with its description and criteria (`ticketPicture`);
  - the repo's CLAUDE.md and the docs it names;
  - #171's "Already decided on this ticket" (`decidedLines`);
  - the playbook;
  - every earlier Change note on this plan;
  - the shape in 3.2 with the check's rules (3.4), so it knows what gets refused;
  - and how to draw the design: parts, links named by verb, and a machine for anything that
    moves through states, under about 20 parts. Keep the steps under 600 lines each, so two
    steps that can run at once don't share files.
- **Its questions** go through #171. `ops plan ask <KEY> "<question>" --options … --recommend
  … --because … --default … --by …` takes #171's arguments, parses them with its `parseAsk`, and
  keeps the `Ask` on `plan.questions`. The default applies on time with #171's
  `defaultDue`/`defaultText`, and each answer is a line in the decision log with `addDecision`.
  The only new thing is a seat to answer into, the Planner's. #171's answer route
  (`/api/answer`) and its option buttons gain that target. Everything else is #171's as built.
- **It finishes** with `ops plan propose <KEY> --file ~/.ops/drafts/<KEY>/plan.json`. If the
  check refuses it, the Planner reads the reasons and tries again. If it passes, the plan is
  `proposed`, and the Planner ends its turn with one line: "Plan r2 is on the map: 5 steps, 2 can
  start at once. Approve it, or tell me what to change." The task lead hears it once through its
  inbox, and Lannon gets one Needs-you line, "The plan for <ticket> waits on you", with Open plan
  and Approve.
- **Change** runs `ops plan change <KEY> "<his note>"`. The plan goes to `changes`, the note goes
  into the Planner's inbox (`tellSeat`, with message kind `plan-change`), and the Planner
  resumes its own conversation (`claude --resume`, the seat's kept session). It redraws and
  proposes r+1, which replaces r on the map. r is kept as `<KEY>.r1.json`.
- **Approve** runs `ops plan approve <KEY> --revision <n> --because "<his words>"`. From the
  app, the words are "Lannon pressed Approve on plan r2". It's refused if r<n> isn't the current
  revision: approving a picture he didn't see is refused, the way the `approved` label is pinned
  to a head SHA. Once steps run (piece 4), approval also creates the sub-tasks for steps that have none (Q2). It removes the plan
  worktree, closes the Planner's window (its session is kept, for a Change to steps not started
  yet), and runs `ops plan next`.
- **A quiet or stuck Planner** gets the same quiet rules (90 min nudge, +30 stuck) and the same
  route to triage (#172) as a Builder.

---

## 7. What the map and the chat draw, and with what

### 7.1 With what: no new dependencies

Everything is inline SVG with a small layout of our own, in the map's existing way of drawing
(`flow-layout.ts`'s `linkPath`, `loop-widget.tsx`'s SVG ring). No new package goes in.

| Considered | Size | Why not |
|---|---|---|
| mermaid | about 1 MB minified, with its own CSS | styles that fight the Console look and dark mode; it renders text we'd then have to restyle; and it's overkill for 3 to 12 boxes |
| dagre | about 70 kB, barely maintained | does what 60 lines of longest-path layering do here |
| elkjs | about 1.4 MB | far more than a dozen boxes need |
| React Flow | about 150 kB, and a second pan/zoom model | the flow map already has its own pan, zoom and wires |

The layout, `v2/src/lib/plan-layout.ts`, is pure, client-safe and tested:

- **Step graph:**
  - Columns left to right are the step's depth: the longest chain of steps it waits on.
    It's the same rule as `order.ts`, which already places tickets this way.
  - Within a column, steps are ordered by the average row of the steps they wait on, one pass;
    ties go in plan order.
  - Each box is 148×52 and shows its id, its title (2 lines), its state word and its PR number.
  - An arrow means "waits on". It runs from the right edge of the step waited on to the left edge
    of the step waiting, as a cubic curve the way `linkPath` draws one, and goes under the boxes.
- **Design picture:**
  - Parts are laid out the same way (depth by links). The parts graph may have cycles: a DFS
    finds the back edges, which are left out of the layering and drawn as dashed return arcs.
  - Each part shows its label and a small kind tag (route, ui, store…), and every link is
    labelled with its verb.
  - Each machine is a strip under it: the states in a row, starting from `start` in
    breadth-first order. A move forward is an arc above the row, a move back is an arc below it,
    and each is labelled with its `on`.
- **Linking the two pictures.** Hovering a step lights the parts it changes (`part.steps`), and
  hovering a part lights its steps.
- **Look.** It follows the Console design: square boxes (no radii), 1px rules, system fonts.
  The colours are the existing tokens on `:root` (`--ink`, `--rule`, `--bar`, `--sess`, `--ok`,
  `--late`), which `globals.css` already redefines for dark mode. Each state is a word as well
  as a colour, never colour alone:

| State | Box |
|---|---|
| waiting | dashed `--rule` edge, `--ink-3` text |
| ready | `--ink` edge |
| building | `--bar-soft` fill, `--bar` edge, the same slow breathe the live seat dot uses |
| in review | `--sess-soft` fill, "reviewing" or "2nd in line" |
| approved | `--ok` edge, "approved · PR #n" or "PR opens after S1" |
| done | `--ok-soft` fill, "merged #n" or "closed" |
| stuck | `--late-soft` fill, `--late` edge, and the reason in its tooltip |

- **Width.** The SVG has a `viewBox` and is 100% wide. A plan wider than its box scrolls inside
  its own `overflow: auto` frame, never the page.

### 7.2 Each box's state comes from one function (AC-4)

`stepState(plan, run) → Record<StepId, { state, word, pr?, line?, why? }>` lives in
`src/lib/plan.ts` and is pure. It's computed from the step loop's item (its state, its rounds,
`approved()`, `quiet.stuck`, the dialog it's stuck at), the desk's line, and the stacks. The map
strip, the full plan, the chat card and the ticket page all draw from it, so a box can't show one
thing in one place and another elsewhere. It's tested state by state against the loop's own
states:

| Step loop | Box |
|---|---|
| no loop, something it waits on isn't done | waiting |
| no loop, nothing to wait on, no free slot | ready |
| `building`, `changes` | building ("fixing · round 2" in changes) |
| `in review`, not approved | in review (reviewing, or its place in the desk's line) |
| approved, or `pr-open` | approved |
| `merged`, `closed` (already done) | done |
| `quiet.stuck` at or after its last move, a dialog pinged, closed as blocked, PR closed unmerged, dependencies that won't merge | stuck |

### 7.3 On the flow map

```
                    ┌──────────────────────────────────────┐
                    │ Matter-type filter · task lead       │
                    │ ENTAPPS-999 · plan r2 · approved     │
                    │  [S1]━━▶[S2]                         │   ← the plan strip replaces the loop ring
                    │     ┗━━▶[S3]      2 of 3 approved    │     on a planned ticket's card
                    └───────────────────┬──────────────────┘
          ┌──────────────┬──────────────┼──────────────┐
   ┌──────┴──────┐ ┌─────┴───────┐ ┌────┴────────┐ ┌───┴─────────────────┐
   │ Planner     │ │ Builder · S2│ │ Builder · S3│ │ Reviewer            │
   │ off (done)  │ │ working     │ │ in review   │ │ S3 · reviewing      │
   └─────────────┘ └─────────────┘ └─────────────┘ └─────────────────────┘
```

- **The task lead's card.** A planned ticket's card swaps `LoopWidget` for `PlanStrip`. It's
  the same layout at 22×14 per box with no text, coloured by state, and each box's title and
  state show in its tooltip. Next to it: "proposed · waits on you", or "2 of 3 approved".
- **Leaves.** The Planner shows while planning, or while a Change is being drawn. There's one
  Builder leaf per step at work (at most 3), and the Reviewer. `flow-layout.ts`'s seat row
  already sums however many seat children a card has. It gains the `planner` kind and step-scoped
  ids. Before approval, the only leaf is the Planner (AC-1).
- **Clicking.** Clicking the card opens its side panel with the plan strip larger, the status,
  and Open plan, Approve and Change. Open plan shows the full `PlanView` in the drawer's wide
  slot, where a chat opens. The step graph sits above the design, or beside it when the drawer is
  1100 px wide or more. Clicking a step box opens that step's Builder chat, the same way a seat
  leaf does today.
- **Messages.** Log lines name their sub-task, and the plan maps each sub-task to its step's
  seat ids, so `parseLoopLine` sends each pulse along the right step's wire.
- **Data.** `flow.ts` puts a compact `plan` (status, revision, the steps with `stepState`, no
  design) on the task lead's seat. That's one small JSON read per planned ticket per poll, and
  no extra call. The full plan, with its design, comes from `GET /api/plan/<KEY>` when it's opened.

### 7.4 In the chat

While a plan is `proposed`, `Conversation` shows a `PlanCard` right under the latest reply, where
"Shall I begin?" sits. It does this in the Planner's chat and in the task lead's chat, the ticket's
chat Lannon talks in. The card is drawn from the plan itself, not from the model's words:

```
┌─ Plan r2 · 3 steps · waits on your approval ────────────────────────────┐
│  [S1 API filter] ━━▶ [S2 List filter]        (route)──reads──▶(ui)      │
│                 ┗━━▶ [S3 Saved views]        (ui)──saves to──▶(store)   │
│  ⚠ S2 and S3 both change …   (only when the check warned)                │
│  [ Approve r2 ]  [ Change… ]   Open the full plan ↗                      │
└──────────────────────────────────────────────────────────────────────────┘
```

Change opens a text box, and its words go to `ops plan change`. Once the plan is approved, the
card folds to one line ("Plan r2 approved 14:02 · 1 building, 1 in review"), which opens the full
plan. The card also shows the Planner's open #171 question with its option buttons (#171's
`AskOptions`) when there is one.

### 7.5 Needs you, the ticket page and the API

- **Needs you** (`v2/src/lib/inbox.ts`) gets one line per proposed plan, with Open plan and
  Approve. It's raised again once a day by today's `waitStep` (#115), and never defaults.
- **The ticket page** (`/t/<dept>/<KEY>`) gets a Plan tab, first when the ticket is planned:
  the full `PlanView`, the step table (criteria, size, PR, rounds), and under it each step's loop
  in today's `LoopWorkspace`, with a step picker.
- `GET /api/plan/<KEY>` returns `{ plan, states, findings }`.
- `POST /api/plan/<KEY>` takes `{ action: "approve", revision }` or `{ action: "change", note }`,
  runs this checkout's `ops plan …` the way `/api/loop/<KEY>` runs `ops agent …`, and is off in
  preview (`OPS_PREVIEW`).

The client components import only the types and the pure helpers (`plan.ts`, `plan-layout.ts`),
never the store, git or fs, per CLAUDE.md.

---

## 8. The heartbeat

`crew-beat.beatOne` gains a third branch beside "on the loop" and "old path": **`c.plan`, and
not skipped → `beatPlan(c, open)`**, saved with `fileWins` as today:

1. **The Planner.** Its #171 question's default comes due (#171's helpers); its window closed
   while drafting; quiet → nudge → stuck → triage (#172).
2. **Each step loop.** `beatLoop(view, stepIo, { lead: false })`, unchanged except for one
   option that skips its step 5 (telling the task lead), so the lead hears once per beat rather
   than once per step. The step's `Io` routes the Reviewer to the desk (section 5).
3. **The desk.** If the step it's on has its verdict, the desk frees and the next step in line
   is woken.
4. **Restacking.** Any step whose dependency merged or was approved again is restacked (4.4).
5. **The scheduler.** `execOps(["plan", "next", KEY])` runs when a slot is free and a step is
   ready (a backstop; the CLI normally does it at once).
6. **The task lead** hears what's new since it was last told, once, in one message for the whole
   ticket (today's step 5, run here).

A small ticket's beat path is not touched.

---

## 9. What the loop files take (DNT-1)

How a Builder and a Reviewer work one item stays as it is. The loop files take only these
additive changes, each with today's behaviour as the default:

| File | Change | Today's behaviour |
|---|---|---|
| `build-loop.ts` | `newLoop(key, where, { branch?, seatScope? })`: names for a step's branch and seat ids | unchanged when not given |
| `loop-beat.ts` | `beatLoop(c, io, { lead? })`: `lead: false` skips telling the task lead | `lead` defaults to true |
| `inbox.ts` | `seatOf` also reads `seat:<KEY>:S<n>:builder` and `seat:<KEY>:planner` | the two-part ids read as before |
| `ops.ts` (`agent …`) | a sub-task on a planned ticket resolves to its step's loop; `hand` checks the bar (section 2) | a ticket with `crew.loop`, or under the bar, takes exactly today's path |

The loop's state machine, its commands' rules, the briefs' wording for a single item, and the
review sheet are not changed. Restacking uses the existing `review()` to send back or carry over
an approval, and the Reviewer desk works through the `Io` seam. AC-5 is shown by today's
`build-loop`, `loop-cli`, `loop-beat` and `crew-beat` tests passing unchanged, plus a new test
that `hand` on a ticket with 2 sub-tasks makes `crew.loop` and no plan.

---

## 10. The build pieces, in order

Each piece is one PR, kept under the 600-line budget, and safe to merge on its own. Nothing
changes for small tickets at any point. Pieces 2 onward wait for #171 to merge, because the
Planner's questions and briefs use it.

| # | Piece | Files (mostly new) | Shows | Size |
|---|---|---|---|---|
| 1 | **The plan's rules, pure.** Types; `checkPlan` with every rule in 3.4; `stepState`; the scheduler's choice (`nextSteps(plan, run, cap)` with critical path first); `plan-layout.ts` (step graph, design, machines, back edges). No wiring. | `src/lib/plan.ts`, `v2/src/lib/plan-layout.ts`, tests | AC-2 (rules), AC-4 (states) by unit test | about 450 |
| 2 | **The Planner and the plan file.** `ops plan start/ask/propose/show/approve/change/skip`; the plan store; the Planner's brief, seat and worktree; the bar and the `hand` gate; Needs you; task-lead.md paragraph. Approve records and stops: no steps start yet. Built 25 Nov as `plan-cli.ts` (the rules), `plan-beat.ts` (the Planner's clocks), `plan-store.ts`, `/api/plan/<KEY>`. | `src/lib/plan-cli.ts`, `plan-beat.ts`, `plan-store.ts`, `ops.ts`, `crew-beat.ts`, `agents/task-lead.md`, `v2/src/lib/inbox.ts`, tests | AC-1 (Planner and nothing else), AC-2 (refused with reason), AC-4 (Change replaces), AC-5 | about 500 |
| 3 | **The pictures.** `PlanView`, `PlanStrip`, `PlanCard`; the map (planner leaf, the strip on the card, the panel); the chat card with Approve and Change; `/api/plan/<KEY>`. Checked at 1512 px and 1920, light and dark. Built 25 Nov as `v2/src/components/plan-view.tsx` (`PlanGraph`, `DesignPicture`, `PlanStrip`, `PlanCard`), the Planner's leaf on the map (`kind: planner`), `summarizePlan`/`planLine` in `plan.ts`, and a Plan tab on the ticket page. | `v2/src/components/plan-*.tsx`, `flow.ts`, `flow-map.tsx`, `conversation.tsx`, `globals.css`, the route | AC-1 (on the map and in the chat before any Builder), AC-4, AC-6 | about 550 |
| 4 | **Step loops, one at a time.** The scheduler for real with the cap held at 1: a step starts from `origin/main` once everything it waits on has merged. Step seat ids, `newLoop` names, `agent …` resolving to the step, contract from the plan's criteria, the step Builder's brief section ("your step, what it waits on, who waits on you"), and the plan beat without the desk (one step means one Reviewer anyway). Approve creates the Jira sub-tasks for steps that have none (Q2), and a Change to an approved plan (`P-LAUNCHED` against the steps started) arrives here, once there are started steps to protect. | `plan-run.ts`, `loop-git.ts` (step worktree), `crew-beat.ts`, `build-loop.ts` (option), `inbox.ts`, tests with a real temp repo as `loop-git.test.ts` does Built 25 Nov as `src/lib/plan-run.ts` (`startSteps`, `stepView`, `subtasksOnApprove`, `contractOf`, `dueSteps`), `jiraPost` in `jira.ts`, `ops plan next`, the plan beat running each step's loop, and the step Builder's brief. Until piece 6 a step waits for what it depends on to merge (`nextSteps(…, "merged")`), so it always starts from main. | AC-3 in its serial form, DNT-1 | about 500 |
| 5 | **The Reviewer desk, and 3 at once.** The desk, the `Io` routing, sessions per step, the quiet clock off while in line, Builder windows closing on approval; then the cap goes to 3, for independent steps (still from main). | `plan-desk.ts`, `loop-beat.ts` (option), tests Built 25 Nov as `src/lib/plan-desk.ts` (`deskIo` routes a step's Reviewer wake; `releaseDesk`, `drain`, `deskBeat` move the line; `inLine` keeps the quiet clock off), `CAP` = 3 in `plan-run.ts`, and the approved step's Builder window closing in `ops.ts`. | AC-3 (at most 3, independent steps at once) | about 400 |
| 6 | **Stacking.** Dependents start on the Reviewer's approval, branched from what they wait on, merging when several; restack on merge or re-approval; carry-over on an equal range-diff, else back to the Builder; PRs held until dependencies merge, with the clearer refusal. | `plan-git.ts`, `plan-run.ts`, tests on a temp repo with squash merges Built 25 Nov as `src/lib/plan-git.ts` (git: `stackBase` with merge-tree and commit-tree, no worktree touched; `restack` with a per-worktree lock, a tag on the old head, a clean-tree check before and just before, and an abort checked back to the old head; `patchIds` for carry-over), `src/lib/plan-stack.ts` (the rules) and `src/lib/plan-restack.ts` (the pass, through `review()` and `sentBack()`). A step whose worktree has any uncommitted or untracked file is never moved; its Builder's next `done` restacks it first. | AC-3 (finishing a step starts its dependents), DNT-2 | about 450 |
| 7 | **The ticket page's Plan tab** and the scoreboard per step: rounds, hours, lines against budget, carried-over approvals not counted as send-backs. | `v2/src/app/t/…`, `scoreboard.ts` | AC-4 on the full page, AC-6 | about 300 |

After piece 3, a big ticket is planned, shown and approved, and then stops. After 4, it builds
step by step. After 5, independent steps build in parallel. After 6, dependent steps no longer
wait for merges. If Lannon picks merge-only unblocking (Q1), piece 6 shrinks to "restack
onto main after a dependency merges", which matters only for steps that start before that.

---

## 11. Edge cases

| Case | What happens |
|---|---|
| A big ticket already on the loop | It stays on the loop; the bar only applies to a ticket with no loop. |
| A sub-task added in Jira after approval | It's in no step: `hand` refuses it, and `P-SUBTASKS-LEFT` warns on the next Change. Lannon adds it with Change. |
| Change after some steps have started | Allowed for steps not started; `P-LAUNCHED` refuses rewriting or removing a started one. |
| Two parallel steps conflict at merge time | The second PR shows a conflict with main, and #79 sends it back to its Builder, as today. |
| A step closed as blocked, or its PR closed unmerged | That step is stuck and the steps waiting on it stay waiting; it goes to triage (#172). If dependents were already stacked on it, the task lead hears that they're built on work that won't land, and the outcome is a Change. |
| Every step stuck or waiting with nothing in flight | One stuck ping for the plan ("nothing can move: S2 is stuck, S3 and S4 wait on it"), through triage once #172 lands. |
| Three Builders call `ops agent done` in the same second | Each writes its own step loop; `saveCrew`'s lock and rebase merge them (the steps are keyed by id). Starting steps holds the lock and checks first, so no step starts twice. |
| Cost | Windows open at once: at most 3 Builders, 1 Reviewer and the task lead. The Planner closes on approval. A one-step plan costs one more seat (the Planner) than today, once. |
| Mission Control's own GitHub issues | They aren't on the loop (`ops launch gh#N` is one session in one worktree); this design is for Jira tickets on the loop (Q6). |

---

## 12. Open questions, each with a default (#171 style)

Decided 25 Nov 2026: the project manager, on Lannon's go, took the default on all six. They are
the design from here on.

1. **When does a step count as done for the steps waiting on it?**
   - (a) **when the Reviewer approves it** (recommended: the graph moves while PRs wait on you;
     it costs the restacking in 4.4)
   - (b) when its PR merges (simpler, no stacking, and the graph moves only as fast as you merge)

   *Default: (a).* Piece 6 is the cost of (a).
2. **A step with no Jira sub-task:**
   - (a) **created in Jira on Approve, under the ticket, with the step's criteria under an
     "Acceptance criteria" heading** (recommended: Jira tracks every piece; Approve is your
     word for it)
   - (b) never written to Jira: such a step can't be approved until you make the sub-task

   *Default: (a).*
3. **What counts toward the 3 at once?**
   - (a) **steps building, fixing, or in review** (recommended: bounds open windows to 3 Builders)
   - (b) steps building or fixing only

   *Default: (a).*
4. **Can a big ticket skip the Planner?**
   - (a) **yes, on your word** (`ops plan skip`)
   - (b) no, every ticket at 3 or more sub-tasks plans

   *Default: (a).*
5. **The Reviewer across steps:**
   - (a) **a fresh conversation per step, resumed for that step's later rounds** (recommended:
     each review is a real second look, like today's per item)
   - (b) one conversation for all steps

   *Default: (a).*
6. **Mission Control's own GitHub issues:**
   - (a) **out of scope here**, since they aren't on the loop
   - (b) plans for them too

   *Default: (a).*

---

## 13. The acceptance criteria, and which piece shows each

| | Shown by |
|---|---|
| AC-1 | Piece 2: a test that `ops plan start` on a 3-sub-task ticket opens one Planner seat and no loop, and that `hand` is refused. Piece 3: the map and chat screenshots before any Builder exists. |
| AC-2 | Piece 1: one test per rule (cycle, missing dependency, no criteria) with the reason text. Piece 2: a test that `ops plan propose` refuses with those reasons and saves nothing. |
| AC-3 | Pieces 4–6: scheduler tests (Approve starts only steps with nothing to wait on, at most 3; S1's approval starts S2 and S3) and a temp-repo test of stacking and carry-over. |
| AC-4 | Piece 1: `stepState` against every loop state; pieces 3 and 7 draw only from it. Piece 2: a test that Change reaches the Planner's inbox and r+1 replaces r. |
| AC-5 | Piece 2: today's loop tests unchanged, plus the 2-sub-task `hand` test. |
| AC-6 | Every piece: `npm test` and both typechecks; pieces 3 and 7 checked at 1512 px and 1920, light and dark. |
| DNT-1 | Section 9: the loop's rules untouched; only optional names, the `lead` option, and the `Io` seam. |
| DNT-2 | Section 4.4: each step's PR opens on his word and he merges it; plan approval is not a merge approval. |
