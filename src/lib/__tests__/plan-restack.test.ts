// Stacking end to end on real throwaway repos (gh#174 piece 6): a step starts on its dependency's
// approved head, is moved onto main when that squash-merges, and its approval carries over when the
// patches are the same; a re-approved dependency moves it; a conflict or new patches send it back; a
// Builder's uncommitted work is never moved. Every git move real: a bare origin, linked worktrees.
// Since 1 Dec a step starts only once the one before has merged, from main; the stacking tests stay, skipped.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { approved, staleReview } from "../build-loop.ts";
import { ensureWorktree } from "../loop-git.ts";
import { stepState, type Plan, type PlanStep } from "../plan.ts";
import type { Planned } from "../plan-cli.ts";
import { originMain, restack, stackBase } from "../plan-git.ts";
import { restackPlan, type RestackGit } from "../plan-restack.ts";
import { startSteps, STARTS_ON, type RunIo } from "../plan-run.ts";
import { prHold } from "../plan-stack.ts";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "plan-restack-"));
const T0 = "2026-11-25T17:00:00.000Z";
let n = 0;
const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (dir: string, file: string, text: string, msg = `edit ${file}`) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); sh(dir, "add", "-A"); sh(dir, "commit", "-q", "-m", msg); return sh(dir, "rev-parse", "HEAD"); };
const step = (id: string, depends_on: string[] = []): PlanStep => ({ id, title: `Step ${id}`, subtask: `ENT-${10 + Number(id.slice(1))}`, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], do_not_touch: [], size: { est: "S", loc: 80 } });
const plan = (steps: PlanStep[]): Plan => ({ key: "ENT-10", revision: 1, status: "approved", written: T0, summary: "", steps, design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: T0, revision: 1, words: "go" }, changes: [] });

/** A world: origin, a main checkout (the step worktrees hang off it, as ~/repos/<repo>-<key>-s<n> do), and the plan's git. */
function world() {
  const dir = path.join(ROOT, `w${++n}`);
  fs.mkdirSync(dir);
  const origin = path.join(dir, "origin.git"), top = path.join(dir, "app");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, top], { stdio: "ignore" });
  sh(top, "checkout", "-q", "-b", "main");
  commit(top, "README.md", "the app\n", "start");
  commit(top, "src/shared.ts", "export const a = 1;\n", "shared");
  sh(top, "push", "-q", "-u", "origin", "main");
  const home = process.env.HOME;
  process.env.HOME = dir; // loopWorktree puts step worktrees under $HOME/repos
  fs.mkdirSync(path.join(dir, "repos"), { recursive: true });
  const runIo: RunIo = {
    worktree: (id, from) => { const w = ensureWorktree(top, "ENT-10", id, from); return { repo: top, worktree: w.worktree, base: w.base }; },
    stackBase: (on) => stackBase(top, on),
    wakeBuilder: () => {}, now: () => T0,
  };
  const git: RestackGit = {
    main: () => originMain(top),
    base: (on) => stackBase(top, on),
    move: (l, id, oldBase, newBase) => restack(l.worktree, l.branch, "ENT-10", id, oldBase, newBase),
  };
  /** GitHub's squash merge of a step's branch into main. */
  const squash = (branch: string, wt: string) => {
    sh(wt, "push", "-q", "-f", "origin", branch);
    sh(top, "fetch", "-q", "origin"); sh(top, "checkout", "-q", "main"); sh(top, "reset", "-q", "--hard", "origin/main");
    sh(top, "merge", "-q", "--squash", `origin/${branch}`); sh(top, "commit", "-q", "-m", `squash ${branch}`); sh(top, "push", "-q", "origin", "main");
    return sh(top, "rev-parse", "HEAD");
  };
  return { dir, top, runIo, git, squash, done: () => { process.env.HOME = home; } };
}
const crew = (): Planned => ({ key: "ENT-10", workers: [], log: [], plan: { since: T0, because: "go" } });
/** The Builder commits on its step and the Reviewer approves it at that head, as done and review would. */
function build(c: Planned, id: string, file: string, text: string) {
  const l = c.plan.steps![id], i = l.items[0];
  const head = commit(l.worktree, file, text, `${id}: ${file}`);
  Object.assign(i, { state: "in review", updated: T0 });
  i.rounds.push({ n: i.rounds.length + 1, at: T0, verdict: "approved", head, criteria: [{ id: "AC-1", verdict: "pass", note: "npm test" }] });
  return head;
}

test("AC-3 (1 Dec): a step waits while what it's on is approved, and starts from main once that squash-merges, stacked on nothing", () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    assert.deepEqual(startSteps(c, p, w.runIo).started, ["S1"], "S2 waits on S1");
    build(c, "S1", "src/s1.ts", "s1\n");
    assert.deepEqual(startSteps(c, p, w.runIo).started, [], "S1 approved, not merged: S2 still waits");
    const m = w.squash(c.plan.steps!.S1.branch, c.plan.steps!.S1.worktree);
    Object.assign(c.plan.steps!.S1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: T0 } });
    assert.deepEqual(startSteps(c, p, w.runIo).started, ["S2"], "S1 merged: S2 starts");
    const s2 = c.plan.steps!.S2;
    assert.equal(sh(s2.worktree, "rev-parse", "HEAD"), m, "on main, with S1's squash in it");
    assert.equal(s2.base, m);
    assert.equal(c.plan.stacks?.S2, undefined, "nothing stacked");
    assert.ok(fs.existsSync(path.join(s2.worktree, "src/s1.ts")), "S1's work is under it, from main");
    assert.match(c.log.at(-1)!.text, /from main \(S1 on main\)\.$/);
    assert.equal(prHold(p.steps[1], c.plan.steps!), null, "its PR can open");
    assert.deepEqual(restackPlan(c, p, w.git), [], "nothing to restack");
  } finally { w.done(); }
});

test("two approved dependencies: the step starts on both merged into one commit; ones that conflict leave it stuck, with why", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2"), step("S3", ["S1", "S2"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    const a1 = build(c, "S1", "src/s1.ts", "s1\n"), a2 = build(c, "S2", "src/s2.ts", "s2\n");
    assert.deepEqual(startSteps(c, p, w.runIo).started, ["S3"]);
    const s3 = c.plan.steps!.S3;
    assert.deepEqual(sh(s3.worktree, "rev-list", "--parents", "-n", "1", "HEAD").split(" ").slice(1), [a1, a2], "a merge of both approved heads");
    assert.ok(fs.existsSync(path.join(s3.worktree, "src/s1.ts")) && fs.existsSync(path.join(s3.worktree, "src/s2.ts")));
    // The same, but the two approved heads both change shared.ts: S3 can't start.
    const w2 = world();
    try {
      const c2 = crew();
      startSteps(c2, p, w2.runIo);
      build(c2, "S1", "src/shared.ts", "export const a = 10;\n"); build(c2, "S2", "src/shared.ts", "export const a = 20;\n");
      assert.deepEqual(startSteps(c2, p, w2.runIo).started, []);
      assert.match(c2.plan.stuck!.S3, /^S1 and S2 don't merge cleanly \(src\/shared\.ts\), so S3 has nothing whole to build on/);
      assert.equal(stepState(p, { steps: c2.plan.steps!, stuck: c2.plan.stuck }, 3, STARTS_ON).S3.state, "stuck");
    } finally { w2.done(); }
  } finally { w.done(); }
});

test("the base squash-merges: the approved step is moved onto main, only its own commits, and its approval carries over at the new head", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    build(c, "S1", "src/s1.ts", "s1\n");
    startSteps(c, p, w.runIo);
    const s2 = c.plan.steps!.S2;
    const b2 = build(c, "S2", "src/s2.ts", "s2\n");
    // S1's PR merges: squashed into main; its loop says merged.
    const m = w.squash(c.plan.steps!.S1.branch, c.plan.steps!.S1.worktree);
    Object.assign(c.plan.steps!.S1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: T0 } });
    const r = restackPlan(c, p, w.git);
    assert.deepEqual(r.map((x) => [x.step, x.did]), [["S2", "carried"]]);
    const i = s2.items[0], now = sh(s2.worktree, "rev-parse", "HEAD");
    assert.notEqual(now, b2);
    assert.deepEqual(sh(s2.worktree, "log", "--format=%s", `${m}..HEAD`).split("\n"), ["S2: src/s2.ts"], "only S2's commit on main");
    assert.ok(approved(i), "still approved");
    assert.equal(i.rounds.at(-1)!.head, now, "on the new head");
    assert.match(i.rounds.at(-1)!.notes!, /^Restacked by Mission Control after S1 merged \(#81\): the same patches on the new base/);
    assert.equal(staleReview(i, now), false, "the approval holds for the head the branch is at");
    assert.deepEqual([s2.base, c.plan.stacks!.S2.on], [m, []], "now on main, nothing under it");
    assert.equal(prHold(p.steps[1], c.plan.steps!), null, "its PR can open");
    const tag = c.plan.stacks!.S2.restacks!.at(-1)!.tag;
    assert.equal(sh(s2.worktree, "rev-parse", tag), b2, "its old head is kept");
    assert.deepEqual(restackPlan(c, p, w.git), [], "nothing left to do");
  } finally { w.done(); }
});

test("a Builder mid-edit is never moved: its uncommitted and untracked work stay as they were, and it's left for its done", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    build(c, "S1", "src/s1.ts", "s1\n");
    startSteps(c, p, w.runIo);
    const s2 = c.plan.steps!.S2;
    commit(s2.worktree, "src/s2.ts", "s2 started\n");
    const was = sh(s2.worktree, "rev-parse", "HEAD");
    fs.writeFileSync(path.join(s2.worktree, "src/s2.ts"), "s2, an edit not saved to git yet\n");
    fs.writeFileSync(path.join(s2.worktree, "src/scratch.ts"), "a new file\n");
    w.squash(c.plan.steps!.S1.branch, c.plan.steps!.S1.worktree);
    Object.assign(c.plan.steps!.S1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: T0 } });
    const r = restackPlan(c, p, w.git);
    assert.equal(r[0].did, "waits");
    assert.match(r[0].why, /has uncommitted work \(2 files\): it's never moved under a Builder's hands; it's restacked when the Builder next says done/);
    assert.equal(sh(s2.worktree, "rev-parse", "HEAD"), was);
    assert.equal(fs.readFileSync(path.join(s2.worktree, "src/s2.ts"), "utf8"), "s2, an edit not saved to git yet\n");
    assert.equal(fs.readFileSync(path.join(s2.worktree, "src/scratch.ts"), "utf8"), "a new file\n");
    assert.equal(sh(s2.worktree, "tag", "--list", "ops/*"), "", "nothing tagged, nothing moved");
    assert.deepEqual(c.plan.stacks!.S2.on.map((u) => u.step), ["S1"], "its stack is unchanged: still due");
    // The Builder commits its work; the next pass (its done) moves it. Its edits went with it.
    sh(s2.worktree, "add", "-A"); sh(s2.worktree, "commit", "-q", "-m", "S2: the rest");
    Object.assign(s2.items[0], { state: "building" });
    const r2 = restackPlan(c, p, w.git, "S2");
    assert.deepEqual(r2.map((x) => x.did), ["moved"]);
    assert.equal(fs.readFileSync(path.join(s2.worktree, "src/s2.ts"), "utf8"), "s2, an edit not saved to git yet\n");
    assert.equal(fs.readFileSync(path.join(s2.worktree, "src/scratch.ts"), "utf8"), "a new file\n");
    assert.deepEqual(sh(s2.worktree, "log", "--format=%s", "origin/main..HEAD").split("\n"), ["S2: the rest", "edit src/s2.ts"]);
  } finally { w.done(); }
});

test("a re-approved dependency moves the step on top of its new head; an approved step whose patches change goes back to its Builder", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    build(c, "S1", "src/shared.ts", ["export const a = 1;", "line 2", "line 3", "line 4", "line 5", ""].join("\n"));
    startSteps(c, p, w.runIo);
    const s2 = c.plan.steps!.S2;
    build(c, "S2", "src/shared.ts", ["export const a = 1;", "line 2", "line 3", "line 4", "line five", ""].join("\n"));
    // S1 is sent back and approved again with a change two lines above S2's: S2's patch applies, but differently.
    const l1 = c.plan.steps!.S1;
    const a2 = commit(l1.worktree, "src/shared.ts", ["export const a = 1;", "line 2", "line three", "line 4", "line 5", ""].join("\n"), "S1: fix");
    l1.items[0].rounds.push({ n: 2, at: T0, verdict: "changes" }, { n: 3, at: T0, verdict: "approved", head: a2 });
    const r = restackPlan(c, p, w.git);
    assert.deepEqual(r.map((x) => [x.step, x.did]), [["S2", "sent-back"]]);
    assert.match(r[0].why, /^S1 re-approved at [0-9a-f]{7} changed under it, and its patches came out different on the new base/);
    const i = s2.items[0];
    assert.equal(i.state, "changes", "back to its Builder, through review()");
    assert.match(i.rounds.at(-1)!.notes!, /^Mission Control: S1 re-approved/);
    assert.ok(sh(s2.worktree, "merge-base", "--is-ancestor", a2, "HEAD") === "", "moved on top of S1's new head");
    assert.equal(s2.base, a2);
  } finally { w.done(); }
});

test("a conflicting restack of an approved step: aborted, the branch unchanged, back to its Builder with the files; the step's PR waits", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    build(c, "S1", "src/s1.ts", "s1\n");
    startSteps(c, p, w.runIo);
    const s2 = c.plan.steps!.S2;
    const b2 = build(c, "S2", "src/shared.ts", "export const a = 2;\n");
    // Main moves under both: someone else's change to the same line lands, then S1 merges.
    commit(w.top, "src/shared.ts", "export const a = 3;\n", "someone else");
    sh(w.top, "push", "-q", "origin", "main");
    w.squash(c.plan.steps!.S1.branch, c.plan.steps!.S1.worktree);
    Object.assign(c.plan.steps!.S1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: T0 } });
    const r = restackPlan(c, p, w.git);
    assert.deepEqual(r.map((x) => [x.step, x.did]), [["S2", "sent-back"]]);
    assert.match(r[0].why, /moving it onto the new base conflicts in src\/shared\.ts: rebase it onto the new base and resolve those, then run done again/);
    assert.equal(sh(s2.worktree, "rev-parse", "HEAD"), b2, "unchanged");
    assert.equal(sh(s2.worktree, "status", "--porcelain"), "");
    assert.equal(s2.items[0].state, "changes");
    assert.deepEqual(c.plan.stacks!.S2.on.map((u) => u.step), ["S1"], "still to restack: the Builder's done does it");
  } finally { w.done(); }
});

test("a step with its PR open goes back the way GitHub sends one back (behind main), on the same PR", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    build(c, "S1", "src/s1.ts", "s1\n");
    startSteps(c, p, w.runIo);
    build(c, "S2", "src/shared.ts", "export const a = 2;\n");
    Object.assign(c.plan.steps!.S2.items[0], { state: "pr-open", pr: { number: 90, url: "u" } }); // opened by hand, say
    commit(w.top, "src/shared.ts", "export const a = 3;\n", "someone else"); sh(w.top, "push", "-q", "origin", "main");
    w.squash(c.plan.steps!.S1.branch, c.plan.steps!.S1.worktree);
    Object.assign(c.plan.steps!.S1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: T0 } });
    restackPlan(c, p, w.git);
    const i = c.plan.steps!.S2.items[0];
    assert.equal(i.state, "changes");
    assert.equal(i.pr!.number, 90, "the same PR");
    assert.equal(i.github!.at(-1)!.kind, "behind");
  } finally { w.done(); }
});

test("offline: nothing moves, and it says so", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    build(c, "S1", "src/s1.ts", "s1\n");
    startSteps(c, p, w.runIo);
    Object.assign(c.plan.steps!.S1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: T0 } });
    const r = restackPlan(c, p, { ...w.git, main: () => null });
    assert.deepEqual(r, [{ step: "S2", did: "waits", why: "origin can't be reached: it's restacked next beat" }]);
  } finally { w.done(); }
});

test("moved twice (its base re-approved, then merged): every old head stays reachable under its own tag, and S2's work arrives intact", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    build(c, "S1", "src/s1.ts", "s1\n");
    startSteps(c, p, w.runIo);
    const s2 = c.plan.steps!.S2;
    commit(s2.worktree, "src/s2.ts", "s2 one\n", "S2 one");
    commit(s2.worktree, "src/s2-more.ts", "s2 two\n", "S2 two");
    Object.assign(s2.items[0], { state: "building" });
    const h0 = sh(s2.worktree, "rev-parse", "HEAD");
    // S1 is re-approved at a new head: S2 moves on top of it (its Builder between commits, worktree clean).
    const l1 = c.plan.steps!.S1;
    const a2 = commit(l1.worktree, "src/s1-fix.ts", "fix\n", "S1: fix");
    l1.items[0].rounds.push({ n: 2, at: T0, verdict: "approved", head: a2 });
    assert.deepEqual(restackPlan(c, p, w.git).map((x) => x.did), ["moved"]);
    const h1 = sh(s2.worktree, "rev-parse", "HEAD");
    // Then S1 merges: S2 moves again, onto main.
    const m = w.squash(l1.branch, l1.worktree);
    Object.assign(l1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: T0 } });
    assert.deepEqual(restackPlan(c, p, w.git).map((x) => x.did), ["moved"]);
    const tags = c.plan.stacks!.S2.restacks!.map((r) => r.tag);
    assert.equal(tags.length, 2);
    assert.deepEqual(tags.map((t) => sh(s2.worktree, "rev-parse", t)), [h0, h1], "each old head under its own tag");
    assert.deepEqual(sh(s2.worktree, "log", "--format=%s", `${m}..HEAD`).split("\n"), ["S2 two", "S2 one"]);
    assert.deepEqual(["src/s2.ts", "src/s2-more.ts", "src/s1.ts", "src/s1-fix.ts"].map((f) => fs.existsSync(path.join(s2.worktree, f))), [true, true, true, true]);
    assert.equal(s2.base, m);
  } finally { w.done(); }
});

test("a dependency closed as already done counts as on main: the step it was under is moved onto main", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  const w = world();
  try {
    const p = plan([step("S1"), step("S2", ["S1"])]);
    const c = crew();
    startSteps(c, p, w.runIo);
    build(c, "S1", "src/s1.ts", "s1\n");
    startSteps(c, p, w.runIo);
    commit(c.plan.steps!.S2.worktree, "src/s2.ts", "s2\n");
    Object.assign(c.plan.steps!.S2.items[0], { state: "building" });
    // S1 closed with nothing to merge: its commits never reach main, and S2 goes onto main without them.
    Object.assign(c.plan.steps!.S1.items[0], { state: "closed" });
    assert.deepEqual(restackPlan(c, p, w.git).map((x) => x.did), ["moved"]);
    const s2 = c.plan.steps!.S2;
    assert.ok(!fs.existsSync(path.join(s2.worktree, "src/s1.ts")), "S1's never-merged work isn't on S2's branch any more");
    assert.ok(fs.existsSync(path.join(s2.worktree, "src/s2.ts")));
    assert.ok(sh(s2.worktree, "rev-parse", c.plan.stacks!.S2.restacks![0].tag), "the old head (with S1's work) is kept under its tag");
  } finally { w.done(); }
});
