// Lean's reads (gh#509): a ticket's overhead from its crew file, its sub-tasks on its epic's master
// plan, and the defects on record; and how long each MC stop held its item. From ~/.ops only. Server only.
import fs from "node:fs";
import path from "node:path";
import { readCrew, type Crew } from "./crew.ts";
import type { Defect } from "./defects.ts";
import { addOverhead, overheadOf, stopEnd, type Overhead } from "./lean.ts";
import { planKeyOf } from "./plan.ts";
import { OPS_HOME, now } from "./store.ts";

/** A ticket's item time by mode: its own crew's items, then those of its sub-tasks its epic's master plan builds (gh#460). Never in the way: a crew it can't read counts nothing. */
export function ticketOverhead(key: string, epic: string | null, stops: Defect[], at = now()): Overhead {
  try { return readOverhead(key, epic, stops, at); } catch { return { building: 0, mc: 0, people: 0 }; }
}
function readOverhead(key: string, epic: string | null, stops: Defect[], at: string): Overhead {
  const own = overheadOf(readCrew(key), stops, at);
  if (!epic) return own;
  const m = readCrew(planKeyOf(epic));
  const subs = new Set((m.master?.subtasks ?? []).filter((s) => s.parent.toUpperCase() === key.toUpperCase()).map((s) => s.key.toUpperCase()));
  return subs.size ? addOverhead(own, overheadOf(m, stops, at, subs)) : own;
}

/** Every crew log's timestamps, by the sub-task or ticket each line names, oldest first: when an item next moved. */
export function moves(dir = path.join(OPS_HOME, "crew")): Map<string, string[]> {
  const by = new Map<string, string[]>();
  let files: string[] = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { return by; }
  for (const f of files) {
    let c: Crew;
    try { c = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Crew; } catch { continue; }
    for (const l of c.log ?? []) for (const k of [l.subtask, c.key]) if (k) by.set(k.toUpperCase(), [...(by.get(k.toUpperCase()) ?? []), l.ts]);
  }
  for (const v of by.values()) v.sort();
  return by;
}

/** How long a stop held its item: its own wait, or for a refusal until its item next moved on the log (else now). */
export function stopMs(d: Defect, by: Map<string, string[]>, at = now()): number {
  const next = d.key ? by.get(d.key.toUpperCase())?.find((t) => t > d.since) ?? null : null;
  return Math.max(0, stopEnd(d, next, at) - Date.parse(d.since));
}

/** Lannon's park on the plan whose loop or step works on `branch` (gh#436): his words, or null. */
export function parkedOn(branch: string, dir = path.join(OPS_HOME, "crew")): string | null {
  let files: string[] = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { return null; }
  for (const f of files) {
    let c: Crew;
    try { c = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Crew; } catch { continue; }
    const on = c.loop?.branch === branch || Object.values(c.plan?.steps ?? {}).some((l) => l.branch === branch);
    if (on && c.plan?.parked) return c.plan.parked.because;
  }
  return null;
}
