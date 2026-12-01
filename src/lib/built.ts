// What's built (gh#491): every progress bar counts from the floor's own truth, Jira's count after
// it. A sub-task is built when Jira says Done, its PR merged on GitHub, or its loop item or plan step
// reads merged (its own ticket's plan or its epic's master plan). A sub-task ticket with its own plan
// and no Jira sub-tasks (ENTAPPS-831) counts its plan's steps. The floor cards, the department Gantt,
// a ticket's page, the chain pages and `ops chain pm` all read these. Pure and client-safe.
import type { Item } from "./build-loop.ts";
import type { Crew } from "./crew.ts";
import { itemOf, subsOf, type Plan } from "./plan.ts";
import type { Pr } from "./prs.ts";

/** Built of total, and Jira's Done of the same total; jira is null when Jira has no count for it (a plan's steps). */
export type Progress = { built: number; jira: number | null; total: number };
export type CrewPlan = { crew: Pick<Crew, "loop" | "plan">; plan: Pick<Plan, "steps" | "status"> | null };

const up = (k: string) => k.toUpperCase();
const merged = (i: Item | undefined) => !!i && (i.state === "merged" || !!i.pr?.merged);
const stepTicket = (branch: string) => branch.match(/([a-z][a-z0-9]+-\d+)-s\d+$/i)?.[1]?.toUpperCase() ?? null;

/** Every key the floor shows merged: a merged PR naming it, and each crew's loop items and plan steps that read merged. */
export function mergedKeys(prs: Pick<Pr, "state" | "ticket" | "branch">[], crews: CrewPlan[]): Set<string> {
  const out = new Set<string>();
  // A plan step's branch (agent/entapps-737-s1) names its ticket, not the sub-task: there only a key from the title counts.
  for (const p of prs) if (p.state === "merged" && p.ticket && up(p.ticket) !== stepTicket(p.branch)) out.add(up(p.ticket));
  for (const { crew, plan } of crews) {
    for (const i of crew.loop?.items ?? []) if (merged(i)) out.add(up(i.key));
    for (const s of plan?.steps ?? []) {
      const i = itemOf(s, crew.plan?.steps?.[s.id]);
      if (merged(i)) for (const k of [...subsOf(s), i!.key]) out.add(up(k));
    }
  }
  return out;
}

/** A ticket's sub-tasks (requirements left out by the caller): built, and Done in Jira. */
export function progressOf(subs: { key: string; done: boolean }[], built: Set<string>): Progress {
  return { built: subs.filter((s) => s.done || built.has(up(s.key))).length, jira: subs.filter((s) => s.done).length, total: subs.length };
}

/** A ticket with its own plan and no Jira sub-tasks: its steps, merged of all. */
export function planProgress(plan: Pick<Plan, "steps">, crew: Pick<Crew, "plan">): Progress {
  return { built: plan.steps.filter((s) => merged(itemOf(s, crew.plan?.steps?.[s.id]))).length, jira: null, total: plan.steps.length };
}

/** A ticket's bar: its sub-tasks when Jira has some, else its approved plan's steps; null with neither. */
export function ticketProgress(subs: { key: string; done: boolean }[], built: Set<string>, own?: CrewPlan | null): Progress | null {
  if (subs.length) return progressOf(subs, built);
  return own?.plan?.status === "approved" && own.plan.steps.length ? planProgress(own.plan, own.crew) : null;
}

/** Several tickets' bars as one; a plan's steps, which Jira doesn't count, add to both sides. */
export const sumProgress = (ps: (Progress | null)[]): Progress => ps.reduce<Progress>((a, p) => (p ? { built: a.built + p.built, jira: (a.jira ?? 0) + (p.jira ?? p.built), total: a.total + p.total } : a), { built: 0, jira: 0, total: 0 });

/** The bar's words: "built 8/10", then Jira's "Jira 6/10" (drawn grey) when the two disagree; one number when they agree. */
export function progressParts(p: Progress): { built: string; jira: string | null } {
  const agree = p.jira === null || p.jira === p.built;
  return { built: agree ? `${p.built}/${p.total}` : `built ${p.built}/${p.total}`, jira: agree ? null : `Jira ${p.jira}/${p.total}` };
}

/** The bar as plain text: "built 8/10 · Jira 6/10", or "8/10". */
export function progressWord(p: Progress): string {
  const x = progressParts(p);
  return x.jira ? `${x.built} · ${x.jira}` : x.built;
}
