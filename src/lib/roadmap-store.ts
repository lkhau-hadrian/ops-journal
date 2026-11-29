// Where an epic's roadmap lives (gh#195, docs/pm-workshop.md §2.1): ~/.ops/roadmaps/<EPIC>.json is the
// current revision, each one a newer revision replaces is kept as <EPIC>.r<N>.json, and
// <EPIC>.done.json keeps the epic's done tickets (§6.1). Written atomically, only by `ops roadmap`;
// the PM writes its draft to ~/.ops/drafts/<EPIC>/roadmap.json. Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { keepDone, type BoardTicket, type Kept, type Roadmap } from "./roadmap.ts";
import { OPS_HOME } from "./store.ts";

const DIR = () => path.join(OPS_HOME, "roadmaps");
const safe = (epic: string) => epic.toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
export const roadmapFile = (epic: string) => path.join(DIR(), `${safe(epic)}.json`);
export const roadmapRevisionFile = (epic: string, n: number) => path.join(DIR(), `${safe(epic)}.r${n}.json`);
export const keptFile = (epic: string) => path.join(DIR(), `${safe(epic)}.done.json`);
/** Where the PM writes its draft: outside every repo. */
export const roadmapDraftFile = (epic: string) => path.join(OPS_HOME, "drafts", safe(epic), "roadmap.json");
/** The epic's north star beside its roadmap (gh#326): the current version, each approved one a newer one replaces, and the PM's draft. */
export const northStarFile = (epic: string) => path.join(DIR(), `${safe(epic)}.northstar.json`);
export const northStarVersionFile = (epic: string, n: number) => path.join(DIR(), `${safe(epic)}.northstar.v${n}.json`);
export const northStarDraftFile = (epic: string) => path.join(OPS_HOME, "drafts", safe(epic), "northstar.json");

/** The epic's current roadmap, or null when it has none. */
export function readRoadmapFile(epic: string): Roadmap | null {
  try { return readJson<Roadmap>(roadmapFile(epic)); } catch { return null; }
}

/** One kept revision, or the current one when that's it; null when it isn't there. */
export function readRoadmapRevision(epic: string, n: number): Roadmap | null {
  const cur = readRoadmapFile(epic);
  if (cur?.revision === n) return cur;
  try { return readJson<Roadmap>(roadmapRevisionFile(epic, n)); } catch { return null; }
}

/** Saves the roadmap; when its revision moved on, the one it replaces is kept as <EPIC>.r<N>.json first. */
export function saveRoadmap(r: Roadmap) {
  fs.mkdirSync(DIR(), { recursive: true });
  const was = readRoadmapFile(r.epic);
  if (was && was.revision > 0 && was.revision < r.revision && !fs.existsSync(roadmapRevisionFile(r.epic, was.revision))) writeJson(roadmapRevisionFile(r.epic, was.revision), was);
  writeJson(roadmapFile(r.epic), r);
}

/** Every epic that has a roadmap. */
export function roadmapKeys(): string[] {
  try { return fs.readdirSync(DIR()).filter((f) => /^[A-Z0-9_-]+\.json$/.test(f)).map((f) => f.slice(0, -5)); } catch { return []; }
}

export function readKept(epic: string): Kept {
  try { return readJson<Kept>(keptFile(epic)); } catch { return {}; }
}
export function saveKept(epic: string, k: Kept) {
  fs.mkdirSync(DIR(), { recursive: true });
  writeJson(keptFile(epic), k);
}

/** The heartbeat's look at an epic's board (§6.1): its newly done tickets kept, reopened ones marked. True when the record changed. */
export function keepFromBoard(epic: string, tickets: (BoardTicket & { title: string })[], at: string): boolean {
  const r = readRoadmapFile(epic), base = r?.approved ? readRoadmapRevision(epic, r.approved.revision) : null;
  const k = keepDone(readKept(epic), tickets, base?.rows ?? null, at);
  if (k.changed) saveKept(epic, k.kept);
  return k.changed;
}
