// Mission Control adopts outside actions (gh#446, FLOOR-22): each beat reads GitHub and git for the item
// on the branch and takes what's there as its state, whoever did it. An open PR on its branch makes it
// pr-open on that PR; a head pushed to origin past the approved round's makes the approval stale and wakes
// the Reviewer; a merge Mission Control never saw settles it, and a planned ticket's dependents are due on
// that beat. Each adoption is one log line. GitHub, git and the windows are stood in for; pushedPast is real git.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { beatLoop, type LoopIo } from "../loop-beat.ts";
import { done, hand, review } from "../loop-cli.ts";
import { approved, newLoop, render, review as reviewItem, type Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import { parsePrs } from "../prs.ts";
import { git, pushedPast } from "../loop-git.ts";
import { dueSteps, startSteps, stepView, type RunIo } from "../plan-run.ts";
import type { Plan, PlanStep } from "../plan.ts";
import type { Planned } from "../plan-cli.ts";

type C = Crew & { loop: Loop };
const AT = "2026-11-30T20:00:00.000Z", H = "a".repeat(40), X = "b".repeat(40);
const fresh = (): C => ({ key: "ENTAPPS-746", workers: [], log: [], loop: newLoop("ENTAPPS-746", { repo: "/repos/litt", worktree: "/repos/litt-entapps-746", base: "abc" }) });

function world(prs: Record<number, { state: "open" | "merged" | "closed"; mergedAt: string | null }> = {}) {
  const open = new Set<string>(["tmux:lead"]); let n = 0;
  const spawned: string[] = [], told: { surface: string; text: string; key?: string }[] = [];
  const io: LoopIo = {
    spawn: (role, _b, title) => { const s = `tmux:${++n}`; open.add(s); spawned.push(`${role}: ${title}`); return s; },
    tell: (s, text, msg) => { told.push({ surface: s, text, key: msg?.key }); return open.has(s); },
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) open.delete(s); },
    brief: (role, item) => `${role} brief ${item.key}`,
    openPr: () => ({ number: 91, url: "u" }),
    baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: () => {},
    nudge: () => {},
    head: () => H,
    prState: (num) => prs[num] ?? null,
    reset: () => ({ tag: null, leftovers: false }),
    lead: () => null,
    at: AT,
  };
  return { io, open, spawned, told, prs };
}
const ghPr = (number: number, title: string, branch: string, state: "OPEN" | "MERGED" | "CLOSED", createdAt: string, mergedAt: string | null = null) =>
  ({ number, title, url: `https://github.com/o/r/pull/${number}`, headRefName: branch, baseRefName: "main", isDraft: false, state, createdAt, updatedAt: createdAt, mergedAt });
const listed = (...raw: ReturnType<typeof ghPr>[]) => parsePrs(JSON.stringify(raw), "o/r", false);
const adopted = (c: Crew) => c.log.filter((e) => e.text.startsWith("adopted:"));

/** ENTAPPS-747 approved by the Reviewer at H, no PR on record; ENTAPPS-748 queued behind it. */
function approvedItem(c: C, io: LoopIo) {
  hand(c, "ENTAPPS-747", { lead: false }, io); hand(c, "ENTAPPS-748", { lead: false }, io);
  c.loop.items[0].started = "2026-11-30T18:00:00.000Z";
  done(c, "ENTAPPS-747", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, io);
  review(c, "ENTAPPS-747", "approve", "ok", io);
  return c.loop.items[0];
}

// ── AC-1: an open PR on the item's branch ────────────────────────────────────

test("AC-1: an item in review, approved, with an open PR on its branch that names no sub-task → next beat it's pr-open on that PR, logged once", () => {
  const c = fresh(), w = world({ 213: { state: "open", mergedAt: null } });
  const i = approvedItem(c, w.io);
  assert.equal(approved(i), true);
  let asked = 0;
  w.io.prsNaming = () => { asked++; return listed(ghPr(213, "Rewrite the matter list", "agent/entapps-746", "OPEN", "2026-11-30T19:00:00Z")); };
  beatLoop(c, w.io);
  assert.deepEqual([i.state, i.pr], ["pr-open", { number: 213, url: "https://github.com/o/r/pull/213" }]);
  assert.equal(c.loop.items[1].state, "queued", "the branch is still ENTAPPS-747's");
  beatLoop(c, { ...w.io, at: "2026-11-30T20:10:00.000Z" });
  beatLoop(c, { ...w.io, at: "2026-11-30T20:20:00.000Z" });
  assert.equal(adopted(c).length, 1, "logged once");
  assert.match(adopted(c)[0].text, /^adopted: PR #213 \(agent\/entapps-746\) was opened outside Mission Control and is open on GitHub; ENTAPPS-747 was in review \(approved\), and the loop follows that PR from here\.$/);
  assert.equal(asked, 1, "once it has its PR, the repo's list isn't read again");
});

test("AC-1: a planned step's PR names the ticket, not the sub-task: found by the step's branch", () => {
  const { c } = planned();
  const l = c.plan.steps!.S1, i = l.items[0];
  Object.assign(i, { state: "in review", rounds: [{ n: 1, at: T0, verdict: "approved", head: H }] });
  const w = world({ 81: { state: "open", mergedAt: null } });
  w.io.prsNaming = () => listed(ghPr(81, "[ENT-10] S1 by hand", "agent/ent-10-s1", "OPEN", "2026-11-25T18:00:00Z"));
  beatLoop(stepView(c, "S1"), { ...w.io, quietLead: true });
  assert.deepEqual([i.state, i.pr?.number], ["pr-open", 81]);
  assert.match(adopted(c)[0].text, /^adopted: PR #81 \(agent\/ent-10-s1\) was opened outside Mission Control/);
});

test("AC-1: a PR on the branch that names another item of the loop, or one older than the item, isn't adopted", () => {
  const c = fresh(), w = world();
  const i = approvedItem(c, w.io);
  w.io.prsNaming = () => listed(
    ghPr(200, "[ENTAPPS-748] the next one, early", "agent/entapps-746", "OPEN", "2026-11-30T19:00:00Z"),
    ghPr(150, "an old try", "agent/entapps-746", "CLOSED", "2026-11-29T10:00:00Z"),
  );
  beatLoop(c, w.io);
  assert.deepEqual([i.state, i.pr, adopted(c).length], ["in review", undefined, 0]);
});

test("AC-1: a closed PR on the branch closes the item, and the next one starts", () => {
  const c = fresh(), w = world({ 214: { state: "closed", mergedAt: null } });
  const i = approvedItem(c, w.io);
  w.io.prsNaming = () => listed(ghPr(214, "tried by hand", "agent/entapps-746", "CLOSED", "2026-11-30T19:00:00Z"));
  beatLoop(c, w.io);
  assert.deepEqual([i.state, c.loop.items[1].state], ["closed", "building"]);
});

// ── AC-2: a head pushed past the approved round's ────────────────────────────

test("AC-2: a head pushed to origin past the approved round's → in review (stale), not approved, the Reviewer woken; once per head", () => {
  const c = fresh(), w = world();
  const i = approvedItem(c, w.io);
  w.open.delete(c.loop.seats.reviewer.surface!); // the Reviewer's window closed after its verdict
  const asked: string[] = [];
  w.io.pushedPast = (reviewed, since) => { asked.push(`${reviewed.slice(0, 7)} ${since}`); return { head: X, caught: true }; };
  const before = w.spawned.length;
  beatLoop(c, w.io);
  assert.deepEqual(asked, [`aaaaaaa ${i.rounds[0].at}`], "asked against the approved round's head and time");
  assert.equal(i.state, "in review");
  assert.equal(approved(i), false, "not approved");
  assert.deepEqual(i.stale, { head: X, was: H, at: AT, caught: true });
  assert.match(render(c.loop), /on the branch: ENTAPPS-747 · in review \(stale\)/);
  assert.deepEqual(w.spawned.slice(before), ["reviewer: ENTAPPS-746 · reviewer · ENTAPPS-747"], "the Reviewer is woken");
  const note = w.told.find((t) => t.key === `stale:ENTAPPS-747:${X}`)!;
  assert.match(note.text, /pushed to bbbbbbb outside Mission Control, past the round you approved on ENTAPPS-747 \(aaaaaaa\)\. The worktree .* is at bbbbbbb now: review aaaaaaa\.\.bbbbbbb/);
  assert.match(adopted(c)[0].text, /^adopted: agent\/entapps-746 was pushed to bbbbbbb outside Mission Control, past ENTAPPS-747's approved round 1 at aaaaaaa\. The approval is stale/);
  beatLoop(c, { ...w.io, at: "2026-11-30T20:10:00.000Z" });
  assert.deepEqual([adopted(c).length, asked.length, w.spawned.length - before], [1, 1, 1], "once: a stale item isn't asked again until its next round");
  // The Reviewer's next round is of the new head: approved again, and the stale mark goes.
  reviewItem(c.loop, "ENTAPPS-747", "approved", "fine", "2026-11-30T20:15:00.000Z", { head: X });
  assert.deepEqual([approved(i), i.stale], [true, undefined]);
});

test("AC-2: a PR's head pushed by hand → back in review with its PR kept, GitHub still watched; Mission Control's own push is not adopted", () => {
  const c = fresh(), w = world({ 91: { state: "open", mergedAt: null } });
  const i = approvedItem(c, w.io);
  Object.assign(i, { state: "pr-open", pr: { number: 91, url: "u" }, pushed: { at: AT, sha: X } });
  w.io.pushedPast = () => ({ head: X, caught: true });
  beatLoop(c, w.io);
  assert.deepEqual([i.state, adopted(c).length], ["pr-open", 0], "X is Mission Control's own push");
  i.pushed = undefined;
  beatLoop(c, w.io);
  assert.deepEqual([i.state, i.pr?.number, approved(i)], ["in review", 91, false]);
  assert.match(adopted(c)[0].text, /past ENTAPPS-747's approved round 1 at aaaaaaa \(PR #91\)/);
  w.prs[91] = { state: "merged", mergedAt: "2026-11-30T20:30:00Z" };
  const b = beatLoop(c, { ...w.io, at: "2026-11-30T20:30:00.000Z" });
  assert.deepEqual([b.merged, i.state, c.loop.items[1].state], [["ENTAPPS-747"], "merged", "building"], "merged on GitHub meanwhile: settled like any PR");
});

test("AC-2: a worktree that can't fast-forward: still stale, and the Reviewer is told to send it back, not approve over it", () => {
  const c = fresh(), w = world();
  approvedItem(c, w.io);
  w.io.pushedPast = () => ({ head: X, caught: false });
  beatLoop(c, w.io);
  assert.match(w.told.find((t) => t.key?.startsWith("stale:"))!.text, /couldn't fast-forward[^]*send it back \(changes\)[^]*Don't approve what's there: its push would overwrite bbbbbbb/);
});

// ── pushedPast: real git, a bare origin and a clone ──────────────────────────

test("pushedPast: a commit on top of the reviewed head is past it, and a clean worktree fast-forwards; the same head, or a last item's older leftovers, isn't", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "adopt-")), origin = path.join(tmp, "origin.git"), wt = path.join(tmp, "wt"), hand2 = path.join(tmp, "hand");
  const sh = (...a: string[]) => execFileSync("git", a, { cwd: tmp, stdio: "ignore" });
  const commit = (cwd: string, file: string, date?: string) => {
    fs.writeFileSync(path.join(cwd, file), file);
    git(cwd, "add", file);
    execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", file], { env: { ...process.env, ...(date ? { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } : {}) } });
    return git(cwd, "rev-parse", "HEAD");
  };
  sh("init", "-q", "--bare", "-b", "main", origin);
  sh("clone", "-q", origin, wt);
  commit(wt, "main.txt"); git(wt, "push", "-q", "origin", "HEAD:main");
  git(wt, "switch", "-q", "-c", "agent/ent-1");
  const reviewed = commit(wt, "work.txt");
  assert.equal(pushedPast(wt, "agent/ent-1", reviewed, AT), null, "not on origin yet");
  git(wt, "push", "-q", "origin", "agent/ent-1");
  assert.equal(pushedPast(wt, "agent/ent-1", reviewed, AT), null, "origin is at the reviewed head");
  // Someone else pushes a fix on top, from another clone.
  sh("clone", "-q", "-b", "agent/ent-1", origin, hand2);
  const fix = commit(hand2, "fix.txt"); git(hand2, "push", "-q", "origin", "agent/ent-1");
  assert.deepEqual(pushedPast(wt, "agent/ent-1", reviewed, AT), { head: fix, caught: true });
  assert.equal(git(wt, "rev-parse", "HEAD"), fix, "the worktree took it");
  // A dirty worktree isn't moved.
  const fix2 = commit(hand2, "fix2.txt"); git(hand2, "push", "-q", "origin", "agent/ent-1");
  fs.writeFileSync(path.join(wt, "wip.txt"), "wip");
  assert.deepEqual(pushedPast(wt, "agent/ent-1", fix, AT), { head: fix2, caught: false });
  fs.rmSync(path.join(wt, "wip.txt"));
  // The branch reset to main for the next item: origin's older commits are the last item's leftovers.
  git(wt, "reset", "-q", "--hard", "origin/main");
  const next = commit(wt, "next.txt");
  assert.equal(pushedPast(wt, "agent/ent-1", next, new Date().toISOString()), null);
  // A hand rebase pushed after the round is past it, though it isn't on top.
  const rewritten = commit(hand2, "rebased.txt", "2099-01-01T00:00:00Z"); git(hand2, "push", "-q", "origin", "agent/ent-1");
  assert.deepEqual(pushedPast(wt, "agent/ent-1", next, AT), { head: rewritten, caught: false });
});

// ── AC-3: a merge Mission Control never saw ──────────────────────────────────

const T0 = "2026-11-25T17:00:00.000Z";
const step = (id: string, depends_on: string[], subtask: string): PlanStep =>
  ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], do_not_touch: [], size: { est: "S", loc: 80 } });
function planned() {
  const p: Plan = { key: "ENT-10", revision: 1, status: "approved", written: T0, summary: "", steps: [step("S1", [], "ENT-11"), step("S2", ["S1"], "ENT-12"), step("S3", ["S1"], "ENT-13")], design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: T0, revision: 1, words: "go" }, changes: [] };
  const c: Planned = { key: "ENT-10", workers: [], log: [], plan: { since: T0, because: "go" } };
  const woken: string[] = [];
  const rio: RunIo = { worktree: (id) => ({ repo: "/r/app", worktree: `/r/app-ent-10-${id.toLowerCase()}`, base: "main0" }), wakeBuilder: (id) => woken.push(id), now: () => T0 };
  startSteps(c, p, rio, 1);
  return { c, p, rio, woken };
}

test("AC-3: S1 still building as far as Mission Control knows, its PR merged on GitHub by hand → S1 merged, S2 and S3 due and started on the same beat", () => {
  const { c, p, rio, woken } = planned();
  const i = c.plan.steps!.S1.items[0];
  assert.equal(i.state, "building");
  assert.deepEqual(dueSteps(c, p), [], "S2 and S3 wait on S1");
  const w = world();
  w.io.prsNaming = () => listed(ghPr(212, "S1: the list, by hand", "agent/ent-10-s1", "MERGED", "2026-11-25T18:00:00Z", "2026-11-25T19:00:00Z"));
  const b = beatLoop(stepView(c, "S1"), { ...w.io, quietLead: true });
  assert.deepEqual([b.merged, i.state, i.pr?.number, i.pr?.merged], [["ENT-11"], "merged", 212, "2026-11-25T19:00:00Z"]);
  assert.match(adopted(c)[0].text, /^adopted: PR #212 \(agent\/ent-10-s1\) was opened outside Mission Control and is merged on GitHub; ENT-11 was building/);
  // The plan's beat runs ops plan next on the same beat once a step is due (crew-beat.ts beatOne).
  assert.deepEqual(dueSteps(c, p), ["S2", "S3"]);
  assert.deepEqual(startSteps(c, p, rio).started, ["S2", "S3"]);
  assert.deepEqual(woken, ["S1", "S2", "S3"]);
});
