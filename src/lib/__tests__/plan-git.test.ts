// Stacked steps' git (gh#174 piece 6), every move against a real throwaway repo: a bare origin, a
// main checkout, and linked worktrees like the steps'. Above all: no move may ever drop a Builder's
// uncommitted or untracked work, or leave a branch anywhere but where it started when it fails.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { contains, keep, originMain, patchIds, restack, stackBase, unsafeToMove } from "../plan-git.ts";

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "plan-git-"));
let n = 0;
const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (dir: string, file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const commit = (dir: string, file: string, text: string, msg = `edit ${file}`) => { write(dir, file, text); sh(dir, "add", "-A"); sh(dir, "commit", "-q", "-m", msg); return sh(dir, "rev-parse", "HEAD"); };
const head = (dir: string) => sh(dir, "rev-parse", "HEAD");
const files = (dir: string) => sh(dir, "ls-files").split("\n").filter(Boolean).sort();

/** A fresh world: origin (bare), main (a checkout of it), and a worktree per branch made from main. */
function world() {
  const dir = path.join(ROOT, `w${++n}`);
  fs.mkdirSync(dir);
  const origin = path.join(dir, "origin.git"), main = path.join(dir, "main");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, main], { stdio: "ignore" });
  sh(main, "checkout", "-q", "-b", "main");
  commit(main, "README.md", "the app\n", "start");
  commit(main, "src/shared.ts", "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n", "shared");
  sh(main, "push", "-q", "-u", "origin", "main");
  const wt = (name: string, from = "origin/main") => { const p = path.join(dir, name); sh(main, "fetch", "-q", "origin"); sh(main, "worktree", "add", "-q", "-b", `agent/ent-1-${name}`, p, from); return p; };
  /** Squash-merges a step's branch into main on origin, the way GitHub does. */
  const squash = (from: string) => {
    sh(main, "fetch", "-q", "origin");
    sh(main, "checkout", "-q", "main"); sh(main, "reset", "-q", "--hard", "origin/main");
    sh(main, "merge", "-q", "--squash", from);
    sh(main, "commit", "-q", "-m", `squash ${from}`);
    sh(main, "push", "-q", "origin", "main");
    return head(main);
  };
  return { dir, origin, main, wt, squash };
}

// ── safety: never move a worktree with work in it ───────────────────────────

test("unsafeToMove: a clean worktree on its branch is safe; dirty, untracked, wrong branch or mid-rebase is not", () => {
  const w = world(), s1 = w.wt("s1");
  commit(s1, "src/s1.ts", "s1\n");
  assert.equal(unsafeToMove(s1, "agent/ent-1-s1"), null);
  write(s1, "src/s1.ts", "half done\n");
  assert.match(unsafeToMove(s1, "agent/ent-1-s1")!, /has uncommitted work \(1 file\): it's never moved under a Builder's hands/);
  sh(s1, "checkout", "-q", "--", "src/s1.ts");
  write(s1, "notes/new.md", "not added yet\n");
  assert.match(unsafeToMove(s1, "agent/ent-1-s1")!, /uncommitted work/, "untracked counts");
  fs.rmSync(path.join(s1, "notes"), { recursive: true });
  assert.match(unsafeToMove(s1, "agent/ent-1-other")!, /is on agent\/ent-1-s1, not agent\/ent-1-other/);
  // A rebase stopped on a conflict, left by someone: never stacked on.
  const other = w.wt("o");
  commit(other, "src/shared.ts", "export const a = 9;\n", "other");
  commit(s1, "src/shared.ts", "export const a = 7;\n", "s1 shared");
  try { sh(s1, "rebase", sh(other, "rev-parse", "HEAD")); } catch { /* stops on the conflict */ }
  assert.match(unsafeToMove(s1, "agent/ent-1-s1") ?? "", /a rebase is already under way|is on no branch/);
  sh(s1, "rebase", "--abort");
  assert.equal(unsafeToMove(s1, "agent/ent-1-s1"), null);
});

// ── making a stacked base ───────────────────────────────────────────────────

test("stackBase: one head is itself; two clean heads merge into one Mission Control commit with both as parents, touching no worktree", () => {
  const w = world(), s1 = w.wt("s1"), s2 = w.wt("s2");
  const h1 = commit(s1, "src/s1.ts", "s1\n"), h2 = commit(s2, "src/s2.ts", "s2\n");
  write(s1, "src/s1.ts", "a Builder's unsaved edit\n"); // dirty: must be untouched
  assert.deepEqual(stackBase(w.main, [{ step: "S1", head: h1 }]), { sha: h1 });
  const r = stackBase(w.main, [{ step: "S1", head: h1 }, { step: "S2", head: h2 }]);
  assert.ok("sha" in r);
  const sha = (r as { sha: string }).sha;
  assert.deepEqual(sh(w.main, "rev-list", "--parents", "-n", "1", sha).split(" ").slice(1), [h1, h2]);
  assert.match(sh(w.main, "log", "-1", "--format=%an <%ae> %s", sha), /^Mission Control <ops@mission-control\.local> Mission Control: S1 \+ S2, the approved work this step builds on$/);
  assert.deepEqual(sh(w.main, "ls-tree", "-r", "--name-only", sha).split("\n").sort(), ["README.md", "src/s1.ts", "src/s2.ts", "src/shared.ts"]);
  assert.equal(fs.readFileSync(path.join(s1, "src/s1.ts"), "utf8"), "a Builder's unsaved edit\n", "no worktree touched");
  assert.equal(head(s1), h1);
});

test("stackBase: a head another already contains is left out; two that conflict refuse with the files and the steps", () => {
  const w = world(), s1 = w.wt("s1");
  const h1 = commit(s1, "src/s1.ts", "s1\n");
  const s3 = w.wt("s3", h1); // S3 built on S1
  const h3 = commit(s3, "src/s3.ts", "s3\n");
  assert.deepEqual(stackBase(w.main, [{ step: "S1", head: h1 }, { step: "S3", head: h3 }]), { sha: h3 }, "S1 is in S3");
  const a = w.wt("a"), b = w.wt("b");
  const ha = commit(a, "src/shared.ts", "export const a = 10;\nexport const b = 2;\nexport const c = 3;\n");
  const hb = commit(b, "src/shared.ts", "export const a = 20;\nexport const b = 2;\nexport const c = 3;\n");
  assert.deepEqual(stackBase(w.main, [{ step: "S2", head: ha }, { step: "S4", head: hb }]), { conflict: ["src/shared.ts"], between: ["S2", "S4"] });
});

// ── restacking ──────────────────────────────────────────────────────────────

test("restack after the base squash-merges: only the step's own commits move onto main, the same patches, old head tagged", () => {
  const w = world(), s1 = w.wt("s1");
  const h1 = commit(s1, "src/s1.ts", "s1 v1\n", "s1 one");
  commit(s1, "src/s1.ts", "s1 v2\n", "s1 two");
  const s1head = head(s1);
  const s2 = w.wt("s2", s1head); // S2 stacked on S1's approved head
  commit(s2, "src/s2.ts", "s2\n", "s2 own");
  const s2was = head(s2);
  sh(s1, "push", "-q", "origin", "agent/ent-1-s1");
  const squashed = w.squash("origin/agent/ent-1-s1");
  const main = originMain(s2)!;
  assert.equal(main, squashed);
  const r = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", s1head, main);
  assert.ok(r.moved);
  const m = r as Extract<typeof r, { moved: true }>;
  assert.equal(m.same, true, "the same patches: the approval can carry over");
  assert.equal(m.was, s2was);
  assert.deepEqual(sh(s2, "log", "--format=%s", `${main}..HEAD`).split("\n"), ["s2 own"], "only S2's commit sits on main now");
  assert.ok(contains(s2, main, m.head));
  assert.ok(!contains(s2, h1, m.head), "S1's pre-squash commits are gone from the branch");
  assert.deepEqual(files(s2), ["README.md", "src/s1.ts", "src/s2.ts", "src/shared.ts"]);
  assert.equal(fs.readFileSync(path.join(s2, "src/s1.ts"), "utf8"), "s1 v2\n");
  assert.equal(sh(s2, "rev-parse", m.tag), s2was, "the old head is kept under its tag");
  assert.match(m.tag, /^ops\/ENT-1\/S2\/restack-\d{8}-1$/);
});

test("restack onto a re-approved base (new commits on the dependency): the step moves on top of them", () => {
  const w = world(), s1 = w.wt("s1");
  const a1 = commit(s1, "src/s1.ts", "s1\n");
  const s2 = w.wt("s2", a1);
  commit(s2, "src/s2.ts", "s2\n");
  const a2 = commit(s1, "src/s1-fix.ts", "the fix the Reviewer asked for\n"); // S1 sent back and approved again at a2
  const r = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, a2);
  assert.ok(r.moved && r.same);
  assert.ok(contains(s2, a2, head(s2)));
  assert.ok(fs.existsSync(path.join(s2, "src/s1-fix.ts")));
});

test("restack refuses a worktree with work in it, and changes nothing: not the branch, not the files, no tag", () => {
  const w = world(), s1 = w.wt("s1");
  const a1 = commit(s1, "src/s1.ts", "s1\n");
  const s2 = w.wt("s2", a1);
  commit(s2, "src/s2.ts", "s2\n");
  const was = head(s2);
  write(s2, "src/s2.ts", "the Builder is mid-edit\n");
  write(s2, "src/new.ts", "a new file, not added\n");
  const a2 = commit(s1, "src/s1.ts", "s1 again\n");
  const r = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, a2);
  assert.deepEqual([r.moved, (r as { why: string }).why], [false, "unsafe"]);
  assert.equal(head(s2), was);
  assert.equal(fs.readFileSync(path.join(s2, "src/s2.ts"), "utf8"), "the Builder is mid-edit\n");
  assert.equal(fs.readFileSync(path.join(s2, "src/new.ts"), "utf8"), "a new file, not added\n");
  assert.equal(sh(s2, "tag", "--list", "ops/*"), "", "nothing tagged: nothing was about to move");
});

test("restack that conflicts is aborted: the branch is back at its old head, its files as they were, the old head tagged", () => {
  const w = world(), s1 = w.wt("s1");
  const a1 = commit(s1, "src/s1.ts", "s1\n");
  const s2 = w.wt("s2", a1);
  commit(s2, "src/shared.ts", "export const a = 2000;\nexport const b = 2;\nexport const c = 3;\n", "s2 changes a");
  const was = head(s2);
  const a2 = commit(s1, "src/shared.ts", "export const a = 1000;\nexport const b = 2;\nexport const c = 3;\n", "s1 changes a too");
  const r = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, a2);
  assert.equal(r.moved, false);
  const c = r as Extract<typeof r, { why: "conflict" }>;
  assert.equal(c.why, "conflict");
  assert.deepEqual(c.files, ["src/shared.ts"]);
  assert.equal(head(s2), was, "back where it was");
  assert.equal(sh(s2, "status", "--porcelain"), "", "nothing left half-applied");
  assert.match(fs.readFileSync(path.join(s2, "src/shared.ts"), "utf8"), /a = 2000/);
  assert.equal(unsafeToMove(s2, "agent/ent-1-s2"), null, "no rebase left under way");
  assert.equal(sh(s2, "rev-parse", c.tag), was);
});

test("restack when the new base is already under the branch, and the old under the new, does nothing; a new base below the old moves", () => {
  const w = world(), s1 = w.wt("s1");
  const a1 = commit(s1, "src/s1.ts", "s1\n");
  const s2 = w.wt("s2", a1);
  commit(s2, "src/s2.ts", "s2\n");
  const r = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, a1);
  assert.deepEqual([r.moved, (r as { why: string }).why], [false, "already"]);
  assert.equal(sh(s2, "tag", "--list", "ops/*"), "");
  // main is under S2 too, but below its old base (S1's head): that's a move, dropping S1's commits.
  const main = sh(w.main, "rev-parse", "origin/main");
  const m = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, main);
  assert.ok(m.moved);
  assert.ok(!fs.existsSync(path.join(s2, "src/s1.ts")) && fs.existsSync(path.join(s2, "src/s2.ts")));
});

test("restack that changes the patches (lines around them moved) says so: the approval doesn't carry over", () => {
  const w = world(), s1 = w.wt("s1");
  const long = (b: string, near: string) => ["line 1", "line 2", "line 3", near, "line 5", b, "line 7", "line 8", "line 9", "line 10", "line 11", "line 12", ""].join("\n");
  const a0 = commit(s1, "src/long.ts", long("b = 2", "line 4"), "the long file");
  const s2 = w.wt("s2", a0);
  commit(s2, "src/long.ts", long("b = 22", "line 4"), "s2 changes b");
  // The base changes a line two above b: the patch still applies, but its context differs, so its patch id does too.
  const a1 = commit(s1, "src/long.ts", long("b = 2", "line four"), "s1 changes a line near b");
  const r = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a0, a1);
  assert.ok(r.moved, JSON.stringify(r));
  assert.equal((r as { same: boolean }).same, false, "context changed: the Reviewer looks again");
  assert.equal(fs.readFileSync(path.join(s2, "src/long.ts"), "utf8"), long("b = 22", "line four"));
});

test("patchIds pairs a commit with its rebased copy, and keep never overwrites a tag", () => {
  const w = world(), s1 = w.wt("s1");
  const base = head(s1);
  commit(s1, "src/x.ts", "x\n");
  const ids = patchIds(s1, base, head(s1));
  assert.equal(ids.length, 1);
  const s2 = w.wt("s2");
  commit(s2, "src/other.ts", "o\n");
  sh(s2, "cherry-pick", head(s1));
  assert.deepEqual(patchIds(s2, sh(s2, "rev-parse", "HEAD~1"), head(s2)), ids, "same patch, same id");
  const t1 = keep(s1, "ENT-1", "S1", head(s1)), t2 = keep(s1, "ENT-1", "S1", base);
  assert.notEqual(t1, t2);
  assert.equal(sh(s1, "rev-parse", t1), head(s1));
  assert.equal(sh(s1, "rev-parse", t2), base);
});

test("originMain: the fetched origin/main, or null when origin can't be reached", () => {
  const w = world(), s1 = w.wt("s1");
  assert.equal(originMain(s1), sh(w.main, "rev-parse", "origin/main"));
  fs.renameSync(w.origin, `${w.origin}.gone`);
  assert.equal(originMain(s1), null);
});

test("an untracked file, even beside a file the new base adds, stops the move before anything is tagged or moved", () => {
  const w = world(), s1 = w.wt("s1");
  const a1 = commit(s1, "src/s1.ts", "s1\n");
  const s2 = w.wt("s2", a1);
  commit(s2, "src/s2.ts", "s2\n");
  const was = head(s2);
  const a2 = commit(s1, "src/s2.ts", "the base adds the same file\n", "s1 adds s2.ts");
  fs.writeFileSync(path.join(s2, "src/extra.ts"), "saved a second ago\n");
  const r = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, a2);
  assert.deepEqual([r.moved, (r as { why: string }).why], [false, "unsafe"]);
  assert.equal(sh(s2, "tag", "--list", "ops/*"), "", "nothing tagged");
  assert.equal(head(s2), was);
  assert.equal(fs.readFileSync(path.join(s2, "src/extra.ts"), "utf8"), "saved a second ago\n");
});

test("two restacks of one worktree at once: one waits on the other's lock, and the worktree ends on the new base exactly once", () => {
  const w = world(), s1 = w.wt("s1");
  const a1 = commit(s1, "src/s1.ts", "s1\n");
  const s2 = w.wt("s2", a1);
  commit(s2, "src/s2.ts", "s2\n");
  const a2 = commit(s1, "src/s1b.ts", "more\n");
  const lock = path.resolve(s2, sh(s2, "rev-parse", "--git-path", "mc-restack")) + ".lock";
  fs.writeFileSync(lock, `${process.pid} ${new Date().toISOString()}\n`); // held by a live process (this one)
  const t0 = Date.now();
  const r = restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, a2, new Date(), 1500);
  fs.rmSync(lock);
  assert.deepEqual([r.moved, (r as { reason?: string }).reason], [false, "another restack of agent/ent-1-s2 is running"]);
  assert.ok(Date.now() - t0 >= 1400, "it waited for the holder before giving up");
  assert.equal(sh(s2, "tag", "--list", "ops/*"), "", "and touched nothing while it waited");
  assert.ok(restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, a2).moved, "once free, it moves");
  assert.deepEqual(restack(s2, "agent/ent-1-s2", "ENT-1", "S2", a1, a2).moved, false, "and only once");
});
