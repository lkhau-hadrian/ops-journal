// Mission Control's own work, as the flow map draws it: every open GitHub issue on this repo
// is a leaf of its "Mission Control" branch, since this app's work isn't in Jira. The issues
// are the facts (gh is the source); a leaf's ticket in ~/.ops (alias gh#N, the same join key
// `ops pull` uses) is what a session on it binds to, so its sessions, worktree and chat work
// the way a Jira ticket's do.
//
// `gh issue list` takes a second or two, so it runs in the background and the map reads the
// last answer (fresh for two minutes); the first read after a start returns nothing rather
// than wait. Server only.
import { execFile } from "node:child_process";
import path from "node:path";
import { bigIssue } from "./plan.ts";

export type GhIssue = {
  number: number;
  title: string;
  url: string;
  labels: string[];
  assignee: string; // login, "" when unassigned
  milestone: string | null;
  createdAt: string;
  updatedAt: string;
  /** The parent issue when it's a sub-issue (GitHub's parent/child), else null. */
  parent: number | null;
  /** A big issue (a "Build in pieces" heading, or the plan label): Plan first is its pre-picked start (gh#220). Only this is kept of its body. */
  big: boolean;
  /** Its own sub-issues, open and closed (gh's subIssuesSummary): an issue with any is an epic (gh#248). */
  subs: { done: number; total: number };
};

const TTL_MS = 2 * 60_000;
/** This repo: the app's own checkout (v2 runs one level down). */
export const MC_REPO = path.resolve(process.cwd().endsWith(`${path.sep}v2`) ? ".." : ".");

type Cache = { at: number; issues: GhIssue[]; busy: boolean; error: string | null };
const g = globalThis as unknown as { __mcIssues?: Cache };

/** The open issues, newest answer from gh; refreshes in the background when stale. */
export function openIssues(now = Date.now()): { issues: GhIssue[]; at: number; error: string | null } {
  const c = (g.__mcIssues ??= { at: 0, issues: [], busy: false, error: null });
  if (!c.busy && now - c.at > TTL_MS) refresh(c);
  return { issues: c.issues, at: c.at, error: c.error };
}

function refresh(c: Cache) {
  c.busy = true;
  execFile("gh", ["issue", "list", "--state", "open", "--limit", "100", "--json", "number,title,url,labels,assignees,milestone,createdAt,updatedAt,parent,subIssuesSummary,body"], { cwd: MC_REPO, timeout: 30_000, maxBuffer: 4 << 20 }, (err, stdout) => {
    c.busy = false; c.at = Date.now();
    if (err) { c.error = "gh couldn't list this repo's issues (offline, or run gh auth login)"; return; }
    try { c.issues = parseIssues(stdout); c.error = null; } catch { c.error = "gh's answer couldn't be read"; }
  });
}

type Raw = { number: number; title: string; url: string; body?: string; labels?: { name: string }[]; assignees?: { login: string }[]; milestone?: { title?: string } | null; createdAt: string; updatedAt: string; parent?: { number: number } | null; subIssuesSummary?: { completed?: number; total?: number } | null };

/** gh's JSON as leaves, oldest issue first (the order they were raised). */
export function parseIssues(json: string): GhIssue[] {
  return (JSON.parse(json) as Raw[])
    .map((i) => ({ number: i.number, title: i.title, url: i.url, labels: (i.labels ?? []).map((l) => l.name), assignee: i.assignees?.[0]?.login ?? "", milestone: i.milestone?.title ?? null, createdAt: i.createdAt, updatedAt: i.updatedAt, parent: i.parent?.number ?? null, big: bigIssue(i.body, (i.labels ?? []).map((l) => l.name)), subs: { done: i.subIssuesSummary?.completed ?? 0, total: i.subIssuesSummary?.total ?? 0 } }))
    .sort((a, b) => a.number - b.number);
}

const EPIC_Q = "query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){number title url state subIssues(first:100){nodes{number title url state body createdAt closedAt}}}}}";
/** One epic issue and every sub-issue, open and closed (gh#317), from the repo `cwd` is in; null when there's no such issue. Throws when gh can't answer. */
export function readMcEpic<T>(n: number, cwd = MC_REPO): Promise<T | null> {
  return new Promise((ok, no) => execFile("gh", ["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-F", `n=${n}`, "-f", `query=${EPIC_Q}`], { cwd, timeout: 30_000, maxBuffer: 8 << 20 }, (err, stdout) => {
    if (err) return /Could not resolve to an Issue/i.test(String((err as { stderr?: string }).stderr ?? err)) ? ok(null) : no(new Error("gh couldn't read the epic (offline, or run gh auth login)"));
    try { ok((JSON.parse(stdout).data?.repository?.issue ?? null) as T | null); } catch { no(new Error("gh's answer couldn't be read")); }
  }));
}
