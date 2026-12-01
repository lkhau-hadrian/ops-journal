// The sub-tasks of every ticket on the flow map, in one Jira search, cached for a minute:
// enough for each manager's card to say "4 of 7 done" and for each agent to sit on the
// sub-task it holds, without a Jira call per ticket per poll. Server only.
import { service } from "@/lib/pm/service";

export type Subtask = { key: string; parent: string; title: string; status: "todo" | "inprogress" | "done"; statusName: string; requirement: boolean; order: number; due: string | null;
  /** Built on the floor or merged on GitHub while Jira hasn't caught up (gh#491, set by flow.ts). */
  built?: boolean };

const TTL_MS = 60_000;
let cache: { at: number; keys: Set<string>; list: Subtask[] } | null = null;

// One search serves every caller: a fresh cache that already covers the parents asked for
// is reused, so the flow map and the inbox (different key sets, same minute) share one call.
export async function subtasksOf(parents: string[]): Promise<Map<string, Subtask[]>> {
  const want = new Set(parents);
  const out = new Map<string, Subtask[]>();
  if (!want.size) return out;
  const covered = cache && [...want].every((k) => cache!.keys.has(k));
  if (!cache || !covered || Date.now() - cache.at > TTL_MS) {
    const all = new Set([...(cache && Date.now() - cache.at <= TTL_MS ? cache.keys : []), ...want]);
    const keys = [...all].sort().join(",");
    const svc = service("legal"); // any source: the Jira client is the same project
    if (!svc) return out;
    const rank = svc.ids.rank;
    const issues = await svc.jira.search(`parent in (${keys}) ORDER BY Rank ASC`, ["summary", "status", "labels", "parent", "duedate", rank]).catch(() => []);
    const list: Subtask[] = issues.map((is, i) => {
      const f = is.fields as typeof is.fields & { parent?: { key: string }; labels?: string[]; duedate?: string | null };
      const cat = f.status.statusCategory.key;
      return { key: is.key, parent: f.parent?.key ?? "", title: f.summary, status: cat === "done" ? "done" : cat === "indeterminate" ? "inprogress" : "todo", statusName: f.status.name, requirement: (f.labels ?? []).includes("requirement"), order: i + 1, due: f.duedate || null };
    });
    cache = { at: Date.now(), keys: all, list };
  }
  for (const s of cache.list) if (want.has(s.parent)) (out.get(s.parent) ?? out.set(s.parent, []).get(s.parent)!).push(s);
  return out;
}
