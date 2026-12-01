// gh#425 (FLOOR-18): an approved fix on an open PR's branch is pushed by Mission Control, leased on origin's
// head, whether the item had that PR on record or not; a head on origin nobody here pushed stops it, said once.
// The git half runs against a local bare repo as origin: nothing reaches GitHub.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beatLoop, type LoopIo } from "../loop-beat.ts";
import { done, hand, knownHeads, pushApproved, review } from "../loop-cli.ts";
import { newLoop, type Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import { pushLeased } from "../loop-git.ts";
import { parsePrs } from "../prs.ts";

type C = Crew & { loop: Loop };
const fresh = (): C => ({ key: "ENTAPPS-293", workers: [], log: [], loop: newLoop("ENTAPPS-293", { repo: "/repos/litt", worktree: "/repos/litt-entapps-293", base: "abc" }) });

function world() {
  const open = new Set<string>(["wezterm:lead"]); let n = 0;
  const pushes: { known: string[]; pr: number }[] = [], lead: { text: string; key: string }[] = [], nudges: string[] = [];
  let head = "f1x0000aaaa", refuse: string | null = null;
  const io: LoopIo = {
    spawn: () => { const s = `wezterm:${++n}`; open.add(s); return s; },
    tell: (s) => open.has(s),
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) open.delete(s); },
    brief: (role, item) => `${role} brief ${item.key}`,
    openPr: () => { throw new Error("no PR is opened here"); },
    baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: () => {},
    nudge: (w) => nudges.push(w),
    toLead: (text, key) => { lead.push({ text, key }); return true; },
    head: () => head,
    pushFix: (o) => { if (refuse) throw new Error(refuse); pushes.push(o!); return head; },
    prState: () => ({ state: "open", mergedAt: null }),
    reset: () => ({ tag: null, leftovers: false }),
    lead: () => "wezterm:lead",
    at: "2026-11-30T20:00:00.000Z",
  };
  return { io, pushes, lead, nudges, setHead: (h: string) => { head = h; }, refuseWith: (w: string | null) => { refuse = w; } };
}

/** S-1 built and in review (S-2 queued behind it). */
function inReview(c: C, io: LoopIo) {
  hand(c, "S-1", { lead: false }, io); hand(c, "S-2", { lead: false }, io);
  c.loop.items[0].started = "2026-11-30T19:00:00.000Z";
  done(c, "S-1", { summary: "the fix", tests: "npm test: pass", report: "/r", outcome: "shipped" }, io);
}

test("AC-1: approve on an item whose PR is open on its branch but not on record: that PR is recorded and the reviewed head pushed to it", () => {
  const c = fresh(), w = world();
  w.io.branchPr = () => ({ number: 210, url: "https://github.com/Hadrian-MTV/litt/pull/210" });
  inReview(c, w.io);
  const i = review(c, "S-1", "approve", "looks right", w.io);
  assert.deepEqual([i.state, i.pr, i.pushed?.sha], ["pr-open", { number: 210, url: "https://github.com/Hadrian-MTV/litt/pull/210" }, "f1x0000aaaa"]);
  assert.equal(w.pushes.length, 1);
  assert.equal(w.pushes[0].pr, 210);
  const text = c.log.map((e) => e.text).join("\n");
  assert.match(text, /PR #210 is open on agent\/entapps-293 .* never had it on record: the reviewed fix goes to it\./);
  assert.match(text, /Mission Control pushed the reviewed fix to PR #210 at f1x0000/);
  assert.doesNotMatch([text, ...w.nudges].join("\n"), /opens the PR on Lannon's word|open a pull request, or close it/);
});

test("AC-1: with no PR open on the branch, approve pushes nothing; the nudge says who opens it", () => {
  const c = fresh(), w = world();
  w.io.branchPr = () => null;
  inReview(c, w.io);
  assert.equal(review(c, "S-1", "approve", "ok", w.io).state, "in review");
  assert.equal(w.pushes.length, 0);
  assert.match(w.nudges.at(-1)!, /Tell Lannon, with the options: open a pull request/);
  const d = fresh(), v = world();
  v.io.branchPr = () => null; v.io.autoPr = true;
  inReview(d, v.io);
  review(d, "S-1", "approve", "ok", v.io);
  assert.match(v.nudges.at(-1)!, /The PM merges this repo, so Mission Control opens its PR on the next heartbeat/);
});

test("AC-2: a refused push (someone else's head on origin) moves nothing; the task lead hears once per head", () => {
  const c = fresh(), w = world();
  w.io.branchPr = () => ({ number: 210, url: "u210" });
  w.refuseWith("origin's agent/entapps-293 is at 9e9e9e9, which this worktree doesn't have and Mission Control didn't push: nothing was pushed, so that commit isn't overwritten");
  inReview(c, w.io);
  const i = review(c, "S-1", "approve", "ok", w.io);
  assert.deepEqual([i.state, i.pr, i.pushRefused?.head], ["in review", undefined, "f1x0000aaaa"], "nothing recorded: still approved, waiting");
  assert.equal(w.lead.length, 1);
  assert.equal(w.lead[0].key, "push-refused:S-1:f1x0000aaaa");
  assert.match(w.lead[0].text, /couldn't be pushed to PR #210 \(u210\): origin's agent\/entapps-293 is at 9e9e9e9/);
  // Again at the same head: nothing new said. A new head is a new try, and once origin lets it, it goes.
  assert.equal(pushApproved(c, i, { number: 210, url: "u210" }, w.io), false);
  assert.equal(w.lead.length, 1);
  assert.equal(c.log.filter((e) => e.text.includes("wasn't pushed to PR #210")).length, 1);
  w.refuseWith(null);
  assert.equal(pushApproved(c, i, { number: 210, url: "u210" }, w.io), true);
  assert.deepEqual([i.state, i.pr?.number, i.pushRefused], ["pr-open", 210, undefined]);
});

test("AC-2: the lease's known heads are what Mission Control pushed or GitHub showed on the PR", () => {
  const c = fresh(), w = world();
  inReview(c, w.io);
  const i = c.loop.items[0];
  Object.assign(i, { pushed: { at: "t", sha: "aaa1111" }, follow: { state: "pushed", main: "m", from: "bbb2222", to: "ccc3333", at: "t" }, github: [{ at: "t", key: "ci:1", kind: "ci", text: "red", sha: "ddd4444" }] });
  assert.deepEqual(knownHeads(i).sort(), ["aaa1111", "bbb2222", "ccc3333", "ddd4444"]);
});

const ghPr = (number: number, branch: string, createdAt: string) =>
  ({ number, title: "Sign-in fix", url: `https://github.com/o/r/pull/${number}`, headRefName: branch, baseRefName: "main", isDraft: false, state: "OPEN", createdAt, updatedAt: createdAt, mergedAt: null });

test("AC-6: the beat adopts a hand-opened PR for an approved item at its reviewed head and pushes that head to it, once", () => {
  const c = fresh(), w = world();
  w.io.branchPr = () => null; // the PR was opened after the verdict
  inReview(c, w.io);
  review(c, "S-1", "approve", "ok", w.io);
  w.io.prsNaming = () => parsePrs(JSON.stringify([ghPr(213, "agent/entapps-293", "2026-11-30T19:30:00Z")]), "o/r", false);
  beatLoop(c, w.io);
  const i = c.loop.items[0];
  assert.deepEqual([i.state, i.pr?.number, i.pushed?.sha, w.pushes.length], ["pr-open", 213, "f1x0000aaaa", 1]);
  assert.match(c.log.map((e) => e.text).join("\n"), /adopted: PR #213[\s\S]*Mission Control pushed the reviewed fix to PR #213 at f1x0000/);
  beatLoop(c, { ...w.io, at: "2026-11-30T20:10:00.000Z" });
  assert.equal(w.pushes.length, 1, "not pushed again");
});

test("AC-6: the worktree past the reviewed head: the beat adopts the PR but pushes nothing unreviewed", () => {
  const c = fresh(), w = world();
  w.io.branchPr = () => null;
  inReview(c, w.io);
  review(c, "S-1", "approve", "ok", w.io);
  w.setHead("2nd0000bbbb");
  w.io.touchedSince = () => ["src/app.ts"];
  w.io.prsNaming = () => parsePrs(JSON.stringify([ghPr(213, "agent/entapps-293", "2026-11-30T19:30:00Z")]), "o/r", false);
  beatLoop(c, w.io);
  assert.deepEqual([c.loop.items[0].state, c.loop.items[0].pr?.number, w.pushes.length], ["pr-open", 213, 0]);
});

// ── the git half: a bare origin on disk ─────────────────────────────────────────

const sh = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ops-425-"));
  const origin = path.join(root, "origin.git"), wt = path.join(root, "wt"), other = path.join(root, "other");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, wt], { stdio: "ignore" });
  const commit = (dir: string, file: string, text: string, msg: string) => { fs.writeFileSync(path.join(dir, file), text); sh(dir, "add", file); sh(dir, "commit", "-q", "-m", msg); return sh(dir, "rev-parse", "HEAD"); };
  commit(wt, "a.txt", "one\n", "main one");
  sh(wt, "push", "-q", "origin", "HEAD:refs/heads/main");
  sh(wt, "switch", "-q", "-c", "agent/entapps-293");
  const first = commit(wt, "b.txt", "fix\n", "the fix");
  sh(wt, "push", "-q", "-u", "origin", "agent/entapps-293");
  const remote = () => execFileSync("git", ["--git-dir", origin, "rev-parse", "refs/heads/agent/entapps-293"], { encoding: "utf8" }).trim();
  return { root, origin, wt, other, commit, first, remote };
}

test("AC-2 (git): a branch the Builder rebased goes up with --force-with-lease on the head Mission Control pushed", () => {
  const r = repo();
  try {
    // main moves; the Builder rebases its fix onto it, so origin's head is no longer an ancestor of the worktree's
    sh(r.wt, "switch", "-q", "main"); r.commit(r.wt, "c.txt", "main two\n", "main two"); sh(r.wt, "push", "-q", "origin", "main");
    sh(r.wt, "switch", "-q", "agent/entapps-293"); sh(r.wt, "rebase", "-q", "main");
    const rebased = sh(r.wt, "rev-parse", "HEAD");
    assert.notEqual(rebased, r.first);
    assert.equal(pushLeased(r.wt, "agent/entapps-293", [r.first]), rebased);
    assert.equal(r.remote(), rebased);
  } finally { fs.rmSync(r.root, { recursive: true, force: true }); }
});

test("AC-2 (git): a fast-forward needs no known head; someone else's commit on origin is never overwritten", () => {
  const r = repo();
  try {
    const next = r.commit(r.wt, "b.txt", "fix, round 2\n", "round 2");
    assert.equal(pushLeased(r.wt, "agent/entapps-293", []), next);
    assert.equal(r.remote(), next);
    // someone pushes to the PR's branch from another clone
    execFileSync("git", ["clone", "-q", "-b", "agent/entapps-293", r.origin, r.other], { stdio: "ignore" });
    const theirs = r.commit(r.other, "d.txt", "theirs\n", "by hand");
    sh(r.other, "push", "-q", "origin", "agent/entapps-293");
    r.commit(r.wt, "b.txt", "fix, round 3\n", "round 3");
    assert.throws(() => pushLeased(r.wt, "agent/entapps-293", [next]), /origin's agent\/entapps-293 is at [0-9a-f]{7}, which this worktree doesn't have and Mission Control didn't push: nothing was pushed/);
    assert.equal(r.remote(), theirs, "origin unchanged");
  } finally { fs.rmSync(r.root, { recursive: true, force: true }); }
});
