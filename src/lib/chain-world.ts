// The world a chain page reads (chain-view.ts), from ~/.ops: every report, the board key a sub-task
// ticket works under, a task lead's PRs and windows, and Lannon's read marker per level (gh#427).
// Boards come from the caller: `ops` reads its own, V2 its heartbeat's cache. Server only.
import fs from "node:fs";
import path from "node:path";
import { listReports, readNudged, readReport, type Level } from "./chain.ts";
import type { Leaf, Row, World } from "./chain-view.ts";
import { readCrew } from "./crew.ts";
import { readJson, writeJson } from "./atomic.ts";
import { boardCacheFile, type CachedBoard } from "./board-cache.ts";
import { OPS_HOME, listTickets } from "./store.ts";

const JIRA = /^[A-Z][A-Z0-9]+-\d+$/;

/** A world on these boards: reports from ~/.ops, and a sub-task ticket filed under its ticket's board key. */
export function worldOf(depts: World["depts"], rows: (dept: string) => Row[]): World {
  const memo = new Map<string, Row[]>();
  const rowsOf = (d: string) => { if (!memo.has(d)) memo.set(d, rows(d)); return memo.get(d)!; };
  const onBoard = (k: string) => depts.some((d) => rowsOf(d.id).some((r) => r.key === k));
  let homes: Map<string, string> | null = null;
  const homeOf = (key: string) => {
    if (!homes) {
      homes = new Map();
      // A ticket's segments name the key they work on (ENTAPPS-831); its aliases the board key it was filed as (ENTAPPS-744).
      for (const t of listTickets()) {
        const home = t.aliases.find((a) => JIRA.test(a) && onBoard(a));
        if (home) for (const g of t.segments) if (g.jira_key && g.jira_key !== home && !homes.has(g.jira_key)) homes.set(g.jira_key, home);
      }
    }
    return onBoard(key) ? null : homes.get(key) ?? null;
  };
  return { depts, rows: rowsOf, report: (l: Level, s: string) => readReport(l, s), managers: listReports("manager"), homeOf };
}

/** A department's board as the heartbeat last cached it, however old: a page shows what it has. */
export function cachedRows(dept: string): Row[] {
  try { return readJson<CachedBoard<Row>>(boardCacheFile(dept)).rows ?? []; } catch { return []; }
}

/** A task lead's leaves: every item on its loop and its plan's steps, each with its PR when it has one. */
export function leavesOf(key: string): Leaf[] {
  const c = readCrew(key);
  const loops = [...(c.loop ? [[null, c.loop] as const] : []), ...Object.entries(c.plan?.steps ?? {})];
  return loops.flatMap(([step, l]) => l.items.map((i) => ({ step, key: i.key, state: i.state, ...(i.pr ? { pr: i.pr } : {}) })));
}

/** The stretch the beat last nudged a level for (chain-beat.ts), or null. */
export const nudgedOf = (level: Level, scope: string) => readNudged().get(`${level}:${level === "vp" ? "all" : scope}`) ?? null;

// Lannon's read marker, one per level's page: ~/.ops/chain-seen.json { "director:legal": "<iso>" }.
const SEEN = () => path.join(OPS_HOME, "chain-seen.json");
const seenKey = (level: Level, scope: string) => `${level}:${level === "vp" ? "all" : scope}`;
function readAll(): Record<string, string> { try { return JSON.parse(fs.readFileSync(SEEN(), "utf8")) as Record<string, string>; } catch { return {}; } }
export const seenOf = (level: Level, scope: string): string | null => readAll()[seenKey(level, scope)] ?? null;
/** He opened that page as of `at`: what was new then is no longer new. Never moves back. */
export function markSeen(level: Level, scope: string, at: string): string {
  const all = readAll(), k = seenKey(level, scope);
  if (!all[k] || all[k] < at) all[k] = at;
  writeJson(SEEN(), all);
  return all[k];
}
