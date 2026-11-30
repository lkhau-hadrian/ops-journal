// No invisible work (gh#414, FLOOR-11): a step's worktree with a fix its open PR doesn't have.
// Seeded as #210 was on 30 Nov (ENTAPPS-293 S1, ENTAPPS-294 in review, PR #210 sent back on red
// checks, the rename df4fe33 committed and never pushed, the Builder idle), on scratch repos: a bare
// origin and a clone. The beat reads git for real; the windows and the task lead's inbox are stood in for.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-unpushed-"));
process.env.OPS_HOME = HOME;
const { beatLoop } = await import("../loop-beat.ts");
const { newLoop } = await import("../build-loop.ts");
const { pushRead } = await import("../loop-git.ts");
const { pushStep, unpushedLine } = await import("../unpushed.ts");
const { saveCrew } = await import("../crew.ts");
const { notPushed } = await import("../../cli/briefs.ts");
type LoopIo = import("../loop-beat.ts").LoopIo;
type C = import("../crew.ts").Crew & { loop: import("../build-loop.ts").Loop };

const KEY = "ENTAPPS-293", SUB = "ENTAPPS-294", BRANCH = "agent/entapps-293-s1";
const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const plus = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString();

/** A bare origin and a step worktree on BRANCH: fa7f85a's stand-in pushed, then the rename committed and not pushed. */
function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unpushed-git-")), origin = path.join(dir, "litt.git"), wt = path.join(dir, "litt-entapps-293-s1");
  execFileSync("git", ["init", "--quiet", "--bare", origin]);
  execFileSync("git", ["clone", "--quiet", origin, wt], { stdio: "ignore" });
  g(wt, "switch", "--quiet", "-c", BRANCH);
  fs.writeFileSync(path.join(wt, "record.go"), "type RowDocument struct{}\n"); g(wt, "add", "."); g(wt, "commit", "--quiet", "-m", "docs: before/after screenshots for the PR");
  g(wt, "push", "--quiet", "-u", "origin", BRANCH);
  fs.writeFileSync(path.join(wt, "record.go"), "type RequirementDocument struct{}\n"); g(wt, "commit", "--quiet", "-am", "Rename RowDocument to RequirementDocument");
  return { wt, head: g(wt, "rev-parse", "HEAD"), committed: new Date(g(wt, "log", "-1", "--format=%cI")).toISOString() };
}

/** ENTAPPS-293's S1 as the beat saw it: in review, PR #210 sent back on red checks before the fix. */
function crew210(wt: string, sentAt: string): C {
  const l = newLoop(KEY, { repo: wt, worktree: wt, base: "a85a04e" }, "S1");
  l.items = [{ key: SUB, state: "in review", queued: sentAt, updated: sentAt, rounds: [], pr: { number: 210, url: "https://github.com/Hadrian-MTV/litt/pull/210" },
    github: [{ at: sentAt, key: "ci:210:fa7f85a", kind: "ci", text: "checks failed on PR #210 at fa7f85a" }] }];
  return { key: KEY, workers: [], log: [], loop: l };
}

function world(wt: string, at: string, builder: string | null) {
  const toLead: { text: string; key: string }[] = [];
  const io: LoopIo = {
    spawn: () => "", tell: () => true, alive: () => false, close: () => {}, brief: () => "", openPr: () => ({ number: 0, url: "" }), baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: () => {}, nudge: () => {}, prState: () => ({ state: "open", mergedAt: null }), reset: () => ({ tag: null, leftovers: false }),
    lead: () => null, quietLead: true, step: "S1", at,
    lastActive: (role) => (role === "builder" ? builder : null),
    pushRead: () => pushRead(wt, BRANCH),
    toLead: (text, key) => { toLead.push({ text, key }); return true; },
  };
  return { io, toLead };
}

test("pushRead, on a real worktree: ahead by 1, nothing uncommitted, the push's time from origin's reflog; read only", () => {
  const { wt, head } = scratch();
  const r = pushRead(wt, BRANCH)!;
  assert.deepEqual([r.head, r.ahead, r.dirty], [head, 1, 0]);
  assert.ok(r.oldest && r.lastPush, "the unpushed commit's time and the push's time are both read");
  assert.ok(!fs.existsSync(path.join(wt, ".git", "index.lock")));
  fs.writeFileSync(path.join(wt, "notes.md"), "draft\n");
  assert.equal(pushRead(wt, BRANCH)!.dirty, 1, "an untracked file counts as uncommitted");
  assert.equal(pushRead(wt, "agent/entapps-293-s2"), null, "a branch origin doesn't have: git can't say");
});

test("AC-1: the #210 case (ahead by 1, Builder idle 30 min) reads \"not pushed\" on its row and reaches its task lead in one beat, once", () => {
  const { wt, head, committed } = scratch();
  const sentAt = plus(committed, -11), at = plus(committed, 31);
  const c = crew210(wt, sentAt);
  const w = world(wt, at, committed); // the Builder's last move was the commit itself
  beatLoop(c, w.io);
  const it = c.loop.items[0];
  assert.equal(w.toLead.length, 1, "one message to the task lead's inbox this beat");
  assert.equal(w.toLead[0].key, `unpushed:${SUB}:${head}:idle`);
  assert.match(w.toLead[0].text, /^\[From Mission Control's heartbeat · not Lannon\] Not pushed on ENTAPPS-293 S1 \(ENTAPPS-294\): 1 commit up to [0-9a-f]{7} is in .*litt-entapps-293-s1 but not on PR #210, for 31 min\. The Builder has been idle 31 min; the item is in review\./);
  assert.deepEqual(it.unpushed?.flagged, { at, head, why: "idle" });
  // The Builder card's words (flow.ts puts them after "ENTAPPS-294 · in review").
  assert.equal(unpushedLine(it.unpushed, at), "fix committed, not pushed (31 min)");
  assert.equal(unpushedLine(it.unpushed, plus(at, 9)), "fix committed, not pushed (40 min)");
  assert.ok(c.log.some((e) => e.text === "ENTAPPS-294: 1 commit not pushed to PR #210 for 31 minutes, the Builder idle. The task lead has been told."));

  // The next beat, nothing new: no second message. The fix pushed: the row clears.
  beatLoop(c, { ...w.io, at: plus(at, 10) });
  assert.equal(w.toLead.length, 1, "told once for this head");
  g(wt, "push", "--quiet", "origin", BRANCH);
  beatLoop(c, { ...w.io, at: plus(at, 20) });
  assert.equal(c.loop.items[0].unpushed, undefined, "pushed: nothing left to say");
});

test("ops chain pm's morning list: every open PR its worktree is ahead of, with when the task lead was told", () => {
  const { wt, committed } = scratch();
  const c = crew210(wt, plus(committed, -11));
  const at = plus(committed, 31);
  beatLoop(c, world(wt, at, committed).io);
  saveCrew({ key: KEY, workers: [], log: [], plan: { since: at, because: "test", steps: { S1: c.loop } } });
  const L = notPushed([KEY, "ENTAPPS-746"], plus(at, 9));
  assert.equal(L.length, 1);
  assert.match(L[0], /^- ENTAPPS-293 S1 · ENTAPPS-294 · PR #210 \(in review\): fix committed, not pushed \(40 min\) · task lead told at \d\d:\d\d$/);
  assert.deepEqual(notPushed(["ENTAPPS-746"]), ["(None: every open PR has its commits pushed.)"]);
});

test("not yet: the Builder still at it, under 30 minutes, or no PR to push to", () => {
  const { wt, committed } = scratch();
  const busy = world(wt, plus(committed, 45), plus(committed, 40)); // it spoke 5 minutes ago
  const c = crew210(wt, plus(committed, -11));
  beatLoop(c, busy.io);
  assert.equal(busy.toLead.length, 0, "a Builder that moved 5 minutes ago isn't idle");
  assert.equal(unpushedLine(c.loop.items[0].unpushed, plus(committed, 45)), "fix committed, not pushed (45 min)", "the row says it all the same");
  const early = world(wt, plus(committed, 29), committed);
  beatLoop(crew210(wt, plus(committed, -11)), early.io);
  assert.equal(early.toLead.length, 0, "29 minutes: not yet");
  const bare = crew210(wt, committed); delete bare.loop.items[0].pr;
  const w = world(wt, plus(committed, 90), committed);
  beatLoop(bare, w.io);
  assert.deepEqual([w.toLead.length, bare.loop.items[0].unpushed], [0, undefined], "no PR yet: its PR opens on Lannon's word, nothing is late");
});

test("changes requested and no push for 60 minutes: flagged, even with nothing committed", () => {
  const sent = "2026-11-30T17:44:02.000Z", read = { head: "d12eec8", ahead: 0, oldest: null, dirty: 0, lastPush: "2026-11-30T17:38:34.000Z" };
  assert.equal(pushStep(undefined, read, { builder: null, sent, pushed: null }, plus(sent, 59)).flag, null);
  const r = pushStep(undefined, read, { builder: null, sent, pushed: null }, plus(sent, 61));
  assert.deepEqual(r.flag, { why: "changes", minutes: 61, idle: null });
  assert.equal(unpushedLine(r.unpushed, plus(sent, 61)), "changes requested, no push for 1 h 1 min");
  // Mission Control pushed the reviewed fix after the send-back: answered, nothing to say.
  assert.deepEqual(pushStep(undefined, read, { builder: null, sent, pushed: plus(sent, 20) }, plus(sent, 61)), { unpushed: undefined, flag: null });
  // git couldn't be read this beat: what was known stands.
  assert.equal(pushStep(r.unpushed, null, { builder: null, sent, pushed: null }, plus(sent, 70)).unpushed, r.unpushed);
});
