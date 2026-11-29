// The plan's timeline (gh#193 §4): estimates from the scoreboard's rows, and the schedule simulated.
import assert from "node:assert/strict";
import test from "node:test";
import type { Check } from "../plan-agents.ts";
import { estimate, forecast, lateFinding, sizeClass, spareWords, ticketEstimate, ticketPool, type PoolRow, type TicketRow } from "../plan-time.ts";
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

test("a whole ticket (gh#195 §3.2): its plan's forecast in working days when it has one", () => {
  // Sat 28 Nov 14:00 PT; two S steps in a chain at cap 1, 1h each: PRs ready the same day, so 1 working day.
  const plan = { steps: [step("S1"), step("S2", ["S1"])], agents: { runner: "steps" as const, cap: 1 as const, checks: [] } };
  const e = ticketEstimate({ plan, subtasks: 2, epic: "E", dept: "legal" }, { steps: pool, tickets: [] }, { now: NOW, repo: "litt" });
  assert.deepEqual([e.days, e.p25, e.p75, e.from, e.history], [1, 1, 1, "plan", true]);
  assert.match(e.text, /^the plan's forecast: PRs ready Sat 28 Nov 16:00$/);
  // in progress since Tue 24 Nov: counted from its real start
  assert.equal(ticketEstimate({ plan, subtasks: 2, epic: "E", dept: "legal", start: "2026-11-24" }, { steps: pool, tickets: [] }, { now: NOW, repo: "litt" }).days, 4);
});

test("a whole ticket without a plan: the department's past tickets of its size, then the fallback", () => {
  const rows = (n: number, o: Partial<TicketRow>, days: number[]): TicketRow[] => Array.from({ length: n }, (_, i) => ({ dept: "legal", epic: "E", subtasks: 2, days: days[i % days.length], ...o }));
  const tickets = [...rows(3, {}, [2]), ...rows(6, { epic: "F" }, [4, 6, 6, 8, 9, 12]), ...rows(9, { subtasks: 0, epic: "F" }, [1]), ...rows(9, { dept: "people" }, [30])];
  const e = ticketEstimate({ subtasks: 3, epic: "E", dept: "legal", deptName: "Legal" }, { steps: pool, tickets }, { now: NOW, repo: null });
  // the epic has only 3 of its size (fewer than 5): the department's 9 with 2–3 sub-tasks
  assert.deepEqual([e.days, e.p25, e.p75, e.n, e.from], [6, 2, 8, 9, "tickets"]);
  assert.equal(e.text, "median of 9 Legal tickets with 2–3 sub-tasks, 6 days (p25 2 · p75 8)");
  const none = ticketEstimate({ subtasks: 5, epic: "E", dept: "ops" }, { steps: pool, tickets }, { now: NOW, repo: null });
  assert.deepEqual([none.days, none.p25, none.p75, none.from, none.history, none.text], [5, 3, 10, "fallback", false, "no history: 5 working days"]);
});

test("ticketPool: done tickets with a real start and end, in working days; the rest left out", () => {
  const t = (statusCategory: string, actualStart: string, actualEnd: string) => ({ statusCategory, actualStart, actualEnd, epic: "E", children: 2 });
  assert.deepEqual(ticketPool([t("done", "2026-11-23", "2026-11-27"), t("done", "", "2026-11-27"), t("inprogress", "2026-11-23", ""), t("done", "2026-11-27", "2026-11-30")], "legal"),
    [{ dept: "legal", epic: "E", subtasks: 2, days: 5 }, { dept: "legal", epic: "E", subtasks: 2, days: 2 }]);
});
