// What the build loop needs from git and GitHub: the ticket's one worktree, where its
// branch stands against main, and whether its PR has merged. Thin and synchronous, like the
// rest of the CLI; every call names the worktree it works in. Server only.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loopBranch, stepBranch } from "./build-loop.ts";
import type { PushRead } from "./unpushed.ts";

export const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** The ticket's worktree, next to the repo's other worktrees: ~/repos/<repo>-<key>; a planned ticket's step's, ~/repos/<repo>-<key>-s<n>. */
export const loopWorktree = (top: string, key: string, step?: string) => path.join(process.env.HOME!, "repos", `${path.basename(top)}-${key.toLowerCase()}${step ? `-${step.toLowerCase()}` : ""}`);

/**
 * The ticket's branch and worktree, made once from the latest main on GitHub and kept for
 * the life of the ticket. Falls back to local HEAD when offline. Returns where it is and
 * the commit it started from.
 */
export function ensureWorktree(top: string, key: string, step?: string, from?: string): { branch: string; worktree: string; base: string; made: boolean } {
  const branch = step ? stepBranch(key, step) : loopBranch(key), worktree = loopWorktree(top, key, step);
  if (fs.existsSync(worktree)) {
    const on = (() => { try { return git(worktree, "rev-parse", "--abbrev-ref", "HEAD"); } catch { return ""; } })();
    if (on !== branch) throw new Error(`${worktree} is on ${on || "no branch"}, not ${branch}. Check it out there first: git -C ${worktree} switch ${branch}`);
    return { branch, worktree, base: from ?? mergeBase(worktree), made: false };
  }
  // `from`: a stacked step's base (plan-git.ts stackBase), a commit, never moved from here.
  let base = "";
  if (from) base = git(top, "rev-parse", "--verify", `${from}^{commit}`);
  else {
    try { git(top, "fetch", "--quiet", "origin", "main"); base = git(top, "rev-parse", "origin/main"); }
    catch { base = git(top, "rev-parse", "HEAD"); }
  }
  const exists = (() => { try { git(top, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`); return true; } catch { return false; } })();
  if (exists) git(top, "worktree", "add", worktree, branch); // the branch outlived an old worktree: pick it up where it was
  else git(top, "worktree", "add", "-b", branch, worktree, base);
  // A step branch picked up where it was keeps its own history: its base is `from` only if `from` is under it, else where it forked from main.
  return { branch, worktree, base: !exists ? base : from && (() => { try { git(worktree, "merge-base", "--is-ancestor", from, "HEAD"); return true; } catch { return false; } })() ? base : mergeBase(worktree), made: true };
}

/**
 * A check's worktree (gh#193 193-6): ~/repos/<repo>-<key>-c<n>, detached at the step's approved head,
 * moved to the new head when it runs again. Its brief says read only; nothing here commits.
 */
export function checkWorktree(top: string, key: string, check: string, head: string): string {
  const wt = loopWorktree(top, key, check);
  if (fs.existsSync(wt)) git(wt, "checkout", "--quiet", "--detach", head);
  else git(top, "worktree", "add", "--detach", wt, head);
  return wt;
}

/** Where the branch forked from main: the review diff starts here. */
export function mergeBase(worktree: string): string {
  try { return git(worktree, "merge-base", "origin/main", "HEAD"); } catch { return git(worktree, "rev-parse", "HEAD"); }
}

/** Every file the commits after `from` touch, up to HEAD; null when `from` isn't under HEAD or a merge commit is in between. */
export function touchedSince(worktree: string, from: string): string[] | null {
  try {
    git(worktree, "merge-base", "--is-ancestor", from, "HEAD");
    if (git(worktree, "rev-list", "--merges", `${from}..HEAD`)) return null;
    // --no-renames: a file moved into the folder shows its old path too.
    return git(worktree, "log", "--format=", "--name-only", "--no-renames", `${from}..HEAD`).split("\n").filter(Boolean);
  } catch { return null; }
}

/**
 * Whether the branch's base is on main, so a PR against main carries only this branch's
 * work. If not, the branch sits on an unmerged PR (a stacked PR): the name of what it's
 * based on, when it can be told. The check is against origin/main, fetched first.
 */
export function baseOnMain(worktree: string, base: string): { ok: boolean; basedOn: { branch: string; pr?: number } | null } {
  try { git(worktree, "fetch", "--quiet", "origin", "main"); } catch {}
  let ok = false;
  try { git(worktree, "merge-base", "--is-ancestor", base, "origin/main"); ok = true; } catch {}
  if (ok) return { ok, basedOn: null };
  let branch = "";
  try { branch = git(worktree, "branch", "--remotes", "--contains", base, "--format=%(refname:short)").split("\n").map((s) => s.trim()).filter((s) => s && !s.endsWith("/main"))[0] ?? ""; } catch {}
  return { ok, basedOn: branch ? { branch: branch.replace(/^origin\//, "") } : null };
}

/**
 * Puts the ticket's branch back on main once its item has left the loop. LITT merges every
 * PR as a squash commit (#80, #81, #83 each have one parent), so after a merge agent/<KEY>
 * still holds the item's own commits, which aren't on main: left there, the next item's PR
 * would show the previous item's diff again, and prBaseRefusal would fire on the ticket's own
 * branch. So the branch is reset to origin/main before the next item starts. After a squash
 * the commits beyond origin/main are the merged work itself, already on main as one commit,
 * so they just go. Anything that isn't on main is kept under a tag first, ops/<KEY>/<SUB>/
 * <yyyymmdd>: a closed item's commits, and whatever was left uncommitted in the worktree (a
 * closed item, or a builder that stopped mid-edit), which a hard reset would otherwise
 * destroy; that's committed as "wip(<SUB>): leftovers before reset" so the tag holds it.
 * Only when the branch is free: `held` names the item still on it (building, changes), and
 * the reset is refused then. Returns the tag, if one was made.
 */
export function resetToMain(worktree: string, key: string, sub: string, merged: boolean, held: string | null = null, at = new Date()): { tag: string | null; dropped: number; leftovers: boolean } {
  if (held) throw new Error(`${held} is still on the branch; the branch is reset only once it's free`);
  git(worktree, "fetch", "--quiet", "origin", "main");
  const dirty = git(worktree, "status", "--porcelain");
  if (dirty) {
    git(worktree, "add", "-A");
    git(worktree, "-c", "user.name=Mission Control", "-c", "user.email=ops@mission-control.local", "commit", "-q", "-m", `wip(${sub}): leftovers before reset`);
  }
  const beyond = Number(git(worktree, "rev-list", "--count", "origin/main..HEAD"));
  let tag: string | null = null;
  // After a merge, only leftovers need keeping; the item's own commits are on main as the squash.
  if ((!merged && beyond > 0) || dirty) {
    tag = `ops/${key}/${sub}/${at.toISOString().slice(0, 10).replace(/-/g, "")}`;
    try { git(worktree, "tag", tag); } catch { tag = `${tag}-${Date.now().toString(36)}`; git(worktree, "tag", tag); }
  }
  git(worktree, "reset", "--hard", "origin/main");
  return { tag, dropped: beyond, leftovers: !!dirty };
}

/**
 * Pushes the ticket's branch for a PR. --force-with-lease, because the remote agent/<KEY>
 * still carries the previous item's pre-squash commits (delete_branch_on_merge is off; the
 * branch is never deleted), and the lease refuses if someone else pushed in the meantime.
 */
export function pushBranch(worktree: string, branch: string) {
  execFileSync("git", ["-C", worktree, "push", "--force-with-lease", "-u", "origin", branch], { stdio: "ignore", timeout: 120_000 });
}

/**
 * Pushes an approved fix to its open PR (gh#425): origin's branch is fetched, then replaced with
 * --force-with-lease on the head just seen, so a branch the Builder rebased goes up. Refused, with
 * nothing pushed, when origin is at a head this worktree doesn't have and Mission Control never pushed
 * or saw on the PR (`known`): someone else's commit, which the push would overwrite. Returns HEAD.
 */
export function pushLeased(worktree: string, branch: string, known: string[]): string {
  const remote = `refs/remotes/origin/${branch}`, ok = (...a: string[]) => { try { git(worktree, ...a); return true; } catch { return false; } };
  const seen = ok("fetch", "--quiet", "origin", `+refs/heads/${branch}:${remote}`) ? git(worktree, "rev-parse", remote) : null;
  const head = git(worktree, "rev-parse", "HEAD");
  if (seen && seen !== head && !ok("merge-base", "--is-ancestor", seen, head) && !known.some((k) => k.length >= 7 && seen.startsWith(k)))
    throw new Error(`origin's ${branch} is at ${seen.slice(0, 7)}, which this worktree doesn't have and Mission Control didn't push: nothing was pushed, so that commit isn't overwritten`);
  git(worktree, "push", "--quiet", `--force-with-lease=${branch}:${seen ?? ""}`, "-u", "origin", `HEAD:refs/heads/${branch}`);
  return head;
}

/** Pushes the branch (--force-with-lease) and opens its PR against main with gh; the body goes through a file. Throws with git's or gh's last words. */
export function openPrOnGithub(worktree: string, branch: string, title: string, body: string, bodyFile: string): { number: number; url: string } {
  const slug = repoSlug(worktree);
  if (!slug) throw new Error(`can't tell which GitHub repo ${worktree} pushes to`);
  try { pushBranch(worktree, branch); } catch (e) { throw new Error(`couldn't push ${branch}: ${(e as Error).message}`); }
  fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
  fs.writeFileSync(bodyFile, body);
  let url = "";
  try { url = execFileSync("gh", ["pr", "create", "--repo", slug, "--base", "main", "--head", branch, "--title", title, "--body-file", bodyFile], { encoding: "utf8", timeout: 120_000 }).trim().split("\n").at(-1)!; }
  catch (e) { throw new Error(`pushed ${branch}, but gh pr create failed: ${((e as { stderr?: string }).stderr ?? String(e)).slice(-300)}`); }
  return { number: Number(url.match(/\/pull\/(\d+)/)?.[1] ?? 0), url };
}

/** Where a worktree stands against its branch on origin (gh#414): read only, no fetch, no index lock. Null when origin has no such branch here. */
export function pushRead(worktree: string, branch: string): PushRead | null {
  const remote = `refs/remotes/origin/${branch}`;
  try { git(worktree, "rev-parse", "--verify", "--quiet", remote); } catch { return null; }
  const times = git(worktree, "log", "--reverse", "--format=%cI", `${remote}..HEAD`).split("\n").filter(Boolean);
  const dirty = git(worktree, "--no-optional-locks", "status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).length;
  // The reflog's newest entry is when origin's branch last moved here: our push, or a fetch that saw one.
  const moved = (() => { try { return /@\{(.+)\}$/.exec(git(worktree, "log", "-g", "-n1", "--date=iso-strict", "--format=%gd", remote))?.[1] ?? null; } catch { return null; } })();
  return { head: git(worktree, "rev-parse", "HEAD"), ahead: times.length, oldest: times[0] ? new Date(times[0]).toISOString() : null, dirty, lastPush: moved ? new Date(moved).toISOString() : null };
}

/**
 * Origin's head of `branch` once it moved past `reviewed` outside Mission Control (gh#446): a commit on top
 * of it, or a head rewritten after `since` (the round's time; older is a last item's leftovers). Fetches the
 * branch first. `caught`: the worktree is at that head now (fast-forwarded when clean). Null when it hasn't moved, or git can't say.
 */
export function pushedPast(worktree: string, branch: string, reviewed: string, since: string): { head: string; caught: boolean } | null {
  const remote = `refs/remotes/origin/${branch}`, ok = (...a: string[]) => { try { git(worktree, ...a); return true; } catch { return false; } };
  if (!ok("fetch", "--quiet", "origin", `+refs/heads/${branch}:${remote}`)) return null; // not on origin, or offline
  const head = git(worktree, "rev-parse", remote);
  if (head === reviewed) return null;
  const past = ok("merge-base", "--is-ancestor", reviewed, head) || (!ok("merge-base", "--is-ancestor", head, reviewed) && Date.parse(git(worktree, "log", "-1", "--format=%cI", head)) > Date.parse(since));
  if (!past) return null;
  const at = git(worktree, "rev-parse", "HEAD"), clean = !git(worktree, "--no-optional-locks", "status", "--porcelain", "--untracked-files=all");
  const caught = at === head || (clean && ok("merge-base", "--is-ancestor", at, head) && ok("merge", "--ff-only", "--quiet", head));
  return { head, caught };
}

export const repoSlug = (worktree: string) => { try { return git(worktree, "remote", "get-url", "origin").replace(/^.*github\.com[:/]/, "").replace(/\.git$/, ""); } catch { return ""; } };

/** GitHub's word on a PR: merged (with when), still open, or closed without merging. */
export function prState(slug: string, number: number): { state: "open" | "merged" | "closed"; mergedAt: string | null } | null {
  try {
    const raw = execFileSync("gh", ["pr", "view", String(number), "--repo", slug, "--json", "state,mergedAt"], { encoding: "utf8", timeout: 30_000 });
    const j = JSON.parse(raw) as { state: string; mergedAt: string | null };
    return { state: j.state === "MERGED" ? "merged" : j.state === "OPEN" ? "open" : "closed", mergedAt: j.mergedAt };
  } catch { return null; }
}

/** A PR's checks, the way repo.ts reads them for the changelog: success, failure, pending, or null when it has none. */
export function prChecks(slug: string, number: number): "success" | "failure" | "pending" | null {
  try {
    const raw = execFileSync("gh", ["pr", "view", String(number), "--repo", slug, "--json", "statusCheckRollup"], { encoding: "utf8", timeout: 30_000 });
    const checks = (JSON.parse(raw) as { statusCheckRollup?: { conclusion?: string; state?: string }[] }).statusCheckRollup ?? [];
    if (!checks.length) return null;
    const c = checks.map((x) => (x.conclusion ?? x.state ?? "").toUpperCase());
    if (c.some((x) => ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED"].includes(x))) return "failure";
    if (c.every((x) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(x))) return "success";
    return "pending";
  } catch { return null; }
}

/** The worktree goes only once its PR has merged; --force because an agent's build output (node_modules, dist) stops a plain remove. */
export function removeWorktree(top: string, worktree: string) {
  try { git(top, "worktree", "remove", "--force", worktree); } catch {}
}
