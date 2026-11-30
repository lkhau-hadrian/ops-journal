// An issue's plan, run (gh#221): Mission Control's own GitHub issues have no Jira sub-tasks, no
// shared Reviewer and no stacking (those stay Jira-only, plan-run.ts, plan-desk.ts). On Lannon's
// approval the first step's Builder opens in the issue's worktree on a branch of its own from
// origin/main, issue/<n>-s1-<slug>. When it's built the Builder says so (`ops plan step gh#N S1
// done`) and the box reads "ready for your review"; he reviews it, the PR opens and merges on his
// word, and only then does the next step start, from origin/main again. One at a time.
//
//   issueRun     each started step as a one-item loop, so stepState draws the boxes unchanged
//   issueBoxes   stepState's boxes, with the words only an issue has (ready for your review)
//   noteMerges   each step's PR from GitHub (by branch): open, merged or closed
//   issueNext    the step to start now, if any: an approved plan, everything started merged
//   startStep    makes its branch, records it, wakes its Builder (through the io)
//   stepDone     the Builder's word that its step is built
//
// Pure: git, gh and the windows are handed in. Server only via ops.ts and the heartbeat.
import { newLoop, type Loop } from "./build-loop.ts";
import { log, type Crew } from "./crew.ts";
import { listCriteria } from "./criteria.ts";
import { contextReady, contractOf } from "./plan-run.ts";
import { isIssueKey, issueOf, nextSteps, northHeld, stepState, summarizePlan, type Box, type IssueStep, type Plan, type PlanCrew, type PlanRun, type PlanStep, type PlanSummary, type StepId } from "./plan.ts";

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

/** One step's Builder at a time. */
export const ONE_AT_A_TIME = 1;

type Planned = Crew & { plan: PlanCrew };
/** A step's PR as gh tells it, found by the step's branch. */
export type BranchPr = { number: number; url: string; state: "open" | "merged" | "closed"; merged: string | null };
export type PrOf = (branch: string) => BranchPr | null;

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "");
/** A step's branch: issue/<n>-s1-<its title>, so prs.ts ties its PR to the issue. */
export const issueStepBranch = (n: number, s: Pick<PlanStep, "id" | "title">) => `issue/${n}-${s.id.toLowerCase()}-${slug(s.title)}`;

/** What a step's record says of its PR, with gh's fresher word when there is one. */
function prState(r: IssueStep, prOf?: PrOf): IssueStep["pr"] {
  const g = prOf?.(r.branch);
  if (!g) return r.pr;
  return { number: g.number, url: g.url, ...(g.state === "merged" ? { merged: g.merged ?? r.pr?.merged ?? "" } : {}), ...(g.state === "closed" ? { closed: true } : {}) };
}

/** Each started step as a one-item loop: building, ready (its PR open or not yet), merged, or closed. */
export function issueRun(p: Pick<Plan, "key" | "steps">, c: PlanCrew | undefined, prOf?: PrOf): PlanRun {
  const steps: Record<StepId, Loop> = {};
  for (const [id, r] of Object.entries(c?.issue ?? {})) {
    const s = p.steps.find((x) => x.id === id);
    if (!s) continue;
    const pr = prState(r, prOf);
    const l = newLoop(p.key, { repo: r.worktree, worktree: r.worktree, base: r.base ?? "" }, id);
    const state = pr?.merged !== undefined ? "merged" : pr?.closed ? "closed" : r.done || pr ? "pr-open" : "building";
    l.items.push({ key: s.subtask ?? id, state, queued: r.at, updated: r.done?.at ?? r.at, started: r.at, rounds: [], ...(pr ? { pr: { number: pr.number, url: pr.url, ...(pr.merged !== undefined ? { merged: pr.merged } : {}) } } : {}) });
    steps[id] = l;
  }
  return { steps, stuck: c?.stuck, north: northHeld(c) };
}

/** Every step's box on an issue's plan: stepState's, one Builder at a time, each step waiting for what it's on to merge. */
export function issueBoxes(p: Pick<Plan, "key" | "steps" | "status">, c: PlanCrew | undefined, prOf?: PrOf): Record<StepId, Box> {
  const run = issueRun(p, c, prOf), boxes = stepState(p, run, ONE_AT_A_TIME, "merged");
  const open = Object.keys(run.steps).filter((id) => !["merged", "closed"].includes(run.steps[id].items[0].state));
  for (const [id, b] of Object.entries(boxes)) {
    const i = run.steps[id]?.items[0];
    if (b.state === "approved" && i?.state === "pr-open") boxes[id] = { ...b, word: `ready for your review${i.pr ? ` · PR #${i.pr.number}` : ""}` };
    else if (b.state === "ready" && p.status === "approved" && open.length) boxes[id] = { ...b, word: `next, once ${open.join(", ")} merge${open.length === 1 ? "s" : ""}` };
  }
  return boxes;
}

/** The map's summary of an issue's plan, its boxes from issueBoxes. */
export function issueSummary(p: Plan, c: PlanCrew | undefined, asking: boolean, prOf?: PrOf): PlanSummary {
  const sum = summarizePlan(p, issueRun(p, c, prOf), asking, "merged"), boxes = issueBoxes(p, c, prOf);
  return { ...sum, steps: sum.steps.map((s) => ({ ...s, box: boxes[s.id] })) };
}

/** Each started step's PR, from GitHub: recorded on the step, and its merge logged once. True when anything changed. */
export function noteMerges(c: Planned, prOf: PrOf): boolean {
  let moved = false;
  for (const [id, r] of Object.entries(c.plan.issue ?? {})) {
    const was = JSON.stringify(r.pr ?? null), pr = prState(r, prOf);
    if (JSON.stringify(pr ?? null) === was) continue;
    if (pr?.merged !== undefined && r.pr?.merged === undefined) log(c, `${id}'s PR #${pr.number} merged: the next step of ${c.key}'s plan can start.`);
    else if (pr?.closed && !r.pr?.closed) log(c, `${id}'s PR #${pr.number} was closed without merging: nothing after it starts until Lannon says.`);
    r.pr = pr;
    moved = true;
  }
  return moved;
}

/** The step to start now, or null: only on an approved issue plan, only once every started step has merged, the next whose waits have all merged. */
export function issueNext(p: Plan, c: Planned): StepId | null {
  if (p.status !== "approved" || !isIssueKey(c.key)) return null;
  if (Object.values(c.plan.issue ?? {}).some((r) => r.pr?.merged === undefined)) return null; // one at a time: the one before hasn't merged
  return nextSteps(p, issueRun(p, c.plan), ONE_AT_A_TIME, "merged").start[0] ?? null;
}

/** The world a step starts in: its branch made in the issue's worktree, and its Builder's window. */
export type IssueIo = {
  /** Makes the step's branch from origin/main in the issue's worktree; where, and the commit it starts from. Throws with the reason it can't. */
  branch: (s: PlanStep, branch: string) => { worktree: string; base: string };
  /** Opens the step's Builder with its brief; its window. */
  wake: (s: PlanStep, r: IssueStep) => string | null;
  close?: (surface: string | null) => void;
  /** Why the step can't start yet: a hot file it changes is held by another ticket (hot-files.ts, gh#259). `fresh` the first time it's said. */
  hot?: (s: PlanStep) => { why: string; fresh: boolean } | null;
  /** Why the step's Builder can't be briefed: no context file for the issue (ticket-context.ts, gh#291). It waits, said once. */
  context?: () => string | null;
  now?: () => string;
};

/** Starts the next step, if one may start: its branch, its record (a Change can't rewrite it, P-LAUNCHED), its Builder. The id started, or null. */
export function startStep(c: Planned, p: Plan, io: IssueIo): StepId | null {
  const id = issueNext(p, c);
  if (!id) return null;
  const at = io.now?.() ?? new Date().toISOString();
  const s = p.steps.find((x) => x.id === id)!, branch = issueStepBranch(issueOf(c.key)!, s);
  const held = io.hot?.(s);
  if (held) { if (held.fresh) log(c, `${id} of ${c.key}'s plan ${held.why}`); return null; }
  if (!contextReady(c, io.context, at)) return null;
  let where: { worktree: string; base: string };
  try { where = io.branch(s, branch); } catch (e) {
    (c.plan.stuck ??= {})[id] = `its branch couldn't be made: ${(e as Error).message.slice(0, 200)}`;
    log(c, `${id} of ${c.key}'s plan couldn't start: ${c.plan.stuck[id]}`);
    return null;
  }
  if (c.plan.stuck?.[id]) delete c.plan.stuck[id];
  // The steps before it have merged: their Builders' windows close (the worktree has moved on to this branch).
  for (const r of Object.values(c.plan.issue ?? {})) if (r.surface) { io.close?.(r.surface); r.surface = null; }
  const r: IssueStep = { branch, worktree: where.worktree, base: where.base, at };
  (c.plan.issue ??= {})[id] = r;
  (c.plan.started ??= {})[id] = { at, revision: p.revision, step: s };
  log(c, `Step ${id} of ${c.key}'s plan started: "${s.title.slice(0, 120)}" on ${branch}, from origin/main${s.depends_on.length ? ` (${s.depends_on.join(", ")} merged)` : ""}.`);
  try { r.surface = io.wake(s, r); } catch (e) { log(c, `${id}'s Builder couldn't be woken: ${(e as Error).message.slice(0, 200)}. ops launch ${c.key} opens it again.`); }
  return id;
}

/** `ops plan step gh#N S1 done --summary "…"` (its Builder): the step is built and ready for Lannon's review. */
export function stepDone(c: Planned, id: StepId, summary: string, at = new Date().toISOString()): IssueStep {
  const r = c.plan.issue?.[id] ?? refuse(`${id} hasn't started: only the step its Builder is on can be done`);
  if (r.pr?.merged !== undefined) refuse(`${id} has merged already`);
  if (!summary.trim()) refuse(`say what you built: --summary "<one line>"`);
  r.done = { at, summary: summary.trim().slice(0, 400) };
  log(c, `${c.key}'s Builder says ${id} is built: ${r.done.summary} It's ready for Lannon's review; the next step starts once its PR merges.`);
  return r;
}

/** The step Builder's first message: what it builds and to which criteria, who waits on it, how it hands the step back. */
export function stepBrief(o: { n: number; title: string; url: string; p: Plan; s: PlanStep; r: IssueStep; ops: string; context: string[]; checklist?: string[] }): string {
  const { n, p, s, r } = o;
  const after = p.steps.filter((x) => x.depends_on.includes(s.id));
  return [
    `You're the Builder for step ${s.id} of Mission Control's GitHub issue #${n}: "${o.title}". Lannon approved its plan r${p.revision}; this step is "${s.title}". Build this step and nothing else: the steps after it start one at a time, each once the step before it has merged.`,
    "", o.url,
    "", `- Your worktree is ${r.worktree}, on branch ${r.branch}, made from origin/main for this step alone.`,
    ...(s.changes.length ? [`- It changes: ${s.changes.join(", ")}.`] : []),
    ...(after.length ? [`- ${after.map((x) => `${x.id} ("${x.title}")`).join(", ")} wait${after.length === 1 ? "s" : ""} on it: keep its interfaces to what the plan says.`] : []),
    "", "Its acceptance criteria and do-not-touch (Lannon reviews its PR against each, pass, fail or n/a):", ...listCriteria(contractOf(s, r.at).criteria),
    ...(o.checklist ?? []),
    ...o.context,
    "", `When it's built and every criterion passes, run: ${o.ops} plan step gh#${n} ${s.id} done --summary "<what you built, one line>"`,
    "Then tell Lannon in a few lines, with each criterion and what shows it met. Its box on the map then reads \"ready for your review\".",
    "Never git commit unless Lannon says so: he reviews every diff in GitHub Desktop first, and the PR opens and merges on his word.",
    "", `Start by saying in two lines what ${s.id} needs, then build it.`,
  ].join("\n");
}

/** Looks steps' PRs up in a list of gh's (prs.ts Pr): by branch, a merged one first, then the newest. */
export function prsByBranch(prs: { number: number; url: string; branch: string; state: BranchPr["state"]; merged: string | null; created: string }[]): PrOf {
  return (branch) => {
    const x = prs.filter((q) => q.branch === branch).sort((a, b) => Number(b.state === "merged") - Number(a.state === "merged") || b.created.localeCompare(a.created))[0];
    return x ? { number: x.number, url: x.url, state: x.state, merged: x.merged } : null;
  };
}
