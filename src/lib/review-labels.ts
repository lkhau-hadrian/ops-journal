// Review by label (Trailboss BR-9, #79): "The user's GitHub review reaches the executor
// without any LLM polling GitHub." The loop's PRs are opened with Lannon's own login, and
// GitHub won't let an author approve or request changes on his own PR, so his review is a
// label (Trailboss uses labels for the same single-login reason):
//
//   changes-requested   his comments go to the Builder's inbox; the item goes back to changes
//                       on the same PR; once the Reviewer approves the fix, Mission Control
//                       pushes it to that PR and takes the label off (one application, one round)
//   approved            at the current head, checks green, no open review threads: squash-merge,
//                       only on a repo where Lannon turned auto-merge on (off everywhere by default).
//                       A push after the label makes it stale, and it comes off.
//
// Red checks on the head and a conflict with the base reach the Builder the same way, and so
// does a reviewer who isn't Lannon (CodeRabbit) requesting changes at the head, or a branch
// behind main where GitHub wants it up to date (#112, Trailboss #384). A check that fails on
// main's tip too isn't the Builder's: that send-back is held, the task lead hears once per main
// commit, and it's released once main is green (gh#116, Trailboss G189–G193). Auto-merge also needs
// GitHub's merge state CLEAN and no reviewer still asking for changes. Each fact is told once:
// keyed by (PR, kind, label application or head commit, and main's tip for behind). One gh
// call per open PR per beat. Facts only; no model reads or writes any of it. Server only.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { OPS_HOME } from "./store.ts";
import type { Item } from "./build-loop.ts";

export const LABELS = {
  "changes-requested": { color: "d93f0b", description: "Lannon's review: the Builder fixes it on this PR (Mission Control)" },
  approved: { color: "0e8a16", description: "Lannon's review: merge at this head once green (only where auto-merge is on)" },
} as const;
export type Label = keyof typeof LABELS;

export type Facts = {
  state: "open" | "merged" | "closed";
  head: string;
  conflict: boolean;
  mergeable: boolean;
  ci: "success" | "failure" | "pending" | null; // the head commit's checks
  failing: string[];
  unresolved: number; // open review threads
  /** Each label on the PR now: when it was put on, and the head it was put on (null when the timeline doesn't say). */
  label: Partial<Record<Label, { at: string; sha: string | null }>>;
  /** Lannon's words on the PR (his comments and review bodies), and the open inline threads. */
  said: { at: string; text: string }[];
  threads: string[];
  /** GitHub's review decision, and each reviewer's latest decisive review (Lannon's left out: he reviews by label). */
  decision: "approved" | "changes" | "required" | null;
  reviews: { by: string; state: "approved" | "changes" | "dismissed"; at: string; sha: string | null; body: string }[];
  /** GitHub's merge state (mergeStateStatus, lower case: clean, behind, blocked, dirty, unstable…), and main's tip now. */
  merge: string | null;
  base: string | null;
  /** The base branch's tip and its checks, read in the same call (null when GitHub doesn't say). */
  main?: { sha: string; ci: Facts["ci"]; failing: string[] } | null;
};

const ROLL = "statusCheckRollup{state contexts(first:60){nodes{__typename ... on CheckRun{name conclusion} ... on StatusContext{context state}}}}";
const Q = `query($o:String!,$r:String!,$n:Int!){viewer{login} repository(owner:$o,name:$r){pullRequest(number:$n){
state mergeable mergeStateStatus reviewDecision headRefOid baseRefOid baseRef{target{oid ... on Commit{${ROLL}}}} labels(first:30){nodes{name}}
commits(last:1){nodes{commit{${ROLL}}}}
reviewThreads(first:100){nodes{isResolved comments(first:1){nodes{author{login} path line body}}}}
reviews(last:30){nodes{author{login} body submittedAt}}
latestOpinionatedReviews(first:30){nodes{author{login} state body submittedAt commit{oid}}} comments(last:50){nodes{author{login} body createdAt}}
timelineItems(itemTypes:[LABELED_EVENT,UNLABELED_EVENT,PULL_REQUEST_COMMIT,HEAD_REF_FORCE_PUSHED_EVENT],last:100){nodes{__typename
... on LabeledEvent{createdAt label{name}} ... on UnlabeledEvent{createdAt label{name}}
... on PullRequestCommit{commit{oid}} ... on HeadRefForcePushedEvent{afterCommit{oid}}}}}}}`;

type Who = { author?: { login?: string } | null };
type Roll = { state: string; contexts: { nodes: { name?: string; conclusion?: string | null; context?: string; state?: string }[] } } | null;
type Raw = { data: { viewer: { login: string }; repository: { pullRequest: {
  state: string; mergeable: string; mergeStateStatus?: string | null; reviewDecision?: string | null; headRefOid: string;
  baseRefOid?: string | null; baseRef?: { target?: { oid?: string; statusCheckRollup?: Roll } | null } | null; labels: { nodes: { name: string }[] };
  commits: { nodes: { commit: { statusCheckRollup: Roll } }[] };
  reviewThreads: { nodes: { isResolved: boolean; comments: { nodes: (Who & { path?: string; line?: number | null; body: string })[] } }[] };
  reviews: { nodes: (Who & { body: string; submittedAt: string })[] };
  latestOpinionatedReviews?: { nodes: (Who & { state: string; body: string; submittedAt: string; commit?: { oid: string } | null })[] }; comments: { nodes: (Who & { body: string; createdAt: string })[] };
  timelineItems: { nodes: { __typename: string; createdAt?: string; label?: { name: string }; commit?: { oid: string }; afterCommit?: { oid: string } | null }[] };
} } } };

const DECIDED: Record<string, Facts["reviews"][number]["state"]> = { APPROVED: "approved", CHANGES_REQUESTED: "changes", DISMISSED: "dismissed" };
const BAD = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"];

/** A commit's checks: the overall state and the ones failing. */
function checksOf(roll: Roll | undefined): { ci: Facts["ci"]; failing: string[] } {
  const failing = (roll?.contexts.nodes ?? []).filter((c) => BAD.includes((c.conclusion ?? c.state ?? "").toUpperCase())).map((c) => c.name ?? c.context ?? "check");
  return { ci: !roll ? null : roll.state === "SUCCESS" ? "success" : roll.state === "FAILURE" || roll.state === "ERROR" || failing.length ? "failure" : "pending", failing };
}

/** gh's GraphQL answer as the facts a beat acts on. */
export function parseFacts(json: string): Facts {
  const { viewer, repository: { pullRequest: p } } = (JSON.parse(json) as Raw).data;
  const { ci, failing } = checksOf(p.commits.nodes[0]?.commit.statusCheckRollup ?? null);
  const tip = p.baseRef?.target;
  // Walk the timeline in order: each label application gets the head the PR had when it was put on.
  let sha: string | null = null;
  const on: Facts["label"] = {};
  for (const e of p.timelineItems.nodes) {
    if (e.__typename === "PullRequestCommit") sha = e.commit?.oid ?? sha;
    else if (e.__typename === "HeadRefForcePushedEvent") sha = e.afterCommit?.oid ?? sha;
    else if (e.label && e.label.name in LABELS) {
      if (e.__typename === "LabeledEvent") on[e.label.name as Label] = { at: e.createdAt!, sha };
      else delete on[e.label.name as Label];
    }
  }
  const now = new Set(p.labels.nodes.map((x) => x.name));
  for (const k of Object.keys(on) as Label[]) if (!now.has(k)) delete on[k];
  const mine = (x: Who) => x.author?.login === viewer.login;
  // One per reviewer, the latest: a later approval or a dismissal replaces a request for changes.
  const last = new Map<string, Facts["reviews"][number]>();
  for (const r of p.latestOpinionatedReviews?.nodes ?? []) {
    const by = r.author?.login, state = DECIDED[r.state];
    if (!by || !state || mine(r) || (last.get(by)?.at ?? "") > r.submittedAt) continue;
    last.set(by, { by, state, at: r.submittedAt, sha: r.commit?.oid ?? null, body: r.body });
  }
  return {
    state: p.state === "MERGED" ? "merged" : p.state === "CLOSED" ? "closed" : "open",
    head: p.headRefOid, conflict: p.mergeable === "CONFLICTING", mergeable: p.mergeable === "MERGEABLE", ci, failing,
    unresolved: p.reviewThreads.nodes.filter((t) => !t.isResolved).length,
    label: on,
    said: [...p.comments.nodes.filter(mine).map((x) => ({ at: x.createdAt, text: x.body })), ...p.reviews.nodes.filter(mine).map((x) => ({ at: x.submittedAt, text: x.body }))]
      .filter((x) => x.text.trim()).sort((a, b) => a.at.localeCompare(b.at)),
    threads: p.reviewThreads.nodes.filter((t) => !t.isResolved).flatMap((t) => t.comments.nodes.slice(0, 1).map((c) => `${c.path ?? "?"}${c.line ? `:${c.line}` : ""}: ${plain(c.body, 600)} (${c.author?.login ?? "?"})`)),
    decision: p.reviewDecision === "APPROVED" ? "approved" : p.reviewDecision === "CHANGES_REQUESTED" ? "changes" : p.reviewDecision === "REVIEW_REQUIRED" ? "required" : null,
    reviews: [...last.values()],
    merge: p.mergeStateStatus ? p.mergeStateStatus.toLowerCase() : null,
    base: p.baseRef?.target?.oid ?? p.baseRefOid ?? null,
    main: tip?.oid ? { sha: tip.oid, ...checksOf(tip.statusCheckRollup) } : null,
  };
}

export type Step =
  | { act: "none" }
  | { act: "send-back"; kind: "label" | "review" | "ci" | "conflict" | "behind"; key: string; why: string; notes: string }
  | { act: "held"; key: string; main: string; checks: string[] }
  | { act: "stale"; sha: string }
  | { act: "merge"; sha: string };

/** The PR's failing checks that fail on main's tip too, and the ones that are the PR's own. */
export function redOnMain(f: Facts): { main: string[]; own: string[] } {
  const there = f.main?.ci === "failure" ? new Set(f.main.failing) : new Set<string>();
  return { main: f.failing.filter((x) => there.has(x)), own: f.failing.filter((x) => !there.has(x)) };
}

/** Reviewers (not Lannon) whose latest decisive review still asks for changes: they hold the merge, on any head. */
export const holding = (f: Facts) => f.reviews.filter((r) => r.state === "changes");

/** A review body as plain text for the Builder's inbox: no HTML or comments, short. */
export function plain(body: string, max = 1000): string {
  const t = body.replace(/<!--[\s\S]*?(-->|$)/g, "").replace(/<[^>]*(>|$)/g, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > max ? `${t.slice(0, max).trimEnd()}\n… (the rest is on the PR)` : t;
}

/**
 * What a beat does about an open PR, in the order that matters: Lannon's changes-requested
 * label, then a stale approval, then a reviewer's changes requested at the head (before the
 * checks, so the next push doesn't bury it), red checks, a conflict, a branch behind main (all
 * the Builder's), then a merge on his approval at merge state CLEAN. Red checks that all fail on
 * main too are held (and stay held while main's next tip is still running), and go back once
 * main is green. A fact already told (its key on the item) is never told again.
 */
export function reviewStep(f: Facts, i: Pick<Item, "github" | "pushed"> & { pr: { number: number } }, autoMerge: boolean): Step {
  if (f.state !== "open") return { act: "none" };
  const seen = new Set((i.github ?? []).map((g) => g.key)), n = i.pr.number, head7 = f.head.slice(0, 7);
  const cr = f.label["changes-requested"];
  // Told once per application; it comes off when the fix is pushed, and until then the checks below still count.
  if (cr && !seen.has(`label:${n}:${cr.at}`)) {
    const key = `label:${n}:${cr.at}`;
    // His words since the last round he labelled were told (all of them on the first round).
    const since = (i.github ?? []).filter((g) => g.kind === "label").at(-1)?.at ?? "";
    const words = f.said.filter((x) => x.at > since).map((x) => `- ${x.text.trim()}`);
    const notes = [...words, ...f.threads.map((t) => `- ${t}`)].join("\n") || "(no comments: ask Lannon what he wants changed, with ops agent ask)";
    return { act: "send-back", kind: "label", key, why: `Lannon put changes-requested on PR #${n}`, notes };
  }
  const ok = f.label.approved;
  // Stale: put on another head, or before the loop's own last push of this head.
  if (ok && ok.sha && (ok.sha !== f.head || (i.pushed?.sha === f.head && ok.at < i.pushed.at))) return { act: "stale", sha: ok.sha };
  // Told once per head: a reviewer who hasn't looked at the fix yet doesn't send it back again.
  const atHead = holding(f).filter((r) => r.sha === f.head);
  if (atHead.length && !seen.has(`review:${n}:${f.head}`)) {
    const who = atHead.map((r) => r.by).join(", ");
    const red = redOnMain(f);
    const also = [f.ci === "failure" && `- Checks are failing on this head too: ${f.failing.join(", ") || "gh names none"}${red.main.length ? ` (${red.main.join(", ")} fail on main too: not this branch's to fix)` : ""}.`, f.conflict && "- It conflicts with main too: rebase onto origin/main."].filter(Boolean);
    const notes = [...atHead.map((r) => `- ${r.by} asked for changes at ${head7}:\n${(plain(r.body) || "(no summary: see the threads)").replace(/^/gm, "  ")}`), ...f.threads.map((t) => `- ${t}`), ...also].join("\n");
    return { act: "send-back", kind: "review", key: `review:${n}:${f.head}`, why: `${who} requested changes on PR #${n} at ${head7}`, notes };
  }
  let held: Extract<Step, { act: "held" }> | null = null;
  if (f.ci === "failure" && !seen.has(`ci:${n}:${f.head}`)) {
    const red = redOnMain(f), wasHeld = (i.github ?? []).some((g) => g.kind === "held" && g.key.startsWith(`held:${n}:${f.head}:`));
    // Main is red on every check that fails here: not the Builder's. Held while main's next tip still runs.
    if (red.main.length && !red.own.length) held = { act: "held", key: `held:${n}:${f.head}:${f.main!.sha}`, main: f.main!.sha, checks: red.main };
    else if (!(wasHeld && f.main?.ci === "pending")) {
      const notes = [...red.own.map((x) => `- ${x}`), ...red.main.map((x) => `- ${x} fails on main too (${f.main!.sha.slice(0, 7)}): not this branch's to fix`)].join("\n") || "- (gh names no failing check)";
      const after = wasHeld && !red.main.length ? `\n- Main was red on these and is green now${f.main ? ` at ${f.main.sha.slice(0, 7)}` : ""}: rebase onto origin/main first (git fetch origin, git rebase origin/main) and run the checks again; fix only what still fails.` : "";
      return { act: "send-back", kind: "ci", key: `ci:${n}:${f.head}`, why: `checks failed on PR #${n} at ${head7}`, notes: notes + after };
    }
  }
  if (f.conflict && !seen.has(`conflict:${n}:${f.head}`)) return { act: "send-back", kind: "conflict", key: `conflict:${n}:${f.head}`, why: `PR #${n} conflicts with main at ${head7}`, notes: "- Rebase the branch onto origin/main and resolve the conflicts." };
  // Behind: GitHub wants the branch up to date with main. Once per head and main's tip.
  const behind = `behind:${n}:${f.head}:${f.base ?? "?"}`;
  if (f.merge === "behind" && !seen.has(behind)) return { act: "send-back", kind: "behind", key: behind, why: `PR #${n} is behind main at ${head7}${f.base ? ` (main is at ${f.base.slice(0, 7)})` : ""}`, notes: "- Rebase the branch onto origin/main (git fetch origin, git rebase origin/main), run the tests again, and commit nothing else." };
  if (ok && !cr && ok.sha === f.head && autoMerge && f.ci === "success" && f.mergeable && !f.unresolved && f.merge === "clean" && f.decision !== "changes" && !holding(f).length) return { act: "merge", sha: f.head };
  return held ?? { act: "none" };
}

/** The Builder's inbox message for a send-back. */
export const sendBackText = (sub: string, s: Extract<Step, { act: "send-back" }>) =>
  `GitHub sent ${sub} back: ${s.why}.\n\n${s.kind === "label" ? "His review comments, and the open review threads:" : s.kind === "review" ? "The review, and the open review threads (a reviewer's words: check each against the code, fix what still holds):" : "What GitHub says:"}\n${s.notes}\n\nFix these on this branch, commit, update your report, then run the done command again. The Reviewer checks the fix, and Mission Control pushes it to the same PR (Lannon's go-ahead): you never push.`;

// ── gh ───────────────────────────────────────────────────────────────────────

const gh = (args: string[]) => execFileSync("gh", args, { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 << 20 });

/** The facts on one PR now, or null when gh can't say. */
export function prFacts(slug: string, n: number): Facts | null {
  const [o, r] = slug.split("/");
  try { return parseFacts(gh(["api", "graphql", "-f", `query=${Q}`, "-F", `o=${o}`, "-F", `r=${r}`, "-F", `n=${n}`])); } catch { return null; }
}
export function unlabel(slug: string, n: number, label: Label): boolean {
  try { gh(["pr", "edit", String(n), "--repo", slug, "--remove-label", label]); return true; } catch { return false; }
}
/** Squash-merge at exactly this head: GitHub refuses if anything was pushed since. The branch stays (the loop reuses it). */
export function squashMerge(slug: string, n: number, sha: string): boolean {
  try { gh(["pr", "merge", String(n), "--repo", slug, "--squash", "--match-head-commit", sha]); return true; } catch { return false; }
}
/** The gh calls that put the two labels on a repo; `ops labels create` runs them. */
export const createArgs = (slug: string) => (Object.keys(LABELS) as Label[]).map((l) => ["label", "create", l, "--repo", slug, "--color", LABELS[l].color, "--description", LABELS[l].description]);

// ── the switch: auto-merge per repo, off unless Lannon turns it on ──────────

const FILE = () => path.join(OPS_HOME, "review-labels.json");
type Settings = { automerge: string[] };
export const settings = (): Settings => { try { return { automerge: readJson<Partial<Settings>>(FILE()).automerge ?? [] }; } catch { return { automerge: [] }; } };
export const autoMergeOn = (slug: string) => settings().automerge.some((s) => s.toLowerCase() === slug.toLowerCase());
export function setAutoMerge(slug: string, on: boolean): Settings {
  const s = settings();
  s.automerge = [...s.automerge.filter((x) => x.toLowerCase() !== slug.toLowerCase()), ...(on ? [slug] : [])];
  writeJson(FILE(), s);
  return s;
}
