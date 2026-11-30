// The floor (gh#397, floor.ts): a ticket's north-star parts, what it holds in flight, the hot-part board,
// the scheduler's first step waiting its turn, and the roadmap's forecast laying tickets end to end.
import assert from "node:assert/strict";
import test from "node:test";
import { EVERY, afterOf, nextLine, overlap, partBoard, partsOf, planParts, standing } from "../floor.ts";
import { startSteps } from "../plan-run.ts";
import { checkRoadmap, layoutRoadmap, type BoardTicket, type DraftRow, type Roadmap } from "../roadmap.ts";
import type { Crew } from "../crew.ts";
import type { Loop } from "../build-loop.ts";
import type { Plan, PlanStep } from "../plan.ts";

const AT = "2026-11-30T18:00:00.000Z";
const step = (id: string): PlanStep => ({ id, title: `Step ${id}`, subtask: `ENT-${id.slice(1)}`, changes: [], depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est: "M" } });
const plan = (parts: { on?: string[]; propose?: string; steps?: string[] }[], status: Plan["status"] = "approved"): Plan => ({
  key: "ENT-1", revision: 1, status, written: AT, summary: "", questions: [], changes: [], approved: status === "approved" ? { at: AT, revision: 1, words: "go" } : null,
  steps: [...new Set(parts.flatMap((p) => p.steps ?? []))].map(step),
  design: { parts: parts.map((p, n) => ({ id: `p${n}`, label: `P${n}`, kind: "module", ...(p.steps ? { steps: p.steps } : {}), ...(p.on ? { builds_on: p.on } : {}), ...(p.propose ? { propose: { id: p.propose, label: p.propose, kind: "module", what: "new" } } : {}) })), links: [], machines: [] },
} as Plan);
const crew = (o: Partial<Crew> = {}): Crew => ({ key: "ENT-1", workers: [], log: [], ...o });
const items = (state: string) => ({ branch: "b", items: [{ key: "ENT-x", state, pr: { number: 1, url: "u" } }] }) as unknown as Loop;

test("a plan's parts: what its design builds on and proposes; no plan, or a part that names none, is every part", () => {
  assert.deepEqual(partsOf(plan([{ on: ["intake", "box"] }, { propose: "export" }])), ["box", "export", "intake"]);
  assert.equal(partsOf(plan([{ on: ["intake"] }, {}])), null, "a part with no north-star part touches every part");
  assert.equal(partsOf(null), null);
  assert.equal(partsOf({ ...plan([]), revision: 0 }), null);
  assert.deepEqual(partsOf(plan([{ on: ["a"], steps: ["S1"] }, { on: ["b"], steps: ["S2"] }]), (id) => id === "S2"), ["b"], "only the parts of the steps asked");
  assert.equal(planParts(plan([{ on: ["a"] }], "changes")), null, "back with its Planner: its parts aren't settled");
  assert.deepEqual(planParts(plan([{ on: ["a"] }], "proposed")), ["a"]);
});

test("overlap: every part meets any ticket that holds a part, and none that holds nothing", () => {
  assert.deepEqual([overlap(null, null), overlap(null, ["a"]), overlap(["a"], null), overlap(null, []), overlap(["a"], ["b"]), overlap(["a", "b"], ["b"])], [true, true, true, false, false, true]);
});

test("standing: in flight from the kick-off until every change set has merged, holding what's left", () => {
  const p = plan([{ on: ["intake"], steps: ["S1"] }, { on: ["export"], steps: ["S2"] }]);
  assert.deepEqual(standing(crew(), null), { at: "idle" });
  assert.deepEqual(standing(crew({ plan: { since: AT, because: "go" } }), null), { at: "flight", holds: null, why: "its Planner is drawing" });
  assert.deepEqual(standing(crew({ plan: { since: AT, because: "go" } }), p), { at: "idle" }, "approved, nothing started: it waits its turn");
  const started = { S1: { at: AT, revision: 1, step: p.steps[0] }, S2: { at: AT, revision: 1, step: p.steps[1] } };
  assert.deepEqual(standing(crew({ plan: { since: AT, because: "go", started, steps: { S1: items("merged"), S2: items("pr-open") } } }), p), { at: "flight", holds: ["export"], why: "1 of 2 change sets not merged yet" });
  assert.deepEqual(standing(crew({ plan: { since: AT, because: "go", started, steps: { S1: items("merged"), S2: items("merged") } } }), p).at, "merged");
  assert.deepEqual(standing(crew({ loop: { items: [{ state: "closed" }] } as unknown as Crew["loop"] }), null), { at: "idle" }, "a loop with nothing open holds nothing");
  assert.equal(standing(crew({ plan: { since: AT, because: "go", skipped: { at: AT, because: "small" } } }), null).at, "idle");
});

test("who a waiting ticket is after, in one line; the board by part", () => {
  const held = [{ key: "A", parts: ["x"], flight: true }, { key: "B", parts: null, flight: true }, { key: "C", parts: ["y"], flight: false }];
  assert.deepEqual([afterOf(["y"], held), afterOf(null, held), afterOf(["z"], held.slice(0, 1))], [["C"], ["C"], []], "the nearest in line first");
  assert.deepEqual(afterOf(["x"], held), ["A", "B"], "else every ticket in flight on it");
  assert.equal(nextLine("D", ["A", "B", "C"]), "next: D, after A, B and C merge");
  assert.deepEqual(partBoard(held), [{ part: EVERY, keys: ["B"] }, { part: "x", keys: ["A"] }, { part: "y", keys: ["C"] }]);
});

test("the scheduler: an approved plan's first change set waits at the floor, said once; once one has started, the rest follow", () => {
  const p = plan([{ on: ["intake"], steps: ["S1"] }, { on: ["export"], steps: ["S2"] }]);
  const c = crew({ plan: { since: AT, because: "go" } }) as Crew & { plan: NonNullable<Crew["plan"]> };
  let why: string | null = "next: ENT-1, after ENT-0 merges";
  const io = { worktree: (id: string) => ({ repo: "/r", worktree: `/w/${id}`, base: "b" }), wakeBuilder: () => {}, now: () => AT, floor: () => why };
  assert.deepEqual(startSteps(c as never, p, io).started, []);
  assert.deepEqual(startSteps(c as never, p, io).started, []);
  assert.deepEqual(c.log.map((l) => l.text), ["ENT-1's change sets wait at the floor: next: ENT-1, after ENT-0 merges. They start on the first beat after."]);
  why = null;
  assert.deepEqual(startSteps(c as never, p, io).started, ["S1", "S2"]);
  assert.equal(c.plan.floor, undefined);
  why = "next: ENT-1, after ENT-9 merges";
  c.plan.steps!.S1.items[0].state = "merged";
  assert.equal(startSteps(c as never, p, io).started.length, 0, "nothing left to start, and the floor isn't asked mid-build");
  assert.equal(c.log.length, 1 + 2, "no second floor line");
});

const tickets = (n: number): BoardTicket[] => Array.from({ length: n }, (_, i) => ({ key: `ENT-${i + 1}`, statusCategory: "new", actualStart: "", actualEnd: "" }));
const draft = (n: number): DraftRow[] => Array.from({ length: n }, (_, i) => ({ key: `ENT-${i + 1}`, after: [], why: "w", est: { days: 3, p25: 2, p75: 4, text: "3 d", history: true } }));
const spans = (rows: { key: string; start: string; end: string }[]) => rows.map((r) => [r.key, r.start, r.end]);

test("the forecast: a project's tickets end to end, whatever its wip; two on disjoint parts side by side", () => {
  const o = { today: "2026-11-30", wip: 3, window: { start: null }, tickets: tickets(4) };
  assert.deepEqual(spans(layoutRoadmap(draft(4), o)), [["ENT-1", "2026-11-30", "2026-12-02"], ["ENT-2", "2026-12-03", "2026-12-07"], ["ENT-3", "2026-12-08", "2026-12-10"], ["ENT-4", "2026-12-11", "2026-12-15"]], "no plans: every part, so one at a time");
  const parts: Record<string, string[] | null> = { "ENT-1": ["intake"], "ENT-2": ["export"], "ENT-3": ["intake"], "ENT-4": null };
  assert.deepEqual(spans(layoutRoadmap(draft(4), { ...o, parts: (k) => parts[k] })), [["ENT-1", "2026-11-30", "2026-12-02"], ["ENT-2", "2026-11-30", "2026-12-02"], ["ENT-3", "2026-12-03", "2026-12-07"], ["ENT-4", "2026-12-08", "2026-12-10"]], "ENT-2 beside ENT-1; ENT-3 after ENT-1 on intake; ENT-4 after both");
  // In progress wherever it sits in the order: what's laid waits on it.
  const inprog = tickets(2).map((t, i) => (i === 1 ? { ...t, statusCategory: "inprogress", actualStart: "2026-11-25" } : t));
  assert.deepEqual(spans(layoutRoadmap(draft(2), { ...o, tickets: inprog })), [["ENT-1", "2026-12-01", "2026-12-03"], ["ENT-2", "2026-11-25", "2026-11-30"]]);
  // A row that waits on a later one isn't held behind it the other way round.
  const back = [{ ...draft(1)[0], after: ["ENT-2"] }, draft(2)[1]];
  assert.deepEqual(spans(layoutRoadmap(back, o)), [["ENT-1", "2026-12-03", "2026-12-07"], ["ENT-2", "2026-11-30", "2026-12-02"]]);
});

test("R-FLOOR: the check warns when two tickets on the same part run at once, only when it knows the parts", () => {
  const r: Roadmap = { epic: "ENT-0", dept: "legal", revision: 1, status: "proposed", written: AT, summary: "", window: { start: null, due: null, from: "jira" }, wip: 3, dropped: [], approved: null, changes: [],
    rows: [{ key: "ENT-1", after: [], start: "2026-12-01", end: "2026-12-03", why: "w" }, { key: "ENT-2", after: [], start: "2026-12-02", end: "2026-12-04", why: "w" }] };
  const ctx = { tickets: tickets(2) };
  assert.deepEqual(checkRoadmap(r, ctx).filter((f) => f.rule === "R-FLOOR"), []);
  assert.deepEqual(checkRoadmap(r, { ...ctx, parts: () => null }).filter((f) => f.rule === "R-FLOOR").map((f) => [f.level, f.text]), [["warn", "ENT-1 and ENT-2 run at once (2 Dec) on the same north-star part (one has no plan yet: it touches every part): one at a time, end to end"]]);
  assert.deepEqual(checkRoadmap(r, { ...ctx, parts: (k) => [k] }).filter((f) => f.rule === "R-FLOOR"), [], "disjoint parts: side by side is fine");
});
