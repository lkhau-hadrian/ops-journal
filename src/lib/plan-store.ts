// Where a ticket's plan lives (gh#174, docs/plans-on-the-map.md §3.1): ~/.ops/plans/<KEY>.json is
// the current revision; each one a newer revision replaces is kept beside it as <KEY>.r<N>.json,
// so the Change history can be read back. Written atomically, only by `ops plan`; the Planner
// writes its draft to ~/.ops/drafts/<KEY>/plan.json and `ops plan propose` checks it in. Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import type { Kickoff } from "./kickoff.ts";
import type { Plan } from "./plan.ts";
import { OPS_HOME } from "./store.ts";

const DIR = () => path.join(OPS_HOME, "plans");
/** A key as a file name: a Jira key as it is, an issue's gh#191 as GH_191 (crew.ts names its file the same way). */
const safe = (key: string) => key.toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
export const planFile = (key: string) => path.join(DIR(), `${safe(key)}.json`);
export const revisionFile = (key: string, n: number) => path.join(DIR(), `${safe(key)}.r${n}.json`);
/** Where the Planner writes its draft: outside every repo, the one place it may write. */
export const draftFile = (key: string) => path.join(OPS_HOME, "drafts", safe(key), "plan.json");

/** The kick-off payload a ticket's plan started from (gh#193 193-4), as it was sent, its later words in `also`. */
export const kickoffFile = (key: string) => path.join(DIR(), `${safe(key)}.kickoff.json`);
export function readKickoffFile(key: string): Kickoff | null {
  try { return readJson<Kickoff>(kickoffFile(key)); } catch { return null; }
}
export function saveKickoffFile(k: Kickoff) {
  fs.mkdirSync(DIR(), { recursive: true });
  writeJson(kickoffFile(k.key), k);
}

/** The ticket's current plan, or null when it has none. */
export function readPlanFile(key: string): Plan | null {
  try { return readJson<Plan>(planFile(key)); } catch { return null; }
}

/** Saves the plan; when its revision moved on, the one it replaces is kept as <KEY>.r<N>.json first. */
export function savePlan(p: Plan) {
  fs.mkdirSync(DIR(), { recursive: true });
  const was = readPlanFile(p.key);
  if (was && was.revision > 0 && was.revision < p.revision && !fs.existsSync(revisionFile(p.key, was.revision))) writeJson(revisionFile(p.key, was.revision), was);
  writeJson(planFile(p.key), p);
}

/** Every revision kept for the ticket, oldest first, the current one last. */
export function planHistory(key: string): Plan[] {
  const re = new RegExp(`^${safe(key)}\\.r(\\d+)\\.json$`);
  let names: string[] = [];
  try { names = fs.readdirSync(DIR()).filter((f) => re.test(f)); } catch { return []; }
  const old = names.map((f) => Number(f.match(re)![1])).sort((a, b) => a - b).flatMap((n) => { try { return [readJson<Plan>(revisionFile(key, n))]; } catch { return []; } });
  const cur = readPlanFile(key);
  return cur ? [...old, cur] : old;
}

/** Every ticket that has a plan. */
export function planKeys(): string[] {
  try { return fs.readdirSync(DIR()).filter((f) => /^[A-Z0-9_-]+\.json$/.test(f)).map((f) => f.slice(0, -5)); } catch { return []; }
}
