// The plan's timeline (gh#193 §4): estimates from the scoreboard's rows, and the schedule simulated.
import assert from "node:assert/strict";
import test from "node:test";
import type { Check } from "../plan-agents.ts";
import { estimate, forecast, lateFinding, sizeClass, spareWords, ticketEstimate, type PoolRow } from "../plan-time.ts";
import type { PlanStep } from "../plan.ts";

const H = 3_600_000, NOW = "2026-11-28T22:00:00.000Z", t0 = Date.parse(NOW);
const at = (h: number) => new Date(t0 + h * H).toISOString();
const hrs = (ms: number | null) => (ms === null ? null : Math.round(((ms - t0) / H) * 100) / 100);
const step = (id: string, depends_on: string[] = [], est: "S" | "M" | "L" = "S"): PlanStep => ({ id, title: id, subtask: null, changes: [], depends_on, criteria: ["c"], size: { est } });
const row = (o: Partial<PoolRow>): PoolRow => ({ repo: "litt", est: "S", lines: null, ready: 1, review: 0.25, lannon: null, ...o });
// Five S steps in litt: 1h to approved, a quarter of it in review.
const pool = Array.from({ length: 5 }, () => row({}));
const check = (o: Partial<Check> = {}): Check => ({ id: "C1", kind: "verify", after: "S1", brief: "b", criteria: ["c"], blocks: true, by: "lannon", ...o });
const run = (steps: PlanStep[], o: Partial<Parameters<typeof forecast>[1]> = {}, agents?: { cap: 1 | 2 | 3; checks: Check[] }) => forecast({ steps, ...(agents ? { agents: { runner: "steps" as const, ...agents } } : {}) }, { now: NOW, pool, repo: "litt", ...o });

test("a row's size is the Planner's estimate, else its PR's lines; neither, no class", () => {
  assert.equal(sizeClass({ est: "M", lines: 900 }), "M");
  assert.deepEqual([120, 300, 500].map((lines) => sizeClass({ est: null, lines })), ["S", "M", "L"]);
  assert.equal(sizeClass({ est: null, lines: null }), null);
});

test("the estimate widens from same size and repo, to same size, to all, then falls back, and says which", () => {
  const mixed = [...pool, ...Array.from({ length: 5 }, () => row({ est: "M", ready: 3, review: 1 }))];
  assert.equal(estimate(step("S1"), mixed, "litt").text, "median of 5 S steps in litt, 1h (p25 1 · p75 1)");
  assert.equal(estimate(step("S1"), mixed, "nexus").text, "median of 5 S steps, 1h (p25 1 · p75 1)");
  const any = estimate(step("S1", [], "L"), mixed, "litt");
  assert.equal(any.text, "median of 10 steps of any size, 2h (p25 1 · p75 3)");
  const none = estimate(step("S1", [], "L"), pool.slice(0, 3), "litt");
  assert.deepEqual([none.hours, none.history, none.text], [4, false, "no history: L is 4h"]);
  // A row with nothing measured isn't history.
  assert.equal(estimate(step("S1"), Array.from({ length: 9 }, () => row({ ready: null })), "litt").history, false);
});

test("a chain on one Builder: each step builds, is reviewed, then the next starts", () => {
  const f = run([step("S1"), step("S2", ["S1"])], {}, { cap: 1, checks: [] });
  assert.deepEqual(f.rows.map((r) => [r.id, hrs(r.start), hrs(r.built), hrs(r.end)]), [["S1", 0, 0.75, 1], ["S2", 1, 1.75, 2]]);
  assert.equal(hrs(f.ready), 2);
  assert.deepEqual(f.rows[0].whisker!.map(hrs), [1, 1]);
});

test("side by side up to the cap, and the one Reviewer takes them one at a time", () => {
  const two = run([step("S1"), step("S2")], {}, { cap: 2, checks: [] });
  assert.deepEqual(two.rows.map((r) => [r.id, r.lane, hrs(r.start), hrs(r.end)]), [["S1", 1, 0, 1], ["S2", 2, 0, 1.25]]);
  assert.deepEqual(two.lanes, { S1: 1, S2: 2 });
  const one = run([step("S1"), step("S2")], {}, { cap: 1, checks: [] });
  assert.deepEqual(one.rows.map((r) => [r.id, r.lane, hrs(r.start), hrs(r.end)]), [["S1", 1, 0, 1], ["S2", 1, 1, 2]]);
});

test("a blocking check holds what waits on its step; one that doesn't block runs beside it", () => {
  const steps = [step("S1"), step("S2", ["S1"])];
  const held = run(steps, {}, { cap: 2, checks: [check()] });
  assert.deepEqual(held.rows.map((r) => [r.id, r.kind, hrs(r.start), hrs(r.end)]), [["S1", "step", 0, 1], ["C1", "check", 1, 1.5], ["S2", "step", 1.5, 2.5]]);
  assert.equal(held.rows[1].text, "no history yet: twice its step's review");
  const beside = run(steps, {}, { cap: 2, checks: [check({ blocks: false })] });
  assert.deepEqual([hrs(beside.rows[2].start), hrs(beside.ready)], [1, 2]);
});

test("real times replace estimates: building now, approved earlier; a must-ask stops the bar and the finish", () => {
  const live = run([step("S1"), step("S2", ["S1"])], { actual: { S1: { started: at(-0.5) } } }, { cap: 1, checks: [] });
  assert.deepEqual(live.rows.map((r) => [r.id, hrs(r.start), hrs(r.built), hrs(r.end)]), [["S1", -0.5, 0.25, 0.5], ["S2", 0.5, 1.25, 1.5]]);
  const done = run([step("S1")], { actual: { S1: { started: at(-2), done: at(-1.5), approved: at(-1) } } });
  assert.deepEqual([hrs(done.rows[0].end), done.rows[0].whisker], [-1, null]);
  const asking = run([step("S1"), step("S2", ["S1"])], { actual: { S1: { started: at(-0.5), asking: true } } });
  assert.deepEqual(asking.rows.map((r) => [r.id, r.waits, r.end]), [["S1", true, null], ["S2", false, null]]);
  assert.equal(asking.rows[1].start, null);
  assert.equal(asking.ready, null);
});

test("merged at his usual pace, in stacking order; not drawn without five measured merges", () => {
  const steps = [step("S1"), step("S2", ["S1"])];
  const paced = Array.from({ length: 5 }, () => row({ lannon: 1 }));
  assert.equal(hrs(forecast({ steps, agents: { runner: "steps", cap: 1, checks: [] } }, { now: NOW, pool: paced, repo: "litt" }).merged), 3);
  assert.equal(run(steps).merged, null);
});

test("O-LATE: PRs ready after the due date is a warning with both dates; the spare time in words", () => {
  const late = run([step("S1"), step("S2", ["S1"])], { due: at(1.5) }, { cap: 1, checks: [] });
  assert.equal(late.due!.spare, -0.5 * H);
  assert.deepEqual(lateFinding(late), { rule: "O-LATE", level: "warn", text: "PRs ready Sat 28 Nov 16:00, after the due date (Sat 28 Nov)" });
  assert.equal(lateFinding(run([step("S1")], { due: at(5) })), null);
  assert.equal(run([step("S1")]).due, null);
  assert.deepEqual([spareWords(28 * H), spareWords(5 * H), spareWords(-6 * H)], ["1 day 4 h to spare", "5 h to spare", "late by 6 h"]);
});

test("F8: nine M rows in one repo give their median, p25 and p75; an unsized item falls back to M, labelled", () => {
  const nine = Array.from({ length: 9 }, (_, i) => row({ est: "M", ready: i + 1 }));
  const e = estimate(step("S1", [], "M"), nine, "litt");
  assert.deepEqual([e.hours, e.p25, e.p75, e.n, e.history], [5, 3, 7, 9, true]);
  assert.equal(e.text, "median of 9 M steps in litt, 5h (p25 3 · p75 7)");
  assert.deepEqual([estimate({ size: { est: null } }, nine.slice(0, 4), "litt").text, estimate({ size: { est: null } }, nine, "litt").text], ["no history: an item is 2h", "median of 9 items in litt, 5h (p25 3 · p75 7)"]);
});

test("F8: at cap 3 independent steps overlap, and the one Reviewer's reviews never do", () => {
  const f = run([step("S1"), step("S2"), step("S3")], {}, { cap: 3, checks: [] });
  assert.deepEqual(f.rows.map((r) => hrs(r.start)), [0, 0, 0]);
  const reviews = f.rows.map((r) => [r.built!, r.end!]).map(([, e]) => [e - 0.25 * H, e]).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < reviews.length; i++) assert.ok(reviews[i][0] >= reviews[i - 1][1], `review ${i} overlaps`);
  assert.deepEqual(f.rows.map((r) => hrs(r.end)), [1, 1.25, 1.5]);
});

test("F8: a whole ticket: its plan's forecast when it has one, else its open sub-tasks in turn", () => {
  const planned = ticketEstimate({ plan: { steps: [step("S1"), step("S2", ["S1"])], agents: { runner: "steps", cap: 1, checks: [] } } }, { now: NOW, pool, repo: "litt" });
  assert.deepEqual([planned.hours, planned.from, planned.history], [2, "plan", true]);
  assert.match(planned.text, /^the plan's forecast: PRs ready Sat 28 Nov 16:00$/);
  const open = ticketEstimate({ subtasks: [{ open: true }, { open: true }, { open: false }] }, { now: NOW, pool, repo: "litt" });
  assert.deepEqual([open.hours, open.p25, open.p75, open.from], [2, 2, 2, "subtasks"]);
  assert.equal(open.text, "2 open sub-tasks, one after another: median of 5 items in litt, 1h (p25 1 · p75 1)");
});
