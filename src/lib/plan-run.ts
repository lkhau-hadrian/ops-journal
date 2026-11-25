// A planned ticket's steps, running (gh#174 piece 4, docs/plans-on-the-map.md §4): each step is its
// own one-item build loop (build-loop.ts) on branch agent/<key>-s<n> in worktree <repo>-<key>-s<n>,
// with its own Builder seat, run by the same loop-cli commands and loop-beat as any loop. Here:
//
//   subtasksOnApprove  a step with no Jira sub-task gets one under the ticket, its criteria as an
//                      "Acceptance criteria" heading (Q2 (a)); the plan records the keys
//   startSteps         the scheduler, one at a time for now (cap 1): a step starts from main once
//                      everything it waits on has merged; its loop is made, its sub-task queued,
//                      its Builder woken with the step's own brief
//   stepOf / stepView  which step a sub-task is, and the crew as that step's loop sees it
//   changeApproved     a Change to an approved plan: the steps that started are kept as they were
//                      (P-LAUNCHED), and the Planner redraws the rest
//
// Steps start only from main until stacking lands (piece 6), and one at a time until the shared
// Reviewer does (piece 5): with one step at work, its own Reviewer seat is the one Reviewer.
// Pure enough to test: Jira, git and the windows are handed in. Server only via ops.ts.
import type { Loop } from "./build-loop.ts";
import { enqueue, newLoop } from "./build-loop.ts";
import { log, type Crew } from "./crew.ts";
import type { Contract } from "./criteria.ts";
import { nextSteps, type Plan, type PlanStep, type StepId } from "./plan.ts";
import type { Planned } from "./plan-cli.ts";

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

/** Steps at work at once, until the shared Reviewer (piece 5): one. */
export const SERIAL_CAP = 1;
/** Until stacking (piece 6), a step waits for what it depends on to merge: its branch starts from main. */
export const STARTS_ON = "merged" as const;

/** The crew as one step's loop sees it: the same crew object (its log, its told), with `loop` that step's. */
export type StepCrew = Crew & { loop: Loop };
export function stepView(c: Planned, step: StepId): StepCrew {
  const l = c.plan.steps?.[step] ?? refuse(`${step} hasn't started`);
  // A view, not a copy: log lines and the task lead's clock land on the crew itself.
  return new Proxy(c, { get: (t, k) => (k === "loop" ? l : Reflect.get(t, k)), set: (t, k, v) => (k === "loop" ? false : Reflect.set(t, k, v)) }) as StepCrew;
}

/** The step a sub-task is, on an approved plan, or null. */
export const stepOf = (p: Plan | null, subtask: string): PlanStep | null => p?.steps.find((s) => s.subtask === subtask.toUpperCase()) ?? null;

/** A sub-task's description from a step: its title and what it changes, then the two headings criteria.ts reads. */
export function subtaskBody(s: PlanStep, key: string, revision: number): string {
  return [
    `Step ${s.id} of ${key}'s plan r${revision}, made by Mission Control when Lannon approved it.`,
    "",
    ...(s.changes.length ? ["h2. What it changes", ...s.changes.map((x) => `* ${x}`), ""] : []),
    ...(s.depends_on.length ? [`Waits on: ${s.depends_on.join(", ")}.`, ""] : []),
    "h2. Acceptance criteria", ...s.criteria.map((x) => `* ${x}`),
    ...(s.do_not_touch?.length ? ["", "h2. Do not touch", ...s.do_not_touch.map((x) => `* ${x}`)] : []),
  ].join("\n");
}

/**
 * Approve's Jira step (Q2 (a)): every step with no sub-task gets one under the ticket. It stops at
 * the first one Jira won't make: `failed` says which, and the plan it returns keeps the keys made
 * so far, so the caller saves them and a second approve makes only what's missing (never a duplicate).
 */
export function subtasksOnApprove(p: Plan, make: (title: string, body: string) => string | null): { made: { step: StepId; key: string }[]; plan: Plan; failed?: string } {
  const made: { step: StepId; key: string }[] = [];
  const steps = p.steps.map((s) => ({ ...s }));
  let failed: string | undefined;
  for (const s of steps) {
    if (s.subtask) continue;
    const key = make(`${s.title} (${p.key} plan ${s.id})`.slice(0, 250), subtaskBody(s, p.key, p.revision));
    if (!key) { failed = `Jira wouldn't make the sub-task for ${s.id} ("${s.title}")${made.length ? `; ${made.map((m) => `${m.step} is ${m.key}`).join(", ")}` : ""}. Approve again once Jira answers: only the missing ones are made`; break; }
    s.subtask = key.toUpperCase();
    made.push({ step: s.id, key: s.subtask });
  }
  return { made, plan: { ...p, steps }, ...(failed ? { failed } : {}) };
}

/** The world the scheduler needs: where a step's worktree is made, its contract, and the Builder's window. */
export type RunIo = {
  /** Makes (or finds) the step's branch and worktree from main; returns where and the commit it started from. */
  worktree: (step: StepId) => { repo: string; worktree: string; base: string };
  /** The step's contract, from its plan entry (not Jira: the plan is what Lannon approved). */
  contract?: (s: PlanStep) => Contract;
  /** Wakes the step's Builder on its item (loop-cli.wake through ops.ts, which writes the step brief). */
  wakeBuilder: (step: StepId) => void;
  now?: () => string;
};

/** The step's contract from its plan entry: its criteria and do-not-touch, numbered as criteria.ts numbers them. */
export function contractOf(s: PlanStep, at: string): Contract {
  const ac = s.criteria.filter((x) => x.trim()).map((text, n) => ({ id: `AC-${n + 1}`, kind: "ac" as const, text }));
  const dnt = (s.do_not_touch ?? []).map((text, n) => ({ id: `DNT-${n + 1}`, kind: "dnt" as const, text }));
  return { from: `${s.subtask ?? s.id} (plan step ${s.id})`, at, criteria: [...ac, ...dnt] };
}

/**
 * The scheduler's one move (ops plan next, on approve, on every step's merge and every beat):
 * start what nextSteps says may start now, at most SERIAL_CAP at work, each only once everything
 * it waits on has merged. A step whose worktree can't be made is stuck with the reason, and its
 * dependents wait; nothing starts twice (a step with a loop is never started again).
 */
export function startSteps(c: Planned, p: Plan, io: RunIo, cap = SERIAL_CAP): { started: StepId[]; ready: StepId[] } {
  if (p.status !== "approved") return { started: [], ready: [] };
  const at = io.now?.() ?? new Date().toISOString();
  c.plan.steps ??= {};
  c.plan.started ??= {};
  const run = { steps: c.plan.steps, stuck: c.plan.stuck };
  const { start, ready } = nextSteps(p, run, cap, STARTS_ON);
  const started: StepId[] = [];
  for (const id of start) {
    const s = p.steps.find((x) => x.id === id)!;
    if (!s.subtask) { (c.plan.stuck ??= {})[id] = `${id} has no Jira sub-task: approve again to make it`; continue; }
    let where: { repo: string; worktree: string; base: string };
    try { where = io.worktree(id); } catch (e) { (c.plan.stuck ??= {})[id] = `its worktree couldn't be made: ${(e as Error).message.slice(0, 200)}`; log(c, `${id} (${s.subtask}) couldn't start: its worktree couldn't be made. ${(e as Error).message.slice(0, 200)}`, null, s.subtask); continue; }
    const l = newLoop(c.key, where, id);
    const item = enqueue(l, s.subtask, `plan r${p.revision}, step ${id}`, at);
    item.contract = io.contract ? io.contract(s) : contractOf(s, at);
    c.plan.steps[id] = l;
    c.plan.started[id] = { at, revision: p.revision, step: s };
    log(c, `Step ${id} of ${c.key}'s plan started: ${s.subtask} "${s.title.slice(0, 120)}" on ${l.branch}, from main${s.depends_on.length ? ` (${s.depends_on.join(", ")} merged)` : ""}.`, null, s.subtask);
    started.push(id);
  }
  // Windows last, once the loops are on the crew: a wake that fails leaves the step queued for the beat to wake again.
  for (const id of started) { try { io.wakeBuilder(id); } catch (e) { log(c, `${id}'s Builder couldn't be woken: ${(e as Error).message.slice(0, 200)}. The heartbeat tries again.`, null, c.plan.steps[id].items[0].key); } }
  return { started, ready: ready.filter((x) => !started.includes(x)) };
}

/** What the scheduler would start now, without starting anything (the beat asks before it runs ops plan next). */
export const dueSteps = (c: Planned, p: Plan, cap = SERIAL_CAP): StepId[] => (p.status === "approved" ? nextSteps(p, { steps: c.plan.steps ?? {}, stuck: c.plan.stuck }, cap, STARTS_ON).start : []);

/** The steps that have started, as they were when they did: what a Change can't rewrite. */
export const startedSteps = (c: Planned): PlanStep[] => Object.values(c.plan.started ?? {}).map((x) => x.step);

/** All of the plan's steps have left their loops: merged, or closed as already done. */
export function planDone(c: Planned, p: Plan): boolean {
  return p.steps.length > 0 && p.steps.every((s) => { const i = c.plan.steps?.[s.id]?.items[0]; return !!i && (i.state === "merged" || (i.state === "closed" && !i.pr)); });
}
