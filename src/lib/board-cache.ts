// Each department's board as the heartbeat last read it (gh#320): ~/.ops/cache/board-<dept>.json,
// written whole each beat, so `ops` (kickoff, chain) reads a board in milliseconds instead of the
// ~10 s the app's Jira search takes. Stale after two beats, and only for the app it came from. Server only.
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { OPS_HOME } from "./store.ts";

export type CachedBoard<R> = { from: string; at: string; every: number; rows: R[] };

export const boardCacheFile = (dept: string) => path.join(OPS_HOME, "cache", `board-${dept.replace(/[^a-z0-9-]/gi, "_")}.json`);

/** Saves a board as read from `from` (the app's URL) by a beat that runs every `every` seconds. */
export function saveBoardCache<R>(dept: string, rows: R[], o: { from: string; every: number; at?: Date }): void {
  writeJson(boardCacheFile(dept), { from: o.from, at: (o.at ?? new Date()).toISOString(), every: o.every, rows } satisfies CachedBoard<R>);
}

/** A board's cached rows, or null when there's none, it came from another app, or it's older than two beats. */
export function readBoardCache<R>(dept: string, from: string, now = Date.now()): R[] | null {
  let c: CachedBoard<R>;
  try { c = readJson<CachedBoard<R>>(boardCacheFile(dept)); } catch { return null; }
  if (c.from !== from || !Array.isArray(c.rows) || !(c.every > 0)) return null;
  const age = now - Date.parse(c.at);
  return age >= 0 && age <= 2 * c.every * 1000 ? c.rows : null;
}
