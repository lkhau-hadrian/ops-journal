// A big ticket's plan (gh#174): the check that refuses a bad plan with its reasons, each box's
// state from its step's loop, and which steps start when.
import assert from "node:assert/strict";
import test from "node:test";
import { newLoop, type Item, type ItemState, type Loop } from "../build-loop.ts";
import { checkPlan, findCycle, nextSteps, planLine, readPlan, refusal, stepState, summarizePlan, tailDepth, toVerify, waitsOn, type Plan, type PlanRun, type PlanStep } from "../plan.ts";

const step = (id: string, depends_on: string[] = [], o: Partial<PlanStep> = {}): PlanStep =>
  ({ id, title: `Step ${id}`, subtask: null, changes: [`src/${id.toLowerCase()}.ts`], depends_on, criteria: [`npm test: ${id} passes`], size: { est: "S", loc: 100 }, ...o });
const raw = (steps: PlanStep[], design: Plan["design"] = { parts: [], links: [], machines: [] }) => ({ summary: "s", steps, design });
const rules = (f: ReturnType<typeof checkPlan>) => f.map((x) => `${x.level}:${x.rule}`);
const texts = (f: ReturnType<typeof checkPlan>, rule: string) => f.filter((x) => x.rule === rule).map((x) => x.text);

// ── the check ────────────────────────────────────────────────────────────────

test("a good plan passes with nothing to say", () => {
  const f = checkPlan(raw([step("S1"), step("S2", ["S1"]), step("S3", ["S1"])]));
  assert.deepEqual(f, []);
  assert.equal(refusal(f), null);
});

test("AC-2: a cycle is refused, naming the circle in the order the work goes", () => {
  const f = checkPlan(raw([step("S1"), step("S2", ["S1", "S4"]), step("S3", ["S2"]), step("S4", ["S3"])]));
  assert.deepEqual(texts(f, "D-ACYCLIC"), ["the steps go round in a circle: S2 → S3 → S4 → S2"]);
  assert.match(refusal(f)!, /^the plan is refused \(1 problem\):\n- the steps go round in a circle: S2 → S3 → S4 → S2$/);
});

test("AC-2: a step that waits on itself is a cycle too", () => {
  const f = checkPlan(raw([step("S1", ["S1"])]));
  assert.deepEqual(texts(f, "D-ACYCLIC"), ["S1 waits on itself"]);
});

test("AC-2: a depends_on that isn't a step is refused", () => {
  const f = checkPlan(raw([step("S1"), step("S3", ["S9"])]));
  assert.deepEqual(texts(f, "D-IDS"), ["S3 waits on S9, which isn't a step"]);
  assert.ok(refusal(f));
});

test("AC-2: a step with no criteria is refused, and blank ones count as none", () => {
  const f = checkPlan(raw([step("S1", [], { criteria: [] }), step("S2", [], { criteria: ["  "] })]));
  assert.deepEqual(texts(f, "P-CRITERIA"), ["S1 has no acceptance criteria", "S2 has no acceptance criteria"]);
});

test("every error is in the refusal, one line each", () => {
  const r = refusal(checkPlan(raw([step("S1", [], { criteria: [] }), step("S2", ["S7"])])))!;
  assert.equal(r, "the plan is refused (2 problems):\n- S2 waits on S7, which isn't a step\n- S1 has no acceptance criteria");
});

test("ids: S<n> only, and never twice; no steps at all is refused", () => {
  assert.deepEqual(texts(checkPlan(raw([step("S1"), step("S1")])), "P-IDS"), ["two steps are called S1"]);
  assert.deepEqual(texts(checkPlan(raw([step("step-a")])), "P-IDS"), ["step-a isn't a step id: name steps S1, S2, …"]);
  assert.deepEqual(texts(checkPlan(raw([])), "P-STEPS"), ["the plan has no steps"]);
});

test("shape: JSON that isn't a plan says what's wrong, and nothing else runs", () => {
  assert.deepEqual(texts(checkPlan(null), "P-SHAPE"), ["the plan isn't a JSON object"]);
  assert.deepEqual(texts(checkPlan({ steps: "S1" }), "P-SHAPE"), ["the plan has no steps list"]);
  const f = checkPlan({ steps: [{ id: "S1", title: "", changes: [], depends_on: "S2", criteria: [1], size: { est: "XL" } }], design: { parts: [], links: [] } });
  assert.deepEqual(texts(f, "P-SHAPE"), ["S1 has no title", "S1's depends_on isn't a list of text", "S1's criteria isn't a list of text", `S1's size isn't { est: "S" | "M" | "L", loc?: lines }`]);
  assert.ok(f.every((x) => x.rule === "P-SHAPE"));
  assert.deepEqual(texts(checkPlan({ steps: [] }), "P-SHAPE"), ["the plan has no design (parts, links, machines)"]);
});

test("sub-tasks: the ticket's own, and one step each", () => {
  const ctx = { subtasks: [{ key: "ENTAPPS-1001", open: true }, { key: "ENTAPPS-1002", open: true }] };
  const f = checkPlan(raw([step("S1", [], { subtask: "ENTAPPS-1001" }), step("S2", [], { subtask: "entapps-1001" }), step("S3", [], { subtask: "ENTAPPS-77" }), step("S4", [], { subtask: "nope" })]), ctx);
  assert.deepEqual(texts(f, "P-SUBTASK"), ["S1 and S2 are both ENTAPPS-1001", "S3 names ENTAPPS-77, which isn't one of this ticket's sub-tasks", "S4's sub-task nope isn't a Jira key"]);
  assert.deepEqual(texts(f, "P-SUBTASKS-LEFT"), ["ENTAPPS-1002 is in no step: it won't be built"]);
});

test("design: every name it uses is drawn", () => {
  const f = checkPlan(raw([step("S1")], {
    parts: [{ id: "api", label: "API", kind: "route", steps: ["S1", "S5"] }, { id: "list", label: "List", kind: "ui" }],
    links: [{ from: "list", to: "api", label: "reads" }, { from: "list", to: "cache" }],
    machines: [{ of: "a request", start: "new", states: ["open", "done"], moves: [{ from: "open", to: "gone", on: "close" }] }],
  }));
  assert.deepEqual(texts(f, "P-DESIGN"), [
    "the part api names S5, which isn't a step",
    "the link list → cache names cache, a part that isn't drawn",
    "a request's machine starts at new, which isn't one of its states",
    "a request's move open → gone names gone, which isn't one of its states",
  ]);
  assert.deepEqual(texts(checkPlan(raw([step("S1")], { parts: [{ id: "x", label: "x", kind: "nope" as never }], links: [], machines: [] })), "P-SHAPE").length, 1);
});

test("after approval: a started step can't be removed or rewritten; one not started can", () => {
  const s1 = step("S1"), s2 = step("S2", ["S1"]);
  const f = checkPlan(raw([{ ...s1, criteria: ["something else"] }, step("S3", ["S1"])]), { started: [s1, s2] });
  assert.deepEqual(texts(f, "P-LAUNCHED"), ["S1 has started: a Change can't rewrite it", "S2 has started: a Change can't remove it"]);
  assert.deepEqual(checkPlan(raw([s1, s2, step("S3")]), { started: [s1] }), []);
});

test("warnings: steps that may run at once changing the same file, and size over budget, never refuse", () => {
  const f = checkPlan(raw([
    step("S1", [], { changes: ["src/lib/views.ts"] }),
    step("S2", ["S1"], { changes: ["src/lib/views.ts"] }), // waits on S1: they never run at once
    step("S3", [], { changes: ["src/lib/"], size: { est: "M", loc: 720 } }),
    step("S4", [], { size: { est: "L" } }),
  ]));
  assert.deepEqual(rules(f), ["warn:P-OVERLAP", "warn:P-OVERLAP", "warn:P-SIZE", "warn:P-SIZE"]);
  assert.deepEqual(texts(f, "P-OVERLAP"), ["S1 and S3 both change src/lib/views.ts but don't wait on each other: they'll conflict", "S2 and S3 both change src/lib/views.ts but don't wait on each other: they'll conflict"]);
  assert.deepEqual(texts(f, "P-SIZE"), ["S3 is estimated at 720 lines, over the 600-line budget: split it", "S4 is estimated L with no line count: say how many, or split it"]);
  assert.equal(refusal(f), null);
});

test("readPlan: a passing plan comes back filled in; a refused one doesn't", () => {
  const ok = readPlan({ steps: [step("S1", [], { subtask: "entapps-1" })], design: { parts: [], links: [] } });
  assert.equal(ok.plan!.steps[0].subtask, "ENTAPPS-1");
  assert.deepEqual(ok.plan!.steps[0].do_not_touch, []);
  assert.deepEqual(ok.plan!.design.machines, []);
  assert.equal(ok.plan!.summary, "");
  assert.equal(readPlan(raw([step("S1", ["S1"])])).plan, null);
});

test("graph helpers: a cycle, waiting through other steps, the chain ahead", () => {
  assert.equal(findCycle([step("S1"), step("S2", ["S1"])]), null);
  const g = [step("S1"), step("S2", ["S1"]), step("S3", ["S2"]), step("S4")];
  assert.ok(waitsOn(g, "S3", "S1"));
  assert.ok(!waitsOn(g, "S1", "S3"));
  assert.ok(!waitsOn(g, "S4", "S1"));
  const d = tailDepth(g);
  assert.deepEqual([d.get("S1"), d.get("S2"), d.get("S3"), d.get("S4")], [3, 2, 1, 1]);
  assert.equal(tailDepth(g, (id) => id === "S1").get("S1"), 2); // done steps don't count
});

// ── running it ───────────────────────────────────────────────────────────────

const where = { repo: "/r", worktree: "/w", base: "b0" };
const T = "2026-11-25T10:00:00.000Z";
/** A step's loop holding one item in a given state. */
function loopAt(sub: string, state: ItemState, o: Partial<Item> = {}): Loop {
  const l = newLoop("ENTAPPS-999", where);
  l.items.push({ key: sub, state, queued: T, updated: T, started: T, rounds: [], ...o });
  return l;
}
const approvedRound = { rounds: [{ n: 1, at: T, verdict: "approved" as const, head: "h1" }] };
const plan = (status: Plan["status"], steps: PlanStep[]) => ({ status, steps });
const withSubs = (steps: PlanStep[]) => steps.map((s, n) => ({ ...s, subtask: `ENTAPPS-${1001 + n}` }));

const G = withSubs([step("S1"), step("S2", ["S1"]), step("S3", ["S1"]), step("S4"), step("S5", ["S2", "S3"])]);

test("AC-1: before approval nothing starts, and each box says what it waits for", () => {
  const p = plan("proposed", G);
  assert.deepEqual(nextSteps(p), { start: [], ready: [], busy: 0 });
  const b = stepState(p);
  assert.deepEqual(Object.fromEntries(Object.entries(b).map(([k, v]) => [k, `${v.state} · ${v.word}`])), {
    S1: "ready · starts on approval", S2: "waiting · waits on S1", S3: "waiting · waits on S1", S4: "ready · starts on approval", S5: "waiting · waits on S2 and S3",
  });
});

test("AC-3: approve starts only steps with nothing to wait on, critical path first", () => {
  // S1 has three steps behind it (S2/S3, then S5); S4 none: S1 goes first.
  assert.deepEqual(nextSteps(plan("approved", G)), { start: ["S1", "S4"], ready: [], busy: 0 });
});

test("AC-3: at most 3 at once; the rest wait for a free Builder", () => {
  const wide = withSubs([step("S1"), step("S2"), step("S3"), step("S4"), step("S5")]);
  const r = nextSteps(plan("approved", wide));
  assert.deepEqual(r, { start: ["S1", "S2", "S3"], ready: ["S4", "S5"], busy: 0 });
  const run: PlanRun = { steps: { S1: loopAt("ENTAPPS-1001", "building"), S2: loopAt("ENTAPPS-1002", "changes"), S3: loopAt("ENTAPPS-1003", "in review") } };
  assert.deepEqual(nextSteps(plan("approved", wide), run), { start: [], ready: ["S4", "S5"], busy: 3 });
  assert.equal(stepState(plan("approved", wide), run).S4.word, "ready · waits for a free Builder");
  assert.deepEqual(nextSteps(plan("approved", wide), run, 4).start, ["S4"]);
});

test("AC-3: a Reviewer's approval frees the slot and starts what waited on it (Q1 (a), Q3 (a))", () => {
  const run: PlanRun = { steps: { S1: loopAt("ENTAPPS-1001", "in review", approvedRound), S4: loopAt("ENTAPPS-1004", "building") } };
  assert.deepEqual(nextSteps(plan("approved", G), run), { start: ["S2", "S3"], ready: [], busy: 1 });
  // S5 waits on both: it starts only once S2 and S3 are done for it.
  run.steps.S2 = loopAt("ENTAPPS-1002", "pr-open", { pr: { number: 212, url: "u" } });
  run.steps.S3 = loopAt("ENTAPPS-1003", "building");
  assert.deepEqual(nextSteps(plan("approved", G), run).start, []);
  run.steps.S3 = loopAt("ENTAPPS-1003", "merged", { pr: { number: 213, url: "u", merged: T } });
  assert.deepEqual(nextSteps(plan("approved", G), run).start, ["S5"]);
});

test("a step already started never starts twice", () => {
  const run: PlanRun = { steps: { S1: loopAt("ENTAPPS-1001", "queued") } };
  assert.deepEqual(nextSteps(plan("approved", G), run).start, ["S4"]);
});

test("closed as already done unblocks; a PR closed unmerged or a stuck step holds what waits on it", () => {
  const done: PlanRun = { steps: { S1: loopAt("ENTAPPS-1001", "closed") } };
  assert.deepEqual(nextSteps(plan("approved", G), done).start.slice(0, 2), ["S2", "S3"]);
  const unlanded: PlanRun = { steps: { S1: loopAt("ENTAPPS-1001", "closed", { pr: { number: 9, url: "u" } }) } };
  assert.ok(!nextSteps(plan("approved", G), unlanded).start.includes("S2"));
  assert.equal(stepState(plan("approved", G), unlanded).S1.why, "its PR #9 was closed without merging");
  const blocked: PlanRun = { steps: { S1: loopAt("ENTAPPS-1001", "in review", approvedRound) }, stuck: { S1: "closed as blocked: needs a Box folder" } };
  assert.deepEqual(nextSteps(plan("approved", G), blocked).start, ["S4"]);
  assert.equal(stepState(plan("approved", G), blocked).S2.word, "waits on S1 (S1 stuck)");
});

test("AC-4: each box's state matches its step's loop", () => {
  const p = plan("approved", G);
  const box = (state: ItemState, o: Partial<Item> = {}, run: Partial<PlanRun> = {}) => { const b = stepState(p, { steps: { S1: loopAt("ENTAPPS-1001", state, o) }, ...run }).S1; return `${b.state} · ${b.word}`; };
  assert.equal(box("queued"), "ready · ready · starting");
  assert.equal(box("building"), "building · building");
  assert.equal(box("changes", { rounds: [{ n: 1, at: T, verdict: "changes" }] }), "building · fixing · round 2");
  assert.equal(box("changes", { pr: { number: 7, url: "u" }, github: [{ at: T, key: "k", kind: "label", text: "t" }], ...approvedRound }), "building · fixing · sent back on PR #7");
  assert.equal(box("in review"), "in review · in review");
  assert.equal(box("in review", {}, { desk: { on: "S1", line: [] } }), "in review · reviewing");
  assert.equal(box("in review", {}, { desk: { on: "S4", line: [{ step: "S3" }, { step: "S1" }] } }), "in review · in review · 2nd in line");
  assert.equal(box("in review", approvedRound), "approved · approved · PR waits on Lannon's word");
  assert.equal(box("pr-open", { pr: { number: 212, url: "u" } }), "approved · PR #212 open");
  assert.equal(box("merged", { pr: { number: 212, url: "u", merged: T } }), "done · merged #212");
  assert.equal(box("closed"), "done · closed: already done");
  assert.equal(box("building", { quiet: { lastMove: T, nudged: T, stuck: T } }), "stuck · stuck");
  assert.equal(box("building", { quiet: { lastMove: "2026-11-25T11:00:00.000Z", stuck: T } }), "building · building"); // it moved since
  assert.equal(box("building", { dialog: { builder: { kind: "permission", text: "Allow rm?", since: T, pinged: T } } }), "stuck · stuck");
  // The stuck rule never applies once the Reviewer approved: that's Lannon's turn.
  assert.equal(box("in review", { ...approvedRound, quiet: { lastMove: T, stuck: T } }), "approved · approved · PR waits on Lannon's word");
});

test("an approved step built on unmerged work says its PR waits for that merge", () => {
  const run: PlanRun = { steps: { S1: loopAt("ENTAPPS-1001", "pr-open", { pr: { number: 212, url: "u" } }), S2: loopAt("ENTAPPS-1002", "in review", approvedRound) } };
  assert.equal(stepState(plan("approved", G), run).S2.word, "approved · PR opens after S1 merges");
  run.steps.S1 = loopAt("ENTAPPS-1001", "merged", { pr: { number: 212, url: "u", merged: T } });
  assert.equal(stepState(plan("approved", G), run).S2.word, "approved · PR waits on Lannon's word");
});

test("a one-step plan is fine", () => {
  const one = withSubs([step("S1")]);
  assert.deepEqual(checkPlan(raw(one)), []);
  assert.deepEqual(nextSteps(plan("approved", one)).start, ["S1"]);
});

// ── what the map carries ─────────────────────────────────────────────────────

test("the map's line for a plan: drawing, proposed with how many start at once, back with the Planner, approved by state", () => {
  const ps = withSubs([step("S1"), step("S2", ["S1"]), step("S3")]);
  const base = { key: "ENTAPPS-999", written: T, summary: "", design: { parts: [], links: [], machines: [] }, questions: [], approved: null, changes: [] };
  const line = (p: Partial<Plan>, run?: PlanRun, asking = false) => planLine(summarizePlan({ ...base, revision: 1, status: "proposed", steps: ps, ...p } as Plan, run, asking));
  assert.equal(line({ revision: 0, status: "drafting", steps: [] }), "plan · the Planner is drawing it");
  assert.equal(line({ revision: 0, status: "drafting", steps: [] }, undefined, true), "plan · the Planner asks you");
  assert.equal(line({}), "plan r1 · 3 steps, 2 at once · waits on you");
  assert.equal(line({ status: "changes" }), "plan r1 · back with the Planner");
  assert.equal(line({ status: "drafting", revision: 1 }), "plan · redrawing r2"); // a refused redraw keeps r1 on file
  assert.equal(line({ status: "approved" }), "plan r1 approved · 3 steps, none started");
  const run: PlanRun = { steps: { S1: loopAt("ENTAPPS-1001", "in review", approvedRound), S3: loopAt("ENTAPPS-1003", "building") } };
  assert.equal(line({ status: "approved" }, run), "plan r1 approved · 1 building · 1 of 3 approved");
  const s = summarizePlan({ ...base, revision: 1, status: "approved", steps: ps, warnings: [{ rule: "P-SIZE", level: "warn", text: "x" }] } as Plan, run);
  assert.deepEqual([s.warnings, s.refused, s.steps.map((x) => x.box.state)], [1, 0, ["approved", "ready", "building"]]);
});

test("AC-2: the red dot shows while a revision is proposed, in his words after his own edit, and clears on Approve or Change", () => {
  const p = { status: "proposed" as Plan["status"], revision: 2, written: "2026-11-28T21:40:00Z", changes: [] as Plan["changes"] };
  assert.deepEqual(toVerify(p), { revision: 2, since: "2026-11-28T21:40:00Z", words: "Plan to verify" });
  assert.equal(toVerify({ ...p, revision: 3, changes: [{ at: "x", revision: 2, note: "a verifier after S2", by: "lannon-edit", edits: [] }] })!.words, "Your r3 · approve to start");
  for (const status of ["approved", "changes", "drafting"] as const) assert.equal(toVerify({ ...p, status }), null);
  assert.equal(toVerify(null), null);
});

// ── a plan's key can be one of Mission Control's own issues (gh#191) ────────────

test("gh#191: an issue's key is gh#N in one form; Jira keys stay as they are", async () => {
  const { isIssueKey, planKeyOf } = await import("../plan.ts");
  assert.deepEqual(["gh#191", "GH#191", " Gh#7 "].map(planKeyOf), ["gh#191", "gh#191", "gh#7"]);
  assert.equal(planKeyOf("entapps-221"), "ENTAPPS-221");
  assert.ok(isIssueKey("gh#191") && isIssueKey("GH#191"));
  // Jira-shaped names are Jira's: never an issue key.
  assert.ok(!isIssueKey("GH-191") && !isIssueKey("MC-191") && !isIssueKey("gh#0") && !isIssueKey("gh#") && !isIssueKey("ENTAPPS-221"));
});

test("gh#191: an issue's plan names no Jira sub-task: every step's subtask is null", () => {
  const ps = [step("S1", [], { subtask: "ENTAPPS-1" }), step("S2", ["S1"])];
  assert.deepEqual(texts(checkPlan(raw(ps), { issue: true }), "P-SUBTASK"), ["S1 names ENTAPPS-1, but an issue's steps have no Jira sub-task: its subtask is null"]);
  assert.deepEqual(checkPlan(raw([step("S1"), step("S2", ["S1"])]), { issue: true }), []);
  assert.deepEqual(rules(checkPlan(raw(ps))), [], "a Jira ticket's plan may name its sub-task, as today");
});

test("gh#220: an issue's number from its key, and which issues are big enough to plan first", async () => {
  const { bigIssue, issueOf } = await import("../plan.ts");
  assert.deepEqual([issueOf("gh#191"), issueOf("GH#7"), issueOf("ENTAPPS-191"), issueOf("GH-191")], [191, 7, null, null]);
  assert.equal(bigIssue("## What to build\n…\n\n## Build in pieces\nThis is big.", []), true);
  assert.equal(bigIssue("### build in pieces", []), true);
  assert.equal(bigIssue("We could build in pieces later.", []), false, "a heading, not a mention");
  assert.equal(bigIssue("Small fix.", ["bug", "Plan"]), true);
  assert.equal(bigIssue("Small fix.", ["planning"]), false);
  assert.equal(bigIssue(null, []), false);
});
