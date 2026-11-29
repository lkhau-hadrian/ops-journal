// The checks he added, run (gh#193 193-6): on the step's approved head, holding back what waits on it
// until they pass; a fail goes back to the step's Builder; the same quiet and triage clock as a Builder;
// the plan's own cap.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { enqueue, newLoop, type Item, type Loop } from "../build-loop.ts";
import type { Check } from "../plan-agents.ts";
import { nextSteps, stepState, type Plan, type PlanStep } from "../plan.ts";
import type { Planned } from "../plan-cli.ts";
import { beatChecks, checkVerdict, dueChecks, startChecks, type CheckIo } from "../plan-check.ts";
import type { Evidence } from "../check-evidence.ts";
import { startSteps, type RunIo } from "../plan-run.ts";
import { planScore } from "../plan-score.ts";
import { checkWorktree } from "../loop-git.ts";

const T0 = "2026-11-29T17:00:00.000Z";
const later = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();
const step = (id: string, depends_on: string[] = []): PlanStep => ({ id, title: `Step ${id}`, subtask: `ENT-1${id.slice(1)}`, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], size: { est: "S", loc: 80 } });
const c1 = (o: Partial<Check> = {}): Check => ({ id: "C1", kind: "verify", after: "S3", brief: "Run the move on last week's uploads", criteria: ["Every non-NDA moved"], blocks: true, by: "lannon", ...o });
const STEPS = [step("S1"), step("S2", ["S1"]), step("S3", ["S1"]), step("S4", ["S3"])];
const plan = (checks: Check[] = [c1()], cap: 1 | 2 | 3 = 3, steps = STEPS): Plan => ({ key: "ENT-10", revision: 2, status: "approved", written: T0, summary: "", steps, design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: T0, revision: 2, words: "go" }, changes: [], agents: { runner: "steps", cap, checks } });
/** A step's loop with its one item, in `state`; approved at `head` when given. */
const loop = (id: string, state: Item["state"], head?: string): Loop => {
  const l = newLoop("ENT-10", { repo: "/r/app", worktree: `/r/app-ent-10-${id.toLowerCase()}`, base: "main0" }, id);
  const i = enqueue(l, `ENT-1${id.slice(1)}`, "plan", T0);
  i.state = state;
  if (head) i.rounds.push({ n: 1, at: T0, verdict: "approved", notes: "all criteria pass", head });
  return l;
};
/** Evidence for C1's one criterion (gh#290): a pass and a fail both carry it. */
const EV: Evidence[] = [{ criterion: 1, command: "node move.ts --dry", output: "moved 12, skipped 0" }];
const crew = (steps: Record<string, Loop> = {}): Planned => ({ key: "ENT-10", workers: [], log: [], plan: { since: T0, because: "go", steps } });
function checkIo() {
  const spawned: { brief: string; wt: string; seat: string }[] = [];
  const io: CheckIo = { worktree: (id, head) => `/r/app-ent-10-${id.toLowerCase()}@${head}`, spawn: (brief, wt, seat) => { spawned.push({ brief, wt, seat }); return `tmux:c${spawned.length}`; }, brief: (ch, head) => `brief for ${ch.id} on ${head}: ${ch.criteria.join("; ")}`, now: () => T0 };
  return { io, spawned };
}

test("193-6 AC: with C1 after S3 and blocking, S4 doesn't start until C1 passes on S3's approved head", () => {
  const c = crew({ S1: loop("S1", "merged"), S3: loop("S3", "in review", "h3") });
  c.plan.steps!.S1.items[0].pr = { number: 1, url: "u1", merged: T0 };
  const run = () => ({ steps: c.plan.steps!, checks: c.plan.checks });
  assert.ok(!nextSteps(plan(), run()).start.includes("S4"), "S3 approved, C1 not run: S4 waits");
  assert.equal(stepState(plan(), run()).S4.word, "waits on C1");
  c.plan.checks = { C1: { state: "passed", head: "h2", at: T0, seat: { id: "s", worktree: "w", surface: null, history: [] }, rounds: [] } };
  assert.ok(!nextSteps(plan(), run()).start.includes("S4"), "a pass on an older head doesn't hold for this one");
  c.plan.checks.C1.head = "h3";
  assert.ok(nextSteps(plan(), run()).start.includes("S4"), "passed on h3: S4 starts");
  // A check that doesn't block holds nothing back; a plan with no checks runs as before.
  delete c.plan.checks;
  assert.ok(nextSteps(plan([c1({ blocks: false })]), run()).start.includes("S4"));
  assert.ok(nextSteps(plan([]), run()).start.includes("S4"));
});

test("193-6 AC: at cap 1 never two steps building, the plan's own cap; at cap 2, two", () => {
  const steps = [step("S1"), step("S2"), step("S3")];
  const woken: string[] = [];
  const io: RunIo = { worktree: (id) => ({ repo: "/r/app", worktree: `/r/${id}`, base: "main0" }), wakeBuilder: (id) => woken.push(id), now: () => T0 };
  const c = crew();
  assert.deepEqual(startSteps(c, plan([], 1, steps), io).started, ["S1"]);
  assert.deepEqual(startSteps(c, plan([], 1, steps), io).started, [], "S1 is building: nothing else starts");
  c.plan.steps!.S1.items[0].state = "in review";
  assert.deepEqual(startSteps(c, plan([], 1, steps), io).started, [], "in review still holds the one Builder");
  c.plan.steps!.S1.items[0].rounds.push({ n: 1, at: T0, verdict: "approved", notes: "ok", head: "h1" });
  assert.deepEqual(startSteps(c, plan([], 1, steps), io).started, ["S2"], "approved frees it");
  assert.deepEqual(startSteps(crew(), plan([], 2, steps), io).started, ["S1", "S2"]);
});

test("a check is due once its step is approved, on a head it hasn't judged; it starts in its own window with its brief", () => {
  const c = crew({ S3: loop("S3", "in review") });
  assert.deepEqual(dueChecks(plan(), c.plan), [], "S3 not approved yet");
  c.plan.steps!.S3.items[0].rounds.push({ n: 1, at: T0, verdict: "approved", notes: "ok", head: "h3" });
  assert.deepEqual(dueChecks(plan(), c.plan).map((x) => [x.check.id, x.head]), [["C1", "h3"]]);
  const { io, spawned } = checkIo();
  assert.deepEqual(startChecks(c, plan(), io), ["C1"]);
  assert.deepEqual(spawned, [{ brief: "brief for C1 on h3: Every non-NDA moved", wt: "/r/app-ent-10-c1@h3", seat: "seat:ENT-10:C1:check" }]);
  assert.deepEqual([c.plan.checks!.C1.state, c.plan.checks!.C1.head, c.plan.checks!.C1.seat.surface], ["running", "h3", "tmux:c1"]);
  assert.deepEqual(dueChecks(plan(), c.plan), [], "running: not started twice");
  assert.match(c.log.at(-1)!.text, /^C1 \(the verifier after S3\) started on S3's approved h3: what waits on S3 waits for it to pass\.$/);
});

test("a fail sends the step back to its Builder (a changes round, or a sent-back fact once its PR is open); it runs again on the next approved head", () => {
  const c = crew({ S3: loop("S3", "in review", "h3") });
  startChecks(c, plan(), checkIo().io);
  const closed: (string | null)[] = [];
  assert.throws(() => checkVerdict(c, plan(), "C1", "fail", " ", { close: (s) => closed.push(s) }), /say what you checked/);
  checkVerdict(c, plan(), "C1", "fail", "two NDAs moved", { now: () => later(20), close: (s) => closed.push(s) }, EV);
  const i = c.plan.steps!.S3.items[0];
  assert.equal(i.state, "changes");
  assert.equal(i.rounds.at(-1)!.notes, "Check C1 (the verifier after S3): two NDAs moved\nIts evidence:\ncriterion 1: $ node move.ts --dry: moved 12, skipped 0");
  assert.deepEqual(closed, ["tmux:c1"]);
  assert.deepEqual(dueChecks(plan(), c.plan), [], "failed on h3: not again until a new head");
  assert.throws(() => checkVerdict(c, plan(), "C1", "pass", "ok", {}), /C1 already said fail on h3/);
  i.state = "in review"; i.rounds.push({ n: 3, at: later(40), verdict: "approved", notes: "fixed", head: "h4" });
  assert.deepEqual(dueChecks(plan(), c.plan).map((x) => x.head), ["h4"]);
  // Once its PR is open, a fail goes back the way GitHub sends a PR back.
  const d = crew({ S3: loop("S3", "pr-open", "h5") });
  d.plan.steps!.S3.items[0].pr = { number: 12, url: "u12" };
  startChecks(d, plan(), checkIo().io);
  checkVerdict(d, plan(), "C1", "fail", "scope too wide", {}, EV);
  assert.equal(d.plan.steps!.S3.items[0].state, "changes");
  assert.equal(d.plan.steps!.S3.items[0].github!.at(-1)!.kind, "review");
});

test("a stuck check: nudged at 90 minutes, to the task lead at 30 more, to Lannon if nobody triaged in 30; rerun and false-alarm", () => {
  const c = crew({ S3: loop("S3", "in review", "h3") });
  startChecks(c, plan(), checkIo().io);
  const told: string[] = [], lead: string[] = [], pings: string[] = [];
  const io = (at: string) => ({ alive: () => true, tell: (_s: string, t: string) => { told.push(t); return true; }, lead: (t: string) => lead.push(t), ping: (p: { title: string }) => pings.push(p.title), at });
  beatChecks(c, io(later(91)));
  assert.match(told.at(-1)!, /Nothing from C1 on ENT-10 for 90 minutes/);
  beatChecks(c, io(later(122)));
  assert.match(lead.at(-1)!, /C1 on ENT-10 is stuck: .* Triage it: ops agent check ENT-10 C1 rerun/);
  assert.deepEqual(pings, []);
  beatChecks(c, io(later(153)));
  assert.deepEqual(pings, ["C1 on ENT-10 is stuck: the task lead didn't triage it"]);
  beatChecks(c, io(later(200)));
  assert.equal(pings.length, 1, "Lannon hears once");
  checkVerdict(c, plan(), "C1", "rerun", "its window hung", {});
  assert.deepEqual(dueChecks(plan(), c.plan).map((x) => x.head), ["h3"], "a rerun starts it again on the same head");
});

test("a pass is recorded with its head; the scoreboard counts a check's fails apart from the Reviewer's send-backs", () => {
  const c = crew({ S3: loop("S3", "in review", "h3") });
  startChecks(c, plan(), checkIo().io);
  checkVerdict(c, plan(), "C1", "fail", "two NDAs moved", {}, EV);
  const i = c.plan.steps!.S3.items[0];
  i.state = "in review"; i.rounds.push({ n: 3, at: later(40), verdict: "approved", notes: "fixed", head: "h4" });
  startChecks(c, plan(), checkIo().io);
  checkVerdict(c, plan(), "C1", "pass", "all moved", {}, EV);
  assert.deepEqual(c.plan.checks!.C1.rounds.map((r) => [r.verdict, r.head]), [["fail", "h3"], ["pass", "h4"]]);
  const s = planScore(plan(), c.plan, [], () => null);
  const row = s.rows.find((r) => r.step === "S3")!;
  assert.deepEqual([row.sentBack, row.checkRounds, s.checkRounds], [0, 1, 1]);
});

test("a check's worktree on a temp repo: detached at the step's approved head, moved to the next one", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mc-check-")), was = process.env.HOME;
  const top = path.join(home, "app"), g = (...a: string[]) => execFileSync("git", ["-C", top, ...a], { encoding: "utf8" }).trim();
  fs.mkdirSync(top);
  execFileSync("git", ["init", "-q", "-b", "main", top]);
  g("config", "user.email", "t@t"); g("config", "user.name", "t");
  fs.writeFileSync(path.join(top, "a.txt"), "1"); g("add", "."); g("commit", "-qm", "one");
  const h1 = g("rev-parse", "HEAD");
  fs.writeFileSync(path.join(top, "a.txt"), "2"); g("commit", "-qam", "two");
  const h2 = g("rev-parse", "HEAD");
  try {
    process.env.HOME = home;
    const wt = checkWorktree(top, "ENT-10", "C1", h1);
    assert.equal(wt, path.join(home, "repos", "app-ent-10-c1"));
    assert.equal(execFileSync("git", ["-C", wt, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), h1);
    assert.equal(fs.readFileSync(path.join(wt, "a.txt"), "utf8"), "1");
    checkWorktree(top, "ENT-10", "C1", h2);
    assert.equal(fs.readFileSync(path.join(wt, "a.txt"), "utf8"), "2");
    assert.equal(execFileSync("git", ["-C", wt, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim(), "HEAD", "detached: on no branch");
  } finally { process.env.HOME = was; fs.rmSync(home, { recursive: true, force: true }); }
});

test("a check before a step or at the end isn't run here yet (gh#289): only checks after a step start, on its approved head", () => {
  const p = plan([c1(), c1({ id: "C2", kind: "tests", after: undefined, before: "S3" }), c1({ id: "C3", kind: "integrate", after: "end" })]);
  const c = crew({ S3: loop("S3", "in review") });
  c.plan.steps!.S3.items[0].rounds.push({ n: 1, at: T0, verdict: "approved", notes: "ok", head: "h3" });
  assert.deepEqual(dueChecks(p, c.plan).map((x) => x.check.id), ["C1"]);
});
