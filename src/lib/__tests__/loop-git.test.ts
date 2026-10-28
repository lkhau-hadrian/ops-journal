// The ticket's one branch against a repo that squash-merges: after item 1's PR merges as one
// squash commit on main, the branch is reset to main before item 2 starts, so item 2's PR
// carries only item 2's diff. Real git, in a temp directory: a bare "origin" and a clone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { baseOnMain, ensureWorktree, git, loopWorktree, mergeBase, resetToMain } from "../loop-git.ts";
import { prBaseRefusal } from "../build-loop.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loop-git-"));
process.env.HOME = tmp; // loopWorktree puts the ticket's worktree under $HOME/repos
const origin = path.join(tmp, "origin.git"), top = path.join(tmp, "repos", "litt");
const sh = (cwd: string, cmd: string, ...args: string[]) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (cwd: string, file: string, text: string, msg: string) => { fs.writeFileSync(path.join(cwd, file), text); git(cwd, "add", file); git(cwd, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", msg); return git(cwd, "rev-parse", "HEAD"); };

// origin with main, and a clone that stands for ~/repos/litt
sh(tmp, "git", "init", "-q", "--bare", "-b", "main", origin);
fs.mkdirSync(path.dirname(top), { recursive: true });
sh(tmp, "git", "clone", "-q", origin, top);
git(top, "config", "user.name", "t"); git(top, "config", "user.email", "t@t");
commit(top, "README.md", "hello\n", "first");
git(top, "push", "-q", "-u", "origin", "main");

/** GitHub's squash merge, done by hand: one commit on main with the branch's whole diff, then pushed. */
function squashMerge(branch: string, msg: string) {
  git(top, "fetch", "-q", "origin");
  git(top, "switch", "-q", "main"); git(top, "pull", "-q", "--ff-only");
  git(top, "merge", "--squash", "-q", `origin/${branch}`);
  git(top, "commit", "-q", "-m", msg);
  git(top, "push", "-q", "origin", "main");
}

test("two items in sequence on one branch: after a squash merge the branch resets to main, and item 2's PR has only item 2's diff", () => {
  const key = "ENTAPPS-221";
  const wt = ensureWorktree(top, key);
  assert.deepEqual([wt.branch, wt.worktree, wt.made], ["agent/entapps-221", loopWorktree(top, key), true]);
  assert.equal(path.basename(wt.worktree), "litt-entapps-221", "one worktree per ticket: <repo dir>-<key lowercase>");
  assert.equal(wt.base, git(top, "rev-parse", "origin/main"));
  git(wt.worktree, "config", "user.name", "t"); git(wt.worktree, "config", "user.email", "t@t");

  // item 1: two commits, PR against main (its base is on main), squash-merged on GitHub
  commit(wt.worktree, "a.txt", "item 1\n", "[ENTAPPS-269] a");
  commit(wt.worktree, "a.txt", "item 1, fixed\n", "[ENTAPPS-269] fix after review");
  git(wt.worktree, "push", "-q", "-u", "origin", wt.branch);
  assert.deepEqual(baseOnMain(wt.worktree, wt.base), { ok: true, basedOn: null });
  squashMerge(wt.branch, "[ENTAPPS-269] a (#1)");

  // Without the reset, the branch's two commits aren't on main: item 2's PR would carry them again.
  git(wt.worktree, "fetch", "-q", "origin", "main");
  assert.equal(git(wt.worktree, "rev-list", "--count", "origin/main..HEAD"), "2", "after the squash, the item's commits are beyond main");
  const stale = baseOnMain(wt.worktree, mergeBase(wt.worktree));
  assert.equal(stale.ok, true, "the fork point is still on main; it's the commits that aren't");

  // The rule: the branch frees → reset to origin/main before the next item starts. The two
  // commits beyond main are the merged work itself (now one squash commit on main): no tag.
  const r = resetToMain(wt.worktree, key, "ENTAPPS-269", true, null, new Date("2026-10-27T12:00:00Z"));
  assert.deepEqual(r, { tag: null, dropped: 2, leftovers: false });
  assert.equal(git(wt.worktree, "rev-parse", "HEAD"), git(top, "rev-parse", "origin/main"));
  assert.equal(fs.readFileSync(path.join(wt.worktree, "a.txt"), "utf8"), "item 1, fixed\n", "item 1's work is on main, so it's still in the worktree");

  // item 2 on the same branch and worktree: its PR's diff against main is only item 2
  const base2 = mergeBase(wt.worktree);
  commit(wt.worktree, "b.txt", "item 2\n", "[ENTAPPS-283] b");
  const files = git(wt.worktree, "diff", "--name-only", `${base2}...HEAD`).split("\n");
  assert.deepEqual(files, ["b.txt"]);
  assert.equal(prBaseRefusal(baseOnMain(wt.worktree, base2).ok, null), null, "its base is main: a PR against main is fine");
  // the remote branch still has item 1's pre-squash commits: a plain push is refused, the lease push is what merge uses
  assert.throws(() => git(wt.worktree, "push", "-q", "origin", wt.branch));
  git(wt.worktree, "push", "-q", "--force-with-lease", "origin", wt.branch);
  assert.equal(git(wt.worktree, "rev-parse", "HEAD"), git(wt.worktree, "rev-parse", `origin/${wt.branch}`));
});

test("a closed item's unmerged commits are tagged before the reset, so nothing is lost", () => {
  const key = "ENTAPPS-99";
  const wt = ensureWorktree(top, key);
  git(wt.worktree, "config", "user.name", "t"); git(wt.worktree, "config", "user.email", "t@t");
  const sha = commit(wt.worktree, "c.txt", "half done\n", "[ENTAPPS-143] wip");
  const r = resetToMain(wt.worktree, key, "ENTAPPS-143", false, null, new Date("2026-10-27T12:00:00Z"));
  assert.deepEqual(r, { tag: "ops/ENTAPPS-99/ENTAPPS-143/20261027", dropped: 1, leftovers: false });
  assert.equal(git(wt.worktree, "rev-parse", r.tag!), sha, "the tag points at the dropped work");
  assert.equal(git(wt.worktree, "rev-parse", "HEAD"), git(top, "rev-parse", "origin/main"));
  // a second reset the same day with new work gets a distinct tag
  commit(wt.worktree, "c.txt", "again\n", "[ENTAPPS-143] wip 2");
  assert.match(resetToMain(wt.worktree, key, "ENTAPPS-143", false, null, new Date("2026-10-27T13:00:00Z")).tag!, /^ops\/ENTAPPS-99\/ENTAPPS-143\/20261027-/);
});

test("a dirty worktree (a closed item, a builder stopped mid-edit): the leftovers are committed and tagged, the worktree ends clean on main, nothing lost", () => {
  const key = "ENTAPPS-99";
  const wt = ensureWorktree(top, key);
  commit(wt.worktree, "c.txt", "committed part\n", "[ENTAPPS-144] part");
  fs.writeFileSync(path.join(wt.worktree, "c.txt"), "committed part\nand an edit never committed\n");
  fs.writeFileSync(path.join(wt.worktree, "new.txt"), "a new file, never added\n");
  const r = resetToMain(wt.worktree, key, "ENTAPPS-144", false, null, new Date("2026-10-28T09:00:00Z"));
  assert.deepEqual(r, { tag: "ops/ENTAPPS-99/ENTAPPS-144/20261028", dropped: 2, leftovers: true });
  assert.equal(git(wt.worktree, "status", "--porcelain"), "", "clean");
  assert.equal(git(wt.worktree, "rev-parse", "HEAD"), git(top, "rev-parse", "origin/main"), "on main");
  assert.equal(fs.existsSync(path.join(wt.worktree, "new.txt")), false, "the leftovers are gone from the worktree");
  assert.equal(git(wt.worktree, "log", "-1", "--format=%s", r.tag!), "wip(ENTAPPS-144): leftovers before reset");
  assert.equal(git(wt.worktree, "show", `${r.tag}:new.txt`), "a new file, never added", "and all held by the tag");
  assert.equal(git(wt.worktree, "show", `${r.tag}:c.txt`), "committed part\nand an edit never committed");
  // after a merge, leftovers are still kept: tagged even though the item's commits aren't
  commit(wt.worktree, "d.txt", "merged work\n", "[ENTAPPS-145] d");
  fs.writeFileSync(path.join(wt.worktree, "e.txt"), "stray\n");
  const m = resetToMain(wt.worktree, key, "ENTAPPS-145", true, null, new Date("2026-10-28T10:00:00Z"));
  assert.deepEqual([m.leftovers, m.tag !== null, git(wt.worktree, "show", `${m.tag}:e.txt`)], [true, true, "stray"]);
});

test("the reset is refused while an item still holds the branch", () => {
  const key = "ENTAPPS-99";
  const wt = ensureWorktree(top, key);
  fs.writeFileSync(path.join(wt.worktree, "f.txt"), "mid-edit\n");
  assert.throws(() => resetToMain(wt.worktree, key, "ENTAPPS-146", false, "ENTAPPS-146"), /ENTAPPS-146 is still on the branch; the branch is reset only once it's free/);
  assert.equal(git(wt.worktree, "status", "--porcelain"), "?? f.txt", "nothing touched");
  fs.unlinkSync(path.join(wt.worktree, "f.txt"));
});

test("ensureWorktree picks a branch that outlived its worktree back up, and refuses a worktree on the wrong branch", () => {
  const key = "ENTAPPS-221";
  const wt = loopWorktree(top, key);
  git(top, "worktree", "remove", "--force", wt);
  const again = ensureWorktree(top, key);
  assert.deepEqual([again.made, git(again.worktree, "rev-parse", "--abbrev-ref", "HEAD")], [true, "agent/entapps-221"]);
  git(again.worktree, "switch", "-q", "--detach");
  assert.throws(() => ensureWorktree(top, key), /is on HEAD, not agent\/entapps-221/);
});

test("a branch based on an unmerged PR is caught: its base isn't on main, and the refusal names what it sits on", () => {
  // a feature branch pushed but not merged, and a ticket branch forked from it
  git(top, "switch", "-q", "-c", "feat/other", "origin/main");
  commit(top, "d.txt", "other\n", "other work");
  git(top, "push", "-q", "-u", "origin", "feat/other");
  const stacked = path.join(tmp, "repos", "litt-stacked");
  git(top, "worktree", "add", "-q", "-b", "agent/entapps-500", stacked, "feat/other");
  const base = git(stacked, "rev-parse", "HEAD");
  const b = baseOnMain(stacked, base);
  assert.deepEqual(b, { ok: false, basedOn: { branch: "feat/other" } });
  assert.match(prBaseRefusal(b.ok, b.basedOn)!, /isn't on main yet \(feat\/other\)\. A PR is always opened against main/);
  git(top, "switch", "-q", "main");
});
