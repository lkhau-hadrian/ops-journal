# The task lead's Workshop (gh#324)

One page per Jira ticket, for the task lead who owns it. It is the PM's Workshop one deck down.

- **The lower deck.** The PM has an upper deck: a Gantt of the epic's tickets. The task lead gets a
  lower deck for one ticket. It has a box per **change set** (one PR) with its id, its sub-tasks
  and what it waits on, drawn like the step graph. Under the boxes is a Gantt with a row per change
  set, framed by that ticket's row on the PM's Gantt.
- **Planned against the north star.** The PM keeps a **north star**: the epic's system design, its
  parts and how they connect. The task lead's plan is drawn against it, and each design part of
  the plan names the north-star part it builds on.
- **Balls on the agent graph.** Each change set is a **ball** on the agent graph, sitting at the
  box that has it now. Balls move as the loop moves them. The ticket is done when every ball, and
  so every sub-task, reaches done.
- **A graph he can edit.** He can add agents of any role, and draw where a pass and a fail go.
- **Off the old loop.** A ticket running on the old loop moves onto all of this without
  restarting anything.

This is the design note that sub-task 324-0 (#325) asks for. It has no code. It was read against
`main` at 76ab704 on Sunday 29 Nov 2026. The wireframes are in
[`task-lead-workshop-wireframes.html`](task-lead-workshop-wireframes.html), at 1512 and 1920, in
light and dark, one state per piece.

The worked example is **ENTAPPS-536** (FAR/DFARS Tool: Phase 1, under the epic ENTAPPS-702) and
its 12 real sub-tasks, as Jira and the loop had them on 29 Nov. It is a hard case on purpose:

- One sub-task merged, but Jira still says it's in progress.
- One was closed without a merge.
- One is 16 rounds into review on an open PR.
- Nine were never started.
- The ticket's own Target end on the PM's Gantt (27 Nov) has already passed.

It builds on three designs and redesigns none of them:

- [`ticket-workshop.md`](ticket-workshop.md) (#193): the kick-off, the agent graph, the timeline,
  edit mode and auto mode.
- [`pm-workshop.md`](pm-workshop.md) (#195): the roadmap, its Gantt, and the Approve that writes
  Jira once.
- [`blueprint-stays-current.md`](blueprint-stays-current.md) (#257, #261): the master blueprint and
  its history.

It also builds on #288's agent roles. The pieces are already filed as #326 to #331 (324-1 to
324-6). This note settles what those issues leave open.

---

## 0. His words, and what they are here

### 0.1 The words, mapped

| Lannon's words (29 Nov) | What it is here | Exists today | New in |
|---|---|---|---|
| "the task lead has a set of subtasks that are visualized well" | the step graph and the agent graph of a ticket's plan | `plan-view.tsx` `PlanGraph`, `workshop-graph.tsx` `AgentGraph` | — |
| "a lower level deck of the tickets", "a gantt view too" | **the lower deck**: a steps-style box per change set (its id, its sub-tasks, "waits on"), and under them a Gantt row per change set in days | the step graph: `PlanGraph`, `layoutSteps`; the PM's `Gantt` (`roadmap-gantt.tsx`), `layoutGantt` (`v2/src/lib/roadmap-gantt.ts`); the step timeline in hours (`workshop-time.tsx`) | 324-3 |
| "like the project manager has a upper deck gantt of all the tickets" | the PM's roadmap row for this ticket, drawn as the deck's **frame** | `Roadmap.rows` (`src/lib/roadmap.ts`) | 324-3 |
| "the core of the system design … stored and used as a north star by the PM" | **the north star**: one design per epic, in #174's design shape, kept by its PM with versions | Mission Control has it: `docs/blueprint/blueprint.json` (#257). Departments have nothing | 324-1 |
| "plans out the best course of action … architecturally sound and aligned" | each design part of a plan names the north-star part it **builds on**; `P-NORTH` checks it | `Plan.design.parts` (`plan.ts` `Part`), `checkPlan` | 324-2 |
| "a workspace for the graph design … how that ticket tackles the ask" | the agent graph in edit mode | `workshop-edit.tsx`, `applyEdits` (`plan-agents.ts`) | 324-5 |
| "all the subtasks need to be completed" | every change set's ball at **done**, which is every sub-task; the ticket closes then | `planDone` (`plan-run.ts`) | 324-4 |
| "like a turing machine … a subtask comes in as input … all the balls follow that map" | **balls**: a token per change set at the box it's at, moving as the run moves | `stepState`, `agentStates` | 324-4 |
| "play around with nodes … the different types of agents" | add or remove nodes of #288's roles, and draw pass and fail edges | `CHECK_KINDS` (verify, review, tests, security, integrate), `Check.before / after / "end"` (#289) | 324-5 |
| (from #324's "What's missing") "no running Legal ticket is on a plan" | kick a ticket off the old loop onto a plan, keeping what's done and running | `plan-cli.start` refuses a ticket on the loop | 324-6 |

### 0.2 Where we start from

| Today | File |
|---|---|
| A plan per ticket: steps, each with its Jira `subtask`, `depends_on`, criteria, size, a design (parts, links, machines), revisions, Approve pinned to a revision | `src/lib/plan.ts` (`PlanStep`, `Part`, `Design`, `checkPlan`), `plan-store.ts`, `plan-cli.ts` |
| The Planner's brief, built from Jira, the repo's guides, the playbook, the decision log, the kick-off and the context file | `src/cli/ops.ts` `plannerBrief`, `planShape`; `kickoff.ts`, `ticket-context.ts` |
| Who runs a plan: Builders at once (cap), checks before a step, after it or at the end, and the agent graph drawn from them | `src/lib/plan-agents.ts` (`Orchestration`, `Check`, `agentGraph`, `agentStates`, `applyEdits`) |
| Each step runs as a one-item loop on `agent/<key>-s<n>`; one shared Reviewer (the desk); checks on the approved head | `plan-run.ts`, `plan-desk.ts`, `plan-check.ts`, `plan-stack.ts` |
| A step's estimate and the plan's forecast, in hours; a ticket's estimate in working days | `src/lib/plan-time.ts` (`forecast`, `ticketEstimate`) |
| The ticket Workshop: header, agent graph, steps and design, timeline, inspector, edit mode, auto mode, kick-off view | `v2/src/components/workshop*.tsx`, `v2/src/lib/workshop.ts`, `/api/workshop/[key]` |
| The PM's Workshop: the roadmap Gantt and tree; Approve writes Target start and end with `{ due: false }` | `roadmap-gantt.tsx`, `v2/src/lib/roadmap-gantt.ts`, `src/lib/roadmap*.ts`, `pm/service.ts` `setPlan` |
| The master blueprint: parts, links, machines, the epics mapped to parts, `history` of versions; it changes by a PR he merges | `docs/blueprint/blueprint.json`, `src/lib/blueprint*.ts`, `ops blueprint check|show|render|fold` |
| The old loop: one Builder and one Reviewer in turn on one branch, items queued → building → in review → pr-open → merged | `src/lib/build-loop.ts`, `loop-cli.ts`, `loop-beat.ts`; `crew-beat.ts` routes each crew |
| The blueprint look: `bp-*` classes, `BpDefs` | `v2/src/lib/blueprint.ts`, `v2/src/components/blueprint.tsx` |

Four things are missing:

- **A north star for a department epic.** There is nothing a Legal plan can be checked against.
- **Days for one ticket.** The ticket Workshop's timeline is in hours, per step, and it has no
  sub-task rows. A Jira sub-task has no Target dates, and nothing writes them.
- **The run as a picture of work moving.** Nodes have a state, but nothing shows which sub-task
  is where.
- **A way off the loop.** `plan-cli.start` refuses a ticket on the loop:
  `ENTAPPS-536 is already on the build loop … A plan is for a ticket that hasn't started`. Every
  running Legal ticket is on the loop.

The rule, as in #174, #193 and #195: **everything new sits on top of what runs.**

- The north star is a `Design`, so `DesignPicture` draws it and the blueprint's checks check it.
- The lower deck is #174's step graph, each box listing its sub-tasks, over the PM's Gantt fed
  change sets.
- A ball's place is read from `stepState`, so a ball and a box can't disagree.
- The editable graph compiles to the `Orchestration` the runner already runs.
- Moving off the loop hands the loop's live item to a plan step. Nothing is started again.

### 0.3 What a canvas shows, and what the inspector shows

Every drawing in this Workshop follows one rule (Lannon, 29 Nov): **the canvas says what a thing is;
the inspector says everything else.**

| On the canvas | In the inspector, on click |
|---|---|
| A few boxes: five on the agent graph, six on a north star, one per change set on the deck, and one Gantt row per change set | the rest: lanes, seats, files, links, sub-tasks |
| Each box's name and **one plain sentence** ("Checks each change against its sub-tasks.") | what it does in full, its seat, its files |
| Balls with a short name ("Restart"), four at most; done ones are a count | each sub-task with its key, Jira status, Due date, Open in Jira ↗ |
| Wires with **no words**. Solid passes on, dashed sends back, dashed blue is new, red can't be saved. One legend line under the drawing says so | what the wire carries, and why a red one is refused |
| **No ids or codes**: no ENTAPPS keys in boxes, no S1 or C1, no rule ids, no file names | all of them, in small mono at the bottom |
| A refusal in plain words in the edit bar ("One wire can't be saved: it skips your merge.") | the rule id (`G-YOU`) and what to do |

The deck is the one place ids sit on the canvas: each box's change-set id (S2) and its sub-task
keys, and the keys in each Gantt row's label, because the deck *is* the list of what gets built.
The Gantt carries no step ids and no rule ids. A render test per piece reads each SVG's text and fails on a step id, check id or
rule id.

---

## 1. Piece 1 (324-1, #326): a north star per epic, kept by its PM

### 1.1 Its shape

It is the master blueprint's design, at an epic's size. It is the `Design` #174 already has
(parts, links, machines), and each part carries what a plan needs in order to build on it:

```ts
// src/lib/northstar.ts — client-safe: the type, checkNorthStar, diffNorthStar, partsLine
export type StarPart = Part & {                      // plan.ts Part: { id, label, kind, steps? } (steps unused here)
  what: string;                                      // the one plain sentence its box shows: "Holds the FAR and DFARS text and its past versions."
  files: string[];                                   // where it lives in the epic's repo; [] for a part with no code yet
  planned?: true;                                    // in the design, no code yet (Stage 5): drawn dashed
  lands: string[];                                   // the tickets and sub-tasks that build on it, kept by 324-2's approvals
};
export type NorthStar = {
  epic: string;                                      // ENTAPPS-702
  dept: string;                                      // legal
  version: number;                                   // 1, 2, …: a version is an approved design, not a draft
  status: "proposed" | "approved";                   // the latest version; an approved one is what plans are checked against
  repo: string; read_from: { commit: string; date: string };   // the code it was drawn from (LITT a85a04e)
  design: { parts: StarPart[]; links: Link[]; machines: Machine[] };
  outside: { id: string; label: string }[];          // Box, Bedrock, eCFR: drawn as outside boxes
  history: { version: number; at: string; by: string; words: string; what: string; from?: string }[];
  // from: what asked for the change ("ENTAPPS-536 r1, S10"); words: his, on Approve
};
```

- **Why `Design` and not the blueprint's `Blueprint`:**
  - The blueprint carries the whole app: files with line counts, imports, a heat map of hot files,
    and every epic. An epic needs only the design layer.
  - `DesignPicture` and `layoutDesign` draw a `Design` today. So a north star is drawn with no new
    drawing code, in the blueprint look.
  - `checkBlueprint`'s probe, which runs a design through `checkPlan`'s `P-DESIGN` rules, checks it
    the same way (§1.6).
- **ENTAPPS-702's v1** is in the wireframe (state 1), with six parts drawn from LITT's FAR/DFARS
  code on main: Deal and documents (`documents`), Official text (`corpus`), Legal's rules
  (`rules`), Determination (`determine`), Records (`records`), and Stage 5 (`pushback`,
  planned). Each part's `what` is the one sentence its box shows ("Decides which clauses apply,
  and shows why."). Its id and files show only in the inspector (§0.3).

### 1.2 Parts with and without code

A north star is a design, not a map of the code. It can hold a part no code has yet. Stage 5's
pushback builder (ENTAPPS-493) is in Phase 1's description, and nothing in LITT builds it yet. It
is `planned: true`, drawn dashed, with "no code yet". A plan may build on it. The first plan that
does gives it its `files` on the next version. Its dashes go once a version has files for it.

### 1.3 It changes only on his word, with its history

| Command | Who | Does |
|---|---|---|
| `ops northstar propose <EPIC> --file <draft> [--from "<KEY> r<n>, S<n>"]` | the PM | Checks the draft (§1.6) and saves it as v<n+1>, `proposed`. The PM's card and Workshop show "North star to verify" (#207's needs-you blue). No plan is checked against it yet |
| `ops northstar approve <EPIC> --version <n>` | **Lannon only** | Refused from any `OPS_SEAT`, `OPS_ROLE` or `OPS_WORKER`, as `ops roadmap approve` is. Pinned to v<n>. Saves `approved`, adds his words to `history`, and writes one decision-log line (`addDecision`, key = the epic) |
| `ops northstar refuse <EPIC> --version <n> --because "<his words>"` | Lannon, or the PM on his word | Drops the proposed version and keeps the line in `history`. A plan that asked for it is told (§2.3) |
| `ops northstar show <EPIC>` | anyone | The current version, what changed since the one before, and what is waiting |

- **Files.** The current version is `~/.ops/roadmaps/<EPIC>.northstar.json`. Each older version is
  kept as `<EPIC>.northstar.v<n>.json`. It sits beside the roadmap, so it goes where the roadmap
  goes (Q1). It isn't a roadmap revision: a roadmap moves with dates every week, while a north
  star moves only when the design does.
- **The Workshop's Approve** posts `POST /api/roadmap/<EPIC> { action: "northstar-approve",
  version }`. The route already runs `ops roadmap` as Lannon from the app, and it gains this action.

### 1.4 Mission Control's epics read the master blueprint

A Mission Control epic is a `gh#` issue with sub-issues (`mc-epics.ts` `mcTree`). It has no
north-star file. `readNorthStar(epic)` returns `designOf(readBlueprint())` with its 17 parts. Its history is
the blueprint's `history`. Its Approve is his merge of the fold PR (#261). So
`ops northstar propose` on a Mission Control epic is refused, with a pointer: "Mission Control's
north star is the blueprint: fold the change (ops blueprint fold) and open its PR". Every plan on a
Mission Control issue builds on blueprint parts the same way a Legal plan builds on 702's parts.

### 1.5 Shown in the PM's Workshop

- A **North star** section under the roadmap: `DesignPicture` of the current approved version.
  Each box has its name and its one sentence. Wires have no words. A proposed version is overlaid,
  with its new parts dashed in the accent (`st-new`) and its dropped parts struck through.
- The inspector shows, with nothing clicked:
  - the change to verify, with Approve v<n> and Refuse…;
  - the history list;
  - where it was read from.
- **Clicking a part** shows its files in the repo, how it connects (each link in words), and what
  builds on it (`lands`: the change sets and their sub-tasks).
- The PM's card on the flow map gets the needs-you mark with "North star to verify". That is
  `toVerify`'s rule, reading `status` and `version`.

### 1.6 Files, reuses, criteria, size

- **Touches:**
  - `src/cli/ops.ts`: `ops northstar`, its dispatch, and the seat refusal on approve.
  - `src/lib/roadmap-store.ts`: the two file names.
  - `v2/src/components/roadmap-gantt.tsx`: `PmWorkshop` gains the section.
  - `v2/src/app/api/roadmap/[epic]/route.ts`: `northstar` in the read, and the approve action.
  - `agents/project-manager.md`: one paragraph on drawing it from the repo and proposing changes.
- **New:** `src/lib/northstar.ts`, `northstar-store.ts`, `northstar-cli.ts`, and their tests.
- **Reuses:**
  - `Design`, `Part`, `Link` and `Machine` from `plan.ts`.
  - `checkPlan`'s `P-DESIGN` rules, through the probe that `checkBlueprint` uses: two parts with
    one id, a link to a part that isn't drawn, a machine move to a state that doesn't exist.
  - `designOf` and `readBlueprint` for Mission Control's epics.
  - `DesignPicture` and `layoutDesign`, with the `bp-part is-thing` classes.
  - roadmap-cli's io pattern and its seat refusal.
  - `addDecision`, and the `toVerify` shape.
- **Criteria:**
  1. Propose checks the draft with the `P-DESIGN` rules, and the tests show a broken link refused
     with its reason.
  2. Approve is refused from a seat, and pinned to its version.
  3. Approving writes one decision line and one `history` entry, and v<n−1> stays on disk.
  4. A Mission Control epic reads the blueprint's 17 parts, and propose on it is refused with the
     fold pointer.
  5. The PM's Workshop shows the picture and "North star to verify" at 1512 and 1920, light and
     dark.
- **Size:** about 540 lines. That is 380 of code (northstar.ts 150, store 50, cli 130, ops 30,
  Workshop and route 20 more after reuse) and 160 of tests.

---

## 2. Piece 2 (324-2, #327): plans aligned to the north star

### 2.1 The Planner's brief carries it

`plannerBrief` gains one section, **"The north star (ENTAPPS-702 v1)"**, after "The kick-off".
It has:

- each part's id, kind, label, `what` and `files`;
- the links, as "documents → extract: the deal's PDFs";
- the outside things;
- one paragraph of instructions:

> Every part of your design builds on one or more of these parts: write their ids in the part's
> `builds_on`. If what you draw belongs to none of them, don't stretch one to fit. Put `propose`
> on the part instead, with the north-star part you'd add (`{ label, kind, what, links }`) and why.
> The project manager gets it as a change to the north star, and the steps on that part wait until
> Lannon approves it.

The north star is read once per brief by `readNorthStar(epicOf(KEY))`. It shows only the approved
version. If there is none, the section says so in one line (Q5).

### 2.2 Each design part names what it builds on

```ts
// plan.ts
export type Part = {
  id: string; label: string; kind: …; steps?: StepId[];
  builds_on?: string[];                              // north-star part ids (324-2)
  propose?: { label: string; kind: Part["kind"]; what: string; links: Link[]; why: string };   // a north-star part it needs and isn't there
};
```

What a change set builds on is shown in words in its inspector: "Builds on Official text". In the
wireframe (state 3), "Box labels a file ITAR or CUI" (570) builds on a part that isn't in the north
star yet. Its deck box says "waits on the north-star change", and its inspector names the proposed
part, Box classification. None of this is a chip or a code on the canvas (§0.3).

### 2.3 `P-NORTH`: refused, or proposed to the PM

`checkPlan(raw, ctx)` gets `ctx.north?: NorthStar`, the approved version. `checkNorth(plan, north)`
in `northstar.ts` adds its findings:

| Rule | Level | When | Reason given |
|---|---|---|---|
| `P-NORTH` | error | a part has no `builds_on` and no `propose` | `the part "Box classification reader" builds on no part of ENTAPPS-702's north star: name one in builds_on, or propose one` |
| `P-NORTH` | error | `builds_on` names an id the north star doesn't have | `the part reader builds on "intake", which isn't a part of ENTAPPS-702's north star (its parts: documents, extract, …)` |
| `P-NORTH` | warn | a part has `propose` | `"Box labels a file ITAR or CUI" proposes a north-star part, Box classification: it goes to the project manager, and this change set waits on Lannon's word` |
| `P-NORTH` | warn | the epic has no approved north star | `ENTAPPS-702 has no north star yet: the plan isn't checked against one` |
| `P-NORTH-PLANNED` | warn | a part builds on a `planned` part | `S11 builds on pushback, which has no code yet: S11 is where it starts` |

What a proposal does, step by step:

1. `ops plan propose` saves the plan as usual. For each `propose`, it then runs
   `ops northstar propose <EPIC> --from "<KEY> r<n>, <step>"` with the current version plus the new
   part and its links. If a proposed version already waits, the part joins it (one proposal at a
   time per epic). The PM is told in its inbox.
2. **The steps on that part wait.** `nextSteps` holds a step whose part carries an unapproved
   `propose`. It uses the same seam as a check that blocks, `checksHolding`. The step's box and its
   lower-deck box say "waits on the north-star change". The rest of the plan runs.
3. **Approve v2** lifts the hold on the next beat, and the part is written into `lands`.
   **Refuse** tells the Planner through its inbox: "Lannon refused the north-star part
   'Box classification': <his words>. Redraw "Box labels" on the parts there are, or send a Change."
   The plan gets a `P-NORTH` error on its next check, so its next revision has to settle it.

Approving the plan is still separate from approving the north star. Each is his own press (Q4).

### 2.4 Files, reuses, criteria, size

- **Touches:**
  - `src/lib/plan.ts`: `Part.builds_on`, `Part.propose`, `ctx.north`, and the hold in `nextSteps`.
  - `src/lib/plan-cli.ts`: propose runs the north-star propose, and refuse wakes the Planner.
  - `src/cli/ops.ts`: `plannerBrief`'s section and `planShape`'s two fields.
  - `v2/src/components/plan-view.tsx`: `DesignPicture`'s chip.
  - `agents/task-lead.md`: one line on reading P-NORTH.
- **New:** `checkNorth` and `northSection` in `northstar.ts` (from piece 1), and tests.
- **Reuses:**
  - `checkPlan`'s finding pipeline: errors refuse, warnings are kept.
  - `checksHolding`'s hold.
  - `wakePlanner` and the inbox.
  - piece 1's propose path.
- **Criteria:**
  1. A plan whose part builds on nothing is refused with the reason above.
  2. A part naming an unknown north-star id is refused.
  3. A part with `propose` saves, makes a proposed north-star version that names its plan and
     step, and holds only its steps. Approving that version starts them.
  4. The brief carries the approved north star and never a proposed one.
  5. A Mission Control plan is checked against the blueprint's parts.
- **Size:** about 430 lines (270 code, 160 tests).

---

## 3. Piece 3 (324-3, #328): the lower deck, a box per change set

### 3.1 Change sets

A **change set** is one plan step, built by one Builder and shipped as one PR, carrying one or more
of the ticket's sub-tasks. Today a step carries one (`PlanStep.subtask: string | null`). The PM
already asks for more than that: "the Stage 3 guide (ENTAPPS-839 to 842, one PR)", 25 Nov.

```ts
// plan.ts
export type PlanStep = {
  /* … as today … */
  subtask: string | null;                            // kept: the first of `subtasks`, so every reader of today's plans still works
  subtasks?: string[];                               // the change set's sub-tasks, in order; absent = [subtask]
};
export const subsOf = (s: PlanStep) => s.subtasks ?? (s.subtask ? [s.subtask] : []);
```

- **The checks follow.**
  - `P-SUBTASK` checks each key in `subsOf`.
  - `P-SUBTASKS-LEFT` counts a sub-task as owned when any step lists it.
  - A new `P-SUBTASK-TWICE` refuses a sub-task listed in two steps.
- **The criteria** of a change set are each of its sub-tasks' criteria, grouped under its key
  (`contractOf`). The Reviewer scores them sub-task by sub-task.
- **`subtasksOnApprove`** still creates a Jira sub-task only for a step that names none.
- **The Planner's brief** says to group sub-tasks that change the same part, and ship together, into
  one change set. Each change set's name is in words Lannon would use. In the example, 701
  is done before the plan (one possible answer to Q11), and the other 11 sub-tasks make five change
  sets: S1 "Survives a restart", S2 "Stages 3 and 4 read plainly", S3 "The official text, checked
  and current", S4 "Box labels a file ITAR or CUI" and S5 "Stage 5: compliance and pushback".

### 3.2 The boxes: drawn like the step graph

The lower deck has two parts, one over the other: **boxes** drawn the way #174's step graph is, and
**a Gantt** under them (§3.3), like the PM's upper deck. Each change set is one box, holding three
things:

- **its id and its name** on the first line: "S2  Stages 3 and 4 read plainly";
- **its sub-tasks**, one line each, key and title: "839  Contract applicability explains itself";
- **what it waits on** on the last line: "waits on S1", "waits on S2, S3", "waits on the north-star
  change" or "waits on nothing". Its state word sits at the right: "in review", "being built",
  "waiting", "done 30 Nov".

Where things go:

- **Arrows are `depends_on`.** The box state is `stepState`'s, with the same tints (`st-ready`,
  `st-building`, `st-in-review`, `st-done` and so on).
- **Columns come from the longest chain**, as `layoutSteps` does today.
- **A sub-task no change set owns** is listed in one line under the boxes: "Done before the plan:
  701 …", or "Not in the plan: …" (`P-SUBTASKS-LEFT`).
- **Clicking a box** shows, in the inspector:
  - its dates (§3.4) and the date Legal asked for;
  - what Approve writes (§3.6);
  - its north-star part;
  - each sub-task's Jira status, with Open in Jira ↗.
- **Linked.** Hovering a box lights its Gantt row and its ball on the agent graph, and each of
  those lights the box back. That's one `lit` state keyed by the change set.

`PlanGraph` and `layoutSteps` draw the boxes. They gain two options:

- `lines: string[]` per box, its sub-tasks, with the box growing one line each;
- `foot: string`, the "waits on" line.

The step graph in "Steps and design" stays as it is. On a plan whose change sets each carry one
sub-task, the two show the same boxes.

### 3.3 The Gantt under the boxes

The task lead's own Gantt is one deck under the PM's: **one row per change set**, in the plan's
order. It is drawn in the same plain look as the PM's Workshop Gantt ([`pm-workshop-wireframes.html`](pm-workshop-wireframes.html),
`roadmap-gantt.tsx`): weekends shaded, Mondays ticked, a word at the end of a bar.

- **The row label** is the change set's name, with its sub-task keys as a short list at the right
  of the label column: "Stages 3 and 4 read plainly    839 840 841 +2". The full list is in the
  box above and in the row's inspector.
- **Bars, always with a word as well as a colour:**
  - **done:** solid green at its real dates ("done 30 Nov");
  - **at work:** solid from its real start to today, then hatched to its forecast end;
  - **planned:** hatched;
  - **waiting on him or on the north-star change:** hatched, with its words in `--late`.
- **Lines and marks:**
  - **today:** a red line;
  - **the finish:** a thin ink line, "all PRs ready Fri 11 Dec";
  - **Legal's ask:** a ◇ for the earliest Due date among a change set's sub-tasks.
- **A done change set from before the plan** keeps its row, green, at its real dates. In the
  example that's "A deal takes a fourth file" (701). Whether 701 counts as done is still Q11.
- **The canvas carries no codes.** There are no step ids and no rule ids. The sub-task keys in
  the label are the one exception, because they are the list he asked for. Everything else is in
  the inspector.
- **Click or hover a row** and it does the same as its box.

Each row maps to the PM Gantt's `GLine` (`v2/src/lib/roadmap-gantt.ts`), so `layoutGantt` and
`Gantt` (#195) draw it as they are. The only new thing is the row label's key list (`GLine.keys?:
string[]`).

### 3.4 Dates, in days

- **From the plan's forecast.** `forecast(plan, run, pool, now)` already gives each step its
  start, its "PRs ready" and its "merged at your pace" in hours. A change set's days are:
  - start: the Pacific date of the forecast start;
  - end: the Pacific date of its merged mark.

  The merged mark includes his median wait to merge. That makes it the honest one for a Jira date:
  843 took four days of rounds on PR #203, not 0.6 hours. `endOfDayPT` (`timeline.ts`) does the
  date.
- **Where they show:**
  - on the Gantt;
  - in each box's and row's inspector;
  - on the progress line ("all PRs ready Fri 11 Dec").

  The Workshop's hours timeline (#193) stays as its own section (Q6).

### 3.5 The PM's row as its frame

- **The frame** is the ticket's row on the PM's roadmap. That's the approved roadmap's `rows[KEY]`
  if there is one. Otherwise it's the board's Target start and end for the ticket, the same bar
  the Legal Gantt draws.
- **On the Gantt it's a band** across the top, labelled "the PM's row for this ticket" with its
  dates. Its two ends are carried down every row as dotted lines, and the days past its end are
  tinted, with the words "past the PM's row".
- **Over the boxes,** the section's note says it in words: "the PM's row for this ticket: 17 Nov →
  27 Nov; this plan's PRs are ready Fri 11 Dec, past it". The progress line says "past the PM's
  row (27 Nov)" in `--late`. For 536 that's the real case. The PM's row ended on 27 Nov, and six
  sub-tasks (839 to 844) were added on 25 Nov.
- **`P-FRAME`**, a warning on the plan, says it in the inspector: "The plan ends Fri 11 Dec, 10
  working days after the PM's row". The task lead tells the PM with `ops tell` on the plan's
  Approve, never before. The PM decides whether to redraw its roadmap (#195 §5.1). **The deck
  never writes the parent ticket's dates** (Q8).

### 3.6 Approve writes Target start and end to every sub-task, never Due date

`plan-cli.approve` already turns steps into Jira sub-tasks (`subtasksOnApprove`). It gains one
step after that:

```
approve r<n>:
  … as today: checkPlan, subtasksOnApprove, save approved, scheduleSteps …
  for each change set not done, for each of its open sub-tasks:
    skip  if plan.jira[sub] already has these dates for revision n      (a retry writes only what's missing)
    skip  if Jira's Target start and end already equal them
    start = the change set's real start if it has started (locked), else the forecast's
    write service(dept).setPlan(sub, { start, end }, { due: false })    ← #195's write, unchanged
    record plan.jira[sub] = { start, end, revision: n, at, how }
  a failure: that sub-task stays unrecorded, the rest go on; the Workshop says "Jira: 10 of 11 written · Write the rest"
```

- **A change set's sub-tasks share its dates.** They ship in one PR, so they land together.
- **Due date is never written.** It's Legal's ask, as in #195 §4.3. The inspector shows "planned
  3 Dec · asked for 4 Dec".
- **Only on Approve.** A forecast that moves later shows on the deck as "Jira has 3 Dec; the
  forecast is now 5 Dec". It is written with the next revision's Approve (Q7).
- **`ops plan write <KEY>`** writes what an approved revision still owes, as `ops roadmap write`
  does.
- **Planning approval stays his word** on a department ticket. Nothing here changes who may press
  Approve.

### 3.7 Files, reuses, criteria, size

324-3 is two PRs, because change sets touch the plan's model and the deck is a screen:

- **324-3a, change sets** (about 300 lines: 170 code, 130 tests):
  - Touches:
    - `src/lib/plan.ts`: `subtasks`, `subsOf`, and the three `P-SUBTASK` rules.
    - `src/lib/plan-run.ts`: `contractOf` grouped by sub-task, and `subtasksOnApprove`.
    - `src/cli/ops.ts`: `planShape` and the brief's grouping paragraph.
    - `src/lib/kickoff.ts`: sub-tasks listed under their change set.
  - Reuses: `checkPlan`'s pipeline, and the criteria parser (`parseContract`).
  - Criteria:
    1. A plan from before 3a reads and runs unchanged.
    2. A step with three sub-tasks is checked against all three.
    3. A sub-task in two steps is refused with its reason.
    4. The Reviewer's brief lists the criteria under each sub-task's key.
- **324-3b, the deck and the write** (about 580 lines: 380 code, 200 tests). If it runs over, the
  Jira write moves to a 3c of its own:
  - Touches:
    - `src/lib/plan.ts`: `Plan.jira?`, the roadmap's record shape.
    - `src/lib/plan-cli.ts`: approve's write and `write`.
    - `src/cli/ops.ts`: `planIo.setPlan`, through the dynamic import of `pm/service.ts`, and
      `ops plan write`.
    - `v2/src/lib/plan-layout.ts`: `layoutSteps`' `lines` and `foot` options.
    - `v2/src/components/plan-view.tsx`: `PlanGraph` draws them.
    - `v2/src/lib/roadmap-gantt.ts`: `GLine.keys`, the row label's key list.
    - `v2/src/components/roadmap-gantt.tsx`: `Gantt` draws the keys and takes a frame band.
    - `v2/src/app/api/workshop/[key]/route.ts`: the deck's read (sub-tasks from `lifecycle`, the
      frame from the roadmap).
    - `v2/src/components/workshop.tsx`: the deck section, its note, and the box's inspector.
  - New:
    - `src/lib/plan-deck.ts`, pure: `deckBoxes(plan, boxes, subtasks)`, `deckDates(plan,
      forecast)`, `deckRows(plan, dates, frame) → GLine[]`, `owed(plan, dates)`, and
      `frameFinding` (`P-FRAME`).
    - `v2/src/components/workshop-deck.tsx`: the boxes over the Gantt, linked by `lit`.
    - tests.
  - Reuses:
    - `PlanGraph`, `layoutSteps` and `stepState`.
    - `layoutGantt`, `Gantt` and `GLine` from the PM's Workshop.
    - `timeline.ts`'s `barSpan`, `isWeekend` and `endOfDayPT`.
    - `forecast`.
    - `setPlan(…, { due: false })`.
    - the roadmap's `jira` record pattern.
    - `lifecycle()`.
  - Criteria:
    1. A box per change set with its id, its sub-tasks and its "waits on" line, arrows from
       `depends_on`, and done ones in `st-done`.
    2. Under the boxes, a Gantt row per change set with its sub-task keys in the label: solid for
       done, hatched for planned, a red today line, framed by the PM's row, with no step or rule id
       drawn (a render test reads the SVG's text).
    3. Hovering a box lights its row, and the reverse.
    4. A box's or row's inspector carries its dates and what Approve writes.
    5. A counting fake service sees 0 writes before Approve, one per open sub-task with changed
       dates on Approve, 0 on a second Approve, and never a Due date.
    6. Screens at 1512 and 1920, light and dark.

---

## 4. Piece 4 (324-4, #329): change sets as balls on the agent graph

### 4.1 Where a ball is

A ball is a **change set** (536 has five to build for its 12 sub-tasks). Each ball is labelled with the change set's short name ("Restart", "Stages 3–4"), never a key or a
code. `ballOf(step, box, run, graph) → nodeId` goes in `plan-agents.ts`. It is pure and reads only
what `stepState` and `agentStates` already read, so a ball can't disagree with its step's box.

| The change set | Its ball is at |
|---|---|
| not started (`waiting`, `ready`) | **Waiting**, as a dashed pill |
| a `before` check (a test writer) running on it | that check |
| `building`, or a `changes` round | **Builders** |
| `in review` | **Reviewer** |
| approved, an `after` check running or failed | that check |
| approved, its PR open or due to open | **You** |
| merged, or closed as done on his word | **Done**, as a count, not a pill |
| `stuck` | where it stuck, in red |

- **A handful at most (Lannon, 29 Nov).** The canvas never draws more than four balls.
  `ballsShown(balls, 4)` decides which:
  1. Done is always a count ("2 done"), and clicking it lists them.
  2. If more than four are still not done, Waiting turns into a count next ("+3 waiting").
  3. If that still leaves more than four, the box with the most balls turns into a count, then the
     next.

  The ones at work are the last to fold.
- **The canvas has five boxes**: Waiting, Builders, Reviewer, You and Done. Each has one plain
  sentence ("Checks each change against its sub-tasks."). The lanes are one Builders box. Its
  inspector says how many run at once and which change set is in which lane.
- **Wires carry no words.** Solid passes on, dashed sends back, and one legend line under the
  canvas says so.
- **A sub-task no change set owns** (done before the plan, or left out on his word) has no ball.
  It shows in the inspector of the Done box or the deck's "Not in the plan".
- **The trail.** A ball that moved in the last hour shows a dotted trail from the box it left. Its
  last move comes from the run's times: the start of the round, the review, the approval and the
  merge.

### 4.2 Moving live

The Workshop polls `/api/workshop/<KEY>` every 4 seconds, as it does today. When a ball's box
changes between two polls, it slides there in 600 ms. With reduced motion it jumps (Q15). Nothing
animates while it sits still.

### 4.3 Clicking a ball

A ball is a button with its name on it. Clicking it, or pressing Enter, opens it in the inspector:

- its name, how many sub-tasks it carries, and the north-star part it builds on;
- **its sub-tasks**, each with its key, title, Jira status, Due date and **Open in Jira ↗**;
- its dates, and what Approve writes;
- **Its terminal** (the seat of the box it's at, `TerminalPane` as #193 §6.4) and **Its PR**;
- the codes, in small mono at the bottom: step id, sub-task keys, `builds_on`.

Hovering a ball lights its deck box, and the reverse. That's the same `lit` state (`linked` gains
the change set). Clicking a box opens the box's detail the same way: what it does, its seat, and
how many run at once.

### 4.4 Done when every ball is done

- **The progress line** counts change sets: "1 of 5 done, and 701 before the plan · 1 with the
  Reviewer · 1 being built · 2 waiting · the ticket closes when all are done".
- **At 5 of 5** (which is all 12 sub-tasks):
  1. The line reads "All done".
  2. The task lead is told once, in its inbox, to move the parent to Done. It does that with its
     completion report, through `ops jira move <KEY> done --because`, which already refuses Done
     without a delivery report (Q9).
  3. The task lead then closes the Ops Journal ticket as today.
- **A change set at Done with a sub-task still open in Jira** says so in its inspector ("Jira:
  ENTAPPS-701 In Progress"). The task lead's rule ("Done on merge") moves it.

### 4.5 Files, reuses, criteria, size

- **Touches:**
  - `src/lib/plan-agents.ts`: `ballOf`, `ballsOf`, and `linked` with change sets.
  - `v2/src/lib/workshop.ts`: `balls` in `WorkshopData`.
  - `v2/src/app/api/workshop/[key]/route.ts`.
  - `v2/src/components/workshop-graph.tsx`: the five boxes with their sentence, and balls as
    pills inside them.
  - `v2/src/components/workshop.tsx`: the inspector's change-set view and the progress line.
  - `v2/src/lib/blueprint.ts`: `.bp-ball` and its states, added once for every graph.
- **Reuses:**
  - `stepState`, `agentStates`, the desk view and the check runs.
  - `planDone`, and 324-3a's `subsOf`.
  - `TerminalPane`.
  - the `lit` linking.
  - `ops jira move` with its delivery-report rule.
- **Criteria:**
  1. `ballOf` is tested for each row of §4.1 from fixtures. Ten beats of a fake run move a ball
     Waiting → Builders → Reviewer → You → Done.
  2. No key, step id or rule id is drawn on the agent graph (a render test reads the SVG's text),
     and `ballsShown` never returns more than four pills, tested with 2, 5 and 12 change sets.
  3. A click opens its sub-tasks with a Jira link for each.
  4. All balls at done says "All done" and tells the task lead once.
  5. Screens at 1512 and 1920, light and dark.
- **Waits on** 324-3a for `subsOf`.
- **Size:** about 470 lines (330 code, 140 tests).

---

## 5. Piece 5 (324-5, #330): the graph as a machine he can edit

### 5.1 What he can do

In edit mode, beside #193's handles (cap, checks, dependencies), he can:

| He does | The edit |
|---|---|
| drags a role from the palette onto the graph: builder, reviewer, verify, tests, security, integrate, tracer, or any `CHECK_ROLE` name | `{ op: "add-node", node: { role, at, when? } }` |
| removes a node with × | `{ op: "remove-node", id }`. Waiting, You and Done can't be removed |
| draws an edge from a node's side to another node, then picks what it fires on: **pass**, **fail** or a **rule** | `{ op: "edge", from, to, on: "pass" | "fail" | { rule } }` |
| drags an edge's end off | `{ op: "remove-edge", from, to, on }` |
| sets which balls a node takes: every step, some steps, or a #292 rule (`path ∈ backend/internal/api/**`) | `{ op: "node", id, when }` |

Edits pile up, are checked as he draws, and save as one revision with his note. That's #193 §5.2
as built (`ops plan edit`, `applyEdits`, "Save as r2"). His edit isn't his approval.

**On the canvas (§0.3):**
- The palette names roles in words: Builder, Verifier, Test writer, Security check, Integration
  check.
- A new box carries its name and one sentence ("Looks for holes in changes to the API and the
  records."). It is dashed until saved, and so are its wires.
- A wire's pass, fail or rule is in its style and in the inspector, never written on it:
  - solid passes on;
  - dashed sends back;
  - a rule wire is solid, and its rule is in the inspector.
- Clicking a box or a wire shows which change sets go through it and what each wire does.
- The balls are hidden in edit mode, so the canvas holds only the machine. They keep moving, and
  the progress line still counts them.

The rule's text (`path ∈ backend/internal/api/**`) and the role id (`security`) are in the
inspector's small mono line.

### 5.2 The graph is stored, and compiles to what runs

Today the graph is derived (`agentGraph` from the orchestration), and its edges are drawn, not
followed. Once he draws one, it has to be stored:

```ts
// plan-agents.ts
export type GNode = { id: string; role: "start" | "builder" | "reviewer" | "you" | "end" | string; when?: When; by: "planner" | "lannon" };
export type GEdge = { from: string; to: string; on: "pass" | "fail" | { rule: string } };
export type AgentMachine = { nodes: GNode[]; edges: GEdge[] };   // Orchestration gains `graph?: AgentMachine` (plan.ts's Machine is the design's state machine)
export type When = { steps?: StepId[] } | { rule: string };  // a #292 rule id from its table
```

- **No `graph`** (every plan on disk today): the graph is `agentGraph` as now. Nothing changes.
- **With `graph`:** `compileGraph(graph, plan) → Orchestration | Finding[]` turns it into what the
  runner already runs:
  - builder nodes become the cap;
  - a role node between start and the builders becomes a `before` check per step it takes;
  - a role node after the Reviewer becomes an `after` check per step it takes, in the order the
    pass edges chain them;
  - a node whose pass edge ends at You, past every step, becomes an `"end"` check;
  - a fail edge to a builder is today's changes round (`checkVerdict`);
  - a fail edge to the task lead is triage (#172).

  `agentGraph` returns the stored graph, so the picture and the run can't disagree.
- **The runner follows it as drawn** because the run *is* the compiled orchestration.
  `plan-check.ts` learns two things:
  - `appliesTo(check, step)`, from `when`;
  - after-checks of one step run in their chain order, not all at once. That's #193's Q5, at most
    one check per step at a time.

### 5.3 The checks: `G-` rules

`checkGraph(graph, plan)` runs inside `checkPlan`, before the `O-` rules run on the compiled
orchestration. The reason text is the plain sentence the edit bar and the inspector show. The
rule id appears only in the inspector's small mono line:

| Rule | Level | Refuses when | Reason given |
|---|---|---|---|
| `G-SHAPE` | error | a box or wire is malformed, or a wire ends at a box that isn't there | `a wire from the security check ends at a box that's gone` |
| `G-YOU` | error | some path reaches Done without passing You | `this wire lets a change skip your merge: every change reaches Done through you` |
| `G-REACH` | error | a box a ball can reach has no way on to Done | `the test writer has no wire on: a change there could never leave` |
| `G-FAIL` | error | a fail wire goes anywhere but the Builders or the task lead | `the verifier's send-back goes to you: a send-back goes to the Builders, or to triage` |
| `G-ONE` | error | a node has two pass edges whose `when`s overlap | `two pass edges leave the Reviewer for the same steps: say which by rule` |
| `G-COMPILE` | error | the graph can't be expressed as what the runner runs (a cycle through You, a second Reviewer) | `a second reviewer node isn't a seat the runner has: add it as a "review" check instead` |
| `O-ROUTE` | warn | (#292) the rule table proposes a check the graph doesn't have, or the reverse | `changes to the API usually get a security check: "Official text" and "Box labels" go through none` |

### 5.4 Balls already past a node

A new box applies to balls that haven't reached it yet (Q13). A ball at Done or You doesn't go
back through a security check added behind it. The inspector says "Survives a restart is done
already, and stays done". A ball at the Reviewer goes through the new box on its next pass if its
`when` takes it. Removing a box with a ball on it is refused until that ball moves on: "The
verifier has Stages 3–4 on it: wait for its verdict, or remove it after".

### 5.5 Files, reuses, criteria, size

- **Touches:**
  - `src/lib/plan-agents.ts`: `AgentMachine`, `compileGraph`, `checkGraph`, `applyEdits`' four ops, and
    `agentGraph` returning a stored graph.
  - `src/lib/plan-check.ts`: `appliesTo` and the chain order.
  - `src/lib/plan.ts`: `checkPlan` calls `checkGraph`.
  - `v2/src/components/workshop-edit.tsx`: the palette in words, wire drawing, the on-picker,
    the plain-words refusal in the edit bar, and the detail on click.
  - `v2/src/components/workshop-graph.tsx`: the stored graph's layout (`layoutAgents` with given
    nodes).
- **Reuses:**
  - `CHECK_KINDS` and `CHECK_ROLE` (#288, #289).
  - `ops plan edit` and the revision with his note.
  - `checkVerdict`'s send-back, and triage.
  - #292's rule table and `O-ROUTE`.
- **Criteria:**
  1. Each `G-` rule refuses with its reason, and nothing is saved.
  2. A drawn test writer and security node compile to `before` and `after` checks, and a fixture
     run sends a matching step through them in order.
  3. A fail edge sends the step back to its Builder.
  4. A plan with no `graph` runs exactly as before. The existing plan-agents and plan-check tests
     pass unchanged.
  5. Screens of edit mode at 1512 and 1920, light and dark.
- **Waits on #292** (Q12).
- **Size:** about 590 lines (400 code, 190 tests). It is the tightest piece. If it runs over, the
  rule-scoped `when` moves to a follow-up and `when: { steps }` ships first.

---

## 6. Piece 6 (324-6, #331): onto the Workshop from the loop

### 6.1 The trigger

`ops kickoff <KEY> --from-loop` comes from the Workshop's "Kick off onto a plan", or from the PM
on his words. It's the kick-off as built (#193 §2), with one more part in the payload and one
refusal lifted:

- `plan-cli.start` stops refusing a ticket on the loop when the kick-off says `fromLoop`. Every
  other refusal stands. A ticket with an old agent still holding work is refused, as the beat
  refuses it.
- **The payload's loop part** (`kickoff.ts` `Kickoff.loop?`, read by `kickoff-read.ts` from the
  crew file and GitHub):

```ts
loop?: {
  branch: string; worktree: string;
  done: { key: string; how: string }[];               // 701: "merged · LITT #174, 21 Nov"
  running: { key: string; state: ItemState; pr?: number; rounds: number }[];   // 843: pr-open, #203, 16
  tagged: { key: string; tag: string; because: string }[];                     // 492: closed without a merge, its commits under a tag
  queued: string[];                                   // 839
  never: string[];                                    // the 8 never handed to the loop
};
```

- **The brief's instruction:** group the open sub-tasks into change sets (§3.1). Each running item
  is a change set on its own, drawn first. A tagged one's change set says it starts from its tag. A
  done one is in none.

### 6.2 What each sub-task becomes

| On the loop | In Jira | Becomes | ENTAPPS-536 |
|---|---|---|---|
| building, in review, changes, pr-open | any | **a change set of its own, adopted as running** (§6.3) | 843 (pr-open, PR #203, 16 rounds): "Survives a restart" |
| queued | any | part of a change set; its place in the queue is dropped, and the plan orders it | 839: "Stages 3 and 4 read plainly" |
| never on the loop | open | part of a change set | 844, 840, 841, 842, 537, 516, 570, 493 |
| any | Done | **done**; in no change set | — |
| merged (GitHub says so) | not Done | **open: Q11** | 701 (LITT #174 merged 21 Nov; Jira In Progress) |
| closed without a merge, work tagged | open | **open: Q11** | 492 (`ops/ENTAPPS-536/ENTAPPS-492/20261125`) |

- **The last two rows aren't settled** (Q11, kept open on Lannon's word, 29 Nov). The kick-off
  view says so on each row ("done? (Q11, open)"). The kick-off asks him for those two before the
  Planner draws: one #171 must-ask question per sub-task, with no default.
- **His answer decides each one:**
  - **done:** it's in no change set, and its ball isn't drawn. It counts in the Done box's
    inspector.
  - **not done:** it's part of a change set. For 492, that change set's worktree starts from the
    tag (§6.3).
- **The wireframe draws one answer to show both shapes.** 701 is done, and 492 is open work in
  "The official text, checked and current". That is the example, not a default.

`checkPlan`'s context learns `doneOnLoop` (the sub-tasks he answered done), so `P-SUBTASKS-LEFT`
doesn't ask for a change set for them.
The new rule `P-ADOPT` refuses a plan that leaves a running item out, gives it to two steps, or
puts it after something that hasn't started. Its reason: `843 is running on PR #203: it must be a
change set of its own, first`.

### 6.3 Nothing restarts

- **While the Planner draws,** the loop keeps running. `crew-beat.ts` today sends a crew with a
  `loop` down the loop's beat and skips the Planner's clocks. With a plan drafting beside a loop,
  it runs both: `beatLoopFor` for the loop, and `beatPlanFor` for the Planner. So 843's Builder and
  the Reviewer go on with PR #203, and the Planner's quiet clock still rings.
- **On Approve,** `adoptLoop(c, plan)` in `plan-run.ts` hands the loop over:
  1. The running item becomes its step's loop: `c.plan.steps[S1]` holds the old loop's branch
     (`agent/entapps-536`), worktree, seats (`seat:ENTAPPS-536:builder`, `…:reviewer`) and its one
     item with all its rounds.
  2. `c.plan.started[S1]` records the step as approved, so `P-LAUNCHED` guards it.
  3. Queued items are dropped. They hold no work.
  4. `c.loop` is removed in the same save, so the next beat takes the plan path. The seats aren't
     closed and the branch isn't reset.
- **The adopted step's PR stays its PR.** It is based on main (PR #203's base is `main`), so the
  step has no stack under it, and `restack` and `prHold` have nothing to move. An adopted item
  whose PR isn't based on main is refused by `P-ADOPT` with its base.
- **A tag is where a change set starts,** if he answers that 492 isn't done. That change set's
  worktree is made from the tag, not from main, and its brief says what the tag holds.

### 6.4 Files, reuses, criteria, size

- **Touches:**
  - `src/lib/kickoff.ts` and `kickoff-read.ts`: the loop part and its section.
  - `src/lib/plan-cli.ts`: `start` and `kickoff` with `fromLoop`.
  - `src/lib/plan.ts`: `ctx.doneOnLoop` and `P-ADOPT`.
  - `src/lib/plan-run.ts`: `adoptLoop` on approve.
  - `src/lib/crew-beat.ts`: both beats while drafting.
  - `src/cli/ops.ts`: the `--from-loop` flag.
  - `v2/src/components/workshop-kickoff.tsx`: the "What each sub-task becomes" table.
  - `agents/task-lead.md`: the paragraph that replaces "a ticket on the loop keeps running as it
    is".
- **Reuses:**
  - `ops kickoff`, the payload and its hash.
  - `Loop` and `Item` as they are.
  - `beatLoopFor` and `beatPlanFor`.
  - `prHold`.
  - `ensureWorktree`, given the tag.
- **Criteria:**
  1. On a fixture crew shaped like ENTAPPS-536's (one merged, one pr-open, one closed with a tag,
     one queued, eight never started), the kick-off's payload says so. It raises one must-ask
     question each for the merged and the tagged item, with no default (Q11).
  2. Each of the two answers makes the plan come out as §6.2 says, and `P-ADOPT` refuses a plan
     that drops 843 or puts it in a change set with others.
  3. Through ten beats while it's drafting, the pr-open item's rounds keep counting and no seat
     closes.
  4. After Approve, the step's loop is the old loop's item with the same branch, PR and rounds,
     `c.loop` is gone, and nothing was reset (the fixture repo's HEAD is unchanged).
  5. Screens of the kick-off view at 1512 and 1920, light and dark.
- **Size:** about 550 lines (350 code, 200 tests).

---

## 7. The order of pieces

| Wave | Piece | Waits on | Size |
|---|---|---|---|
| 0 | **324-0** (#325): this note and the wireframes | — | — |
| 1 | **324-1** (#326): the north star per epic | 324-0 reviewed | ~540 |
| 1 | **324-6** (#331): onto the Workshop from the loop | 324-0 reviewed | ~550 |
| 1 | **324-3a** (#328, first PR): change sets, a step with several sub-tasks | 324-0 reviewed | ~300 |
| 2 | **324-4** (#329): change sets as balls | 324-3a | ~470 |
| 2 | **324-2** (#327): plans aligned to the north star | 324-1 | ~430 |
| 2 | **324-3b** (#328, second PR): the lower deck (boxes and Gantt) and the write | 324-3a; a roadmap row for its frame (#195, built) | ~580 |
| 3 | **324-5** (#330): the graph as a machine | 324-4, #292 | ~590 |

What each wave makes possible:

- **After 324-6,** ENTAPPS-536 can go onto a plan the day it merges, and 843 doesn't stop.
- **After 324-1 and 324-2,** its next plan is checked against 702's north star. The PM has drawn
  v1 by then, which is a PM task and not code.
- **After 324-3a,** a plan groups sub-tasks into change sets, one PR each.
- **After 324-3b,** the change sets sit on the lower deck: a box each with its sub-tasks and what it
  waits on, and under them a Gantt framed by the PM's row. Approve gives the sub-tasks Target dates.
- **After 324-4,** each change set is a ball. **After 324-5,** he can reshape the machine they run
  through.

Pieces in one wave touch different files, except `ops.ts` and `plan.ts`:

- in `ops.ts`, 324-1 adds `ops northstar`, 324-6 adds `--from-loop`, and 324-3a changes `planShape`;
- in `plan.ts`, 324-6 adds `P-ADOPT` and 324-3a adds `subtasks`.

Each adds its own case and nothing else, so the three can be built side by side in their own
worktrees. 324-6 rebases onto 324-3a if 3a merges first, because an adopted item is a change set.

---

## 8. Edge cases

| Case | What happens |
|---|---|
| Two plans in one epic propose north-star parts at once | One proposed version at a time: the second plan's part joins it, with both `from`s. One Approve covers both, and one Refuse tells both Planners |
| He refuses a north-star change a running step needs | The step stays held. Its box says "the north-star change was refused: the Planner redraws it". The plan needs a Change |
| The north star changes while a plan is approved and running | Steps already started keep the version they were checked against (`started`). A new revision is checked against the new version |
| A part is dropped from the north star while plans build on it | Approve of that version is refused while an open plan's `builds_on` names it: `S7 of ENTAPPS-536 builds on corpus` |
| A sub-task is added in Jira after Approve (as 839 to 844 were on 25 Nov) | It's listed under "Not in the plan" at the bottom of the deck (`P-SUBTASKS-LEFT` on the next check). It has no ball until a Change puts it in a change set |
| A sub-task is deleted or moved in Jira | Its line under its change set is struck through with "moved to <KEY>" or "deleted in Jira". The change set needs a Change |
| A change set's sub-tasks finish at different times | They can't, apart from Jira: they ship in one PR. A sub-task still open in Jira after the merge is named in the ball's inspector |
| No roadmap row for the ticket (no PM roadmap yet) | The frame is the board's Target start and end. With neither, the Gantt has no band and the deck's note reads "no frame: the PM's Gantt has no dates for <KEY>" |
| Jira down on Approve | His approval is saved. "Jira: 0 of 11 written · Write the rest" (`ops plan write`) |
| A ball's change set is stuck at the Reviewer for hours | The ball stays at the Reviewer, in red. Its inspector says why. Triage is as today |
| He removes the Builders box | Refused: "Nothing could leave Waiting" (`G-REACH`, in the inspector) |
| A gh# issue (Mission Control) | No north-star file (the blueprint is its north star). The deck opens on hours, the balls work, and edit mode offers nothing that #193 Q6 rules out (cap 1, no checks) |
| Moving off the loop while its item is mid-round with uncommitted work | Refused as a must-ask (#172): "843's Builder has uncommitted work: let the round finish". The beat says when it's clear |
| The loop's queued item had a contract (criteria) | The contract goes into its step's criteria. Nothing is retyped |
| Every change set done but the parent's PR (if any) is open | The parent isn't moved. "All done · 1 PR to merge" |

---

## 9. Open questions, each with a default (#171 style; Q11 kept open on his word)

1. **Where the north star lives:**
   - (a) **its own file beside the roadmap, `~/.ops/roadmaps/<EPIC>.northstar.json`, versions
     kept** (recommended: it moves when the design moves, not with the dates)
   - (b) a `design` field on the roadmap, one revision with the dates
   - (c) a file in the epic's repo (`docs/northstar.json` in LITT), changed by PR like the
     blueprint

   *Default: (a).* (§1.3)
2. **Who approves a north-star version:**
   - (a) **Lannon only: approve is refused from any seat** (recommended: the PM proposes, so it
     can't approve, the same as the roadmap)
   - (b) the PM on his word, with `--because`

   *Default: (a).*
3. **How a department's north star is first drawn:**
   - (a) **the PM draws it from the repo's code at a commit and the epic's description, read only,
     and proposes v1** (recommended: no new code reader; Mission Control's was drawn the same way)
   - (b) a code reader like `ops blueprint` for any repo

   *Default: (a).* (b) can come later.
4. **A plan part in no north-star part:**
   - (a) **refused, unless the Planner marks it `propose`. A proposal is a warning: it goes to the
     PM, and only its steps wait** (recommended: the issue's "refused, or proposed"; the rest of
     the plan isn't held)
   - (b) always a warning
   - (c) always refused, so the PM must change the north star first

   *Default: (a).* (§2.3)
5. **An epic with no approved north star yet:**
   - (a) **`P-NORTH` is skipped with one warning, "no north star yet"** (recommended: no Legal epic
     has one today, and plans shouldn't stop for it)
   - (b) plans under it are refused until the PM draws one

   *Default: (a).*
6. **What the lower deck draws:**
   - (a) **both: steps-style boxes (a box per change set with its id, its sub-tasks and "waits
     on"), and under them a Gantt with a row per change set in the PM's Gantt's look; the hours
     timeline stays as its own section** (recommended: the Gantt is Lannon's ask in #324, the
     lower deck like the PM's upper deck; the boxes show what waits on what)
   - (b) the Gantt only, as #324 and #328 first said
   - (c) the boxes only, with dates in the inspector

   *Default: (a).* (§3.2, §3.3)
7. **When sub-task dates reach Jira:**
   - (a) **only on Approve, each revision; drift shows on the deck** (recommended: the same rule as
     the roadmap: one write per decision)
   - (b) the beat rewrites Target end as the forecast moves

   *Default: (a).* (§3.6)
8. **A plan past the PM's row:**
   - (a) **a `P-FRAME` warning; on Approve the task lead tells the PM; the parent's dates are never
     written from the deck** (recommended: the PM owns the upper deck)
   - (b) Approve refused until the PM redraws its row

   *Default: (a).* (§3.5)
9. **What closes the ticket when every ball is done:**
   - (a) **the Workshop says so, and the task lead moves the parent to Done with its completion
     report, as today** (recommended: `ops jira move` already refuses Done without a delivery
     report)
   - (b) the beat moves the parent to Done by itself

   *Default: (a).* (§4.4)
10. **What nodes he can add:**
    - (a) **the roles the runner knows: builder lanes (the cap), `CHECK_KINDS` and any `CHECK_ROLE`
      name as a check; the Reviewer, You, Waiting and Done are fixed** (recommended: each one
      compiles to something that runs)
    - (b) also extra Reviewers or Builders as seats of their own
    - (c) free nodes, drawn but not run

    *Default: (a).* (§5.2, `G-COMPILE`)
11. **What counts as done when moving off the loop.** **Open: Lannon's call** (kept open on his
    word, 29 Nov). It decides two of 536's sub-tasks: 701 merged while Jira says In Progress, and
    492 was closed without a merge with its work kept under a tag.
    - (a) merged on GitHub, or Done in Jira. "Closed without a merge" isn't done. 701 is done, and
      492 becomes a change set that starts from its tag.
    - (b) Done in Jira only. 701 and 492 both become change sets, and 701's finds its work already
      on main.
    - (c) whatever the loop says, merged or closed. 701 and 492 are both done, and 492's kept work
      is never merged.
    - (d) no rule: the kick-off asks him about each such sub-task, every time.

    *No default.* Until he settles it, the kick-off assumes nothing. It raises one must-ask question
    per such sub-task, with these options and no default, and the Planner waits for the answers
    (§6.2). The wireframe draws one answer only to show both shapes.
12. **Piece 5 and #292:**
    - (a) **324-5 waits for #292's rule table and uses its rule ids in `when` and on edges**
      (recommended: one rule table, not two)
    - (b) 324-5 carries a small path rule of its own

    *Default: (a).*
13. **A ball already past a node he adds:**
    - (a) **not sent back: a new node applies to balls that haven't reached it** (recommended:
      nothing restarts, the same as piece 6)
    - (b) every ball not yet done goes through it

    *Default: (a).* (§5.4)
14. **Several sub-tasks in one PR** (the PM's order of 25 Nov: "839 to 842, one PR"):
    - (a) one step per sub-task, stacked on one another, each with its own PR
    - (b) **a step carries several sub-tasks: a change set, one PR, its sub-tasks listed under
      it** (Lannon, 29 Nov: "one row per change set, its sub-tasks as a list under it")

    *Default: (b),* on his word. It is 324-3a (§3.1). It keeps the PM's 25 Nov order.
15. **A ball's motion:**
    - (a) **it slides along its wire when it changes node between polls, and jumps with reduced
      motion** (recommended: the move is the information)
    - (b) no motion: it appears at its new node

    *Default: (a).* (§4.2)

16. **What a ball is:**
    - (a) **a change set, at most four on the canvas and done ones as a count, with its sub-tasks in
      its inspector** (Lannon, 29 Nov: "at most a handful of balls", "a handful at most")
    - (b) a sub-task, so 12 for 536, riding together inside their change set

    *Default: (a),* on his word. The ticket still closes only when every sub-task is done, because
    every sub-task is in exactly one change set (§4.4).

---

## 10. #324's "done when", and which piece shows each

| Done when (#324) | Shown by |
|---|---|
| A Legal ticket, for example ENTAPPS-536, opens on a Workshop | 324-6: 536 kicked off onto a plan with 843 still running (fixture test, then on 536 itself) |
| its sub-tasks sit on a Gantt | 324-3a (change sets) and 324-3b (the deck): a box per change set with its sub-tasks and "waits on", and under them a Gantt row per change set with its sub-task keys in the label, framed by the PM's row. Target dates are written once on Approve |
| its plan names the epic's north-star parts | 324-1 (702's v1, approved by him) and 324-2 (`P-NORTH`, "builds on" in each change set's inspector, 570's proposal) |
| each sub-task is a ball moving through an agent graph he can edit | 324-4 (a ball per change set carrying its sub-tasks, live moves, click to the sub-tasks; Q16) and 324-5 (palette, wires, the plain-words refusals, the compiled run) |
| the ticket closes when every ball is done | 324-4: "All done", the task lead told once, then the parent moved by `ops jira move` with its report |
| Planning approval and merging on department tickets stay Lannon's word | §1.3 (north-star approve refused from seats), §3.6 (Approve unchanged), §5.3 `G-YOU` (no path to done skips his merge) |

## 11. #325's acceptance criteria, and what shows each

| | Shown by |
|---|---|
| AC-1: the note and the wireframes are in `docs/`, the wireframes at 1512 and 1920, light and dark | `docs/task-lead-workshop.md` (this note) and `docs/task-lead-workshop-wireframes.html`. Each of its five states is drawn at 1512 and at 1920, and the Theme switch (Auto · Light · Dark) redraws them in each theme |
| AC-2: each of pieces 1 to 6 has a section naming the files it touches, what it reuses, and its criteria | §1.6, §2.4, §3.7 (3a and 3b), §4.5, §5.5 and §6.4, each with Touches, Reuses, Criteria and Size; sizes in §7, all under 600 |
| AC-3: every open question has options and a default | §9: 16 questions, each with at least two options. 15 have a default. Q11 has four options and, on Lannon's word, no default; §6.2 says what the kick-off does until he settles it (asks per sub-task, assumes nothing) |
