// Every pull request the work has opened, from open to merge, across every repo a Mission
// Control project works in: the CTO's view of what's in flight. Facts from gh only: state,
// draft, checks, reviews, mergeability, base branch. Each PR is tied to its ticket by the
// Jira key in its title or branch ("[ENTAPPS-475] …", agent/entapps-407), or, on this repo,
// to its GitHub issue (issue/73-…, feat/v2-gantt-69), and says who it waits on now.
//
// The PRs are Lannon's (gh --author @me): agents push and open PRs with his gh login, so this
// is all of the work's PRs and none of anyone else's. gh is slow across five repos, so the
// lists refresh in the background every two minutes and a read returns the last answer.
// Server only.
import { execFile, execFileSync } from "node:child_process";
import { listProjects } from "./store.ts";

export type Waits = { on: "you" | "agent" | "ci" | null; why: string };
export type Size = { add: number; del: number; files: number; generated: number; over: boolean };
export type Pr = {
  repo: string; // "Hadrian-MTV/litt"
  number: number;
  title: string;
  url: string;
  branch: string;
  base: string;
  draft: boolean;
  state: "open" | "merged" | "closed";
  ci: "success" | "failure" | "pending" | null;
  failing: string[]; // names of failing checks
  review: "approved" | "changes" | "required" | null;
  reviewer: string | null; // who asked for changes, or approved
  conflict: boolean;
  created: string;
  updated: string;
  merged: string | null;
  /** Its size against the budget (Trailboss BR-5): net lines added and deleted, generated files left out. */
  size: Size;
  /** The ticket it's for: a Jira key, or "gh#N" for one of this repo's own issues; null when it names none. */
  ticket: string | null;
  waits: Waits;
};

type Raw = {
  number: number; title: string; url: string; headRefName: string; baseRefName: string; isDraft: boolean; state: string;
  reviewDecision?: string | null; mergeable?: string | null; createdAt: string; updatedAt: string; mergedAt: string | null;
  statusCheckRollup?: { name?: string; context?: string; conclusion?: string | null; status?: string | null; state?: string | null }[];
  latestReviews?: { author?: { login?: string }; state?: string }[];
  files?: { path: string; additions: number; deletions: number }[];
};

const FIELDS = "number,title,url,headRefName,baseRefName,isDraft,state,reviewDecision,mergeable,createdAt,updatedAt,mergedAt,statusCheckRollup,latestReviews,files";

// ── size (Trailboss BR-5: "PRs are <=600 net LOC added and <=600 net LOC deleted, excluding
// generated code") ────────────────────────────────────────────────────────────
export const LOC_BUDGET = 600;
/** Files that don't count against the budget: lockfiles, build output, snapshots, generated code. */
const GENERATED = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|go\.sum|Cargo\.lock|poetry\.lock)$/,
  /(^|\/)(dist|build|out|\.next|vendor|node_modules|gen|generated)\//,
  /\.(min\.js|map|snap|pb\.go|g\.dart)$/, /_pb2(_grpc)?\.py$/, /\.gen\.[a-z]+$/, /(^|\/)__generated__\//,
];
export const isGenerated = (p: string) => GENERATED.some((r) => r.test(p));
/** A PR's size from its files: generated ones are counted apart and don't count against the budget. */
export function sizeOf(files: { path: string; additions: number; deletions: number }[]): Size {
  let add = 0, del = 0, generated = 0;
  for (const f of files) { if (isGenerated(f.path)) { generated++; continue; } add += f.additions; del += f.deletions; }
  return { add, del, files: files.length, generated, over: add > LOC_BUDGET || del > LOC_BUDGET };
}
const JIRA = /\b([A-Za-z][A-Za-z0-9]+-\d+)\b/;

/** The ticket a PR is for. A Jira key in the title wins, then one in the branch; on Mission
 *  Control's own repo, an issue number (issue/73-…, or a branch ending -69). */
export function ticketOf(title: string, branch: string, ownRepo: boolean): string | null {
  const t = title.match(/\[([A-Z][A-Z0-9]+-\d+)\]/)?.[1];
  if (t) return t;
  if (ownRepo) {
    const n = branch.match(/^issue\/(\d+)\b/)?.[1] ?? branch.match(/-(\d+)$/)?.[1];
    if (n) return `gh#${Number(n)}`;
  }
  const b = branch.match(JIRA)?.[1];
  return b && !/^v\d+-/i.test(b) ? b.toUpperCase() : null;
}

/** Who a PR is waiting on, and why, in the order that matters: a draft or a conflict or red
 *  checks or requested changes are the agent's; running checks are CI's; everything else
 *  (green, reviewed or not) is Lannon's: he reviews and merges every PR. */
export function waitsOf(p: Pick<Pr, "state" | "draft" | "ci" | "failing" | "review" | "reviewer" | "conflict" | "base">): Waits {
  if (p.state === "merged") return { on: null, why: "Merged" };
  if (p.state === "closed") return { on: null, why: "Closed without merging" };
  if (p.draft) return { on: "agent", why: "Draft: still being built" };
  if (p.conflict) return { on: "agent", why: `Conflicts with ${p.base}: needs a rebase` };
  if (p.ci === "failure") return { on: "agent", why: `Checks failing${p.failing.length ? `: ${p.failing.slice(0, 3).join(", ")}` : ""}` };
  if (p.review === "changes") return { on: "agent", why: `Changes requested${p.reviewer ? ` by ${p.reviewer}` : ""}` };
  if (p.ci === "pending") return { on: "ci", why: "Checks running" };
  if (p.base !== "main" && p.base !== "master") return { on: "agent", why: `Stacked on ${p.base}: retarget to main before merging` };
  return { on: "you", why: p.review === "approved" ? "Approved, checks green: ready to merge" : p.ci === "success" ? "Checks green: ready for your review" : "Ready for your review" };
}

/** gh's JSON as PRs. */
export function parsePrs(json: string, repo: string, ownRepo: boolean): Pr[] {
  return (JSON.parse(json) as Raw[]).map((r) => {
    const checks = r.statusCheckRollup ?? [];
    const res = checks.map((c) => ({ name: c.name ?? c.context ?? "check", v: (c.conclusion || c.state || c.status || "").toUpperCase() }));
    const failing = res.filter((c) => ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED"].includes(c.v)).map((c) => c.name);
    const ci: Pr["ci"] = !res.length ? null : failing.length ? "failure" : res.every((c) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.v)) ? "success" : "pending";
    const review: Pr["review"] = r.reviewDecision === "APPROVED" ? "approved" : r.reviewDecision === "CHANGES_REQUESTED" ? "changes" : r.reviewDecision === "REVIEW_REQUIRED" ? "required" : null;
    const by = (s: string) => r.latestReviews?.find((x) => x.state === s)?.author?.login ?? null;
    const state: Pr["state"] = r.state === "MERGED" ? "merged" : r.state === "CLOSED" ? "closed" : "open";
    const p = { repo, number: r.number, title: r.title.replace(/^\s*\[[^\]]+\]\s*/, ""), url: r.url, branch: r.headRefName, base: r.baseRefName, draft: r.isDraft, state, ci, failing,
      review, reviewer: review === "changes" ? by("CHANGES_REQUESTED") : review === "approved" ? by("APPROVED") : null, conflict: r.mergeable === "CONFLICTING",
      created: r.createdAt, updated: r.updatedAt, merged: r.mergedAt, size: sizeOf(r.files ?? []), ticket: ticketOf(r.title, r.headRefName, ownRepo) };
    return { ...p, waits: waitsOf(p) };
  });
}

// ── the repos, and the background read ───────────────────────────────────────

const TTL_MS = 2 * 60_000;
const slugOf = (dir: string) => { try { return execFileSync("git", ["-C", dir, "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim().replace(/^.*github\.com[:/]/, "").replace(/\.git$/, ""); } catch { return ""; } };

type Cache = { at: number; prs: Pr[]; busy: boolean; errors: string[]; repos: { slug: string; own: boolean }[] | null };
const g = globalThis as unknown as { __mcPrs?: Cache };

/** Every repo a Mission Control project works in, once each, with this one marked. */
function repos(own: string): { slug: string; own: boolean }[] {
  const mine = slugOf(own);
  const all = [own, ...listProjects().map((p) => p.repo).filter((r): r is string => !!r)].map(slugOf).filter(Boolean);
  return [...new Set(all)].map((slug) => ({ slug, own: slug === mine }));
}

/** Open PRs, and the ones merged or closed in the last week, newest answer from gh. */
export function readPrs(ownRepo: string, now = Date.now()): { prs: Pr[]; at: number; errors: string[] } {
  const c = (g.__mcPrs ??= { at: 0, prs: [], busy: false, errors: [], repos: null });
  if (!c.busy && now - c.at > TTL_MS) refresh(c, ownRepo);
  return { prs: c.prs, at: c.at, errors: c.errors };
}

function refresh(c: Cache, ownRepo: string) {
  c.busy = true;
  c.repos ??= repos(ownRepo);
  const week = Date.now() - 7 * 86_400_000;
  const got: Pr[] = [], errors: string[] = [];
  let left = c.repos.length;
  if (!left) { c.busy = false; c.at = Date.now(); return; }
  for (const r of c.repos) {
    execFile("gh", ["pr", "list", "--repo", r.slug, "--author", "@me", "--state", "all", "--limit", "40", "--json", FIELDS], { timeout: 45_000, maxBuffer: 8 << 20 }, (err, stdout) => {
      if (err) errors.push(`${r.slug}: gh couldn't list its PRs`);
      else { try { got.push(...parsePrs(stdout, r.slug, r.own).filter((p) => p.state === "open" || Date.parse(p.merged ?? p.updated) >= week)); } catch { errors.push(`${r.slug}: gh's answer couldn't be read`); } }
      if (--left === 0) { c.prs = got.sort((a, b) => b.updated.localeCompare(a.updated)); c.errors = errors; c.at = Date.now(); c.busy = false; }
    });
  }
}
