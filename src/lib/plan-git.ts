// Stacked steps' git (gh#174 piece 6, docs/plans-on-the-map.md §4.3–4.4). A step that waits on
// steps the Reviewer approved but that haven't merged yet starts on top of their approved heads;
// when one of them merges (squashed into main) or is approved again at a new head, the step is
// moved onto the new base with `rebase --onto`, so only its own commits travel. Every PR is still
// against main, opened once what it's built on has merged, and merged on Lannon's word (DNT-2).
//
// The rules every move here keeps (none may drop a Builder's work):
//   - making a base never touches a worktree: merge-tree + commit-tree, plumbing only;
//   - a rebase runs only in the step's own worktree, only when it's clean (nothing uncommitted,
//     nothing untracked, no rebase or merge already under way) and on the step's own branch;
//   - before anything moves, the old head is kept under a tag (ops/<KEY>/<STEP>/restack-…), so
//     every commit is still reachable whatever happens;
//   - a conflict is aborted, and the branch is checked to be back at its old head before saying so.
// Thin and synchronous like loop-git.ts; every call names the directory it works in. Server only.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { withLock } from "./lock.ts";
import { git } from "./loop-git.ts";

const ID = ["-c", "user.name=Mission Control", "-c", "user.email=ops@mission-control.local"];
const tryGit = (cwd: string, ...args: string[]): { ok: true; out: string } | { ok: false; out: string; err: string } => {
  try { return { ok: true, out: git(cwd, ...args) }; }
  catch (e) { const x = e as { stdout?: string; stderr?: string; message: string }; return { ok: false, out: String(x.stdout ?? "").trim(), err: String(x.stderr ?? x.message).trim() }; }
};

/** Why a worktree can't be moved now, or null: it must be clean, on `branch`, with nothing under way. */
export function unsafeToMove(worktree: string, branch: string): string | null {
  const on = tryGit(worktree, "symbolic-ref", "--quiet", "--short", "HEAD");
  if (!on.ok || on.out !== branch) return `${worktree} is on ${on.ok ? on.out : "no branch"}, not ${branch}`;
  // Each worktree keeps its own rebase/merge state: --git-path finds it (a linked worktree's is under .git/worktrees/<name>).
  const busy = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"].find((f) => fs.existsSync(path.resolve(worktree, git(worktree, "rev-parse", "--git-path", f))));
  if (busy) return `a ${busy.startsWith("rebase") ? "rebase" : busy.split("_")[0].toLowerCase()} is already under way in ${worktree}`;
  const dirty = git(worktree, "status", "--porcelain", "--untracked-files=all");
  if (dirty) return `${worktree} has uncommitted work (${dirty.split("\n").length} file${dirty.split("\n").length === 1 ? "" : "s"}): it's never moved under a Builder's hands`;
  return null;
}

/** Whether `a` is already in `b`'s history. */
export const contains = (cwd: string, a: string, b: string) => tryGit(cwd, "merge-base", "--is-ancestor", a, b).ok;

/**
 * The commit a stacked step starts from (§4.3): one head as it is; several merged together into
 * one commit by Mission Control, without touching any worktree (merge-tree, then commit-tree).
 * Heads already contained in another are left out. A conflict refuses with the files it's in.
 */
export function stackBase(cwd: string, heads: { step: string; head: string }[]): { sha: string } | { conflict: string[]; between: string[] } {
  if (!heads.length || heads.some((h) => !/^[0-9a-f]{7,64}$/.test(h.head ?? ""))) throw new Error(`stackBase needs each step's approved head: ${JSON.stringify(heads)}`);
  const hs = heads.filter((h, i) => !heads.some((o, j) => j !== i && o.head !== h.head && contains(cwd, h.head, o.head)) && heads.findIndex((o) => o.head === h.head) === i);
  let sha = hs[0].head;
  const used = [hs[0].step];
  for (const h of hs.slice(1)) {
    const r = tryGit(cwd, "merge-tree", "--write-tree", "--name-only", "--no-messages", sha, h.head);
    if (!r.ok) return { conflict: r.out.split("\n").slice(1).filter(Boolean), between: [...used, h.step] };
    const tree = r.out.split("\n")[0];
    sha = git(cwd, ...ID, "commit-tree", tree, "-p", sha, "-p", h.head, "-m", `Mission Control: ${[...used, h.step].join(" + ")}, the approved work this step builds on`);
    used.push(h.step);
  }
  return { sha };
}

/** A tag on `sha` that keeps it reachable: ops/<KEY>/<STEP>/restack-<yyyymmdd>-<n>. Returns its name. */
export function keep(cwd: string, key: string, step: string, sha: string, at = new Date()): string {
  const base = `ops/${key}/${step}/restack-${at.toISOString().slice(0, 10).replace(/-/g, "")}`;
  for (let n = 1; n < 1000; n++) {
    const tag = `${base}-${n}`;
    if (tryGit(cwd, "tag", tag, sha).ok) return tag;
  }
  throw new Error(`couldn't tag ${sha} under ${base}`);
}

/** The step's own commits as patches, in order: their stable patch ids (what rebase and range-diff pair by). */
export function patchIds(cwd: string, base: string, head: string): string[] {
  const shas = git(cwd, "rev-list", "--reverse", "--no-merges", `${base}..${head}`).split("\n").filter(Boolean);
  return shas.map((s) => {
    const diff = git(cwd, "show", "--format=", "--no-color", s);
    if (!diff.trim()) return `empty:${s}`;
    return execFileSync("git", ["-C", cwd, "patch-id", "--stable"], { input: diff, encoding: "utf8" }).trim().split(/\s+/)[0] ?? `none:${s}`;
  });
}

export type Restack =
  | { moved: false; why: "already"; head: string }
  | { moved: false; why: "unsafe"; reason: string }
  | { moved: false; why: "conflict"; files: string[]; tag: string; head: string }
  | { moved: true; head: string; was: string; tag: string; same: boolean };

/**
 * Moves the step's branch from `oldBase` onto `newBase` in its own worktree: `rebase --onto newBase
 * oldBase`, so only the commits after oldBase travel (after a squash merge, the dependency's own
 * commits are dropped, as they're on main as the squash). Refused when the worktree isn't safe to
 * move. The old head is tagged first. A conflict is aborted, and the branch is checked back at its
 * old head. `same` says whether the moved patches are the same ones (the approval can carry over).
 */
export function restack(worktree: string, branch: string, key: string, step: string, oldBase: string, newBase: string, at = new Date(), lockMs = 30_000): Restack {
  // One mover at a time per worktree (the beat and a done can race); the lock lives in the worktree's own git dir.
  const lockFile = path.resolve(worktree, git(worktree, "rev-parse", "--git-path", "mc-restack"));
  try { return withLock(lockFile, () => restackLocked(worktree, branch, key, step, oldBase, newBase, at), { timeoutMs: lockMs }); }
  catch (e) { if (/is locked by process/.test((e as Error).message)) return { moved: false, why: "unsafe", reason: `another restack of ${branch} is running` }; throw e; }
}

function restackLocked(worktree: string, branch: string, key: string, step: string, oldBase: string, newBase: string, at: Date): Restack {
  const why = unsafeToMove(worktree, branch);
  if (why) return { moved: false, why: "unsafe", reason: why };
  const was = git(worktree, "rev-parse", "HEAD");
  // Already on it: the branch holds the new base, and the old base is under the new one (the same base, or an earlier
  // restack). A new base *below* the old one (main under a dependency closed unmerged) is a real move: it drops that work.
  if (contains(worktree, newBase, was) && contains(worktree, oldBase, newBase)) return { moved: false, why: "already", head: was };
  const before = patchIds(worktree, oldBase, was);
  const tag = keep(worktree, key, step, was, at);
  // Checked again just before the move: a Builder who saved a file since the first check keeps it, untouched.
  const late = unsafeToMove(worktree, branch);
  if (late) return { moved: false, why: "unsafe", reason: late };
  const r = tryGit(worktree, ...ID, "rebase", "--no-autostash", "--onto", newBase, oldBase, branch);
  if (!r.ok) {
    // A rebase that never started (git refused: a file appeared in the tree) left nothing to abort, and nothing moved.
    const started = fs.existsSync(path.resolve(worktree, git(worktree, "rev-parse", "--git-path", "rebase-merge"))) || fs.existsSync(path.resolve(worktree, git(worktree, "rev-parse", "--git-path", "rebase-apply")));
    if (!started) {
      const now = git(worktree, "rev-parse", "HEAD");
      if (now !== was) throw new Error(`the rebase of ${branch} refused but HEAD is ${now.slice(0, 7)}, not ${was.slice(0, 7)}: its work is kept under tag ${tag}`);
      return { moved: false, why: "unsafe", reason: `git refused to move it: ${r.err.split("\n")[0].slice(0, 200)}` };
    }
    const files = tryGit(worktree, "diff", "--name-only", "--diff-filter=U");
    tryGit(worktree, "rebase", "--abort");
    const back = git(worktree, "rev-parse", "HEAD");
    if (back !== was) throw new Error(`the rebase of ${branch} was aborted but HEAD is ${back.slice(0, 7)}, not ${was.slice(0, 7)}: its work is kept under tag ${tag}`);
    return { moved: false, why: "conflict", files: files.ok ? files.out.split("\n").filter(Boolean) : [], tag, head: was };
  }
  const head = git(worktree, "rev-parse", "HEAD");
  const after = patchIds(worktree, newBase, head);
  return { moved: true, head, was, tag, same: before.length === after.length && before.every((p, i) => p === after[i]) };
}

/** Fetches main and returns origin/main, or null when it can't be reached (offline: nothing moves). */
export function originMain(cwd: string): string | null {
  if (!tryGit(cwd, "fetch", "--quiet", "origin", "main").ok) return null;
  const r = tryGit(cwd, "rev-parse", "origin/main");
  return r.ok ? r.out : null;
}
