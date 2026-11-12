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
// Red checks on the head and a conflict with the base reach the Builder the same way. Each
// fact is told once: keyed by (PR, kind, label application or head commit). One gh call per
// open PR per beat. Facts only; no model reads or writes any of it. Server only.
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
};

const Q = `query($o:String!,$r:String!,$n:Int!){viewer{login} repository(owner:$o,name:$r){pullRequest(number:$n){
state mergeable headRefOid labels(first:30){nodes{name}}
commits(last:1){nodes{commit{statusCheckRollup{state contexts(first:60){nodes{__typename ... on CheckRun{name conclusion} ... on StatusContext{context state}}}}}}}
reviewThreads(first:100){nodes{isResolved comments(first:1){nodes{author{login} path line body}}}}
reviews(last:30){nodes{author{login} body submittedAt}} comments(last:50){nodes{author{login} body createdAt}}
timelineItems(itemTypes:[LABELED_EVENT,UNLABELED_EVENT,PULL_REQUEST_COMMIT,HEAD_REF_FORCE_PUSHED_EVENT],last:100){nodes{__typename
... on LabeledEvent{createdAt label{name}} ... on UnlabeledEvent{createdAt label{name}}
... on PullRequestCommit{commit{oid}} ... on HeadRefForcePushedEvent{afterCommit{oid}}}}}}}`;

type Who = { author?: { login?: string } | null };
type Raw = { data: { viewer: { login: string }; repository: { pullRequest: {
  state: string; mergeable: string; headRefOid: string; labels: { nodes: { name: string }[] };
  commits: { nodes: { commit: { statusCheckRollup: { state: string; contexts: { nodes: { name?: string; conclusion?: string | null; context?: string; state?: string }[] } } | null } }[] };
  reviewThreads: { nodes: { isResolved: boolean; comments: { nodes: (Who & { path?: string; line?: number | null; body: string })[] } }[] };
  reviews: { nodes: (Who & { body: string; submittedAt: string })[] }; comments: { nodes: (Who & { body: string; createdAt: string })[] };
  timelineItems: { nodes: { __typename: string; createdAt?: string; label?: { name: string }; commit?: { oid: string }; afterCommit?: { oid: string } | null }[] };
} } } };

const BAD = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"];

/** gh's GraphQL answer as the facts a beat acts on. */
export function parseFacts(json: string): Facts {
  const { viewer, repository: { pullRequest: p } } = (JSON.parse(json) as Raw).data;
  const roll = p.commits.nodes[0]?.commit.statusCheckRollup ?? null;
  const failing = (roll?.contexts.nodes ?? []).filter((c) => BAD.includes((c.conclusion ?? c.state ?? "").toUpperCase())).map((c) => c.name ?? c.context ?? "check");
  const ci: Facts["ci"] = !roll ? null : roll.state === "SUCCESS" ? "success" : roll.state === "FAILURE" || roll.state === "ERROR" || failing.length ? "failure" : "pending";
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
  return {
    state: p.state === "MERGED" ? "merged" : p.state === "CLOSED" ? "closed" : "open",
    head: p.headRefOid, conflict: p.mergeable === "CONFLICTING", mergeable: p.mergeable === "MERGEABLE", ci, failing,
    unresolved: p.reviewThreads.nodes.filter((t) => !t.isResolved).length,
    label: on,
    said: [...p.comments.nodes.filter(mine).map((x) => ({ at: x.createdAt, text: x.body })), ...p.reviews.nodes.filter(mine).map((x) => ({ at: x.submittedAt, text: x.body }))]
      .filter((x) => x.text.trim()).sort((a, b) => a.at.localeCompare(b.at)),
    threads: p.reviewThreads.nodes.filter((t) => !t.isResolved).flatMap((t) => t.comments.nodes.slice(0, 1).map((c) => `${c.path ?? "?"}${c.line ? `:${c.line}` : ""}: ${c.body.trim()} (${c.author?.login ?? "?"})`)),
  };
}

export type Step =
  | { act: "none" }
  | { act: "send-back"; kind: "label" | "ci" | "conflict"; key: string; why: string; notes: string }
  | { act: "stale"; sha: string }
  | { act: "merge"; sha: string };

/**
 * What a beat does about an open PR, in the order that matters: Lannon's changes-requested
 * label, then a stale approval, then red checks or a conflict (both the Builder's), then a
 * merge on his approval. A fact already told (its key on the item) is never told again.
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
  if (f.ci === "failure" && !seen.has(`ci:${n}:${f.head}`)) return { act: "send-back", kind: "ci", key: `ci:${n}:${f.head}`, why: `checks failed on PR #${n} at ${head7}`, notes: f.failing.map((x) => `- ${x}`).join("\n") || "- (gh names no failing check)" };
  if (f.conflict && !seen.has(`conflict:${n}:${f.head}`)) return { act: "send-back", kind: "conflict", key: `conflict:${n}:${f.head}`, why: `PR #${n} conflicts with main at ${head7}`, notes: "- Rebase the branch onto origin/main and resolve the conflicts." };
  if (ok && !cr && ok.sha === f.head && autoMerge && f.ci === "success" && f.mergeable && !f.unresolved) return { act: "merge", sha: f.head };
  return { act: "none" };
}

/** The Builder's inbox message for a send-back. */
export const sendBackText = (sub: string, s: Extract<Step, { act: "send-back" }>) =>
  `GitHub sent ${sub} back: ${s.why}.\n\n${s.kind === "label" ? "His review comments, and the open review threads:" : "What GitHub says:"}\n${s.notes}\n\nFix these on this branch, commit, update your report, then run the done command again. The Reviewer checks the fix, and Mission Control pushes it to the same PR (Lannon's go-ahead): you never push.`;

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
