// The build loop on a Jira ticket: two seats, Builder and Reviewer, that stay for the life
// of the ticket, and the sub-tasks as items moving through one cycle:
//
//   next item ──▶ building ──▶ in review ──┬── approved ──▶ pr-open ──▶ (Lannon merges) ──▶ merged
//                    ▲                     │                │
//                    └──── changes ◀───────┴────────────────┘  review fixes land on the same branch and PR:
//                                                              GitHub sends an open PR back too (#79)
//
// A seat is a role with a stable id (seat:<KEY>:builder), one branch and one worktree for
// the whole ticket (agent/<KEY>), and a history. The Claude session filling it can be
// opened, resumed or replaced; the seat, branch and worktree stay. Reviewer and builder
// never share a session. One item at a time: the branch is shared, so the queue holds the
// rest in Jira rank order. An item leaves the loop only when its PR merges (or it's closed
// as already done); "PR opened" is a state, never the end, so fixes can still land.
//
// This replaces fresh agents per sub-task (ENTAPPS-221: 14 agents for 5 sub-tasks, 27 Oct);
// the old crew records are read as the seats' history, nothing on disk is rewritten.
// Stored in the ticket's crew file (~/.ops/crew/<KEY>.json) as `loop`, read and written only
// through crew.ts's readCrew/saveCrew, by the CLI and the heartbeat alike. One writer per
// fact: only loop-beat marks an item merged (it asks GitHub); the CLI never does. Pure rules here.
// (src/lib/loop.ts is V1's ticket loop step, unrelated.)
import type { Ask } from "./ask.ts";
import type { Crew, Worker } from "./crew.ts";
import type { Contract, Criterion, Score } from "./criteria.ts";
import type { Triage, Triaged } from "./triage.ts";
import type { Unpushed } from "./unpushed.ts";
import type { Follow } from "./follow-main.ts";
// Client-safe: no node imports here. The map widget and the workspace grid import this module.
const now = () => new Date().toISOString();

export type SeatRole = "builder" | "reviewer";
export type ItemState =
  | "queued" // waiting its turn on the ticket's branch
  | "building" // the builder is on it
  | "in review" // the builder said done; the reviewer is looking
  | "changes" // the reviewer sent it back; the same builder works the notes
  | "pr-open" // approved and its PR is open; the branch and worktree stay until it merges
  | "merged" // GitHub reports the PR merged; it has left the loop
  | "closed"; // nothing to merge (already done elsewhere); its report is the record

/** The states an item is in while it's in the loop (not merged or closed). */
export const IN_LOOP: ItemState[] = ["queued", "building", "in review", "changes", "pr-open"];
/** The states that hold the branch: exactly one item may be in one of these at a time. */
export const HOLDS_BRANCH: ItemState[] = ["building", "in review", "changes", "pr-open"];

/** A fact from the PR, keyed so it's acted on once: Lannon's label, red checks, a conflict; or a step taken: a push, a stale label off, a merge. */
export type GithubEvent = { at: string; key: string; kind: "label" | "review" | "ci" | "conflict" | "behind" | "pushed" | "stale" | "merged" | "merge-failed" | "held"; text: string; sha?: string };
/** The kinds that send an open PR back to the Builder. */
export const SENT_BACK: GithubEvent["kind"][] = ["label", "review", "ci", "conflict", "behind"];

/** A review round: the verdict, the free notes, and (when the sub-task has criteria) the sheet scored against the commit reviewed (criteria.ts). */
export type Round = { n: number; at: string; verdict: "approved" | "changes"; notes?: string; criteria?: Score[]; head?: string };

export type Item = {
  key: string; // the sub-task
  state: ItemState;
  queued: string; // when it entered the queue
  updated: string;
  started?: string; // when the builder first took it
  rounds: Round[]; // every review round, in order
  summary?: string; // what the builder says it did
  tests?: string; // what the builder says it ran, and the result
  question?: string; // what the builder is asking Lannon
  ask?: Ask; // the question in full: options, recommendation, default and its time (ask.ts)
  asked?: string; // when it asked
  waiting?: { on: "question" | "approval"; since: string; day?: number; asked?: string }; // what waits on Lannon and the last day it was raised again (quiet.ts waitStep)
  quiet?: { lastMove: string; nudged?: string; stuck?: string; untyped?: { since: string; why: string } }; // stuck detection (quiet.ts): when it last moved, and what was done about the quiet
  dialog?: Partial<Record<"builder" | "reviewer" | "lead", { kind: "permission" | "trust" | "login"; text: string; since: string; pinged?: string }>>; // the dialog each seat's window is stopped at (quiet.ts dialogStep)
  verdict?: { ready: boolean; why: string; evidence: string[] }; // the task lead's, on approval
  report?: string; // the delivery report's folder, once the builder says done
  pr?: { number: number; url: string; merged?: string }; // its pull request, and when GitHub said merged
  pushed?: { at: string; sha?: string }; // when Mission Control last pushed the branch to its PR
  github?: GithubEvent[]; // what GitHub said about its PR and what was done about it (review-labels.ts), each fact once
  unpushed?: Unpushed; // commits or files in its worktree that its open PR doesn't have yet, and when the task lead was told (unpushed.ts, gh#414)
  follow?: Follow; // main moved under its open PR: the rebase tried, and pushed, asked of Lannon, or back with its Builder (follow-main.ts, gh#415)
  because?: string; // Lannon's words it was queued on, when the task lead queued it
  contract?: Contract; // its acceptance criteria and do-not-touch, read from the sub-task (criteria.ts)
  checklist?: { repo: string; version: string; criteria: Criterion[] }; // the CodeRabbit checklist its Reviewer's brief carried (coderabbit.ts Stamp): approve marks each line
  legacy?: boolean; // folded in from the old per-agent crew records
  triage?: Triage; // stuck, blocked or sent back twice: open with the task lead (triage.ts, gh#172)
  triaged?: Triaged[]; // every triage settled on it, with its cause, for the scoreboard
  rewrite?: { at: string; wording?: string }; // the task lead's rewrite of the sub-task, from a triage
  split?: string[]; // the smaller sub-tasks a triage split it into
  reviewerDown?: { msg: string; at: string; failed?: string }; // a resubmission sat unread with no live Reviewer (gh#413): the inbox file, when the beat found it, and when its wake failed
  stale?: { head: string; was: string; at: string; caught: boolean }; // a head pushed to origin past its approved round's (gh#446): the approval doesn't hold until the Reviewer looks again
  builderDown?: { msg: string; at: string; failed?: string }; // the same for the Builder's unread work (gh#442)
  pushRefused?: { head: string; at: string; why: string }; // an approved fix that couldn't go to its open PR at this head, and the task lead was told (gh#425)
  autoPr?: { head: string; at: string; why: string; held?: boolean }; // the heartbeat's PR open for this head was refused and the task lead told, or it's held (a stacked step's base not merged) (gh#425)
};

export type Seat = {
  id: string; // seat:<KEY>:builder
  role: SeatRole;
  branch: string; // agent/<KEY>, the ticket's one branch
  worktree: string; // where it works (the reviewer reads the builder's worktree)
  repo: string;
  surface: string | null; // wezterm:<pane>, the window it runs in
  session?: string; // the Claude session id filling the seat now
  history: { item: string; at: string; what: string; agent?: string }[]; // what passed through this seat
};

export type Loop = {
  branch: string;
  worktree: string;
  repo: string;
  base: string; // the commit the branch started from, for the review diff
  seats: { builder: Seat; reviewer: Seat };
  items: Item[]; // queue order: the current item first, then the queue in Jira rank order, then what left
};

/** The seat id for a ticket's role. */
export const seatId = (key: string, role: SeatRole) => `seat:${key}:${role}`;
/** The ticket's one branch. */
export const loopBranch = (key: string) => `agent/${key.toLowerCase()}`;

/** A planned ticket's step (gh#174): its own branch, agent/<key>-s<n> (agent/<key>/s<n> would clash with the ref agent/<key>). */
export const stepBranch = (key: string, step: string) => `${loopBranch(key)}-${step.toLowerCase()}`;
/** A step's seat id: seat:<KEY>:S<n>:builder. */
export const stepSeatId = (key: string, step: string, role: SeatRole) => `seat:${key}:${step}:${role}`;

/** A fresh loop for a ticket, on its branch and worktree. `step` names a planned ticket's step: its own branch and seat ids; without it, as always. */
export function newLoop(key: string, where: { repo: string; worktree: string; base: string }, step?: string): Loop {
  const branch = step ? stepBranch(key, step) : loopBranch(key);
  const seat = (role: SeatRole): Seat => ({ id: step ? stepSeatId(key, step, role) : seatId(key, role), role, branch, worktree: where.worktree, repo: where.repo, surface: null, history: [] });
  return { branch, worktree: where.worktree, repo: where.repo, base: where.base, seats: { builder: seat("builder"), reviewer: seat("reviewer") }, items: [] };
}

/** Whether an item holds the loop's branch. A legacy item never does: its commits are on its
 *  own old branch, so settling it never touches the loop's worktree. */
export const holdsBranch = (i: Item) => !i.legacy && HOLDS_BRANCH.includes(i.state);
/** The item on the branch now, if any. */
export const current = (l: Loop) => l.items.find(holdsBranch);
/** The items still waiting their turn, in order. Legacy items are never queued (they're never rebuilt). */
export const queued = (l: Loop) => l.items.filter((i) => i.state === "queued" && !i.legacy);
/** The legacy item an old agent still holds (working, review, changes), if any: the ticket stays on the old path while it does. */
export const legacyInFlight = (l: Loop) => l.items.find((i) => i.legacy && ["building", "in review", "changes"].includes(i.state));
/** The items that left the loop. */
export const left = (l: Loop) => l.items.filter((i) => !IN_LOOP.includes(i.state));
export const find = (l: Loop, key: string) => l.items.find((i) => i.key.toLowerCase() === key.toLowerCase());

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

/** Adds a sub-task to the loop. It starts at once if nothing holds the branch, else it queues. */
export function enqueue(l: Loop, key: string, because?: string, at = now()): Item {
  const have = find(l, key);
  if (have && IN_LOOP.includes(have.state)) refuse(`${key} is already in the loop (${have.state})`);
  if (have) refuse(`${key} already went through the loop (${have.state}); hand the follow-on as a new sub-task`);
  const item: Item = { key, state: current(l) || legacyInFlight(l) ? "queued" : "building", queued: at, updated: at, rounds: [], ...(because ? { because } : {}) };
  if (item.state === "building") item.started = at;
  l.items.push(item);
  return item;
}

/** Why a sub-task can't start on the branch now, or null if it can: the current item names what's in the way. */
export function startRefusal(l: Loop, key: string): string | null {
  const old = legacyInFlight(l);
  if (old && old.key !== key) return `${old.key} is still held by an old agent on its own branch (${old.state}); ${key} waits until it finishes or is stopped`;
  const c = current(l);
  if (!c || c.key === key) return null;
  return c.state === "pr-open"
    ? `${c.key}'s PR #${c.pr?.number ?? "?"} is open and not merged yet: the branch is still its. Merge it, or close ${c.key}, and ${key} starts`
    : `${c.key} is ${c.state} on the branch; ${key} waits in the queue`;
}

/** The builder says it's done: the item goes to review. */
export function done(l: Loop, key: string, what: Pick<Item, "summary" | "tests" | "report">, at = now()): Item {
  const i = find(l, key) ?? refuse(`${key} isn't in the loop`);
  // A fix on an open PR after its approval (ENTAPPS-839 on #219, 1 Dec: CodeRabbit's Minors in a body its later approval didn't clear):
  // a new round for the Reviewer, the old approval no longer holding, instead of a refusal.
  if (i.state === "pr-open" && i.pr && !i.pr.merged) (i.github ??= []).push({ at, key: `self:${at}`, kind: "review", text: "The Builder handed in a fix on the open PR after its approval: the Reviewer checks it." } as GithubEvent);
  else if (i.state !== "building" && i.state !== "changes") refuse(`${key} is ${i.state}; only the item being built can be done`);
  Object.assign(i, what, { state: "in review", updated: at, question: undefined, ask: undefined, stale: undefined });
  return i;
}

/** The reviewer's verdict: approved opens the way to a PR; changes sends it back to the same builder with notes. */
export function review(l: Loop, key: string, verdict: Round["verdict"], notes: string | undefined, at = now(), sheet: Pick<Round, "criteria" | "head"> = {}): Item {
  const i = find(l, key) ?? refuse(`${key} isn't in the loop`);
  if (i.state !== "in review") refuse(`${key} is ${i.state}; review it once the builder says done`);
  i.rounds.push({ n: i.rounds.length + 1, at, verdict, ...(notes ? { notes } : {}), ...(sheet.criteria?.length ? { criteria: sheet.criteria } : {}), ...(sheet.head ? { head: sheet.head } : {}) });
  // Approved stays "in review" until the task lead opens the PR (openPr); changes goes back to the same builder.
  if (verdict === "changes") i.state = "changes";
  i.updated = at; i.stale = undefined; // a new round is of the head the Reviewer looked at
  return i;
}

/** GitHub sent it back after its last review round: that round's approval no longer holds (ENTAPPS-746 S1, 30 Nov). */
export const sentBackSince = (i: Item) => { const last = i.rounds.at(-1)?.at ?? ""; return (i.github ?? []).some((g) => SENT_BACK.includes(g.kind) && g.at > last); };
/** Whether the item is approved and waiting for its PR: its last round approved it, GitHub hasn't sent it back since, and no head was pushed past the approved one (stale, gh#446). */
export const approved = (i: Item) => i.state === "in review" && i.rounds.at(-1)?.verdict === "approved" && !sentBackSince(i) && !i.stale;
/** The folder an item's PR screenshots are committed to on the branch (loop-pr.ts commitPrAssets). */
export const prAssetsDir = (key: string) => `docs/pr-assets/${key.toLowerCase()}/`;
/** The last verdict no longer holds: the branch moved past the commit it reviewed (JR-2), unless every file touched since (`since`) is in the item's own prAssetsDir. */
export const staleReview = (i: Item, head: string | null | undefined, since?: string[] | null) => { const h = i.rounds.at(-1)?.head; return !!(h && head && h !== head) && !(since?.length && since.every((f) => f.startsWith(prAssetsDir(i.key)))); };

/** The task lead opened the PR: the item is pr-open, the branch and worktree stay. */
export function openPr(l: Loop, key: string, pr: { number: number; url: string }, verdict?: Item["verdict"], at = now()): Item {
  const i = find(l, key) ?? refuse(`${key} isn't in the loop`);
  if (!approved(i)) refuse(`${key} is ${i.state}${i.rounds.at(-1) ? ` (last review: ${i.rounds.at(-1)!.verdict})` : ""}; open its PR after the review approves it`);
  Object.assign(i, { state: "pr-open", pr, updated: at, ...(verdict ? { verdict } : {}) });
  return i;
}

/** GitHub sent an open PR back (Lannon's changes-requested label, a reviewer's changes requested, red checks, a conflict, behind main): the same builder fixes it on the same PR. */
export function sentBack(l: Loop, key: string, e: Omit<GithubEvent, "at">, at = now()): Item {
  const i = find(l, key) ?? refuse(`${key} isn't in the loop`);
  if (i.state !== "pr-open" || !i.pr) refuse(`${key} is ${i.state}; only an open PR is sent back from GitHub`);
  if (i.github?.some((g) => g.key === e.key)) refuse(`${key} was already sent back for that (${e.key})`);
  (i.github ??= []).push({ ...e, at });
  Object.assign(i, { state: "changes", updated: at });
  return i;
}

/** The reviewed fix was pushed to the item's open PR: it's pr-open again. */
export function repushed(l: Loop, key: string, sha: string, at = now()): Item {
  const i = find(l, key) ?? refuse(`${key} isn't in the loop`);
  const pr = i.pr;
  if (!approved(i) || !pr || pr.merged) return refuse(`${key} is ${i.state}; push a fix once the review approves it and its PR is open`);
  (i.github ??= []).push({ at, key: `pushed:${pr.number}:${sha}`, kind: "pushed", text: `Pushed the reviewed fix to PR #${pr.number} at ${sha.slice(0, 7)}.`, sha });
  Object.assign(i, { state: "pr-open", pushed: { at, sha }, updated: at });
  return i;
}

/** GitHub reports the PR merged: the item leaves the loop, and the next queued item starts. Returns the item that started, if any. */
export function merged(l: Loop, key: string, at = now()): { item: Item; next: Item | null } {
  const i = find(l, key) ?? refuse(`${key} isn't in the loop`);
  if (i.state !== "pr-open") refuse(`${key} is ${i.state}; only an open PR can merge`);
  i.state = "merged"; i.updated = at; if (i.pr) i.pr.merged = at;
  return { item: i, next: i.legacy ? null : startNext(l, at) }; // a legacy merge frees nothing: its branch was never the loop's
}

/** Nothing to merge (already done elsewhere): the item leaves the loop with its report as the record. */
export function close(l: Loop, key: string, at = now()): { item: Item; next: Item | null } {
  const i = find(l, key) ?? refuse(`${key} isn't in the loop`);
  if (!IN_LOOP.includes(i.state)) refuse(`${key} already left the loop (${i.state})`);
  const held = HOLDS_BRANCH.includes(i.state);
  i.state = "closed"; i.updated = at;
  return { item: i, next: held ? startNext(l, at) : null };
}

/** Starts the first queued item if nothing holds the branch. */
export function startNext(l: Loop, at = now()): Item | null {
  if (current(l) || legacyInFlight(l)) return null; // an old agent's work on its own branch must finish first
  const n = queued(l)[0]; // never a legacy item
  if (!n) return null;
  n.state = "building"; n.started = at; n.updated = at;
  return n;
}

/** Reorders the queue: `key` goes before `before` (or to the end). Only queued items move. */
export function reorder(l: Loop, key: string, before?: string) {
  const i = find(l, key) ?? refuse(`${key} isn't in the loop`);
  if (i.state !== "queued") refuse(`${key} is ${i.state}; only a queued item can be reordered`);
  l.items.splice(l.items.indexOf(i), 1);
  const at = before ? l.items.findIndex((x) => x.key === before && x.state === "queued") : -1;
  if (before && at < 0) refuse(`${before} isn't queued`);
  l.items.splice(at < 0 ? l.items.length : at, 0, i);
}

/** Why a PR can't be opened against main from this branch, or null: a branch based on an unmerged PR would stack (see LITT #82, which merged into a stale base). */
export function prBaseRefusal(baseIsMainAncestor: boolean, basedOn: { branch: string; pr?: number } | null): string | null {
  if (baseIsMainAncestor) return null;
  const on = basedOn ? ` (${basedOn.branch}${basedOn.pr ? `, PR #${basedOn.pr}` : ""})` : "";
  return `this branch is based on work that isn't on main yet${on}. A PR is always opened against main; rebase the branch onto origin/main first, or merge the PR it builds on`;
}

// ── the old crew records as the seats' history ───────────────────────────────

const AGENT_TO_ITEM: Record<Worker["state"], ItemState> = {
  working: "building", "needs-you": "building", review: "in review", changes: "changes", approved: "in review",
  merged: "merged", stopped: "closed", finished: "closed", closed: "closed",
};

/**
 * The per-agent crew records (Agent 1 … Agent 14) folded into two seats: every worker's
 * sub-task is an item that went through the builder seat, every reviewer a round on it.
 * A sub-task handled by several agents (a stopped worker, then a fresh one) is one item,
 * its state the latest worker's. Marked legacy; nothing on disk changes.
 *
 * Legacy rules (28 Oct: the first fold demoted ENTAPPS-284, shipped as #79, to queued, and
 * one beat would have rebuilt it): a legacy item with a PR is never queued and never rebuilt,
 * it's pr-open until GitHub says merged or closed; a legacy item never holds the loop's
 * branch (holdsBranch), its commits are on its own old branch; one whose last worker stopped
 * or finished with no PR is closed (history); one an old agent still holds keeps that agent's
 * state, and the ticket stays on the old path while it does (legacyInFlight, oldPathHolds).
 */
export function fromWorkers(key: string, workers: Worker[], where?: { repo: string; worktree: string; base: string }): Loop {
  const first = workers.find((w) => w.role === "worker");
  // No `where`: the ticket's own branch and worktree don't exist yet (the first hand on the loop makes
  // them), so only the repo is known; an old agent's worktree is its own, not the loop's.
  const l = newLoop(key, where ?? { repo: first?.repo ?? "", worktree: "", base: "" });
  if (!workers.length) return l;
  const bySub = new Map<string, Worker[]>();
  for (const w of workers) (bySub.get(w.subtask) ?? bySub.set(w.subtask, []).get(w.subtask)!).push(w);
  for (const [sub, ws] of bySub) {
    const builders = ws.filter((w) => w.role === "worker"), reviewers = ws.filter((w) => w.role === "reviewer");
    const last = builders.at(-1) ?? ws.at(-1)!;
    const item: Item = {
      key: sub, legacy: true, state: builders.length ? AGENT_TO_ITEM[last.state] : "closed",
      queued: ws[0].started, started: builders[0]?.started, updated: last.updated,
      rounds: reviewers.map((r, n) => ({ n: n + 1, at: r.updated, verdict: legacyVerdict(r, n === reviewers.length - 1 && builders.some((b) => b.state === "approved" || b.state === "merged")), ...(r.notes ? { notes: r.notes } : {}) })),
      ...(last.summary ? { summary: last.summary } : {}), ...(last.tests ? { tests: last.tests } : {}), ...(last.question ? { question: last.question } : {}), ...(last.ask ? { ask: last.ask } : {}),
      ...(last.verdict ? { verdict: last.verdict } : {}), ...(last.report ? { report: last.report } : {}), ...(last.pr ? { pr: last.pr } : {}),
    };
    // An old merged record meant "PR open" as much as "merged" (the worktree went when the PR
    // opened). Without a merged date it can't be told apart here; the watcher settles it.
    if (item.state === "merged" && item.pr && !item.pr.merged) item.state = "pr-open";
    // Nothing to merge and nobody on it: history, not work to redo.
    if (item.state === "merged" && !item.pr) item.state = "closed";
    l.items.push(item);
    for (const b of builders) l.seats.builder.history.push({ item: sub, at: b.started, what: `${b.name} built it (${b.state}) on ${b.branch}`, agent: b.id });
    for (const r of reviewers) l.seats.reviewer.history.push({ item: sub, at: r.started, what: `${r.name} reviewed it (${r.state})`, agent: r.id });
  }
  l.items.sort((a, b) => a.queued.localeCompare(b.queued));
  // Legacy items never hold the loop's branch and are never queued, so none is demoted here:
  // each keeps its own state (pr-open until GitHub settles it; an old agent's state while it
  // holds the work). The watcher settles pr-open legacy items without touching the worktree.
  return l;
}

/** An old reviewer's verdict: its notes say it when they start "Approve"/"Changes" (the old command's wording); else approved only for the last round of work that went on to ship. */
function legacyVerdict(r: Worker, lastAndShipped: boolean): Round["verdict"] {
  const first = (r.notes ?? "").trim().split(/[\s.:,]/)[0].toLowerCase();
  if (first.startsWith("approve")) return "approved";
  if (first.startsWith("change")) return "changes";
  return r.state === "finished" && lastAndShipped ? "approved" : "changes";
}

/** The loop a crew file holds, or one folded from its old records. */
export function loopOf(c: Crew & { loop?: Loop }): Loop {
  return c.loop ?? fromWorkers(c.key, c.workers);
}

/** One line per item, for the CLI. */
export function render(l: Loop): string {
  const L = [`${l.branch} · ${l.worktree || "no worktree yet"}`];
  const c = current(l);
  L.push(c ? `  on the branch: ${c.key} · ${c.state}${c.stale ? " (stale)" : ""}${c.pr ? ` · PR #${c.pr.number}` : ""}${c.rounds.length ? ` · review round ${c.rounds.length}` : ""}` : "  the branch is free");
  const q = queued(l);
  if (q.length) L.push(`  queued: ${q.map((i) => i.key).join(" → ")}`);
  const gone = left(l);
  if (gone.length) L.push(`  left the loop: ${gone.filter((i) => i.state === "merged").length} merged, ${gone.filter((i) => i.state === "closed").length} closed`);
  return L.join("\n");
}

// ── what the map and the workspace show ──────────────────────────────────────

/** The ring's four stations. An item's state puts its marker on one; merged/closed have left the ring. */
export type Stage = "build" | "review" | "fix" | "pr";
export const STAGES: { id: Stage; label: string }[] = [{ id: "build", label: "Build" }, { id: "review", label: "Review" }, { id: "fix", label: "Fix" }, { id: "pr", label: "PR" }];
export function stageOf(state: ItemState): Stage | null {
  switch (state) {
    case "building": return "build";
    case "in review": return "review";
    case "changes": return "fix";
    case "pr-open": return "pr";
    default: return null; // queued hasn't entered; merged and closed have left
  }
}

/** A seat as the map shows it: its window and session read together (agents-live), not the card. */
export type SeatState = "live" | "idle" | "waiting" | "dead-auth" | "ended" | "off";
export type SeatView = {
  role: SeatRole; state: SeatState; item: string | null; lastSaid: string; since: string | null; session: string | null;
  /** On the old path, the seat is the newest agent record: its name ("Agent 14") and the chat to open. */
  agent?: string | null; chat?: { ticketId: string; segmentId: string } | null;
};

/** The loop in one line per part, for a task lead's card: enough to draw the widget without another call. */
export type LoopSummary = {
  branch: string;
  /** True once the ticket is on the loop (its crew file has one); false while its old agents still run the old path. */
  onLoop: boolean;
  /** The item on the ring: the loop's branch holder, or on the old path the legacy item an old agent still holds. */
  current: { key: string; state: ItemState; stage: Stage | null; round: number; lastVerdict: Round["verdict"] | null; pr: { number: number; url: string } | null; legacy?: boolean } | null;
  queued: string[]; // keys, in order
  merged: number;
  closed: number;
  seats: Record<SeatRole, SeatView>;
};

/** The item the ring shows: the loop's branch holder, else the legacy item an old agent holds, else a legacy PR still open. */
export const onRing = (l: Loop) => current(l) ?? legacyInFlight(l) ?? l.items.find((i) => i.legacy && i.state === "pr-open");

export function summarize(l: Loop, seats: Record<SeatRole, SeatView>, onLoop = true): LoopSummary {
  const c = onRing(l);
  return {
    branch: l.branch,
    onLoop,
    current: c ? { key: c.key, state: c.state, stage: stageOf(c.state), round: c.rounds.length, lastVerdict: c.rounds.at(-1)?.verdict ?? null, pr: c.pr ? { number: c.pr.number, url: c.pr.url } : null, ...(c.legacy ? { legacy: true } : {}) } : null,
    queued: queued(l).map((i) => i.key),
    merged: l.items.filter((i) => i.state === "merged").length,
    closed: l.items.filter((i) => i.state === "closed").length,
    seats,
  };
}
