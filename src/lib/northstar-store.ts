// Where an epic's north star lives (gh#326, docs/task-lead-workshop.md §1.3): ~/.ops/roadmaps/<EPIC>.northstar.json
// is the current version, and each approved one a newer proposal replaces is kept as <EPIC>.northstar.v<N>.json.
// A refused proposal is never kept: its line stays in the history. Written atomically, only by `ops northstar`.
// A Mission Control epic (gh#N) has no file: it reads the master blueprint. Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { readBlueprint } from "./blueprint-read.ts";
import { approvedOf, starOfBlueprint, type NorthStar } from "./northstar.ts";
import { isIssueKey } from "./plan.ts";
import { readKickoffFile } from "./plan-store.ts";
import { northStarFile, northStarVersionFile, readRoadmapFile, roadmapKeys } from "./roadmap-store.ts";

/** The epic's current version, or null when it has none. */
export function readNorthStarFile(epic: string): NorthStar | null {
  try { return readJson<NorthStar>(northStarFile(epic)); } catch { return null; }
}

/** One kept version, or the current one when that's it. */
export function readNorthStarVersion(epic: string, n: number): NorthStar | null {
  const cur = readNorthStarFile(epic);
  if (cur?.version === n && cur.status === "approved") return cur;
  try { return readJson<NorthStar>(northStarVersionFile(epic, n)); } catch { return cur?.version === n ? cur : null; }
}

/** Saves the north star; an approved version a newer one replaces is kept as <EPIC>.northstar.v<N>.json first. */
export function saveNorthStar(ns: NorthStar) {
  fs.mkdirSync(path.dirname(northStarFile(ns.epic)), { recursive: true });
  const was = readNorthStarFile(ns.epic);
  if (was?.status === "approved" && was.version < ns.version && !fs.existsSync(northStarVersionFile(ns.epic, was.version))) writeJson(northStarVersionFile(ns.epic, was.version), was);
  writeJson(northStarFile(ns.epic), ns);
}

/** The north star plans are drawn against: the approved version, or for a gh#N epic the master blueprint in `repo`. */
export function readNorthStar(epic: string, repo = path.resolve(import.meta.dirname, "../..")): NorthStar | null {
  if (isIssueKey(epic)) { try { return starOfBlueprint(epic, readBlueprint(repo)); } catch { return null; } }
  return approvedOf(readNorthStarFile(epic), (n) => readNorthStarVersion(epic, n));
}

/** A plan's epic (gh#327) when the board isn't at hand: its kick-off's, else the roadmap that places it. A gh#N plan is its own: the blueprint. */
export function epicOfPlan(key: string): string | null {
  if (isIssueKey(key)) return key;
  return readKickoffFile(key)?.pm.epic ?? roadmapKeys().find((e) => readRoadmapFile(e)?.rows.some((r) => r.key === key)) ?? null;
}
