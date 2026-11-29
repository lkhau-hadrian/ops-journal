// A plan step is a change set (gh#344): one PR holding one or more sub-tasks, with why they belong
// together. An old plan's single `subtask` reads the same; P-GROUP warns on a group with no why or
// over the bar; approve links a change set's sub-tasks and makes one only for a step with none.
import assert from "node:assert/strict";
import test from "node:test";
import { checkPlan, readPlan, refusal, stepState, subsOf, summarizePlan, type Plan, type PlanStep } from "../plan.ts";
import { approve, type Planned, type PlanIo } from "../plan-cli.ts";
import { contractOf, startSteps, subtasksOnApprove, type RunIo } from "../plan-run.ts";

const T0 = "2026-11-29T17:00:00.000Z";
const step = (id: string, depends_on: string[] = [], o: Partial<PlanStep> = {}): PlanStep =>
  ({ id, title: `Step ${id}`, subtask: null, changes: [`src/${id.toLowerCase()}.ts`], depends_on, criteria: [`npm test: ${id} passes`], size: { est: "S", loc: 100 }, ...o });
const raw = (steps: unknown[]) => ({ summary: "s", steps, design: { parts: [], links: [], machines: [] } });
const texts = (f: ReturnType<typeof checkPlan>, rule: string) => f.filter((x) => x.rule === rule).map((x) => x.text);
const STAGE3 = ["ENTAPPS-839", "ENTAPPS-840", "ENTAPPS-841", "ENTAPPS-842"];
const WHY = "all four change the Stage 3 guide's one panel, and its tests only pass together";
const SUBS = [...STAGE3, "ENTAPPS-843"].map((key) => ({ key, open: true }));

test("AC-1: a step holds 839, 840, 841 and 842 with a why: it passes, reads back whole, and owns all four", () => {
  const draft = raw([{ ...step("S1"), subtask: undefined, subtasks: STAGE3.map((k) => k.toLowerCase()), why: `  ${WHY} ` }, step("S2", ["S1"], { subtask: "ENTAPPS-843" })]);
  assert.deepEqual(checkPlan(draft, { subtasks: SUBS }), [], "no P-SUBTASKS-LEFT: each of the four is owned");
  const s1 = readPlan(draft, { subtasks: SUBS }).plan!.steps[0];
  assert.deepEqual([s1.subtask, s1.subtasks, s1.why], ["ENTAPPS-839", STAGE3, WHY], "the first is its subtask, so every one-sub-task reader still works");
  assert.deepEqual(subsOf(s1), STAGE3);
});

test("AC-1: an old plan with `subtask` reads the same: no subtasks or why added, subsOf its one key", () => {
  const old = raw([step("S1", [], { subtask: "entapps-843" }), step("S2", ["S1"])]);
  const r = readPlan(old).plan!;
  assert.deepEqual(r.steps, [{ ...step("S1", [], { subtask: "ENTAPPS-843" }), do_not_touch: [] }, { ...step("S2", ["S1"]), do_not_touch: [] }]);
  assert.deepEqual(r.steps.map((s) => Object.keys(s)), [Object.keys({ ...step("S1"), do_not_touch: [] }), Object.keys({ ...step("S2"), do_not_touch: [] })], "same fields, same order");
  assert.deepEqual([subsOf(r.steps[0]), subsOf(r.steps[1])], [["ENTAPPS-843"], []]);
  // A stored plan from before (no subtasks anywhere) draws the same boxes and the same summary.
  const p: Plan = { key: "ENTAPPS-701", revision: 1, status: "proposed", written: T0, summary: "", steps: r.steps, design: r.design, questions: [], approved: null, changes: [] };
  assert.deepEqual(summarizePlan(p).steps.map((s) => Object.keys(s)), [["id", "title", "subtask", "depends_on", "box"], ["id", "title", "subtask", "depends_on", "box"]]);
  assert.deepEqual(stepState(p), { S1: { state: "ready", word: "starts on approval" }, S2: { state: "waiting", word: "waits on S1" } });
});

test("AC-2: P-GROUP warns on a group with no why, and on one over the size bar; never a refusal", () => {
  const f = checkPlan(raw([
    step("S1", [], { subtasks: STAGE3.slice(0, 2), subtask: STAGE3[0] }), // no why
    step("S2", [], { subtasks: STAGE3.slice(2), subtask: STAGE3[2], why: WHY, size: { est: "L", loc: 720 }, changes: ["src/s2.ts"] }), // over the bar
    step("S3", [], { subtask: "ENTAPPS-843" }), // one sub-task: needs no why
  ]));
  assert.deepEqual(texts(f, "P-GROUP"), [
    "S1 holds ENTAPPS-839 and ENTAPPS-840 with no why: say what part or tests they share, or give each its own step",
    "S2 holds ENTAPPS-841 and ENTAPPS-842 at 720 lines, over the 600-line bar: split the change set",
  ]);
  assert.deepEqual(texts(f, "P-SIZE"), [], "a group over the bar says so once, as P-GROUP");
  assert.ok(f.every((x) => x.level === "warn"));
  assert.equal(refusal(f), null);
});

test("AC-2: a group estimated L with no line count is told to count or split; a one-sub-task step still gets P-SIZE", () => {
  const f = checkPlan(raw([step("S1", [], { subtasks: STAGE3, subtask: STAGE3[0], why: WHY, size: { est: "L" } }), step("S2", [], { subtask: "ENTAPPS-843", size: { est: "S", loc: 900 } })]));
  assert.deepEqual(texts(f, "P-GROUP"), ["S1 holds ENTAPPS-839, ENTAPPS-840, ENTAPPS-841 and ENTAPPS-842, estimated L with no line count: say how many, or split the change set"]);
  assert.deepEqual(texts(f, "P-SIZE"), ["S2 is estimated at 900 lines, over the 600-line budget: split it"]);
});

test("each key in a change set is checked: the ticket's own, in one step only, never twice in one", () => {
  const f = checkPlan(raw([
    step("S1", [], { subtasks: ["ENTAPPS-839", "ENTAPPS-840", "ENTAPPS-839"], why: WHY }),
    step("S2", [], { subtasks: ["ENTAPPS-840", "ENTAPPS-77", "nope"], why: WHY }),
  ]), { subtasks: SUBS });
  assert.deepEqual(texts(f, "P-SUBTASK"), [
    "S1 lists ENTAPPS-839 twice",
    "S1 and S2 are both ENTAPPS-840",
    "S2 names ENTAPPS-77, which isn't one of this ticket's sub-tasks",
    "S2's sub-task nope isn't a Jira key",
  ]);
  assert.deepEqual(texts(f, "P-SUBTASKS-LEFT"), ["ENTAPPS-841 is in no step: it won't be built", "ENTAPPS-842 is in no step: it won't be built", "ENTAPPS-843 is in no step: it won't be built"]);
  assert.deepEqual(texts(checkPlan(raw([step("S1", [], { subtasks: ["ENTAPPS-839"] })]), { issue: true }), "P-SUBTASK"), ["S1 names ENTAPPS-839, but an issue's steps have no Jira sub-task: its subtask is null"]);
});

test("shape: subtasks is a list of keys, a subtask beside it is its first, and why is text", () => {
  const f = checkPlan(raw([step("S1", [], { subtasks: "ENTAPPS-839" as never }), step("S2", [], { subtask: "ENTAPPS-842", subtasks: STAGE3 }), step("S3", [], { why: 4 as never })]));
  assert.deepEqual(texts(f, "P-SHAPE"), ["S1's subtasks isn't a list of Jira keys", "S2's subtask ENTAPPS-842 isn't the first of its subtasks: give subtasks alone", "S3's why isn't text"]);
  assert.deepEqual(checkPlan(raw([step("S1", [], { subtask: "entapps-839", subtasks: STAGE3, why: WHY })]), {}), [], "the same first key, any case, is fine");
});

test("a started step: an old `subtask` and the same key as `subtasks` are the same step; a changed group is a rewrite", () => {
  const was = step("S1", [], { subtask: "ENTAPPS-839" });
  assert.deepEqual(checkPlan(raw([{ ...was, subtasks: ["ENTAPPS-839"], why: "one" }]), { started: [was] }), []);
  assert.deepEqual(texts(checkPlan(raw([{ ...was, subtasks: STAGE3, why: WHY }]), { started: [was] }), "P-LAUNCHED"), ["S1 has started: a Change can't rewrite it"]);
});

// ── approve and the run ──────────────────────────────────────────────────────

const plan = (steps: PlanStep[], status: Plan["status"] = "approved"): Plan => ({ key: "ENTAPPS-701", revision: 1, status, written: T0, summary: "", steps, design: { parts: [], links: [], machines: [] }, questions: [], approved: status === "approved" ? { at: T0, revision: 1, words: "go" } : null, changes: [] });
const S1 = step("S1", [], { subtask: STAGE3[0], subtasks: STAGE3, why: WHY, do_not_touch: [] });

test("approve's Jira step links a change set's sub-tasks and makes one only for a step with none", () => {
  const made: string[] = [];
  const r = subtasksOnApprove(plan([S1, step("S2", ["S1"])]), (title) => { made.push(title); return "ENTAPPS-900"; });
  assert.deepEqual(r.linked, [{ step: "S1", keys: STAGE3 }]);
  assert.deepEqual(r.made, [{ step: "S2", key: "ENTAPPS-900" }]);
  assert.deepEqual(made, ["Step S2 (ENTAPPS-701 plan S2)"], "none of the four is made again");
  assert.deepEqual(r.plan.steps.map(subsOf), [STAGE3, ["ENTAPPS-900"]]);
});

test("approve logs each change set and what it carries; the Builder's contract names all four", () => {
  let f: Plan = plan([S1, step("S2", ["S1"], { subtask: "ENTAPPS-843" })], "proposed");
  const io = { read: () => structuredClone(f), save: (p: Plan) => { f = structuredClone(p); }, subtasks: () => SUBS, close: () => {}, lead: () => {}, now: () => T0 } as unknown as PlanIo;
  const c: Planned = { key: "ENTAPPS-701", workers: [], log: [], plan: { since: T0, because: "go" } };
  approve(c, 1, { lead: false, because: "Lannon pressed Approve" }, io);
  assert.equal(f.status, "approved");
  assert.equal(c.log.find((e) => e.text.startsWith("Change sets"))!.text, "Change sets in ENTAPPS-701's plan r1, one PR each: S1 holds ENTAPPS-839, ENTAPPS-840, ENTAPPS-841, ENTAPPS-842.");
  const run: RunIo = { worktree: () => ({ repo: "/r", worktree: "/r-s1", base: "main0" }), wakeBuilder: () => {}, now: () => T0 };
  assert.deepEqual(startSteps(c, f, run).started, ["S1"]);
  const item = c.plan.steps!.S1.items[0];
  assert.equal(item.key, "ENTAPPS-839", "one loop item, keyed by the first: the loop and the PR stay one");
  assert.equal(item.contract!.from, "ENTAPPS-839, ENTAPPS-840, ENTAPPS-841, ENTAPPS-842 (plan step S1)");
  assert.equal(contractOf(step("S9", [], { subtask: "ENTAPPS-843" }), T0).from, "ENTAPPS-843 (plan step S9)", "a one-sub-task step's contract as before");
});
