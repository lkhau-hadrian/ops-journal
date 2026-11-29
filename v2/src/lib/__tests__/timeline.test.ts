// The Workshop's timeline (gh#193 193-3): a row per step, estimates and actuals apart, the marks, the due date.
import assert from "node:assert/strict";
import test from "node:test";
import { endOfDayPT, layoutTime } from "../timeline.ts";
import type { Forecast, Row } from "../../../../src/lib/plan-time.ts";

const H = 3_600_000, NOW = Date.parse("2026-11-28T22:00:00Z"); // 14:00 PT
const at = (h: number) => NOW + h * H, iso = (h: number) => new Date(at(h)).toISOString();
const row = (id: string, start: number | null, end: number | null, o: Partial<Row> = {}): Row => ({ id, kind: "step", lane: 1, start, built: null, end, whisker: start === null ? null : [start + 0.5 * H, start + 2 * H], actual: {}, waits: false, text: "median of 9 M steps in litt, 1h (p25 0.5 · p75 2)", ...o });
const f = (rows: Row[], ready: number | null, merged: number | null = null): Pick<Forecast, "rows" | "ready" | "merged"> => ({ rows, ready, merged });

test("a Jira due date is due by the end of that day in Pacific time", () => {
  assert.equal(new Date(endOfDayPT("2026-12-01")).toISOString(), "2026-12-02T07:59:59.000Z");
  assert.equal(new Date(endOfDayPT("2026-07-01")).toISOString(), "2026-07-02T06:59:59.000Z", "summer: PDT");
});

test("AC: one row per step; an estimate is a hatched span from start to end, with its whisker; the tooltip says where it came from", () => {
  const l = layoutTime(f([row("S1", at(0), at(1)), row("S2", at(1), at(2))], at(2)), { now: NOW, due: null, width: 800 });
  assert.deepEqual(l.rows.map((r) => r.id), ["S1", "S2"]);
  const [a, b] = l.rows;
  assert.ok(a.est && b.est && a.est.x < b.est.x && Math.abs(a.est.x + a.est.w - b.est.x) < 0.01, "S2's estimate starts where S1's ends");
  assert.ok(a.whisk!.x1 > a.est!.x && a.whisk!.x2 > a.whisk!.x1);
  assert.equal(a.text, "median of 9 M steps in litt, 1h (p25 0.5 · p75 2)");
  assert.equal(b.y - a.y, l.rowH);
  assert.ok(l.ticks.length >= 2 && l.ticks[0].label === "14:00", JSON.stringify(l.ticks[0]));
  assert.equal(l.ready!.label, "PRs ready 16:00");
});

test("what happened is solid: built, then in review; an approved step has no estimate left; a stuck one is red", () => {
  const rows = [
    row("S1", at(-3), at(-2), { actual: { started: iso(-3), done: iso(-2.5), approved: iso(-2) } }),
    row("S2", at(-1), at(0.5), { actual: { started: iso(-1), done: iso(-0.4) } }),
    row("S3", at(-1), at(1), { actual: { started: iso(-1) } }),
  ];
  const l = layoutTime(f(rows, at(1)), { now: NOW, due: null, width: 800, stuck: new Set(["S3"]) });
  assert.deepEqual(l.rows.map((r) => r.act.map((b) => b.cls)), [["ok"], ["work", "rev"], ["stuck"]]);
  assert.equal(l.rows[0].est, null);
  const [w, r] = l.rows[1].act;
  assert.ok(Math.abs(w.x + w.w - r.x) < 0.01 && Math.abs(r.x + r.w - l.now!.x) < 0.01, "in review up to now");
  assert.equal(l.now!.label, "now 14:00");
});

test("AC: the finish against the due date: time to spare, or late by; off the axis, words at its edge", () => {
  const steps = [row("S1", at(0), at(2))];
  const near = layoutTime(f(steps, at(2)), { now: NOW, due: at(3), width: 800 });
  assert.equal(near.due!.edge, "in");
  assert.match(near.due!.label, /^Due Sat 28 Nov · 1 h to spare$/);
  const far = layoutTime(f(steps, at(2)), { now: NOW, due: at(30), width: 800 });
  assert.deepEqual([far.due!.edge, far.due!.x], ["after", null]);
  assert.match(far.due!.label, /^Due Sun 29 Nov · 1 day 4 h to spare →$/);
  const late = layoutTime(f(steps, at(2)), { now: NOW, due: at(-30), width: 800 });
  assert.match(late.due!.label, /^← Due Fri 27 Nov · late by 1 day 8 h$/);
});

test("a step that waits on your answer has no bar and no finish; nothing is guessed for it", () => {
  const l = layoutTime(f([row("S1", at(0), null, { waits: true }), row("S2", null, null, { text: "waits on an answer from you, through what it waits on" })], null), { now: NOW, due: at(5), width: 640 });
  assert.deepEqual(l.rows.map((r) => [r.placed, r.waits, r.act.length]), [[true, true, 0], [false, false, 0]]);
  assert.equal(l.ready, null);
  assert.equal(l.due!.label, "Due Sat 28 Nov →", "no finish, so no time to spare: only the date, at the edge");
});
