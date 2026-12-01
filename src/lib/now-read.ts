// The Now line read from ~/.ops (gh#451, now-line.ts): the floor's crews, plans, roadmap and jumps,
// and the tickets that say who has a task lead and which plan key works under which board key.
// Boards come from the caller, so `ops chain pm` and V2 read the same line. Server only.
import { readCrew } from "./crew.ts";
import { readJumps } from "./jump.ts";
import type { EpicRow } from "./kickoff-epic.ts";
import { nowLine, type NowLine } from "./now-line.ts";
import { planKeyOf } from "./plan.ts";
import { readPlanFile } from "./plan-store.ts";
import { readRoadmapFile } from "./roadmap-store.ts";
import { listTickets } from "./store.ts";

const JIRA = /^[A-Z][A-Z0-9]+-\d+$/;

/** Who has a task lead, and the plan keys working under each board key: one read of the tickets. */
export function leadsOf(): { has: (key: string) => boolean; under: (key: string) => string[] } {
  const leads = new Set<string>(), under = new Map<string, Set<string>>();
  for (const t of listTickets()) {
    for (const g of t.segments) if (g.role === "manager" && g.jira_key) leads.add(planKeyOf(g.jira_key));
    // A ticket's segments name the key they work on (ENTAPPS-831); its aliases the board key it was filed as (ENTAPPS-744).
    for (const home of t.aliases.filter((a) => JIRA.test(a)).map(planKeyOf))
      for (const g of t.segments) if (g.jira_key && planKeyOf(g.jira_key) !== home) under.set(home, (under.get(home) ?? new Set()).add(planKeyOf(g.jira_key)));
  }
  return { has: (k) => leads.has(planKeyOf(k)), under: (k) => [...(under.get(planKeyOf(k)) ?? [])] };
}

/** An epic's Now line over its board rows (its open and done tickets, epics left out). */
export function readNow(epic: string, rows: (EpicRow & { title?: string })[], href: (key: string) => string, leads = leadsOf()): NowLine {
  return nowLine(epic, { rows: () => rows, roadmap: () => readRoadmapFile(epic), crew: readCrew, plan: readPlanFile, hasLead: leads.has, under: leads.under, jumps: () => readJumps(epic), href });
}
