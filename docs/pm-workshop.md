# The PM's Workshop (gh#195)

One page per epic, for the project manager who owns it. It shows the epic's **roadmap**: which
tickets go first, what waits on what, and when each starts and ends. It is drawn as a **Gantt**
with the same tickets as a **tree** beside it. A finished ticket stays on the page as a **green
leaf** and a green bar. The PM **proposes** the roadmap and Lannon **approves** it. Approving is
the one moment Jira's dates are written. A **requirement change** comes from his words in the PM's
chat. It is drawn as ghost bars at the old dates, and it is approved the same way.

This is the design note sub-task 195-0 (#240) asks for. It has no code. It was read against
`main` at 2b62127, Saturday 28 Nov 2026. The wireframes are in
[`pm-workshop-wireframes.html`](pm-workshop-wireframes.html): the middle panel, 1512 and 1920,
in light and dark, for each state of the page.

It sits one level above the ticket Workshop ([`ticket-workshop.md`](ticket-workshop.md), #193)
and shares its shell, its red dot and its Approve / Change card. Nothing here redesigns those.
The build plan of 28 Nov already split #195 into 195-1 to 195-6 on top of F6a, F6b and F8. This
note settles what those issues leave open, and says where it differs from them (section 10).

---

## 1. Where we start from

| Today | File |
|---|---|
| The Legal Gantt: a bar per ticket from its planned dates, today's line, drag to plan, the epic's due | `src/components/pm/tracker.tsx`, `src/components/pm/timeline.ts` (`windowFor`, `spansFor`, `barSpan`, `lateDays`, `isWeekend`) |
| Reading a ticket's dates: Target start, else the Planned line; Target end, else Due date, else the Planned line | `src/lib/pm/task.ts` `fromIssue`, `planFromDescription` |
| Writing a ticket's dates: Target start and Target end, **and Due date set equal to the end**; a `Planned: <start> → <end>` description line when a target field isn't on the edit screen | `src/lib/pm/service.ts` `setPlan`, `task.ts` `withPlanLine` |
| The board keeps done tickets for 90 days (`statusCategory != Done OR updated >= -90d`), with real start and end from Jira's status history | `service.ts` `DEFAULT_JQL`, `fromIssue` (`actualStart`, `actualEnd`) |
| A project's order from Jira's Blocks links, else from planned dates | `v2/src/lib/order.ts` `orderOf` |
| A plan per ticket: revisions kept, Approve pinned to a revision, Change with a note, the checks | `src/lib/plan.ts` (`checkPlan`, `findCycle`, `toVerify`), `plan-store.ts`, `plan-cli.ts` |
| A step's estimate and a plan's forecast, from the #81 scoreboard's rows | `src/lib/plan-time.ts` (`estimate`, `forecast`, `MIN_ROWS`, `FALLBACK`) |
| The step graph and its layout | `v2/src/components/plan-view.tsx` `PlanGraph`, `v2/src/lib/plan-layout.ts` `layoutSteps` |
| The project level on the flow map: one seat per epic, its card and its panel | `v2/src/lib/flow-projects.ts` `Project`, `flow-map.tsx` `ProjectCard`, `ProjectPanel` |
| A decision log per Jira key | `src/lib/decisions.ts` `addDecision` (#171) |
| The heartbeat's chain step, which asks each live PM for its report | `src/lib/chain-beat.ts`, called from `src/cli/heartbeat.ts` |

Three things are missing:

- **A roadmap.** Nothing holds the PM's order, dependencies and dates as one thing he can
  approve.
- **A page for it.** A ticket under an epic shows only as a task-lead leaf on the map, and the
  leaf is gone once the ticket is done.
- **A safe write.** `setPlan` copies the end date into Due date. That's right for dragging one
  bar on the tracker. It's wrong for a roadmap, which would overwrite every deadline Legal set
  with an estimate (section 4).

The rule, as in #174 and #193: **everything new sits on top of what runs.** The roadmap reads
the board the tracker reads. Its checks reuse `plan.ts`'s. Its Approve is the plan's Approve.
Its write is `setPlan` with one option.

---

## 2. The roadmap file, beside a plan

### 2.1 Where it lives

| | A ticket's plan (#174) | An epic's roadmap (this) |
|---|---|---|
| Current revision | `~/.ops/plans/<KEY>.json` | `~/.ops/roadmaps/<EPIC>.json` |
| Old revisions | `<KEY>.r<n>.json` | `<EPIC>.r<n>.json` |
| The draft its author writes | `~/.ops/drafts/<KEY>/plan.json` (the Planner) | `~/.ops/drafts/<EPIC>/roadmap.json` (the PM) |
| What happens to its tickets | n/a | `<EPIC>.done.json`: each ticket the first time it's seen done (section 6) |
| Store | `plan-store.ts` | `roadmap-store.ts`, the same functions renamed (`readRoadmapFile`, `saveRoadmap`, `roadmapHistory`, `roadmapKeys`) |
| Written by | `plan-cli.ts` | `roadmap-cli.ts` |

### 2.2 Its shape

```ts
// src/lib/roadmap.ts — client-safe: the type, checkRoadmap, diffRoadmap, layoutRoadmap
export type Day = string;                                  // YYYY-MM-DD, as Jira's date fields

export type RoadmapRow = {
  key: string;                                             // ENTAPPS-985: a ticket whose Epic Link is the epic
  after: string[];                                         // the rows it waits on; first seeded from Jira's Blocks links (order.ts)
  start: Day;                                              // target start
  end: Day;                                                // target end, inclusive (barSpan's rule)
  why: string;                                             // the PM's one line for its place: "after 985: the reviewer view reads its assignee"
  est: TicketEstimate;                                     // what the date rule said when this revision was drawn (section 3)
  set?: "pm";                                              // the PM moved the dates off the rule's; `why` says why
  locked?: { start: Day; since: Day };                     // in progress: the start is its real start in Jira and can't move
};

export type Roadmap = {
  epic: string;                                            // ENTAPPS-980
  dept: string;                                            // legal
  revision: number;
  status: "drafting" | "proposed" | "changes" | "approved";   // the plan's four, so toVerify reads both
  written: string;                                         // ISO, when this revision was written (the dot's "since")
  summary: string;                                         // two lines from the PM: the shape of the roadmap
  window: { start: Day | null; due: Day | null; from: "jira" | "lannon"; words?: string };   // the epic's window (4.4)
  wip: 1 | 2 | 3;                                          // tickets in flight at once (3.3)
  rows: RoadmapRow[];                                      // open tickets, in the PM's order: the Gantt's and the tree's order
  dropped: { key: string; because: string }[];             // tickets under the epic he said to leave out, with his words
  approved: { at: string; revision: number; words: string } | null;
  changes: { at: string; revision: number; note: string; because?: string }[];   // because = his words, also in the decision log
  jira?: Record<string, { start: Day; end: Day; revision: number; at: string; how: "fields" | "line" }>;   // what Approve wrote (4.2)
  warnings?: Finding[];
  refused?: { at: string; findings: Finding[] };
};
```

- **Rows are open tickets only.** A done ticket isn't placed, because its dates are history
  now. It is drawn from the board and from `<EPIC>.done.json` (section 6). That's the tracker's
  own rule (`spansFor`: "a finished ticket shows only what happened").
- **Sub-tasks aren't rows.** They belong to the ticket's own plan, one level down.
- **Edges aren't stored apart from `after`.** The Gantt's arrows and the tree's edges are both
  drawn from it, so the two pictures can't disagree.
- **`jira`, not `written`.** 195-1 calls the write record `written?`. On a plan, `written` is
  already the revision's timestamp, and `toVerify` reads it as the dot's "since". The record is
  named `jira` here so the two can't be confused.
- **No design picture by default.** The issue offers "an optional design picture of how the
  tickets' parts fit together". The field is left out until a PM has one to draw (Q6).

### 2.3 The checks

`checkRoadmap(raw, ctx)` returns `Finding[]`, the plan's type. Any error refuses the proposal and
warnings are kept, the same as `checkPlan`. `ctx` is the board's tickets under the epic, each
with its status category and `actualStart`.

| Rule | Level | Refuses when | Reason given |
|---|---|---|---|
| `R-SHAPE` | error | a field is missing or of the wrong type | `ENTAPPS-985's end isn't a date` |
| `R-FOREIGN` | error | a row's key isn't a ticket under the epic | `ENTAPPS-702 isn't under ENTAPPS-980 (its epic is ENTAPPS-700)` |
| `R-ONCE` | error | a key is in two rows | `ENTAPPS-986 is placed twice` |
| `R-MISSING` | error | an open ticket under the epic is neither a row nor dropped | `ENTAPPS-990 is under the epic and isn't on the roadmap: place it, or drop it with his words` |
| `R-AFTER` | error | `after` names a key that isn't a row or a done ticket | `ENTAPPS-988 waits on ENTAPPS-977, which isn't on this roadmap` |
| `R-ACYCLIC` | error | the rows go round in a circle (`findCycle` from `plan.ts`, with `after` as `depends_on`) | `the tickets go round in a circle: 986 → 988 → 986` |
| `R-DATES` | error | `end` is before `start` | `ENTAPPS-987 ends 2 Dec, before it starts (3 Dec)` |
| `R-ORDER` | error | a row starts on or before the end of something it waits on | `ENTAPPS-988 waits on 985, which ends 2 Dec, but starts 1 Dec` |
| `R-STARTED` | error | an in-progress row's start isn't its real start in Jira | `ENTAPPS-985 started 24 Nov: its start can't move, only its end` |
| `R-WINDOW` | warn | a row starts before the window or ends after its due date | `ENTAPPS-989 ends 22 Dec, after the epic's due date (18 Dec)` |
| `R-WIP` | warn | more than `wip` rows overlap on some working day | `3 tickets in flight on 3 Dec, with wip 2` |
| `R-TIGHT` | warn | a row's span is shorter than its estimate's p25 (the PM set it by hand) | `ENTAPPS-986 has 1 day; similar tickets took 2 to 4` |

The issue's "refuses a cycle, or a ticket placed twice" is `R-ACYCLIC` and `R-ONCE`, each
tested with its reason text. `R-ORDER` is new. It is the reason the arrows and the dates can
never disagree: a bar can't start before what it waits on ends.

---

## 3. The date rule

### 3.1 Two scales

A step takes hours, a ticket takes days. Jira's dates are days, and Legal reads Target end as a
working day. So a ticket's estimate is in **working days** (Monday to Friday; `isWeekend` is the
tracker's), and it is built from two sources:

- **A ticket with a plan** has a forecast already. `forecast` (#193 §4) gives "PRs ready" and
  "merged at your usual pace", and those are the agents' and Lannon's own time.
- **A ticket without one** has only its size. The best evidence for how long it takes is how
  long the department's past tickets took, from start to Done in Jira. That includes the waits
  a step's hours never see: Legal's answers, sign-off, his merges among other work.

### 3.2 `ticketEstimate` (F8)

F8 (#209) adds it to `src/lib/plan-time.ts` beside `estimate`, pure and tested.

```ts
export type TicketRow = { dept: string; epic: string; subtasks: number; days: number };   // a done ticket: actualStart → actualEnd, working days
export type TicketEstimate = { days: number; p25: number; p75: number; n: number; text: string; from: "plan" | "tickets" | "fallback" };

/** The board's done tickets as the date rule's pool: those with a real start and end. */
export function ticketPool(tasks: Task[], dept: string): TicketRow[];

export function ticketEstimate(
  t: { plan?: Pick<Plan, "steps" | "agents" | "status">; subtasks: number; epic: string; dept: string },
  pool: { steps: PoolRow[]; tickets: TicketRow[] },
  o: { now: string; repo: string | null; actual?: Record<StepId, Actual> },
): TicketEstimate;
```

```
1. its plan, if it has one (proposed or approved):
     f = forecast(plan, { now, pool: steps, repo, actual })
     days  = working days from the plan's first start (or now) to f.merged, else f.ready; at least 1
     p25 = p75 = days (a plan's forecast has no whisker; its steps do)
     text  = "plan r2's forecast: PRs ready Thu 3 Dec, merged ~Fri 4 Dec at your pace"
2. else past tickets (the board's done ones in the department, ticketPool):
     size class by sub-tasks, all of them (a done ticket's are all closed): 0–1 · 2–3 · 4 or more
     similar = same epic and class, at least MIN_ROWS (5); else same department and class; else same department
     days  = median(similar.days); p25 … p75 the whisker
     text  = "median of 11 Legal tickets with 2–3 sub-tasks, 6 days (p25 4 · p75 9)"
3. else the fixed fallback: 5 working days, p25 3, p75 10
     text  = "no history: 5 working days"
```

- **Unknown is not zero.** A done ticket with no `actualStart` isn't in the pool. "No history"
  is said, never hidden (#81's rule, and `estimate`'s).
- **The pool is what the board already has.** `ticketPool` reads the tasks the tracker already
  loaded, so it adds no new Jira call. The board's 90-day window makes it the recent past, which
  is the past that counts.
- **Sub-tasks size a ticket, not add up.** Adding up the sub-tasks' build hours would count only
  the agents' time and read as "2 days" for work that has taken Legal two weeks. The count picks
  the size class; the time comes from tickets that really finished.

### 3.3 From estimates to dates: `layoutRoadmap`

`layoutRoadmap(rows, est, o: { today, wip, window, board })` in `roadmap.ts` is pure. It is what
`ops roadmap propose` runs to fill in the dates the PM didn't set:

```
in the PM's order (the rows' order), each open row:
  done rows         not placed: their real dates are drawn (section 6)
  in progress       start = its actualStart (locked); end = the later of today and start + days − 1
  planned           start = the first working day that is
                      after every row in `after` ends (done rows: their real end), and
                      at or after the window's start and today, and
                      with fewer than `wip` rows in flight
                    end   = start + days − 1 working days (inclusive)
  set by the PM     its dates are kept as written; R-ORDER and R-TIGHT still check them
```

- **`wip`, tickets in flight at once.** Without it, every ticket that waits on nothing would
  start today, and the Gantt would stop answering "which ones to attack first". The default is
  2 and the PM proposes 1, 2 or 3 with a reason in `summary` (Q2). It isn't in 195-1's type.
  It's one field and one warning (`R-WIP`).
- **The order is the PM's.** `ops roadmap propose` seeds the order from `orderOf` (Jira's Blocks
  links, then planned dates) and the PM reorders. The rule only places dates.
- **Where each number came from shows on the bar.** The tooltip and the inspector carry
  `est.text`. A row the PM set by hand says "set by the PM: <why>" next to the rule's estimate.

---

## 4. Approve, and the one Jira write

### 4.1 The commands

`roadmap-cli.ts`, with its io passed in, as `plan-cli.ts` is. `ops roadmap` in `src/cli/ops.ts`:

| Command | Who | Does |
|---|---|---|
| `ops roadmap propose <EPIC> --file <draft>` | the PM | Seeds from `orderOf` and `layoutRoadmap` where the draft leaves dates out; `checkRoadmap`; saves `r<n+1>` as `proposed`. No Jira write. |
| `ops roadmap change <EPIC> --because "<his words>"` | the PM, on his words | Status `changes`; one decision-log line (4.3); the PM then redraws and proposes. No Jira write. |
| `ops roadmap approve <EPIC> --revision <n>` | **Lannon only** | Refused from any `OPS_SEAT`, `OPS_WORKER` or `OPS_ROLE`. That's stricter than `ops plan approve`, which a task lead may run on his word, because the PM is the author of the roadmap and can't approve its own. Pinned to `r<n>`: refused unless it's the current revision and `proposed`. Then the write (4.2). |
| `ops roadmap write <EPIC>` | the PM or Lannon | Writes what the **approved** revision still owes Jira after a failed write. It decides nothing new (Q4). |
| `ops roadmap show <EPIC>` | anyone | The roadmap, what moved, and what Jira has. |

The Workshop's Approve button posts `POST /api/roadmap/<EPIC> { action: "approve", revision }`,
the way the plan card posts to `/api/plan/<KEY>`. It runs as Lannon, from the app.

### 4.2 What Approve writes

```
approve r<n>:
  status = approved; approved = { at, revision: n, words }      ← his decision, saved first
  for each row, in order:
    skip  if the ticket is done now                              (setPlan refuses done tickets anyway)
    skip  if jira[key] already has these dates for revision n    (a retry writes only what's missing)
    skip  if the board's planStart/planEnd already equal them    (nothing moved)
    write service(dept).setPlan(key, { start, end }, { due: false })   ← one updateFields per ticket
    record jira[key] = { start, end, revision: n, at, how }
  a failure:  that row stays unrecorded; the rest go on; the Workshop says
              "Jira: 6 of 7 written · ENTAPPS-987: <Jira's reason> · Write the rest"
```

- **Only on Approve.** `propose`, `change` and `show` have no write in their io. The tests in
  195-2 count writes against a fake service: 0 for propose and change, exactly one per changed
  open row for Approve, and 0 for a second Approve.
- **`service` through a dynamic import**, the way `report-on.ts` loads `./pm/service.ts`, so
  `roadmap-cli.ts` stays importable by tests with no Jira.
- **Done tickets get no write.** Neither does the epic itself (4.4).
- **Kicking off is not part of it.** Approving the roadmap places dates. Starting a ticket stays
  his word, or auto mode's (#193).

### 4.3 `setPlan`'s option, and why Due date is left alone

`setPlan(key, p, opt: { due?: boolean } = { due: true })`. With `due: false`:

| Field | `due: true` (the tracker's drag, unchanged) | `due: false` (the roadmap) |
|---|---|---|
| Target start | `start`, where the edit screen has it | the same |
| Target end | `end`, where the edit screen has it | the same |
| **Due date** | set to `end` | **never written** |
| Description | `withPlanLine` when Target start or end isn't on the screen | the same |
| `saved`/`skipped` | "end" saved if Target end, Due date or the description took it | "end" saved if Target end or the description took it |

**Approve leaves Jira's Due date alone.** Here's why:

- **Due date is someone's ask; Target end is our plan.** Legal or a requester sets Due date to
  say when they need it. A roadmap that wrote its estimate into Due date would erase every ask
  under the epic in one press, and nothing could ever show as later than asked.
- **The row can show both.** The Workshop's inspector shows "planned 9 Dec · asked for 4 Dec"
  when the two differ (Jira's `duedate`, read the same way the tracker reads it).
- **The board still reads our dates.** `fromIssue` reads Target end before Due date, so once
  Target end is written the Legal Gantt and the Workshop draw the same bar.

**The fallback.** On an edit screen without Target start or Target end, the dates go on the
`Planned: <start> → <end>` description line, as `setPlan` does today, and `jira[key].how` is
`"line"`. One gap: `fromIssue` reads Due date *before* the Planned line. So on such a screen, a
ticket that has a Due date shows that date on the Legal Gantt, not the roadmap's end. The
Workshop draws the approved dates from the roadmap file either way, and that row says "Jira's
board shows its Due date (4 Dec); the plan is on the Planned line". `fromIssue` isn't changed:
it is the 1:1 port of LITT's reader, and changing its order would move other tickets' bars.
ENTAPPS's edit screen has both target fields (checked 28 Nov on ENTAPPS-813: Target start,
Target end, Due Date and Description are all editable), so for Legal this gap doesn't arise.
The tracker's "Target start isn't editable on ENTAPPS yet" flash is out of date. It's noted for
195-2, not changed here.

### 4.4 The epic's window

- **Read** from the epic's own ticket on the board: `planStart` … `planEnd`, the same dates the
  tracker's epic row draws (Target end, else Due date). `from: "jira"`.
- **Changed by his words.** "Legal moved the deadline to 15 Jan" sets `window.due = 2027-01-15`,
  `from: "lannon"`, with his words, in the next revision and in the decision log.
- **Not written to Jira** (Q3). Approve writes the tickets' dates, never the epic's. After a
  window change, the PM tells him in one line that Jira's epic still says 18 Dec, so he can
  change it there if Legal wants it changed.

---

## 5. How a change is drawn

### 5.1 Through the chat

He tells the PM, in its chat or its terminal: "Legal moved the deadline to 15 Jan", "drop
ENTAPPS-301", "add a ticket for the FAR clauses". The PM's instructions (195-6,
`agents/project-manager.md`) say:

1. Run `ops roadmap change <EPIC> --because "<his words>"`. That sets the status to `changes` and
   writes one decision line: `addDecision({ key: EPIC, question: "Roadmap change", answer: <his
   words>, by: "Lannon", from: "pm" })`.
2. Make the change. A new ticket is created in Jira through the tracker's create path
   (`service.create`) **with no dates**, because `datesInto` would set Due date too. Its dates
   reach Jira with Approve, like every other row's. A dropped one goes to `dropped` with his
   words. A new window goes to `window`.
3. Redraw: `layoutRoadmap` with what didn't move kept as it is. Rows the PM set by hand stay set.
4. `ops roadmap propose`: r<n+1>, `proposed`, the red dot.
5. Tell him in one line what moved, for example: "r3 is up: 4 tickets later, FAR clauses added,
   ends 8 Jan against 15 Jan."

### 5.2 What the diff compares

`diffRoadmap(base, next)` returns `{ moved, added, dropped, window }`:

- `moved: { key, from: { start, end }, to: { start, end }, startDays, endDays }[]`
- `added: string[]`, `dropped: { key, because }[]`
- `window: { from, to } | null`

**`base` is the last approved revision**, not r<n−1>. The approved revision is what Jira has.
So after two changes in a row that he hasn't approved, the ghosts still show what Approve would
move in Jira. With no approved revision yet (the first roadmap), there's no base and no ghosts.

### 5.3 On the Gantt and the tree

| What moved | Drawn |
|---|---|
| A row's dates | A **ghost bar** at the old dates (dashed outline, no fill) on the same row, behind the new bar, and a label at the new bar's end: `+4 d`, `−2 d`, `start +3 d · end +4 d` |
| An in-progress row's end | Only the end moves. The label adds "start kept: in progress since 24 Nov" (`R-STARTED`) |
| An added row | The bar with a `new` tag, and the key in the "what moved" list |
| A dropped row | The ghost bar with its title struck through, "dropped: <his words>", kept until the next Approve |
| The window | The old due line dashed and the new one solid, labelled "due 18 Dec → 15 Jan" |
| In the tree | A moved box gets a small `Δ` mark; an added one is dashed, like a new check in #193 |

- **The header says the change in his words.** "r3 · proposed · because: 'Legal moved the
  deadline to 15 Jan, and wants the FAR clauses in' · 4 later, 1 added". Approve r3 and Change…
  sit beside it.
- **Arrows from a ghost to its new bar are deferred.** 195-4 marks them DEFERRED, and the ghost
  plus its `+4 d` label already says what moved without crossing arrows over a dense Gantt (Q5).
- **After Approve** the ghosts are gone. The next diff starts from the revision he just approved.

---

## 6. How done tickets are kept

### 6.1 The record

The flow map's tree drops a ticket's leaf once it's done, and that stays as it is. The board
keeps a done ticket for 90 days after its last update. Neither is enough for an epic that runs a
quarter. So the roadmap keeps its own record:

```ts
// ~/.ops/roadmaps/<EPIC>.done.json: written once per ticket, never a revision
type Kept = Record<string, { title: string; start: Day; end: Day; seen: string; planned?: { start: Day; end: Day } }>;
```

- **Who writes it.** `keepDone(epic, board)` in `roadmap-store.ts`. Every `ops roadmap` command
  calls it, and so does the heartbeat's chain step (`chain-beat.ts`) for each roadmap file. It
  writes only when a ticket under the epic is done on the board and isn't in the file yet. So
  most beats write nothing.
- **What it keeps.** The ticket's real dates (`actualStart`, `actualEnd`, from Jira's status
  history as the tracker reads them), its title, and the approved revision's dates for it, if it
  had any (`planned`).
- **Why it's a separate file.** Approve is pinned to a revision. A done ticket isn't a change to
  the plan, so recording one mustn't make a new revision or move the red dot.
- **Reopened.** A kept ticket that is open again on the board is drawn as open, and its kept
  line gets `reopened`. Until the PM places it, the Workshop says "reopened, not on the roadmap",
  and the next `propose` must place it (`R-MISSING`).

### 6.2 How it's drawn

- **Gantt.** A green bar from its real start to its real end. If it had planned dates, a thin
  outline at those dates, with "2 days early" or "3 days late" at the end. Done rows sit in the
  roadmap's order, where the ticket was. A ticket done before the first roadmap sits at the top,
  under "Done before this roadmap".
- **Tree.** A green leaf (`--ok`), with "done 27 Nov". Its edges stay, so what waited on it still
  shows why.
- **Progress line**, under the header:
  - `4 of 10 done · 2 in progress · on track for 18 Dec`: the finish (the last open row's end in
    the approved revision) is on or before the window's due.
  - `… · 3 days late for 18 Dec`: the finish is after it.
  - `… · finishing 16 Dec · no due date`: the window has no due.
  - Done counts the board's done tickets and the kept file, each ticket once. Dropped tickets
    aren't counted.
- **On the map** the PM's card counts them in its strip (section 8). A done ticket's leaf leaves
  the tree, and the card's count doesn't drop.

---

## 7. The page

### 7.1 Where it opens

| From | Opens |
|---|---|
| The PM's card on the flow map, or its red dot | The Workshop in the drawer's middle slot |
| "Open full ↗" in the middle panel, a link, or `/t/<dept>/<EPIC>` | The page. `page.tsx` branches when the key is an epic on the board (195-3) |
| `ProjectPanel`'s new "Its Workshop" line | The same |

- **"No project"** has no roadmap and no Workshop. Its card opens its panel as it does today.
- **An epic with no roadmap yet** opens with its tickets drawn from the board at their Jira dates
  as "not planned yet", plus one line: "No roadmap yet. Ask the PM: 'propose a roadmap'."

### 7.2 The shell, shared with the ticket Workshop

F6b's `workshop.tsx` takes a `Proposal` adapter. A roadmap passes:

```ts
{ kind: "roadmap", status, revision, approve: (rev) => post({ action: "approve", revision: rev }), change: (note) => post({ action: "change", note }) }
```

- **Header:** key, title, status, the red dot, Approve r<n> and Change… while proposed, the
  progress line, and the window ("due 18 Dec"). There's no auto switch on an epic.
- **Three panes, linked by `lit`:**
  - the **Gantt** (main): `roadmap-gantt.tsx`;
  - the **tree**: `PlanGraph` with rows mapped to steps;
  - the **inspector**: the row picked.
- **One read:** `GET /api/roadmap/<EPIC>` returns
  `{ epic, roadmap, base, diff, board, kept, verify, progress, findings }`. It polls the way the
  map does.

### 7.3 The Gantt

Built from `timeline.ts` (`windowFor`, `barSpan`, `todayUTC`, `lateDays`, `isWeekend`), in SVG,
in the Console look:

- One row per ticket in the roadmap's order: done first where they fall, then open, then
  dropped.
- Days as columns, weekends shaded, today's line in `--late`, and the window's due line.
- **Bar states, always with a word as well as a colour:**
  - **done:** green fill, real dates;
  - **in progress:** a solid fill from its start to today, then an outline to its end; past its
    end, the overrun is drawn in `--late` with "3 d over";
  - **planned:** outline only;
  - **blocked:** a `--late` outline and "blocked by 985". That means its start has passed and
    something in `after` is still open, or its task lead's report says blocked.
- **Arrows** for `after`, from the end of one bar to the start of the next, as elbows.
- **The row's label** is the key and title. A red dot before the key when that ticket's own
  plan waits on him (`toVerify` on its plan). Clicking the row opens that ticket's Workshop: in
  the middle panel it replaces the slot with "← ENTAPPS-980"; on the page it goes to
  `/t/<dept>/<KEY>`.

### 7.4 The tree

`PlanGraph` with `roadmapSteps(roadmap, board, kept)` (new, in `roadmap.ts`) as its steps: id = key, title, `depends_on`
= `after`, and the box state from the ticket:

| Ticket | Box |
|---|---|
| done | `done`, green, "done 27 Nov" |
| in progress | `building`, "in progress" |
| planned, everything it waits on done | `ready`, "can start" |
| planned, waiting | `waiting`, "after 985" |
| blocked | `stuck`, "blocked by 985" |

Hovering a box lights its row and the reverse. That's the same `lit` state the ticket Workshop
uses, and `layoutSteps` lays it out as it does a plan.

### 7.5 The inspector

The row picked:

- its `why`;
- its estimate (`est.text`), or "set by the PM";
- planned against asked ("planned 9 Dec · asked for 4 Dec");
- what Jira has, and whether Approve wrote it ("written 28 Nov 16:02 · Target start, Target end ·
  Due date left alone");
- what it waits on and what waits on it;
- "Open its Workshop ↗".

With nothing picked, it shows the roadmap's summary, its findings, and "what moved".

### 7.6 Layout at each size

| | Middle panel (400 to 900, 560 by default) | 1512 | 1920 |
|---|---|---|---|
| Header | Key and title, status and dot; Approve · Change… on a second line; the progress line under it; "Open full ↗" | One line: ← Legal Gantt, key, title, status, dot, due, Approve · Change…; the progress line under it | The same as 1512 |
| Body | One column that scrolls: Gantt (labels 150 px), then the tree, then the inspector | Gantt full width, since days need the width; under it, the tree beside the inspector (560 px) | The Gantt beside a 620 px column holding the tree, with the inspector under the tree |
| Clicking a row | The ticket's Workshop takes the slot, with ← back to the epic | Opens `/t/<dept>/<KEY>` | The same |

No page scroll sideways: each picture has a `viewBox`. A Gantt wider than its frame scrolls
inside it (`.pv-frame`).

---

## 8. On the flow map

- **`Project`** in `flow-projects.ts` gains:
  - `roadmap?: { done: number; doing: number; planned: number; revision: number; status: Roadmap["status"] }`;
  - `verify?`, from F6a's `toVerify` on the roadmap. It reads `status`, `revision`, `written`
    and `changes`, which a roadmap has under the same names. The words are "Roadmap to verify".
- **`ProjectCard`** draws a strip under its title: a cell per ticket, green for done, filled for
  in progress, outlined for planned, with "4 done · 2 in progress · 4 planned". The red dot sits
  at the card's corner with its words. The counts come from the same read as the Workshop's
  progress line, so the two can't disagree.
- **Done keeps counting.** A done ticket's task-lead leaf leaves the tree as today. The card's
  `done` doesn't drop (section 6).
- **Clicking** the card or its dot opens the PM's Workshop in the middle slot.

---

## 9. What existing files take

Everything is additive. With no roadmap file, every path runs as today.

| File | Change |
|---|---|
| `src/lib/plan-time.ts` | `ticketEstimate`, `ticketPool`, `TicketRow`, `TicketEstimate` (F8) |
| `src/lib/pm/service.ts` | `setPlan(key, p, { due })`, `due: true` by default (195-2) |
| `src/cli/ops.ts` | `ops roadmap propose|change|approve|write|show` |
| `src/cli/heartbeat.ts` / `src/lib/chain-beat.ts` | `keepDone` for each roadmap file |
| `v2/src/lib/flow-projects.ts`, `v2/src/lib/flow.ts` | `Project.roadmap`, `Project.verify` |
| `v2/src/components/flow-map.tsx` | `ProjectCard`'s strip and dot; `ProjectPanel`'s "Its Workshop" |
| `v2/src/components/workshop.tsx` | The `roadmap` kind of `Proposal` (after F6b) |
| `v2/src/components/plan-view.tsx` | `PlanGraph`'s props exported for rows |
| `v2/src/app/t/[dept]/[key]/page.tsx` | An epic's key opens the PM's Workshop |
| `agents/project-manager.md` | The roadmap paragraph (5.1) |

New files:

- `src/lib/roadmap.ts`, `roadmap-store.ts`, `roadmap-cli.ts`
- `v2/src/components/roadmap-gantt.tsx`
- `v2/src/app/api/roadmap/[epic]/route.ts`

The route is off in preview (`OPS_PREVIEW`), as `/api/plan` is. Client components import only
`roadmap.ts`, `plan.ts`, `plan-time.ts`, `timeline.ts` and `plan-layout.ts`, never the store or
fs (CLAUDE.md).

---

## 10. The order of pieces

The 28 Nov build plan already has the pieces. This is their order, and what this note settles
for each.

| Wave | Piece | Waits on | Settled here | Size |
|---|---|---|---|---|
| 0 | **195-0** (#240), this note and the wireframes | 193-0's draft | All of it | — |
| 2 | **F8** (#209): `ticketEstimate`, `ticketPool`, `pool-read.ts` | 193-0, 195-0 reviewed | §3.2: the ladder plan → past tickets → 5 days; working days; size by sub-task count | M ~380 |
| 2 | **F6a** (#207): `toVerify` for a plan and a roadmap; the dot | 193-0 reviewed | §8: "Roadmap to verify" | S ~180 |
| 2 | **F6b** (#208): the Workshop shell and `Proposal` | F6a; 193-0, 195-0 reviewed | §7.2: the roadmap kind; no auto switch | L ~520 |
| 3 | **195-1** (#241): `roadmap.ts`: the type, `checkRoadmap`, `diffRoadmap`, `layoutRoadmap` | F8, 195-0 | §2.2 the shape (`jira`, `wip`, `dropped`, `est`, `set`); §2.3 the rules, including `R-ORDER` and `R-WIP`; §5.2 the diff against the last approved | M ~300 |
| 3 | **195-2** (#242): the store, `ops roadmap`, the write | 195-1 | §4: Lannon-only approve; `{ due: false }`; `jira` for retries; `ops roadmap write`; the epic not written; `keepDone` (§6.1) | L ~520 |
| 4 | **195-3** (#243): the epic's Gantt, done kept green | F6b, 195-2 | §6.2, §7.3, §7.6: bar states; the progress line's three forms; done from board and kept file | L ~500 |
| 4 | **195-4** (#244): the tree, what moved, Approve / Change | 195-3 | §5.3, §7.4: ghosts, labels, dropped rows, window line; ghost → new arrows deferred | M ~320 |
| 4 | **195-5** (#245): the PM's card strip and dot | F6a, 195-2 | §8 | S ~150 |
| 4 | **195-6** (#246): changes from the chat | 195-2 | §5.1: the PM's five steps; in-progress start kept | S ~120 |

- After 195-2, `ops roadmap` works from the terminal, and Approve writes Jira once.
- After 195-3, the PM's card opens the Gantt with done tickets green.
- After 195-4 and 195-6, "Legal moved the deadline" redraws and shows what moved.
- After 195-5, the map shows each epic's progress at a glance.

**Where this note differs from the sub-task issues.** Each needs his OK, or the issue edited to
match:

1. **195-1:** the write record is `jira`, not `written` (§2.2).
2. **195-1:** the type gains `wip`, `dropped`, `est` and `set`. The rules gain `R-ORDER`,
   `R-WIP` and `R-TIGHT` (§2.3).
3. **195-1:** `diffRoadmap`'s base is the last approved revision (§5.2).
4. **195-2:** approve refuses `OPS_WORKER` as well. The issue adds `ops roadmap write` for
   retries and `keepDone` (§4.1, §6.1).
5. **195-3:** done tickets come from the board *and* `<EPIC>.done.json`, because the board drops
   them after 90 days (§6.1).
6. **F8:** `ticketEstimate` takes the sub-task count and a ticket pool from the board, and a
   ticket without a plan is estimated from past tickets, not from its sub-tasks' hours (§3.2).

---

## 11. Edge cases

| Case | What happens |
|---|---|
| A ticket is added to the epic in Jira by someone else | The next `propose` is refused until the PM places it (`R-MISSING`). The Workshop lists it as "under the epic, not on the roadmap" |
| A ticket is moved to another epic in Jira | Its row is now `R-FOREIGN`. The approved roadmap draws it struck through with "moved to ENTAPPS-700". The next propose drops it |
| He drags a bar on the Legal Gantt after Approve | The tracker writes as today (Due date too). The Workshop's row says "Jira has 10 Dec; the roadmap says 9 Dec" until the next revision |
| Approve with Jira down | His approval is saved. No row is recorded in `jira`. The Workshop says "Jira: 0 of 7 written · Write the rest" |
| Two Approves (a double click) | The second finds every row recorded for that revision: 0 writes |
| An in-progress ticket's start differs from its Target start | The roadmap uses the real start (`actualStart`). Approve writes it as Target start |
| A ticket in progress before it was planned | `locked` from its real start. Only its end is placed |
| Every ticket is done | The progress line reads "10 of 10 done · finished 16 Dec, 2 days before 18 Dec". There are no open rows to write |
| No due date on the epic | No due line. The finish shows alone, with "no due date in Jira" |
| No history for the department | Every bar is the fallback, labelled "no history: 5 working days" |
| The PM proposes while he is mid-Change | His Change set `changes`. The PM's propose makes the next revision as usual; a stale Approve pinned to the old revision is refused |
| An epic with 40 tickets | The Gantt grows taller and the tree scrolls inside its frame; neither scrolls the page sideways (§7.6) |

---

## 12. Open points, each with a default (#171 style)

1. **Approve and Jira's Due date:**
   - (a) **leave Due date alone; write Target start and Target end, else the Planned line**
     (Lannon, 28 Nov: "leaving Jira's Due date alone on Approve")
   - (b) set Due date equal to Target end, as the tracker's drag does

   *Default: (a).* (§4.3)
2. **Tickets in flight at once (`wip`):**
   - (a) **2 by default; the PM proposes 1, 2 or 3 with a reason** (recommended: it makes the
     order mean something)
   - (b) no limit: every ticket starts as soon as what it waits on is done

   *Default: (a).*
3. **The epic's own dates on Approve:**
   - (a) **not written: a window change is in the roadmap and the decision log, and the PM says
     what Jira still shows** (recommended: the same reason as Due date)
   - (b) write the epic's Target end to the roadmap's finish

   *Default: (a).*
4. **Who may write what an approved revision still owes Jira (`ops roadmap write`):**
   - (a) **the PM or Lannon: it writes only what he approved** (recommended: the PM owns
     delivery)
   - (b) Lannon only

   *Default: (a).*
5. **Ghost → new bar arrows:**
   - (a) **deferred: a ghost bar and a `+4 d` label** (195-4 marks the arrows deferred)
   - (b) draw the arrows now

   *Default: (a).*
6. **The design picture for an epic:**
   - (a) **left out until a PM has one to draw** (recommended: a roadmap's parts are tickets, and
     the tree already shows them)
   - (b) a `design` field like a plan's, folded under the tree

   *Default: (a).*
7. **Working days:**
   - (a) **Monday to Friday, no holidays** (recommended: matches `isWeekend` and how Legal reads a
     date)
   - (b) calendar days

   *Default: (a).*
8. **A ticket with no plan:**
   - (a) **estimated from the department's past tickets of its size class** (recommended: it
     counts Legal's waits)
   - (b) the sum of its sub-tasks' step estimates

   *Default: (a).*

---

## 13. #195's acceptance criteria, and which piece shows each

| Criterion | Shown by |
|---|---|
| Clicking a PM's card opens its Workshop, with a Gantt row per ticket under the epic and the roadmap tree beside it | 195-3 (the Gantt, the card's click), 195-4 (the tree); screenshots at three sizes × two themes |
| A ticket that merges and leaves the flow map's tree stays as a green leaf and a green bar, and the progress line counts it | 195-2 (`keepDone`, tested), 195-3 (the bar and the line), 195-5 (the card's count; `roadmap.done === 4` test) |
| `ops roadmap propose` refuses a cycle or a ticket placed twice; Approve writes each ticket's dates once; nothing before Approve | 195-1 (`R-ACYCLIC`, `R-ONCE` with their reasons); 195-2 (the counting fake: 0, one per changed row, 0) |
| "Move the deadline to 15 Jan" makes a new revision; the Gantt shows old and new bars; his words are in the decision log | 195-6 (the decision line, r+1), 195-4 (ghosts and the window line) |
| `npm test`, both typechecks; checked at the middle panel, 1512 and 1920, light and dark | Every piece |
