// gh#509: where a ticket's item time went, from the crew log, GitHub's word and the MC stops on record (lean.ts),
// and what a refused Builder hears. Pure: crews, items and defects are seeded.
import assert from "node:assert/strict";
import test from "node:test";
import { newLoop, type Item } from "../build-loop.ts";
import type { LogLine } from "../crew.ts";
import type { Defect } from "../defects.ts";
import { goOnWithout, lineMode, overheadOf, sharePct, shareLine, stopEnd } from "../lean.ts";

const T0 = Date.parse("2026-12-01T08:00:00.000Z");
const t = (min: number) => new Date(T0 + min * 60_000).toISOString();
const M = 60_000;
const item = (key: string, extra: Partial<Item> = {}): Item => ({ key, state: "building", queued: t(-5), updated: t(0), started: t(0), rounds: [], ...extra });
const line = (min: number, text: string, subtask: string): LogLine => ({ ts: t(min), text, subtask });
const crew = (items: Item[], log: LogLine[]) => { const l = newLoop("ENTAPPS-292", { repo: "/r", worktree: "/w", base: "b" }); l.items = items; return { key: "ENTAPPS-292", log, loop: l }; };
const stop = (kind: Defect["kind"], key: string, from: number, to: number | null, seat: string | null = null): Defect =>
  ({ id: `${kind}:${from}`, kind, seat, title: "x", key, command: "ops agent done", since: t(from), ...(to === null ? {} : { ended: t(kind === "refusal" ? from : to), waited_ms: kind === "refusal" ? 0 : (to - from) * M }), sig: "s" });

test("lineMode: the log's own words, each to building, waiting on MC, waiting on people, or the end", () => {
  const cases: [string, ReturnType<typeof lineMode>][] = [
    ["Lannon handed ENTAPPS-763 to the builder; it starts now.", "building"],
    ["Step S1 of ENTAPPS-292's plan started: ENTAPPS-763 \"The list\" on agent/x", "building"],
    ["The builder finished ENTAPPS-763: built it. Tests: pass", "building"],
    ["The reviewer sent ENTAPPS-763 back (round 1)", "building"],
    ["GitHub sent ENTAPPS-763 back to the Builder: CodeRabbit asked for changes.", "building"],
    ["The reviewer approved ENTAPPS-763", "people"],
    ["Mission Control opened PR #218 for ENTAPPS-763 (u).", "people"],
    ["adopted: PR #77 (agent/x) was opened outside Mission Control and is open on GitHub; ENTAPPS-763 was building, and the loop follows that PR from here.", "people"],
    ["The builder needs Lannon on ENTAPPS-763: \"which wording?\"", "people"],
    ["stuck: builder not running. ENTAPPS-763's nudge has waited unread", "mc"],
    ["The builder's window closed while ENTAPPS-763 was building. Its work is on the branch", "mc"],
    ["ENTAPPS-763 is approved; Mission Control opens its PR once it can: S1 isn't merged.", "mc"],
    ["Mission Control couldn't open ENTAPPS-763's PR: gh failed.", "mc"],
    ["ENTAPPS-292's change sets wait at the floor: ENTAPPS-313 holds the parts.", "mc"],
    ["The Builder is woken on ENTAPPS-763 (tmux:3): its inbox doorbell rings there.", "building"],
    ["GitHub reports PR #218 for ENTAPPS-763 merged. ENTAPPS-763 has left the loop.", "end"],
    ["Leftovers on the branch were tagged.", null],
  ];
  for (const [text, want] of cases) assert.equal(lineMode(text), want, text);
});

test("AC-2: one item's life split three ways; a stop on record is MC time over whatever the log said", () => {
  const i = item("ENTAPPS-763", { state: "merged", pr: { number: 218, url: "u", merged: t(155) } });
  const log = [
    line(0, "Lannon handed ENTAPPS-763 to the builder; it starts now.", "ENTAPPS-763"),
    line(60, "The builder finished ENTAPPS-763: built it.", "ENTAPPS-763"),
    line(90, "The reviewer approved ENTAPPS-763", "ENTAPPS-763"),
    line(95, "Mission Control opened PR #218 for ENTAPPS-763 (u).", "ENTAPPS-763"),
    line(155, "GitHub reports PR #218 for ENTAPPS-763 merged. ENTAPPS-763 has left the loop.", "ENTAPPS-763"),
    line(30, "something on another item", "ENTAPPS-999"),
  ];
  // The Builder's window down 20–40 min (a not-running wake); a permission dialog on its seat 100–110, while the PR waited.
  const stops = [stop("not-running", "ENTAPPS-763", 20, 40), stop("permission", "ENTAPPS-292", 100, 110, "seat:ENTAPPS-292:builder"), stop("permission", "ENTAPPS-999", 0, 155)];
  const o = overheadOf(crew([i], log), stops, t(300));
  assert.deepEqual([o.building / M, o.mc / M, o.people / M], [70, 30, 55], "its merge ends it, not now");
  assert.equal(shareLine(o), "building 45% · waiting on MC 19% · waiting on people 36%");
  assert.equal(Object.values(sharePct(o)!).reduce((s, x) => s + x, 0), 100);
});

test("AC-2: a question waits on people until Lannon answers; a refusal holds its item until it next moves; an item in flight runs to now", () => {
  const i = item("ENTAPPS-764");
  const log = [
    line(10, "The builder needs Lannon on ENTAPPS-764: \"which?\"", "ENTAPPS-764"),
    line(40, "Lannon told the builder: \"the first\"", "ENTAPPS-764"),
    line(110, "adopted: PR #77 (agent/x) was opened outside Mission Control and is open on GitHub; ENTAPPS-764 was building, and the loop follows that PR from here.", "ENTAPPS-764"),
  ];
  // done refused at 50 (no agent ENTAPPS-764): it held until the adoption at 110.
  const o = overheadOf(crew([i], log), [stop("refusal", "ENTAPPS-764", 50, 50)], t(120));
  assert.deepEqual([o.building / M, o.mc / M, o.people / M], [20, 60, 40]);
  assert.equal(stopEnd(stop("refusal", "X-1", 50, 50), null, t(70)), Date.parse(t(70)), "never moved since: until now");
  assert.equal(stopEnd(stop("permission", "X-1", 50, null), null, t(70)), Date.parse(t(70)), "still open: until now");
});

test("AC-2: a plan's steps count each; `only` keeps a ticket's own sub-tasks on its epic's master plan; queued and legacy items don't count", () => {
  const a = newLoop("ENTAPPS-292", { repo: "/r", worktree: "/w", base: "b" }, "S1"), b = newLoop("ENTAPPS-292", { repo: "/r", worktree: "/w", base: "b" }, "S2");
  a.items = [item("ENTAPPS-763")];
  b.items = [item("ENTAPPS-770"), { ...item("ENTAPPS-771"), state: "queued", started: undefined }, { ...item("ENTAPPS-772"), legacy: true }];
  const c = { key: "ENTAPPS-292", log: [], plan: { steps: { S1: a, S2: b } } };
  assert.equal(overheadOf(c, [], t(60)).building / M, 120);
  assert.equal(overheadOf(c, [], t(60), new Set(["ENTAPPS-770"])).building / M, 60);
  // His park is his word: from then, the steps wait on people.
  assert.equal(overheadOf({ ...c, plan: { ...c.plan, parked: { at: t(45) } } }, [], t(60)).people / M, 30);
  assert.equal(shareLine({ building: 0, mc: 0, people: 0 }), null, "no item time, no line");
});

test("AC-1: a refused Builder hears how its work goes on; a Reviewer, a lead, and push's own refusal don't", () => {
  const go = goOnWithout(["agent", "done", "ENTAPPS-763", "--report", "r.json"], "seat:ENTAPPS-292:S1:builder", "/x/bin/ops");
  assert.match(go!, /^Your work doesn't wait on this \(gh#509\)\. Once it's committed and tested, run {2}\/x\/bin\/ops agent push ENTAPPS-763 {2}:/);
  assert.ok(goOnWithout(["agent", "done", "w_1"], "agent:w_1"), "an old-path worker too");
  assert.equal(goOnWithout(["agent", "review", "ENTAPPS-763", "approve"], "seat:ENTAPPS-292:S1:reviewer"), null);
  assert.equal(goOnWithout(["plan", "show", "ENTAPPS-292"], "seat:ENTAPPS-292:S1:builder"), null);
  assert.equal(goOnWithout(["agent", "push", "ENTAPPS-763"], "seat:ENTAPPS-292:S1:builder"), null);
  assert.equal(goOnWithout(["agent", "done", "ENTAPPS-763"], "task-lead:ENTAPPS-292"), null);
});
