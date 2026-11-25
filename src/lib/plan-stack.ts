// Stacking (gh#174 piece 6, docs/plans-on-the-map.md §4.3–4.4): the rules, pure. A step starts once
// what it waits on is approved by the Reviewer (Q1 (a)), on top of that work; it's moved when what
// it's built on changes; and its PR opens only once everything under it has merged (prBaseRefusal
// still holds: every PR is against main). plan-git.ts does the git; this says what and when.
//
//   baseFor     where a new step's branch starts: main, one dependency's approved head, or the
//               approved heads merged (several)
//   restackDue  what has changed under a started step: a dependency merged (squash: its commits
//               are on main as one) or was approved again at a new head; and its new base
//   restackStep the decision after a move: same patches carry the approval over (a Mission Control
//               round on the new head, so staleReview stays true); different, or a conflict, go back
//               to the Builder as a changes round; a dirty or busy worktree waits for its done
//   prHold      why a stacked step's PR can't open yet: what's under it hasn't merged
import { approved, type Item, type Loop } from "./build-loop.ts";
import type { Plan, PlanStep, Stack, StepId } from "./plan.ts";

/** The head the Reviewer approved: the last approved round's commit. */
export const approvedHead = (i: Item | undefined): string | null => {
  if (!i) return null;
  const r = [...i.rounds].reverse().find((x) => x.verdict === "approved");
  return r?.head ?? null;
};
const merged = (i: Item | undefined) => !!i && i.state === "merged";
/** Its work is on main: merged, or closed as already done (nothing of its own to stack on). */
const onMain = (i: Item | undefined) => !!i && (i.state === "merged" || (i.state === "closed" && !i.pr));

/** Each dependency of `s` whose work isn't on main yet, at its approved head; null for one that has none (not approved, or approved with no recorded head). */
export function underOf(s: PlanStep, loops: Record<StepId, Loop>): { step: StepId; head: string | null }[] {
  return s.depends_on.filter((d) => !onMain(loops[d]?.items[0])).map((d) => ({ step: d, head: approvedHead(loops[d]?.items[0]) }));
}

/** Where a new step starts (§4.3): main, or on what it waits on at their approved heads. */
export function baseFor(s: PlanStep, loops: Record<StepId, Loop>): { main: true } | { on: { step: StepId; head: string }[] } | { missing: StepId[] } {
  const under = underOf(s, loops);
  if (!under.length) return { main: true };
  const missing = under.filter((u) => !u.head).map((u) => u.step);
  if (missing.length) return { missing };
  return { on: under as { step: StepId; head: string }[] };
}

/**
 * What changed under a started, stacked step since its stack was recorded: each step it's on that
 * has merged since (the new base takes main), or whose approved head moved (re-approved after a
 * send-back). Null when nothing changed, or the step isn't stacked.
 */
export function restackDue(stack: Stack | undefined, loops: Record<StepId, Loop>): { changed: { step: StepId; was: string; now: string | "main" }[]; on: { step: StepId; head: string }[] } | null {
  if (!stack?.on.length) return null;
  const changed: { step: StepId; was: string; now: string | "main" }[] = [];
  const on: { step: StepId; head: string }[] = [];
  for (const u of stack.on) {
    const i = loops[u.step]?.items[0];
    if (merged(i) || onMain(i)) { changed.push({ step: u.step, was: u.head, now: "main" }); continue; }
    // Only a step approved now (or with its PR open) has a head to move onto; one sent back stays where it was approved.
    const now = i && (approved(i) || i.state === "pr-open") ? approvedHead(i) : null;
    if (!now || now === u.head) { on.push(u); continue; }
    changed.push({ step: u.step, was: u.head, now });
    on.push({ step: u.step, head: now });
  }
  return changed.length ? { changed, on } : null;
}

/** What the restack's result means for the step's item, by the state it's in. */
export type StackStep =
  | { act: "wait"; why: string } // a Builder is on it, or its worktree isn't clean: the next done restacks first
  | { act: "carry"; head: string } // same patches on the new base: the approval stands, recorded on the new head
  | { act: "send-back"; why: string } // new patches, or a conflict: the Builder looks, then the Reviewer
  | { act: "moved" }; // it hadn't been reviewed yet: nothing to carry, the review sees the new base

/** The decision after a restack attempt, from the item's state and what the move did. */
export function restackStep(i: Item, r: { moved: boolean; why?: string; same?: boolean; head?: string; files?: string[]; reason?: string }, what: string): StackStep {
  const building = i.state === "building" || i.state === "changes";
  if (!r.moved && r.why === "unsafe") return { act: "wait", why: `${r.reason}; it's restacked when the Builder next says done` };
  if (!r.moved && r.why === "conflict") return building ? { act: "wait", why: `moving it onto ${what} conflicts in ${r.files?.join(", ") || "its files"}; the Builder resolves it before done` } : { act: "send-back", why: `${what} changed under it, and moving it onto the new base conflicts in ${r.files?.join(", ") || "its files"}: rebase it onto the new base and resolve those, then run done again` };
  if (!r.moved) return { act: "moved" }; // already on it
  if (building || i.state === "queued") return { act: "moved" };
  const reviewed = approved(i) || i.state === "pr-open";
  if (!reviewed) return { act: "moved" }; // in review, no verdict yet: the Reviewer reads the new diff
  return r.same ? { act: "carry", head: r.head! } : { act: "send-back", why: `${what} changed under it, and its patches came out different on the new base: check them, then run done again` };
}

/** Why a stacked step's PR can't open yet: what's under it hasn't merged. Null when everything under it is on main. */
export function prHold(s: PlanStep, loops: Record<StepId, Loop>): string | null {
  const wait = s.depends_on.filter((d) => !onMain(loops[d]?.items[0]));
  if (!wait.length) return null;
  const pr = (d: StepId) => loops[d]?.items[0]?.pr?.number;
  return `${s.id} is built on ${wait.map((d) => `${d}${pr(d) ? ` (PR #${pr(d)})` : ""}`).join(" and ")}, not merged yet: its PR opens against main once ${wait.length === 1 ? "that merges" : "those merge"}`;
}

/** The plan's steps a stack is about, for log lines: "S1 merged (#212)", "S1 re-approved at abc1234". */
export const changeWords = (c: { step: StepId; was: string; now: string | "main" }[], loops: Record<StepId, Loop>) =>
  c.map((x) => (x.now === "main" ? `${x.step} merged${loops[x.step]?.items[0]?.pr ? ` (#${loops[x.step].items[0].pr!.number})` : ""}` : `${x.step} re-approved at ${x.now.slice(0, 7)}`)).join(" and ");

/** The steps of a plan that are stacked on `step` (for restacking in order: dependents after what they're on). */
export const stackedOn = (p: Plan, stacks: Record<StepId, Stack> | undefined, step: StepId) => p.steps.filter((s) => stacks?.[s.id]?.on.some((u) => u.step === step)).map((s) => s.id);
