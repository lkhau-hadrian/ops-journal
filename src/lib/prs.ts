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
  /** GitHub's merge state, lower case (clean, behind, blocked, dirty, unstable…): only clean auto-merges (#112). */
  merge: string | null;
  created: string;
  updated: string;
  merged: string | null;
  /** Its size against the budget (Trailboss BR-5): net lines added and deleted, generated files left out. */
  size: Size;
  /** The ticket it's for: a Jira key, or "gh#N" for one of this repo's own issues; null when it names none. */
  ticket: string | null;
  /** Lannon's review labels on it now (#79): changes-requested, approved. */
  labels: string[];
  waits: Waits;
  /** Set by the PRs route when Mission Control squash-merged it on his approved label: when, and at which head. */
  auto?: { at: string; sha: string; item: string };
};

type Raw = {
  number: number; title: string; url: string; headRefName: string; baseRefName: string; isDraft: boolean; state: string;
  reviewDecision?: string | null; mergeable?: string | null; mergeStateStatus?: string | null; createdAt: string; updatedAt: string; mergedAt: string | null;
  statusCheckRollup?: { name?: string; context?: string; conclusion?: string | null; status?: string | null; state?: string | null }[];
  latestReviews?: { author?: { login?: string }; state?: string }[];
  files?: { path: string; additions: number; deletions: number }[];
  labels?: { name: string }[];
};

const FIELDS = "number,title,url,headRefName,baseRefName,isDraft,state,reviewDecision,mergeable,mergeStateStatus,createdAt,updatedAt,mergedAt,statusCheckRollup,latestReviews,files,labels";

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
export function waitsOf(p: Pick<Pr, "state" | "draft" | "ci" | "failing" | "review" | "reviewer" | "conflict" | "base"> & { labels?: string[]; merge?: string | null }): Waits {
  if (p.state === "merged") return { on: null, why: "Merged" };
  if (p.state === "closed") return { on: null, why: "Closed without merging" };
  if (p.draft) return { on: "agent", why: "Draft: still being built" };
  if (p.conflict) return { on: "agent", why: `Conflicts with ${p.base}: needs a rebase` };
  if (p.ci === "failure") return { on: "agent", why: `Checks failing${p.failing.length ? `: ${p.failing.slice(0, 3).join(", ")}` : ""}` };
  if (p.labels?.includes("changes-requested")) return { on: "agent", why: "Changes requested by you (label): the Builder is on it" };
  if (p.review === "changes") return { on: "agent", why: `Changes requested${p.reviewer ? ` by ${p.reviewer}` : ""}: holds the merge` };
  if (p.merge === "behind") return { on: "agent", why: `Behind ${p.base}: needs a rebase before it merges` };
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
      merge: r.mergeStateStatus ? r.mergeStateStatus.toLowerCase() : null, created: r.createdAt, updated: r.updatedAt, merged: r.mergedAt, size: sizeOf(r.files ?? []), ticket: ticketOf(r.title, r.headRefName, ownRepo), labels: (r.labels ?? []).map((x) => x.name) };
    return { ...p, waits: waitsOf(p) };
  });
}

// ── a PR opened outside the loop (#110) ──────────────────────────────────────

/** The repo's newest PRs, any author or state, for the loop to find one opened by hand; null when gh can't say. */
export function prsIn(slug: string): Pr[] | null {
  try { return parsePrs(execFileSync("gh", ["pr", "list", "--repo", slug, "--state", "all", "--limit", "100", "--json", "number,title,url,headRefName,baseRefName,isDraft,state,createdAt,updatedAt,mergedAt"], { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 << 20 }), slug, false); } catch { return null; }
}

/** The PR that names `key` (ticketOf), or is on `branch` (gh#446), and was created once the item started: a merged one first, then open, then closed. */
export function prFor(prs: Pr[], key: string | null, since: string, branch?: string): Pr | null {
  const rank = { merged: 0, open: 1, closed: 2 };
  return prs.filter((p) => ((!!key && p.ticket === key.toUpperCase()) || (!!branch && p.branch === branch)) && Date.parse(p.created) >= Date.parse(since))
    .sort((a, b) => rank[a.state] - rank[b.state] || b.created.localeCompare(a.created))[0] ?? null;
}

// ── a PR's history, for the scoreboard (scoreboard.ts) ───────────────────────
// Every head the PR has had and its checks (a force-push's old head too: the loop squashes),
// its files, and how often Lannon put `changes-requested` on it (#79's label). One GraphQL
// call per PR; a merged PR's history never changes, so it's read once.

export type Head = { oid: string; at: string; ci: Pr["ci"] };
export type History = {
  created: string; merged: string | null; size: Size; heads: Head[];
  /** `changes-requested` applications; null when the repo has no such label (not measured, not zero). */
  labelled: number | null;
};

const HISTORY_Q = `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){label(name:"changes-requested"){name}
pullRequest(number:$n){createdAt mergedAt files(first:100){nodes{path additions deletions}}
commits(last:100){nodes{commit{oid committedDate statusCheckRollup{state}}}}
timelineItems(itemTypes:[LABELED_EVENT,HEAD_REF_FORCE_PUSHED_EVENT],last:100){nodes{__typename
... on LabeledEvent{label{name}} ... on HeadRefForcePushedEvent{beforeCommit{oid committedDate statusCheckRollup{state}}}}}}}}`;

type RawCommit = { oid: string; committedDate: string; statusCheckRollup: { state: string } | null } | null;
const rollup = (s?: string): Pr["ci"] => s === "FAILURE" || s === "ERROR" ? "failure" : s === "SUCCESS" ? "success" : s === "PENDING" || s === "EXPECTED" ? "pending" : null;

/** gh's GraphQL answer as a PR's history. */
export function parseHistory(json: string): History {
  const repo = (JSON.parse(json) as { data: { repository: { label: unknown; pullRequest: {
    createdAt: string; mergedAt: string | null; files: { nodes: { path: string; additions: number; deletions: number }[] };
    commits: { nodes: { commit: RawCommit }[] }; timelineItems: { nodes: { __typename: string; label?: { name: string }; beforeCommit?: RawCommit }[] };
  } } } }).data.repository;
  const p = repo.pullRequest, seen = new Map<string, Head>();
  const add = (c: RawCommit) => { if (c && !seen.has(c.oid)) seen.set(c.oid, { oid: c.oid, at: c.committedDate, ci: rollup(c.statusCheckRollup?.state) }); };
  for (const e of p.timelineItems.nodes) if (e.__typename === "HeadRefForcePushedEvent") add(e.beforeCommit ?? null);
  for (const n of p.commits.nodes) add(n.commit);
  return {
    created: p.createdAt, merged: p.mergedAt, size: sizeOf(p.files.nodes),
    heads: [...seen.values()].sort((a, b) => a.at.localeCompare(b.at)),
    labelled: repo.label ? p.timelineItems.nodes.filter((e) => e.label?.name === "changes-requested").length : null,
  };
}

const prRef = (url: string) => url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/)?.slice(1) ?? null;
const historyArgs = ([o, r, n]: string[]) => ["api", "graphql", "-f", `query=${HISTORY_Q}`, "-F", `o=${o}`, "-F", `r=${r}`, "-F", `n=${n}`];

/** A PR's history now, for the CLI; null when gh can't say. */
export function historyNow(url: string): History | null {
  const ref = prRef(url);
  if (!ref) return null;
  try { return parseHistory(execFileSync("gh", historyArgs(ref), { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 << 20 })); } catch { return null; }
}

type HCache = Map<string, { at: number; h: History | null; busy: boolean }>;
const gh = globalThis as unknown as { __mcHistory?: HCache; __mcHistoryBusy?: number };

/** A PR's history, the last answer from gh (null until the first), refreshed behind the page:
 *  an open PR every two minutes, a merged one never. Four reads at a time, so a first page
 *  load across many tickets doesn't start forty gh calls at once. */
export function readHistory(url: string, now = Date.now()): History | null {
  const c = (gh.__mcHistory ??= new Map());
  const e = c.get(url);
  const stale = !e || (!e.busy && !e.h?.merged && now - e.at > TTL_MS);
  const ref = prRef(url);
  if (stale && ref && (gh.__mcHistoryBusy ?? 0) < 4) {
    const entry = { at: e?.at ?? 0, h: e?.h ?? null, busy: true };
    c.set(url, entry);
    gh.__mcHistoryBusy = (gh.__mcHistoryBusy ?? 0) + 1;
    execFile("gh", historyArgs(ref), { timeout: 30_000, maxBuffer: 8 << 20 }, (err, stdout) => {
      if (!err) { try { entry.h = parseHistory(stdout); } catch { /* keep the last answer */ } }
      entry.at = Date.now(); entry.busy = false; gh.__mcHistoryBusy!--;
    });
  }
  return e?.h ?? null;
}

/** A PR's history from this process's cache only, starting no gh read: the timeline's pool (pool-read.ts) never calls GitHub. */
export const cachedHistory = (url: string): History | null => gh.__mcHistory?.get(url)?.h ?? null;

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

/** Open PRs, and the ones merged in the last 30 days (#77: the page counts a week's or a
 *  month's output), newest answer from gh. */
export function readPrs(ownRepo: string, now = Date.now()): { prs: Pr[]; at: number; errors: string[] } {
  const c = (g.__mcPrs ??= { at: 0, prs: [], busy: false, errors: [], repos: null });
  if (!c.busy && now - c.at > TTL_MS) refresh(c, ownRepo);
  return { prs: c.prs, at: c.at, errors: c.errors };
}

/** The last answer only, starting no gh read: what the heartbeat's write-up refresh reads (gh#300). `at` 0: gh hasn't answered yet. */
export function peekPrs(): { prs: Pr[]; at: number; errors: string[] } {
  const c = g.__mcPrs;
  return { prs: c?.prs ?? [], at: c?.at ?? 0, errors: c?.errors ?? [] };
}

export const MERGED_DAYS = 30;

function refresh(c: Cache, ownRepo: string) {
  c.busy = true;
  c.repos ??= repos(ownRepo);
  const since = new Date(Date.now() - MERGED_DAYS * 86_400_000).toISOString().slice(0, 10);
  const got = new Map<string, Pr>(), errors: string[] = [];
  // Two reads a repo: what's open, and what merged in the window (a month of merges can be
  // more than the newest 40 PRs, so the merged ones are searched by date, not by count).
  const reads = c.repos.flatMap((r) => [
    { r, args: ["--state", "open", "--limit", "100"] },
    { r, args: ["--state", "merged", "--search", `merged:>=${since}`, "--limit", "300"] },
  ]);
  let left = reads.length;
  if (!left) { c.busy = false; c.at = Date.now(); return; }
  for (const { r, args } of reads) {
    execFile("gh", ["pr", "list", "--repo", r.slug, "--author", "@me", ...args, "--json", FIELDS], { timeout: 45_000, maxBuffer: 32 << 20 }, (err, stdout) => {
      if (err) errors.push(`${r.slug}: gh couldn't list its PRs`);
      else { try { for (const p of parsePrs(stdout, r.slug, r.own)) got.set(p.url, p); } catch { errors.push(`${r.slug}: gh's answer couldn't be read`); } }
      if (--left === 0) { c.prs = [...got.values()].sort((a, b) => b.updated.localeCompare(a.updated)); c.errors = [...new Set(errors)]; c.at = Date.now(); c.busy = false; }
    });
  }
}
