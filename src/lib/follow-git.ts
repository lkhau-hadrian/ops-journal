// The git behind "when main moves, open PRs follow" (gh#415, follow-main.ts has the rules): main
// fetched, the PR's branch read against it, a rebase tried in a scratch worktree beside the Builder's
// (whose own worktree moves only when the result is pushed), the PRs main gained named from their
// squash subjects, and the push itself. Lannon's Push and Leave from the Needs you row land here. Server only.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { log, readCrew, saveCrew, type Crew } from "./crew.ts";
import type { Item, Loop } from "./build-loop.ts";
import type { FollowRead, Tried } from "./follow-main.ts";
import { releaseRebase } from "./rebase-board.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000, maxBuffer: 64 << 20 }).trim();
const ok = (fn: () => unknown) => { try { fn(); return true; } catch { return false; } };

/** The PR's branch against main's tip, both fetched first; null when origin can't be reached or has no main. */
export function followRead(worktree: string, branch: string): FollowRead | null {
  try { git(worktree, "fetch", "--quiet", "origin", "main", `+refs/heads/${branch}:refs/remotes/origin/${branch}`); } catch { return null; }
  let main: string;
  try { main = git(worktree, "rev-parse", "refs/remotes/origin/main"); } catch { return null; }
  const remote = (() => { try { return git(worktree, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`); } catch { return null; } })();
  const dirty = git(worktree, "--no-optional-locks", "status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).length;
  return { main, head: git(worktree, "rev-parse", "HEAD"), remote, dirty, contains: !!remote && ok(() => git(worktree, "merge-base", "--is-ancestor", main, remote)) };
}

/** Rebases `from` onto `main` in a scratch worktree, which goes after. Clean: the new head, kept under refs/ops/follow/<branch> until pushed. */
export function tryRebase(worktree: string, branch: string, from: string, main: string): Tried {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ops-follow-"));
  try {
    git(worktree, "worktree", "add", "--quiet", "--detach", tmp, from);
    try { git(tmp, "rebase", "--quiet", main); }
    catch (e) {
      const files = (() => { try { return git(tmp, "diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean); } catch { return []; } })();
      try { git(tmp, "rebase", "--abort"); } catch { /* nothing to abort */ }
      return { clean: false, files: files.length ? files : [`(git stopped without naming a file: ${String((e as { stderr?: string }).stderr ?? e).trim().split("\n").at(-1)})`] };
    }
    const to = git(tmp, "rev-parse", "HEAD");
    git(worktree, "update-ref", `refs/ops/follow/${branch}`, to);
    return { clean: true, to };
  } finally {
    try { git(worktree, "worktree", "remove", "--force", tmp); } catch { fs.rmSync(tmp, { recursive: true, force: true }); try { git(worktree, "worktree", "prune"); } catch { /* pruned next time */ } }
  }
}

/** The PRs main gained since the branch left it (their squash subjects end "(#n)"), only those touching `files` when given. */
export function mergedSince(worktree: string, from: string, main: string, files?: string[]): number[] {
  try {
    const base = git(worktree, "merge-base", from, main);
    const subjects = git(worktree, "log", "--format=%s", `${base}..${main}`, ...(files?.length ? ["--", ...files] : [])).split("\n").filter(Boolean);
    return [...new Set(subjects.map((s) => Number(/\(#(\d+)\)\s*$/.exec(s)?.[1] ?? /^Merge pull request #(\d+)/.exec(s)?.[1])).filter((n) => n > 0))];
  } catch { return []; }
}

/**
 * Puts the rebased head on the PR: the worktree (still at `from`, nothing uncommitted) moves to `to`,
 * and origin's branch is replaced only if it's still `from`. The old head is kept under
 * refs/ops/follow/<branch>-was-<from7>. False, with the worktree back at `from`, when either moved.
 */
export function pushRebased(worktree: string, branch: string, from: string, to: string): boolean {
  if (git(worktree, "rev-parse", "HEAD") !== from || git(worktree, "--no-optional-locks", "status", "--porcelain").length) return false;
  git(worktree, "reset", "--quiet", "--keep", to);
  try { git(worktree, "push", "--quiet", `--force-with-lease=${branch}:${from}`, "origin", `${to}:refs/heads/${branch}`); }
  catch { try { git(worktree, "reset", "--quiet", "--keep", from); } catch { /* left at the rebased head: the next beat reads it */ } return false; }
  try { git(worktree, "update-ref", `refs/remotes/origin/${branch}`, to); git(worktree, "update-ref", `refs/ops/follow/${branch}-was-${from.slice(0, 7)}`, from); git(worktree, "update-ref", "-d", `refs/ops/follow/${branch}`); } catch { /* the refs are bookkeeping */ }
  return true;
}

/** Records a push on the item: the PR's head and the review diff's base. The caller frees its hold on the rebase board. */
export function markPushed(c: Crew, l: Loop, i: Item, to: string, at: string, by: string) {
  const f = i.follow!;
  (i.github ??= []).push({ at, key: `pushed:${i.pr!.number}:${to}`, kind: "pushed", text: `Rebased onto main at ${f.main.slice(0, 7)} and pushed (${by}).`, sha: to });
  Object.assign(i, { pushed: { at, sha: to }, updated: at, follow: { ...f, state: "pushed", at } });
  l.base = f.main; // the review diff starts on main's tip now: only the PR's own work
  log(c, `PR #${i.pr!.number} for ${i.key} was rebased onto main (${f.main.slice(0, 7)}) with no conflict edits and pushed at ${to.slice(0, 7)} (${by}); its checks run again. The old head is kept under refs/ops/follow/${l.branch}-was-${f.from.slice(0, 7)}.`, null, i.key);
}

/** The loop holding a sub-task's item: the ticket's own, or a planned step's. */
function loopOf(c: Crew, sub: string): { l: Loop; i: Item } | null {
  for (const l of [...(c.loop ? [c.loop] : []), ...Object.values(c.plan?.steps ?? {})]) {
    const i = l.items.find((x) => x.key.toUpperCase() === sub.toUpperCase());
    if (i) return { l, i };
  }
  return null;
}

export type Answer = { ok: true; pr: number; sha?: string; text: string } | { ok: false; status: number; error: string };

/**
 * Lannon's click on the Needs you row (D2 off): push the clean rebase, or leave the PR as it is. Only
 * the row he saw: `to` must be the rebased head on record, still at rest, and origin unmoved.
 */
export function answerRebase(key: string, sub: string, to: string, action: "push" | "leave", by = "Lannon's Push on Needs you", at = new Date().toISOString()): Answer {
  const c = readCrew(key), found = loopOf(c, sub);
  if (!found) return { ok: false, status: 404, error: `${sub} isn't on ${key}'s loop` };
  const { l, i } = found, f = i.follow;
  if (!f || f.state !== "asked" || !f.to || !i.pr) return { ok: false, status: 409, error: `${sub} has no rebase waiting on you now` };
  if (!f.to.startsWith(to) || to.length < 7) return { ok: false, status: 409, error: `main moved again: the row is for ${to.slice(0, 7)}, and the rebase waiting is ${f.to.slice(0, 7)}. Reload Needs you` };
  if (action === "leave") {
    i.follow = { ...f, state: "left", at };
    log(c, `Lannon left PR #${i.pr.number} for ${i.key} behind main: the clean rebase onto ${f.main.slice(0, 7)} isn't pushed. It's asked again once main moves.`, null, i.key);
    saveCrew(c, { fileWins: true });
    return { ok: true, pr: i.pr.number, text: `Left PR #${i.pr.number} as it is` };
  }
  if (!pushRebased(l.worktree, l.branch, f.from, f.to)) return { ok: false, status: 409, error: `PR #${i.pr.number}'s branch moved since it was rebased (a new commit in its worktree, or on GitHub): nothing was pushed, and the next beat reads it again` };
  markPushed(c, l, i, f.to, at, by);
  releaseRebase(l.repo, i.pr.number);
  saveCrew(c, { fileWins: true });
  return { ok: true, pr: i.pr.number, sha: f.to, text: `Pushed PR #${i.pr.number} at ${f.to.slice(0, 7)}; its checks run again` };
}
