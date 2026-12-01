// What's merged on the floor (gh#491, built.ts), read from ~/.ops: each ticket's crew and plan, and
// its epic's master plan, with gh's merged PRs from the caller. Server only.
import { mergedKeys, type CrewPlan } from "./built.ts";
import { readCrew } from "./crew.ts";
import { planKeyOf } from "./plan.ts";
import { readPlanFile } from "./plan-store.ts";
import type { Pr } from "./prs.ts";

/** A key's crew and its plan file. */
export const crewPlanOf = (key: string): CrewPlan => ({ crew: readCrew(planKeyOf(key)), plan: readPlanFile(planKeyOf(key)) });

/** The keys merged on these tickets' loops and plans, their epics' master plans, and the PRs. */
export function floorMerged(keys: string[], prs: Pick<Pr, "state" | "ticket" | "branch">[], epics: string[] = []): Set<string> {
  return mergedKeys(prs, [...new Set([...keys, ...epics].filter(Boolean).map(planKeyOf))].map(crewPlanOf));
}
