// The timeline's history (gh#193 §4, plan-time.ts): every item that went through a build loop or a
// plan's step, as the #81 scoreboard reads it (rowOf), one PoolRow each. Read from ~/.ops/crew and
// the PR histories already cached in this process (prs.ts cachedHistory): no new gh calls. Kept for
// a minute, so a Workshop polling every few seconds reads the crew files once a minute. Server only.
import fs from "node:fs";
import path from "node:path";
import type { Item, Loop } from "./build-loop.ts";
import { readCrew, type Crew } from "./crew.ts";
import type { Plan } from "./plan.ts";
import type { PoolRow } from "./plan-time.ts";
import { readPlanFile } from "./plan-store.ts";
import { cachedHistory, type History } from "./prs.ts";
import { firstDone, rowOf } from "./scoreboard.ts";
import { OPS_HOME } from "./store.ts";

const KEEP_MS = 60_000;
/** A loop's repo as the pool names it: the folder's name ("litt"), lower case. */
export const repoName = (repo: string | null | undefined) => (repo ? path.basename(repo).toLowerCase() : null);

/** One row per item that started: hours from its rounds and the crew log, lines from its PR's cached history. Unknown stays null. */
export function poolOf(crews: Pick<Crew, "key" | "loop" | "plan" | "log">[], planOf: (key: string) => Plan | null, history: (url: string) => History | null): PoolRow[] {
  const out: PoolRow[] = [];
  const add = (i: Item, l: Loop, log: Crew["log"], est: PoolRow["est"]) => {
    if (i.state === "queued") return;
    const r = rowOf(i, i.pr ? history(i.pr.url) : null, firstDone(log, i.key));
    out.push({ repo: repoName(l.repo), est, lines: r.size ? r.size.add : null, ready: r.hours.ready, review: r.hours.review, lannon: r.hours.lannon });
  };
  for (const c of crews) {
    for (const i of c.loop?.items ?? []) add(i, c.loop!, c.log, null);
    const steps = c.plan?.steps ?? {}, plan = Object.keys(steps).length ? planOf(c.key) : null;
    for (const [id, l] of Object.entries(steps)) for (const i of l.items) add(i, l, c.log, plan?.steps.find((s) => s.id === id)?.size.est ?? null);
  }
  return out;
}

const g = globalThis as unknown as { __mcPool?: { at: number; rows: PoolRow[] } };
/** Every crew's rows, read at most once a minute. */
export function readPool(now = Date.now()): PoolRow[] {
  if (g.__mcPool && now - g.__mcPool.at < KEEP_MS) return g.__mcPool.rows;
  const dir = path.join(OPS_HOME, "crew");
  let keys: string[] = [];
  try { keys = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { /* no crews yet */ }
  const rows = poolOf(keys.map((k) => readCrew(k)), readPlanFile, cachedHistory);
  g.__mcPool = { at: now, rows };
  return rows;
}
