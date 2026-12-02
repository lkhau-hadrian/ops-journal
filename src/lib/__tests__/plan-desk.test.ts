// The Reviewer desk (gh#174 piece 5) and one step at a time (1 Dec): one Reviewer window for every
// step, the rest in line (a crew started several before 1 Dec); each step's review its own
// conversation; the line moves on a verdict. Windows stood in for; loop-cli's done, review and wake unchanged.
import assert from "node:assert/strict";
import test from "node:test";
import { done, review, wake, type Io } from "../loop-cli.ts";
import { stepState, type Plan, type PlanStep } from "../plan.ts";
import type { Planned } from "../plan-cli.ts";
import { builderIdle, deskBeat, deskIo, deskOf, deskPlace, drain, inLine, releaseDesk } from "../plan-desk.ts";
import { CAP, dueSteps, startSteps, STARTS_ON, stepView, type RunIo } from "../plan-run.ts";

const T0 = "2026-11-25T17:00:00.000Z";
const step = (id: string, depends_on: string[] = []): PlanStep => ({ id, title: `Step ${id}`, subtask: `ENT-${10 + Number(id.slice(1))}`, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], do_not_touch: [], size: { est: "S", loc: 80 } });
const plan = (steps: PlanStep[]): Plan => ({ key: "ENT-10", revision: 1, status: "approved", written: T0, summary: "", steps, design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: T0, revision: 1, words: "go" }, changes: [] });
const crew = (): Planned => ({ key: "ENT-10", workers: [], log: [], plan: { since: T0, because: "go" } });
const runIo = (): RunIo => ({ worktree: (id) => ({ repo: "/r", worktree: `/r/app-ent-10-${id.toLowerCase()}`, base: "m0" }), wakeBuilder: () => {}, now: () => T0 });
const W = [step("S1"), step("S2"), step("S3"), step("S4"), step("S5", ["S1"])];
/** Three steps at work, as a crew started before 1 Dec still has: the desk serves them in line. */
const three = (c: Planned) => startSteps(c, plan(W), runIo(), 3);

/** One world of windows for every step: spawns, resumes and what was typed, by step and role. */
function windows() {
  const open = new Set<string>(); let n = 0;
  const log: string[] = [];
  const base: Io = {
    spawn: (role, _b, title) => { const s = `tmux:${++n}`; open.add(s); log.push(`spawn ${role} ${title}`); return s; },
    resume: (role, session, title) => { const s = `tmux:${++n}`; open.add(s); log.push(`resume ${role} ${session} ${title}`); return s; },
    tell: (s, text) => { if (!open.has(s)) return false; log.push(`tell ${s}: ${text.slice(0, 40)}`); return true; },
    alive: (s) => !!s && open.has(s), close: (s) => { if (s) { open.delete(s); log.push(`close ${s}`); } },
    brief: (role, item, note) => `${role} brief for ${item.key}${note ? " + note" : ""}`, openPr: () => ({ number: 1, url: "u" }), baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: () => {}, nudge: () => {}, now: () => T0,
  };
  return { base, open, log };
}
const report = { summary: "built it", tests: "npm test: ok", report: "/rep", outcome: "shipped" as const };
/** The step's Builder says done through the desk, as ops does: done, then the held wake is put back. */
function finish(c: Planned, id: string, w: ReturnType<typeof windows>) {
  const d = deskIo(c, id, w.base);
  done(stepView(c, id), c.plan.steps![id].items[0].key, report, d.io);
  return d.queued();
}
/** The desk's step gets its verdict, as ops does: review, then the desk lets go and the next in line is woken. */
function verdict(c: Planned, id: string, v: "approve" | "changes", w: ReturnType<typeof windows>) {
  const d = deskIo(c, id, w.base);
  review(stepView(c, id), c.plan.steps![id].items[0].key, v, "checked", d.io, [{ id: "AC-1", verdict: v === "approve" ? "pass" : "fail", note: "npm test" }]);
  return releaseDesk(c, id, w.base, (next, note) => { const nd = deskIo(c, next, w.base); wake(stepView(c, next), "reviewer", c.plan.steps![next].items[0], nd.io, note ?? "your turn"); });
}

test("AC-3 (1 Dec): one step at a time by default; the next starts only once it has merged, not on its approval", () => {
  assert.equal(CAP, 1);
  const c = crew();
  assert.deepEqual(startSteps(c, plan(W), runIo()), { started: ["S1"], ready: ["S2", "S3", "S4"] }, "S1 first: S5 waits behind it");
  assert.deepEqual(dueSteps(c, plan(W)), []);
  assert.equal(stepState(plan(W), { steps: c.plan.steps! }, CAP, STARTS_ON).S2.word, "ready · waits for a free Builder");
  Object.assign(c.plan.steps!.S1.items[0], { state: "pr-open", pr: { number: 1, url: "u" }, rounds: [{ n: 1, at: T0, verdict: "approved" }] });
  assert.deepEqual([dueSteps(c, plan(W)), startSteps(c, plan(W), runIo()).started], [[], []], "approved, its PR open: the next still waits");
  Object.assign(c.plan.steps!.S1.items[0], { state: "merged", pr: { number: 1, url: "u", merged: T0 } });
  assert.deepEqual(dueSteps(c, plan(W)), ["S2"]);
  assert.deepEqual(startSteps(c, plan(W), runIo()).started, ["S2"], "S1 merged: S2 starts, alone");
  assert.deepEqual(startSteps(c, plan(W), runIo()).started, [], "S2 at work: nothing more");
});

test("one Reviewer window: the first step done gets it, the next wait in line in order, no second window opens", () => {
  const c = crew(), w = windows();
  three(c);
  assert.equal(finish(c, "S2", w), false, "the desk was free: S2 has it");
  assert.equal(deskOf(c).on, "S2");
  assert.equal(finish(c, "S1", w), true, "S1 waits");
  assert.equal(finish(c, "S3", w), true, "S3 waits behind S1");
  assert.deepEqual(deskOf(c).line.map((x) => x.step), ["S1", "S3"]);
  assert.equal(w.log.filter((l) => /^(spawn|resume) reviewer/.test(l)).length, 1, "one Reviewer window");
  assert.equal(c.plan.steps!.S1.seats.reviewer.surface, null, "S1's reviewer seat has no window yet");
  assert.match(c.plan.steps!.S1.seats.reviewer.history.at(-1)!.what, /^waits in line for the Reviewer \(it's on S2\): 1 of 1$/, "its place when it joined");
  assert.match(c.plan.steps!.S3.seats.reviewer.history.at(-1)!.what, /^waits in line for the Reviewer \(it's on S2\): 2 of 2$/);
  assert.deepEqual([deskPlace(c, "S2"), deskPlace(c, "S1"), deskPlace(c, "S3")], [{ on: true, line: null }, { on: false, line: 1 }, { on: false, line: 2 }]);
  const run = { steps: c.plan.steps!, desk: { on: deskOf(c).on, line: deskOf(c).line } };
  const boxes = stepState(plan(W), run, CAP, STARTS_ON);
  assert.deepEqual([boxes.S2.word, boxes.S1.word, boxes.S3.word], ["reviewing", "in review · 1st in line", "in review · 2nd in line"]);
  assert.ok(inLine(c, "S1") && !inLine(c, "S2"));
});

test("a verdict moves the desk on: its window closes, the next in line is woken with its own note", () => {
  const c = crew(), w = windows();
  three(c);
  finish(c, "S2", w); finish(c, "S1", w); finish(c, "S3", w);
  const s2win = c.plan.steps!.S2.seats.reviewer.surface!;
  assert.equal(verdict(c, "S2", "approve", w), "S1");
  assert.ok(!w.open.has(s2win), "S2's Reviewer window closed");
  assert.equal(deskOf(c).on, "S1");
  assert.ok(c.plan.steps!.S1.seats.reviewer.surface, "S1's Reviewer window opened");
  assert.deepEqual(deskOf(c).line.map((x) => x.step), ["S3"]);
  assert.match(c.log.at(-1)!.text, /^The Reviewer moves to S1, next in line; S3 still waits\.$/);
  assert.ok(builderIdle(c.plan.steps!.S2), "S2 approved: its Builder slot is free");
  assert.equal(w.log.filter((l) => /^(spawn|resume) reviewer/.test(l)).length, 2, "still one at a time");
});

test("each step's review is its own conversation: a send-back's next round resumes that step's Reviewer, never another's", () => {
  const c = crew(), w = windows();
  three(c);
  finish(c, "S1", w); finish(c, "S2", w);
  c.plan.steps!.S1.seats.reviewer.session = "rev-S1";
  verdict(c, "S1", "changes", w); // S1 back to its Builder; the desk goes to S2
  assert.equal(deskOf(c).on, "S2");
  assert.equal(c.plan.steps!.S1.seats.reviewer.session, "rev-S1", "S1's review conversation kept on its seat");
  finish(c, "S1", w); // round 2 waits behind S2
  assert.deepEqual(deskOf(c).line.map((x) => x.step), ["S1"]);
  verdict(c, "S2", "approve", w);
  assert.ok(w.log.some((l) => l.startsWith("resume reviewer rev-S1")), "S1's own Reviewer conversation resumed for round 2");
  assert.equal(c.plan.steps!.S2.seats.reviewer.session, undefined, "S2 never had S1's");
});

test("the line skips a step that no longer waits on the Reviewer; the beat frees a desk whose step left review", () => {
  const c = crew(), w = windows();
  three(c);
  finish(c, "S1", w); finish(c, "S2", w); finish(c, "S3", w);
  Object.assign(c.plan.steps!.S2.items[0], { state: "closed" }); // closed meanwhile (already done)
  assert.equal(verdict(c, "S1", "approve", w), "S3", "S2 left the line");
  Object.assign(c.plan.steps!.S3.items[0], { state: "pr-open", pr: { number: 3, url: "u" }, rounds: [{ n: 1, at: T0, verdict: "approved" }] }); // approved from elsewhere
  assert.equal(deskBeat(c, w.base, () => assert.fail("nothing left in line")), null);
  assert.equal(deskOf(c).on, null, "freed");
  assert.equal(drain(c, () => assert.fail("empty")), null);
});

test("a step in line isn't quiet: the desk is its wait, not its Reviewer's silence", () => {
  const c = crew(), w = windows();
  three(c);
  finish(c, "S1", w); finish(c, "S2", w);
  assert.ok(inLine(c, "S2"));
  assert.equal(c.plan.steps!.S2.items[0].state, "in review", "its item is in review, waiting");
});

test("the beat frees a desk whose step left review without waking anyone: the line stays for ops plan next", () => {
  const c = crew(), w = windows();
  three(c);
  finish(c, "S1", w); finish(c, "S2", w);
  const win = c.plan.steps!.S1.seats.reviewer.surface!;
  Object.assign(c.plan.steps!.S1.items[0], { state: "closed" });
  assert.equal(deskBeat(c, w.base), null);
  assert.deepEqual([deskOf(c).on, deskOf(c).line.map((x) => x.step)], [null, ["S2"]], "free, S2 still first in line");
  assert.ok(!w.open.has(win), "S1's Reviewer window closed");
  assert.equal(deskBeat(c, w.base), null, "nothing to do again");
});

test("drain hands the desk to the next step before its wake, so the wake opens its window", () => {
  const c = crew(), w = windows();
  three(c);
  finish(c, "S1", w); finish(c, "S2", w);
  const r = verdict(c, "S1", "approve", w);
  assert.equal(r, "S2");
  assert.equal(deskOf(c).on, "S2");
  assert.ok(c.plan.steps!.S2.seats.reviewer.surface && w.open.has(c.plan.steps!.S2.seats.reviewer.surface), "S2's Reviewer window is open");
});

test("the time a step waits in line is kept for the scoreboard when the Reviewer reaches it", () => {
  const c = crew(), w = windows();
  three(c);
  finish(c, "S1", w); finish(c, "S2", w);
  deskOf(c).line[0].at = new Date(Date.now() - 90 * 60_000).toISOString(); // S2 joined the line 90 minutes ago
  verdict(c, "S1", "approve", w);
  const ms = c.plan.deskWaits!.S2;
  assert.ok(ms >= 89 * 60_000 && ms <= 91 * 60_000, `about 90 minutes: ${ms}`);
  assert.equal(c.plan.deskWaits!.S1, undefined, "S1 never waited");
});
