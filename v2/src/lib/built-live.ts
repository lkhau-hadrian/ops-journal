// Each ticket's bar for a server page (gh#491, built.ts): its Jira sub-tasks (subtasks.ts, cached a
// minute) and what's merged on the floor and GitHub. Server only.
import { ticketProgress, type Progress } from "@/lib/built";
import { crewPlanOf, floorMerged } from "@/lib/built-read";
import { MC_REPO } from "@/lib/gh-issues";
import { readPrs } from "@/lib/prs";
import { subtasksOf } from "./subtasks";

export async function progressByKey(rows: { key: string; epic?: string }[]): Promise<Map<string, Progress | null>> {
  const keys = rows.map((r) => r.key), subs = await subtasksOf(keys);
  const built = floorMerged(keys, readPrs(MC_REPO).prs, rows.map((r) => r.epic ?? ""));
  return new Map(keys.map((k) => [k, ticketProgress((subs.get(k) ?? []).filter((x) => !x.requirement).map((x) => ({ key: x.key, done: x.status === "done" })), built, crewPlanOf(k))]));
}
