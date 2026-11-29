// An issue's plan, run (gh#221): approve starts only the first step's Builder, on its own branch
// from origin/main; the next starts only once the one before has merged, one at a time.
import assert from "node:assert/strict";
import test from "node:test";
import type { Crew } from "../crew.ts";
import { planLine, type Plan, type PlanStep } from "../plan.ts";
import { approve, propose, start, type Planned, type PlanIo } from "../plan-cli.ts";
import { issueBoxes, issueNext, issueStepBranch, issueSummary, noteMerges, Refused, startStep, stepBrief, stepDone, type BranchPr, type IssueIo } from "../plan-issue.ts";

const T0 = "2026-11-29T17:00:00.000Z";
const step = (id: string, depends_on: string[], o: Partial<PlanStep> = {}) => ({ id, title: `Step ${id}`, subtask: null, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id} passes`], size: { est: "S", loc: 80 }, ...o });
const DRAFT = { summary: "Three steps.", steps: [step("S1", [], { do_not_touch: ["plan-run.ts"] }), step("S2", ["S1"]), step("S3", ["S1"])], design: { parts: [], links: [] } };

/** The plan file in memory, and every window the plan opens: none of them a Builder's until approve. */
function world() {
  let file: Plan | null = null;
  const io: PlanIo = {
    read: () => (file ? JSON.parse(JSON.stringify(file)) : null), save: (p) => { file = JSON.parse(JSON.stringify(p)); },
    subtasks: () => null, worktree: () => "/repos/app-191-plan", spawn: () => "tmux:planner", brief: () => "brief",
    tell: () => true, alive: () => false, close: () => {}, ping: () => {}, lead: () => {}, now: () => T0,
  };
  return { io, file: () => file! };
}
/** The issue's worktree and the Builders' windows, every call kept. */
function builders() {
  const branched: string[] = [], woke: string[] = [], closed: string[] = [];
  const io: IssueIo = {
    branch: (_s, b) => { branched.push(b); return { worktree: "/repos/app-191", base: `base-${branched.length}` }; },
    wake: (s) => { woke.push(s.id); return `tmux:builder-${s.id}`; },
    close: (x) => { if (x) closed.push(x); },
    now: () => T0,
  };
  return { io, branched, woke, closed };
}
const Lannon = { lead: false, because: "Lannon pressed Approve" };
function proposed() {
  const w = world(), c: Crew = { key: "gh#191", workers: [], log: [] };
  start(c, { lead: false, because: "Plan first" }, w.io);
  propose(c as Planned, DRAFT, w.io);
  return { w, c: c as Planned };
}
const words = (b: ReturnType<typeof issueBoxes>) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.word]));

test("AC: before approve, no step has a branch, a Builder or a window", () => {
  const { w, c } = proposed(), b = builders();
  assert.equal(startStep(c, w.file(), b.io), null);
  assert.deepEqual([b.branched, b.woke, c.plan.issue], [[], [], undefined]);
  assert.match(planLine({ ...issueSummary(w.file(), c.plan, false), key: c.key }), /^plan r1 · 3 steps, one at a time · waits on you$/);
});

test("AC: approving a 3-step plan wakes only S1's Builder, on its own branch from origin/main, with S1's criteria; S2 waits on S1", () => {
  const { w, c } = proposed(), b = builders();
  const p = approve(c, 1, Lannon, w.io);
  assert.equal(startStep(c, p, b.io), "S1");
  assert.deepEqual([b.branched, b.woke], [["issue/191-s1-step-s1"], ["S1"]]);
  assert.equal(c.plan.issue!.S1.surface, "tmux:builder-S1");
  assert.ok(c.plan.started?.S1, "started: a Change can't rewrite it");
  assert.equal(startStep(c, p, b.io), null, "one at a time: nothing else starts while S1 is unmerged");
  assert.deepEqual(words(issueBoxes(p, c.plan)), { S1: "building", S2: "waits on S1", S3: "waits on S1" });
  const brief = stepBrief({ n: 191, title: "Plan first", url: "https://github.com/x/y/issues/191", p, s: p.steps[0], r: c.plan.issue!.S1, ops: "ops", context: [] });
  assert.match(brief, /^You're the Builder for step S1 of Mission Control's GitHub issue #191/);
  assert.match(brief, /- AC-1: npm test: S1 passes\n- DNT-1: plan-run\.ts/);
  assert.match(brief, /on branch issue\/191-s1-step-s1, made from origin\/main/);
  assert.match(brief, /S2 \("Step S2"\), S3 \("Step S3"\) wait on it/);
  assert.match(brief, /ops plan step gh#191 S1 done --summary/);
});

test("S1 done is ready for your review; its PR merges, the next beat starts S2 from origin/main, a second beat starts nothing", () => {
  const { w, c } = proposed(), b = builders();
  const p = approve(c, 1, Lannon, w.io);
  startStep(c, p, b.io);
  assert.throws(() => stepDone(c, "S2", "x"), (e: Error) => e instanceof Refused && /S2 hasn't started/.test(e.message));
  stepDone(c, "S1", "the key rules.", T0);
  assert.equal(issueBoxes(p, c.plan).S1.word, "ready for your review");
  assert.equal(issueBoxes(p, c.plan).S2.word, "waits for S1 to merge");
  // Its PR opens: still not merged, nothing starts.
  let pr: BranchPr | null = { number: 300, url: "u/300", state: "open", merged: null };
  const prOf = (branch: string) => (branch === "issue/191-s1-step-s1" ? pr : null);
  assert.equal(noteMerges(c, prOf), true);
  assert.equal(issueBoxes(p, c.plan).S1.word, "ready for your review · PR #300");
  assert.equal(startStep(c, p, b.io), null);
  // Lannon merges it.
  pr = { number: 300, url: "u/300", state: "merged", merged: "2026-11-29T18:00:00Z" };
  noteMerges(c, prOf);
  assert.match(c.log.at(-1)!.text, /S1's PR #300 merged: the next step of gh#191's plan can start/);
  assert.equal(issueNext(p, c), "S2");
  assert.equal(startStep(c, p, b.io), "S2");
  assert.deepEqual([b.branched, b.woke, b.closed], [["issue/191-s1-step-s1", "issue/191-s2-step-s2"], ["S1", "S2"], ["tmux:builder-S1"]]);
  assert.equal(noteMerges(c, prOf), false, "nothing new from GitHub");
  assert.equal(startStep(c, p, b.io), null, "the second beat starts nothing: S2 hasn't merged");
  assert.deepEqual(words(issueBoxes(p, c.plan)), { S1: "merged #300", S2: "building", S3: "next, once S2 merges" });
  assert.equal(planLine({ ...issueSummary(p, c.plan, false), key: c.key }), "plan r1 approved · S2 building · 1 of 3 merged");
});

test("a branch that can't be made leaves the step stuck with the reason, and nothing else starts", () => {
  const { w, c } = proposed();
  const p = approve(c, 1, Lannon, w.io);
  const io: IssueIo = { branch: () => { throw new Error("the issue's worktree has uncommitted changes"); }, wake: () => assert.fail("no Builder without a branch") };
  assert.equal(startStep(c, p, io), null);
  assert.match(c.plan.stuck!.S1, /uncommitted changes/);
  assert.equal(issueBoxes(p, c.plan).S1.state, "stuck");
});

test("a PR closed without merging is stuck: nothing after it starts", () => {
  const { w, c } = proposed(), b = builders();
  const p = approve(c, 1, Lannon, w.io);
  startStep(c, p, b.io);
  noteMerges(c, () => ({ number: 301, url: "u/301", state: "closed", merged: null }));
  assert.equal(issueBoxes(p, c.plan).S1.state, "stuck");
  assert.equal(startStep(c, p, b.io), null);
});

test("a step's branch names the issue, so its PR is tied to it", () => {
  assert.equal(issueStepBranch(191, { id: "S2", title: "Plan first: ops launch gh#N --plan" }), "issue/191-s2-plan-first-ops-launch-gh-n-plan");
});
