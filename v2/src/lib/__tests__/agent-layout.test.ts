// The Workshop's agent graph is the template's however big the plan (gh#356): the same boxes at 5, 10
// or 20 steps and 0, 2 or 4 checks, and no label on another label or on a box.
import assert from "node:assert/strict";
import test from "node:test";
import { agentGraph, agentView, type Check } from "../../../../src/lib/plan-agents.ts";
import { stepState, type PlanStep } from "../../../../src/lib/plan.ts";
import { labelBox, layoutAgents } from "../plan-layout.ts";
import { nodeLook } from "../workshop.ts";

type R = { x: number; y: number; w: number; h: number };
const hits = (a: R, b: R) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const step = (id: string, depends_on: string[] = []): PlanStep => ({ id, title: id, subtask: null, changes: [], depends_on, criteria: ["c"], size: { est: "S" } });
/** n steps: two chains side by side and a third every so often, the way ENTAPPS-293's plan fans out. */
const stepsOf = (n: number) => Array.from({ length: n }, (_, i) => step(`S${i + 1}`, i < 3 ? [] : [`S${i + 1 - 3}`, ...(i % 4 === 0 ? [`S${i - 1}`] : [])]));
const check = (id: string, o: Partial<Check>): Check => ({ id, kind: "verify", brief: "b", criteria: ["c"], blocks: true, by: "planner", ...o });
/** k checks, in every place a check can sit: after a step (the most), before one, at the end. */
const checksOf = (k: number, n: number): Check[] => [
  check("C1", { kind: "review", after: "S3" }), check("C2", { kind: "verify", after: `S${n - 1}`, blocks: false }),
  check("C3", { kind: "tests", before: `S${Math.ceil(n / 2)}` }), check("C4", { kind: "integrate", after: "end" }),
].slice(0, k);

for (const n of [5, 10, 20]) for (const k of [0, 1, 2, 4]) for (const cap of [1, 2, 3] as const) for (const status of ["proposed", "approved"] as const) for (const dir of ["lr", "tb"] as const) {
  test(`gh#356: ${n} steps, ${k} checks, ${cap} Builder${cap > 1 ? "s" : ""}, ${status}, ${dir}: the template's boxes, no label on a label or a box`, () => {
    const steps = stepsOf(n), plan = { key: "ENT-1", status, revision: 2, steps, agents: { runner: "steps" as const, cap, checks: checksOf(k, n) } };
    const lanes = Object.fromEntries(steps.map((s, i) => [s.id, (i % cap) + 1]));
    const g = agentGraph(plan, lanes), v = agentView(g), boxes = stepState(plan);
    // Task lead, Planner, a lane per Builder, Reviewer, You: never more for more steps or checks.
    assert.deepEqual(v.nodes.map((x) => x.kind), ["lead", "planner", ...Array(cap).fill("lane"), "reviewer", "you"]);
    assert.ok(v.nodes.length <= 7);
    assert.ok(!v.edges.some((e) => e.back && e.from !== "planner"), "no return but the plan to the task lead");
    assert.deepEqual([...new Set(v.edges.map((e) => e.label))], ["kick-off payload", "plan r2", "step brief", "diff of the step", "PR ready"], "the template's wires only");
    const l = layoutAgents(v.nodes, v.edges, dir);
    assert.equal(l.boxes.length, v.nodes.length, "every box placed");
    for (const [i, a] of l.boxes.entries()) for (const b of l.boxes.slice(i + 1)) assert.ok(!hits(a, b), `${a.id} on ${b.id}`);
    const labels = l.edges.map((e) => ({ e: `${e.from}>${e.to} "${e.label}"`, r: labelBox(e) })).filter((x): x is { e: string; r: R } => !!x.r);
    assert.ok(labels.length >= 3);
    for (const [i, a] of labels.entries()) {
      assert.ok(a.r.x >= 0 && a.r.x + a.r.w <= l.w && a.r.y >= 0 && a.r.y + a.r.h <= l.h, `${a.e} runs off the canvas`);
      for (const b of l.boxes) assert.ok(!hits(a.r, b), `${a.e} on the ${b.id} box`);
      for (const b of labels.slice(i + 1)) assert.ok(!hits(a.r, b.r), `${a.e} on ${b.e}`);
    }
  });
}

test("gh#356: a plan's checks are the Reviewer's third line, in words", () => {
  const steps = stepsOf(10);
  const checks = [check("C1", { kind: "review", after: "S3" }), check("C2", { after: "S9", blocks: false }), check("C3", { kind: "review", after: "S10" }), check("C4", { after: "S6", blocks: false })];
  const plan = { key: "ENTAPPS-293", status: "proposed" as const, revision: 1, steps, agents: { runner: "steps" as const, cap: 3 as const, checks } };
  const rv = agentView(agentGraph(plan)).nodes.find((x) => x.kind === "reviewer")!;
  assert.deepEqual(nodeLook(rv, undefined, { plan, boxes: stepState(plan) }), { st: "off", s: "shared, one step at a time", s2: "+ 4 checks, see the step", dot: false });
  const one = { ...plan, agents: { ...plan.agents, checks: checks.slice(0, 1) } };
  assert.equal(nodeLook(rv, undefined, { plan: one, boxes: {} }).s2, "+ 1 check, see the step");
  // Running: what's in line first, the checks after it.
  const run = { ...plan, status: "approved" as const }, boxes = { S3: { state: "in review", word: "reviewing" }, S4: { state: "in review", word: "in line", line: 1 } } as never;
  assert.deepEqual(nodeLook(rv, undefined, { plan: run, boxes }), { st: "review", s: "S3 · reviewing", s2: "1 in line · + 4 checks", dot: false });
  assert.equal(nodeLook(rv, undefined, { plan: { ...plan, agents: { ...plan.agents, checks: [] } }, boxes: {} }).s2, "", "no checks: as the template");
});
