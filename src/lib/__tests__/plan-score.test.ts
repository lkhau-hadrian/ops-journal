// The plan's scoreboard (gh#174 piece 7): a row per step from its loop and its PR's facts; Mission
// Control's restack rounds never count as the Reviewer's; the estimate against the lines; time in
// line; and unknown stays unknown ("–", not 0).
import assert from "node:assert/strict";
import test from "node:test";
import { newLoop, type Item, type Loop } from "../build-loop.ts";
import type { Plan, PlanCrew, PlanStep } from "../plan.ts";
import type { History } from "../prs.ts";
import { carriedRound, planScore, planScoreLine, restackSendBack } from "../plan-score.ts";
import { hrs, n } from "../scoreboard.ts";

const T = (h: number) => new Date(Date.parse("2026-11-25T09:00:00.000Z") + h * 3600_000).toISOString();
const step = (id: string, loc?: number, est: "S" | "M" | "L" = "M"): PlanStep => ({ id, title: `Step ${id}`, subtask: `ENT-${10 + Number(id.slice(1))}`, changes: [], depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est, ...(loc ? { loc } : {}) } });
const plan = (steps: PlanStep[]): Plan => ({ key: "ENT-10", revision: 2, status: "approved", written: T(0), summary: "", steps, design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: T(0), revision: 2, words: "go" }, changes: [] });
const loop = (id: string, i: Partial<Item>): Loop => { const l = newLoop("ENT-10", { repo: "/r", worktree: `/w-${id}`, base: "b" }, id); l.items.push({ key: `ENT-${10 + Number(id.slice(1))}`, state: "building", queued: T(0), updated: T(0), started: T(0), rounds: [], ...i }); return l; };
const hist = (o: Partial<History> = {}): History => ({ created: T(5), merged: T(9), size: { add: 340, del: 20, files: 4, generated: 0, over: false }, heads: [{ oid: "h1", at: T(5), ci: "success" }], labelled: 0, ...o });

test("a merged step's row: the Reviewer's rounds, CI, lines against its estimate, the hours, in line", () => {
  const p = plan([step("S1", 300)]);
  const crew: Pick<PlanCrew, "steps" | "stacks" | "deskWaits"> = {
    steps: { S1: loop("S1", { state: "merged", pr: { number: 81, url: "https://github.com/o/r/pull/81", merged: T(9) }, rounds: [{ n: 1, at: T(3), verdict: "changes" }, { n: 2, at: T(4), verdict: "approved", head: "h1" }] }) },
    deskWaits: { S1: 1.5 * 3600_000 },
  };
  const log = [{ ts: T(2), text: "The builder finished ENT-11: built it" }];
  const s = planScore(p, crew, log, () => hist());
  const r = s.rows[0];
  assert.deepEqual([r.step, r.state, r.pr!.number, r.sentBack, r.yours, r.ci], ["S1", "merged", 81, 1, 0, 0]);
  assert.deepEqual(r.estimate, { est: "M", loc: 300, off: 40 }, "340 added against an estimate of 300");
  assert.deepEqual(r.hours, { building: 2, review: 2, lannon: 5, ready: 4, merge: 9 });
  assert.equal(r.inLine, 1.5);
  assert.deepEqual([s.started, s.merged, s.sentBack, s.overEstimate], [1, 1, 1, 40]);
});

test("Mission Control's own rounds aren't the Reviewer's: a carried approval and a restack send-back don't count", () => {
  const carried = { n: 3, at: T(6), verdict: "approved" as const, notes: "Restacked by Mission Control after S1 merged (#81): the same patches on the new base, so the approval carries over.", head: "h2" };
  const back = { n: 4, at: T(7), verdict: "changes" as const, notes: "Mission Control: S1 re-approved at abc1234 changed under it, and its patches came out different on the new base." };
  assert.ok(carriedRound(carried) && restackSendBack(back));
  assert.ok(!carriedRound({ n: 1, at: T(1), verdict: "approved", notes: "looked fine" }) && !restackSendBack({ n: 1, at: T(1), verdict: "changes", notes: "fix the test" }));
  const p = plan([step("S2")]);
  const crew = { steps: { S2: loop("S2", { state: "in review", rounds: [{ n: 1, at: T(2), verdict: "changes" }, { n: 2, at: T(4), verdict: "approved", head: "h1" }, carried, back, { n: 5, at: T(8), verdict: "approved", head: "h3" }] }) },
    stacks: { S2: { base: "m", on: [], at: T(0), restacks: [{ at: T(6), from: "h1", to: "h2", why: "S1 merged", tag: "t1", same: true }, { at: T(7), from: "h2", to: "h3", why: "S1 re-approved", tag: "t2", same: false }] } } };
  const r = planScore(p, crew, [], () => null).rows[0];
  assert.equal(r.sentBack, 1, "only the Reviewer's own send-back");
  assert.deepEqual([r.restacks, r.carried], [2, 1]);
  assert.equal(r.hours.ready, 4, "ready is the Reviewer's first approval, not a carried one");
});

test("unknown is not zero: a step with no PR read has no CI, no lines, no merge time; one not started has nothing", () => {
  const p = plan([step("S1", 200), step("S2", undefined, "L")]);
  const crew = { steps: { S1: loop("S1", { state: "building" }) } };
  const s = planScore(p, crew, [], () => null);
  const [a, b] = s.rows;
  assert.deepEqual([a.ci, a.size, a.hours.merge, a.inLine, a.estimate.off], [null, null, null, null, null]);
  assert.deepEqual([n(a.ci), hrs(a.hours.merge)], ["–", "–"]);
  assert.equal(b.notStarted, true);
  assert.deepEqual([b.state, b.pr, b.estimate], ["queued", null, { est: "L", loc: null, off: null }]);
  assert.equal(s.overEstimate, null, "no step measured: not 0");
  assert.equal(planScoreLine(s), "1 of 2 steps started, 0 merged · 0 send-backs by the Reviewer · 0 restacks");
});

test("flags and the plan's line: over budget, rounds, the restacks that carried", () => {
  const p = plan([step("S1", 500), step("S2", 100)]);
  const rounds = (k: number) => Array.from({ length: k }, (_, j) => ({ n: j + 1, at: T(j + 1), verdict: "changes" as const }));
  const crew = {
    steps: { S1: loop("S1", { state: "pr-open", pr: { number: 81, url: "u81" }, rounds: [...rounds(3), { n: 4, at: T(5), verdict: "approved" as const, head: "h" }] }), S2: loop("S2", { state: "merged", pr: { number: 82, url: "u82", merged: T(9) } }) },
    stacks: { S2: { base: "m", on: [], at: T(0), restacks: [{ at: T(6), from: "a", to: "b", why: "S1 merged", tag: "t", same: true }] } },
  };
  const s = planScore(p, crew, [], (url) => (url === "u81" ? hist({ size: { add: 700, del: 0, files: 9, generated: 0, over: true }, merged: null }) : hist({ size: { add: 80, del: 5, files: 1, generated: 0, over: false } })));
  assert.deepEqual(s.rows[0].flags, ["rounds", "over"]);
  assert.deepEqual(s.flags, ["rounds", "over"]);
  assert.equal(s.overEstimate, 200, "S1 200 over its 500; S2 under its 100 adds nothing");
  assert.equal(planScoreLine(s), "2 of 2 steps started, 1 merged · 3 send-backs by the Reviewer · 1 restack, 0 carried the approval over · 200 lines over the Planner's estimates", "the restack record says same, but carried counts the rounds Mission Control wrote; S2 has none");
});
