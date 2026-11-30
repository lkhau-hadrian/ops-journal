// The floor's records (gh#397, floor.ts): Lannon's word for each epic he kicked off, kept in
// ~/.ops/floor.json so the beat starts the next ticket when one merges, and the hot-part board of a
// repo: every planned ticket in flight there, from any project, and the north-star parts it holds.
// Holds are read from the plans and crews each time, never stored, as hot-files.ts does. Server only.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, listProjects, listTickets } from "./store.ts";
import { readCrew } from "./crew.ts";
import { planKeys, readPlanFile } from "./plan-store.ts";
import { planKeyOf } from "./plan.ts";
import { standing, type Holder } from "./floor.ts";
import type { FloorWord } from "./kickoff-epic.ts";

export const floorFile = () => process.env.OPS_FLOOR ?? path.join(OPS_HOME, "floor.json");
export const readFloorWords = (): FloorWord[] => { try { return readJson<{ words?: FloorWord[] }>(floorFile()).words ?? []; } catch { return []; } };
const change = (fn: (w: FloorWord[]) => FloorWord[]) => withLock(floorFile(), () => { const w = fn(readFloorWords()); fs.mkdirSync(path.dirname(floorFile()), { recursive: true }); writeJson(floorFile(), { words: w }); });
/** His word for the epic, the newest kept. */
export const keepFloorWord = (w: FloorWord) => change((ws) => [...ws.filter((x) => x.epic !== w.epic), w]);
/** The beat stops starting the epic's tickets; true when it was on. */
export function dropFloorWord(epic: string): boolean { const had = readFloorWords().some((w) => w.epic === epic); if (had) change((ws) => ws.filter((x) => x.epic !== epic)); return had; }

const tops = new Map<string, string | null>();
const top = (dir: string) => {
  if (!tops.has(dir)) { try { tops.set(dir, fs.realpathSync(execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim())); } catch { tops.set(dir, null); } }
  return tops.get(dir)!;
};
/** The repo a ticket's work is in: its Mission Control ticket's project, at the repo's top; null when none is known. */
export function repoOf(key: string, w = { tickets: listTickets(), projects: listProjects() }): string | null {
  const k = planKeyOf(key), t = w.tickets.find((x) => x.aliases.some((a) => planKeyOf(a) === k)), repo = t?.project_id ? w.projects.find((p) => p.id === t.project_id)?.repo : null;
  return repo && fs.existsSync(repo) ? top(repo) : null;
}

/** The hot-part board of `repo`: every planned ticket in flight there but those in `except` (the epic's own, read beside it). */
export function repoHolds(repo: string | null, except: Set<string>): Holder[] {
  if (!repo) return [];
  const w = { tickets: listTickets(), projects: listProjects() };
  return planKeys().map((k) => planKeyOf(k.replace(/^GH_(\d+)$/, "gh#$1"))).filter((k) => !except.has(k) && repoOf(k, w) === repo).flatMap((key) => {
    const s = standing(readCrew(key), readPlanFile(key));
    return s.at === "flight" ? [{ key, parts: s.holds, flight: true }] : [];
  });
}
