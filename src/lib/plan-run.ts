// A planned ticket's steps, running (gh#174 piece 4, docs/plans-on-the-map.md §4): each step is its
// own one-item build loop (build-loop.ts) on branch agent/<key>-s<n> in worktree <repo>-<key>-s<n>,
// with its own Builder seat, run by the same loop-cli commands and loop-beat as any loop. Here:
//
//   subtasksOnApprove  a step with no Jira sub-task gets one under the ticket, its criteria as an
//                      "Acceptance criteria" heading (Q2 (a)); the plan records the keys. A change set
//                      (gh#344) keeps the sub-tasks it names: they're linked, never made again
//   startSteps         the scheduler: up to CAP steps at work at once (building, fixing or in review,
//                      Q3 (a)), each once everything it waits on is approved by the Reviewer (Q1 (a)):
//                      from main, or stacked on that approved work (plan-stack.ts); its loop is made,
//                      its sub-task queued, its Builder woken with the step's own brief
//   stepOf / stepView  which step a sub-task is, and the crew as that step's loop sees it
//   adoptLoop          on approve of a plan kicked off from the loop (gh#331): the loop's running item
//                      becomes its step's loop, branch, seats, PR and rounds as they are; c.loop goes
//
// A Change to an approved plan keeps the steps that started as they were (P-LAUNCHED, plan-cli.ts).
// One Reviewer serves every step in turn (plan-desk.ts). A stacked step is moved onto its new base as
// what it's on merges or is re-approved (plan-restack.ts), and its PR opens once that's all on main.
// Pure enough to test: Jira, git and the windows are handed in. Server only via ops.ts.
import type { Loop } from "./build-loop.ts";
import { enqueue, holdsBranch, newLoop, queued } from "./build-loop.ts";
import { log, type Crew } from "./crew.ts";
import type { Contract } from "./criteria.ts";
import { agentsOf, nextSteps, northHeld, subsOf, type Plan, type PlanStep, type Stack, type StepId } from "./plan.ts";
import { baseFor } from "./plan-stack.ts";
import { MASTER_CAP } from "./plan-agents.ts";
import type { Planned } from "./plan-cli.ts";

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

/** Steps at work at once when a plan doesn't say (a plan's own cap is agentsOf(p).cap, gh#193 193-6). One Reviewer serves them all, in turn. */
export const CAP = 3;
/** A step starts once what it waits on is approved by the Reviewer (Q1 (a)), stacked on that work (plan-stack.ts). */
export const STARTS_ON = "approved" as const;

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
export function subtasksOnApprove(p: Plan, make: (title: string, body: string) => string | null): { made: { step: StepId; key: string }[]; linked: { step: StepId; keys: string[] }[]; plan: Plan; failed?: string } {
  const made: { step: StepId; key: string }[] = [];
  const linked = p.steps.filter((s) => subsOf(s).length).map((s) => ({ step: s.id, keys: subsOf(s) }));
  const steps = p.steps.map((s) => ({ ...s }));
  let failed: string | undefined;
  for (const s of steps) {
    if (subsOf(s).length) continue;
    const key = make(`${s.title} (${p.key} plan ${s.id})`.slice(0, 250), subtaskBody(s, p.key, p.revision));
    if (!key) { failed = `Jira wouldn't make the sub-task for ${s.id} ("${s.title}")${made.length ? `; ${made.map((m) => `${m.step} is ${m.key}`).join(", ")}` : ""}. Approve again once Jira answers: only the missing ones are made`; break; }
    s.subtask = key.toUpperCase();
    made.push({ step: s.id, key: s.subtask });
  }
  return { made, linked, plan: { ...p, steps }, ...(failed ? { failed } : {}) };
}

/**
 * Approve's hand-over from the loop (gh#331, §6.3): the loop's one running item becomes its step's
 * loop with the same branch, worktree, seats, PR and rounds, and the step is recorded as started
 * (P-LAUNCHED guards it). Queued items are dropped: they hold no work. What left the loop is kept on
 * `fromLoop`. c.loop goes in the same save, so the next beat takes the plan's path. No seat closes,
 * no branch is reset. The check (P-ADOPT) made sure the running item is a change set of its own.
 */
export function adoptLoop(c: Planned, p: Plan, at: string): { adopted: { step: StepId; key: string }[]; dropped: string[] } {
  const l = c.loop, from = c.plan.fromLoop;
  if (!l || !from) return { adopted: [], dropped: [] };
  c.plan.steps ??= {};
  c.plan.started ??= {};
  const adopted: { step: StepId; key: string }[] = [];
  for (const i of l.items.filter(holdsBranch)) {
    const s = p.steps.find((x) => subsOf(x).length === 1 && subsOf(x)[0].toUpperCase() === i.key.toUpperCase()) ?? refuse(`${i.key} is running on the loop but isn't a change set of its own in r${p.revision}`);
    c.plan.steps[s.id] = { ...l, items: [i] };
    c.plan.started[s.id] = { at, revision: p.revision, step: s };
    // In review when it came over: the one Reviewer is on it already (plan-desk.ts).
    if (i.state === "in review" && !c.plan.desk?.on) c.plan.desk = { on: s.id, since: at, line: c.plan.desk?.line ?? [] };
    adopted.push({ step: s.id, key: i.key });
  }
  const dropped = queued(l).map((i) => i.key), taken = new Set(adopted.map((a) => a.key));
  const left = l.items.filter((i) => !taken.has(i.key) && i.state !== "queued");
  c.plan.fromLoop = { ...from, adopted: at, done: left.filter((i) => i.state === "merged" || !!i.pr?.merged).map((i) => i.key.toUpperCase()), ...(left.length ? { left } : {}) };
  delete c.loop;
  log(c, `${c.key} came off the build loop onto its plan r${p.revision}. ${adopted.length ? `${adopted.map((a) => `${a.key} is ${a.step}, on ${l.branch} as it was (its seats, PR and ${l.items.find((i) => i.key === a.key)!.rounds.length} rounds kept)`).join("; ")}.` : "Nothing was running on the loop."}${dropped.length ? ` The loop's queue (${dropped.join(", ")}) is dropped: the plan orders those now.` : ""} Nothing restarted.`);
  return { adopted, dropped };
}

/** The world the scheduler needs: where a step's worktree is made, its contract, and the Builder's window. */
export type RunIo = {
  /** Makes (or finds) the step's branch and worktree, from `from` (a stacked base, or with `tag` a closed sub-task's kept work, gh#331) or else main; returns where and the commit it started from. */
  worktree: (step: StepId, from?: string, o?: { tag?: true }) => { repo: string; worktree: string; base: string };
  /** The commit a stacked step starts from: one head, or several merged (plan-git.ts stackBase); a conflict says where. Absent: steps start from main only, once what they wait on merges. */
  stackBase?: (on: { step: StepId; head: string }[]) => { sha: string } | { conflict: string[]; between: string[] };
  /** The step's contract, from its plan entry (not Jira: the plan is what Lannon approved). */
  contract?: (s: PlanStep) => Contract;
  /** Wakes the step's Builder on its item (loop-cli.wake through ops.ts, which writes the step brief). */
  wakeBuilder: (step: StepId) => void;
  /** Why the step can't start yet though it's due: a hot file it changes is held by another ticket (hot-files.ts, gh#259). `fresh` the first time it's said. */
  hot?: (s: PlanStep) => { why: string; fresh: boolean } | null;
  /** Why no step's Builder can be briefed: the ticket's context file is missing or short (ticket-context.ts contextRefusal, gh#291). Its steps wait, not stuck. */
  context?: () => string | null;
  /** Why the ticket waits at the floor (gh#397, kickoff-epic.ts lineUp): "next: KEY, after KEY merges"; null when it may start. Asked before its first step only. */
  floor?: () => string | null;
  /** Why none of its steps may start now: Lannon paused it until a jumped ticket merges (gh#422, jump.ts pausedBy); null when it isn't. */
  pause?: () => string | null;
  now?: () => string;
};

/** The step's contract from its plan entry: its criteria and do-not-touch, numbered as criteria.ts numbers them. */
export function contractOf(s: PlanStep, at: string): Contract {
  const ac = s.criteria.filter((x) => x.trim()).map((text, n) => ({ id: `AC-${n + 1}`, kind: "ac" as const, text }));
  const dnt = (s.do_not_touch ?? []).map((text, n) => ({ id: `DNT-${n + 1}`, kind: "dnt" as const, text }));
  return { from: `${subsOf(s).join(", ") || s.id} (plan step ${s.id})`, at, criteria: [...ac, ...dnt] };
}

/**
 * The scheduler's one move (ops plan next, on approve, on every step's merge and every beat):
 * start what nextSteps says may start now, at most CAP at work, each only once everything
 * it waits on has merged. A step whose worktree can't be made is stuck with the reason, and its
 * dependents wait; nothing starts twice (a step with a loop is never started again).
 */
/**
 * A step that never started, stuck on its base (no recorded head under it, or the steps under it don't merge
 * cleanly), is free again once that's no longer true: what it waited on merged (ENTAPPS-831 S2/S3, 30 Nov:
 * S1 merged as #215 by hand, with no review head on record). Every other reason stays until it's cleared.
 */
export function liveStuck(p: Plan, steps: Record<StepId, Loop>, stuck: Record<StepId, string> | undefined): Record<StepId, string> | undefined {
  if (!stuck) return stuck;
  const out: Record<StepId, string> = {};
  for (const [id, why] of Object.entries(stuck)) {
    const s = p.steps.find((x) => x.id === id);
    if (s && !steps[id]) {
      const b = baseFor(s, steps);
      if (/with no recorded head to build on/.test(why) && !("missing" in b)) continue;
      if (/don't merge cleanly/.test(why) && !("on" in b)) continue;
    }
    out[id] = why;
  }
  return out;
}

/** The Builders a plan runs at once: its own cap, else a master plan's MASTER_CAP (gh#460: "a quick and constant pool"), else the default. */
export const capOf = (c: Pick<Planned, "master">, p: Plan) => (p.agents?.cap ?? (c.master ? MASTER_CAP : agentsOf(p).cap));

export function startSteps(c: Planned, p: Plan, io: RunIo, cap: number = capOf(c, p)): { started: StepId[]; ready: StepId[] } {
  if (p.status !== "approved") return { started: [], ready: [] };
  const at = io.now?.() ?? new Date().toISOString();
  c.plan.steps ??= {};
  c.plan.started ??= {};
  const live = liveStuck(p, c.plan.steps, c.plan.stuck);
  for (const id of Object.keys(c.plan.stuck ?? {})) if (!live?.[id]) { delete c.plan.stuck![id]; log(c, `${id} is no longer stuck: what it waited on is on main now.`); }
  const run = { steps: c.plan.steps, stuck: c.plan.stuck, checks: c.plan.checks, north: northHeld(c.plan) };
  // Without a way to make a stacked base, a step waits for what it's on to merge and starts from main.
  const on = io.stackBase ? STARTS_ON : "merged";
  const due = nextSteps(p, run, cap, on), fo = c.plan.focus;
  // A focus ("B first", 1 Dec) starts only its steps; the others wait in ready.
  const start = fo ? due.start.filter((id) => fo.steps.includes(id)) : due.start, ready = fo ? [...due.start.filter((id) => !fo.steps.includes(id)), ...due.ready] : due.ready;
  const started: StepId[] = [];
  if (c.plan.parked) return { started, ready: [...start, ...ready] }; // parked (gh#436): nothing starts until it's un-parked
  // No brief without the ticket's context (gh#291): its due steps wait, said once, and the first beat after it's written starts them.
  if (start.length && !contextReady(c, io.context, at)) return { started, ready: [...start, ...ready] };
  // Paused for a jump (gh#422): no new step starts until the jumped ticket merges, said once; what's open carries on.
  const pause = start.length ? io.pause?.() ?? null : null;
  if (pause) { if (c.plan.paused !== pause) { c.plan.paused = pause; log(c, `${c.key}'s next change sets wait: ${pause}. They start on the first beat after.`); } return { started, ready: [...start, ...ready] }; }
  if (start.length) delete c.plan.paused;
  // One ticket at a time in its project (gh#397): its first step waits its turn, said once; once one has started, the rest follow.
  if (start.length && !Object.keys(c.plan.started).length) {
    const why = io.floor?.() ?? null;
    if (why) { if (c.plan.floor !== why) { c.plan.floor = why; log(c, `${c.key}'s change sets wait at the floor: ${why}. They start on the first beat after.`); } return { started, ready: [...start, ...ready] }; }
    delete c.plan.floor;
  }
  const stick = (id: StepId, sub: string, why: string) => { (c.plan.stuck ??= {})[id] = why; log(c, `${id} (${sub}) couldn't start: ${why}`, null, sub); };
  for (const id of start) {
    const s = p.steps.find((x) => x.id === id)!;
    if (!s.subtask) { (c.plan.stuck ??= {})[id] = `${id} has no Jira sub-task: approve again to make it`; continue; }
    // A held hot file: it waits, not stuck, and starts on the first beat after the holder merges.
    const held = io.hot?.(s);
    if (held) { if (held.fresh) log(c, `${id} (${s.subtask}) ${held.why}`, null, s.subtask); continue; }
    // Its base (§4.3): main, or the approved work it waits on, merged into one commit when there are several.
    const b = baseFor(s, c.plan.steps);
    let from: string | undefined, stack: Stack | undefined;
    if ("missing" in b) { stick(id, s.subtask, `${b.missing.join(", ")} ${b.missing.length === 1 ? "was" : "were"} approved with no recorded head to build on: its Reviewer approves again`); continue; }
    if ("on" in b) {
      const r = io.stackBase!(b.on);
      if ("conflict" in r) { stick(id, s.subtask, `${r.between.join(" and ")} don't merge cleanly (${r.conflict.join(", ") || "their files"}), so ${id} has nothing whole to build on: a Change to the plan, or merge one first`); continue; }
      from = r.sha;
      stack = { base: r.sha, on: b.on, at };
    }
    // A change set holding a sub-task closed on the loop without a merge (gh#331) starts from the tag its work was kept under.
    const tagged = subsOf(s).find((k) => c.plan.fromLoop?.tags?.[k.toUpperCase()]), tag = tagged ? c.plan.fromLoop!.tags![tagged.toUpperCase()] : undefined;
    if (tag && stack) { stick(id, s.subtask, `it starts from ${tag} (${tagged}'s kept work) and also on ${stack.on.map((u) => u.step).join(" + ")}'s approved work, not merged yet: it starts once ${stack.on.length === 1 ? "that merges" : "those merge"}`); continue; }
    let where: { repo: string; worktree: string; base: string };
    try { where = io.worktree(id, from ?? tag, tag && !from ? { tag: true } : undefined); } catch (e) { stick(id, s.subtask, `its worktree couldn't be made: ${(e as Error).message.slice(0, 200)}`); continue; }
    const l = newLoop(c.key, where, id);
    const item = enqueue(l, s.subtask, `plan r${p.revision}, step ${id}`, at);
    item.contract = io.contract ? io.contract(s) : contractOf(s, at);
    c.plan.steps[id] = l;
    c.plan.started[id] = { at, revision: p.revision, step: s };
    if (stack) (c.plan.stacks ??= {})[id] = stack;
    if (c.plan.stuck?.[id]) delete c.plan.stuck[id];
    const whence = stack ? `on ${stack.on.map((u) => `${u.step}'s approved ${u.head.slice(0, 7)}`).join(" + ")} (not merged yet; it's moved onto main as they merge)` : tag ? `from ${tag}, the work ${tagged} kept when it was closed on the loop` : `from main${s.depends_on.length ? ` (${s.depends_on.join(", ")} on main)` : ""}`;
    log(c, `Step ${id} of ${c.key}'s plan started: ${s.subtask} "${s.title.slice(0, 120)}" on ${l.branch}, ${whence}.`, null, s.subtask);
    started.push(id);
  }
  // Windows last, once the loops are on the crew: a wake that fails leaves the step queued for the beat to wake again.
  for (const id of started) { try { io.wakeBuilder(id); } catch (e) { log(c, `${id}'s Builder couldn't be woken: ${(e as Error).message.slice(0, 200)}. The heartbeat tries again.`, null, c.plan.steps[id].items[0].key); } }
  return { started, ready: ready.filter((x) => !started.includes(x)) };
}

/** The context gate (gh#291): true when the ticket's context file can go into a brief. When it can't, the task lead hears why, once. */
export function contextReady(c: Planned, check: (() => string | null) | undefined, at: string): boolean {
  const why = check?.() ?? null;
  if (!why) { delete c.plan.noContext; return true; }
  if (!c.plan.noContext) { c.plan.noContext = at; log(c, why); }
  return false;
}

/** What the scheduler would start now, without starting anything (the beat asks before it runs ops plan next). */
export const dueSteps = (c: Planned, p: Plan, cap: number = capOf(c, p), on: "approved" | "merged" = STARTS_ON): StepId[] => (p.status === "approved" && !c.plan.parked ? nextSteps(p, { steps: c.plan.steps ?? {}, stuck: liveStuck(p, c.plan.steps ?? {}, c.plan.stuck), checks: c.plan.checks, north: northHeld(c.plan) }, cap, on).start.filter((id) => !c.plan.focus || c.plan.focus.steps.includes(id)) : []);

/** The steps that have started, as they were when they did: what a Change can't rewrite. */
export const startedSteps = (c: Planned): PlanStep[] => Object.values(c.plan.started ?? {}).map((x) => x.step);

/** All of the plan's steps have left their loops: merged, or closed as already done. */
export function planDone(c: Planned, p: Plan): boolean {
  return p.steps.length > 0 && p.steps.every((s) => { const i = c.plan.steps?.[s.id]?.items[0]; return !!i && (i.state === "merged" || (i.state === "closed" && !i.pr)); });
}
