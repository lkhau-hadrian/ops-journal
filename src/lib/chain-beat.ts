// The chain's cadence, run on every heartbeat, bottom up:
//
//   1. Each live manager whose report is due (an hour old, missing, or its ticket moved) is
//      asked to write one. A ticket with no live manager simply has no report; its director
//      still sees it on the Gantt.
//   2. Each department's director: its report is due when a manager below it reported since,
//      or every two hours. A live director is asked to write it; otherwise it's rolled up.
//   3. The VP, the same way over the directors, every four hours or when a director moved.
//
// Asking only, never writing for a live agent: a live agent's own judgement beats a roll-up.
// Each ask goes into the agent's window once and waits a full cadence before it's asked
// again, so a busy agent isn't nagged. Server only.
import { CADENCE_MS, dueFor, listReports, readReport, rollup, writeReport, type Level, type Report } from "./chain.ts";
import { listTickets, now } from "./store.ts";
import { typeIntoWezPane, wezPanes } from "./surface.ts";
import type { Segment } from "./types.ts";

export type ChainIO = {
  /** Jira keys on each department's Gantt. */
  deptKeys: (dept: string) => string[];
  /** The live window of a manager (by Jira key), director (by dept) or the VP, if any. */
  window: (level: Level, scope: string) => string | null;
  tell: (surface: string, text: string) => boolean;
  /** When this window was last asked for a report (so it isn't asked twice in a cadence). */
  asked: Map<string, string>;
  at?: string;
};

const DEPTS = ["legal", "people-ops", "entapps"];

/** "asked" now, "waiting" (asked within its cadence), or null: no live window to ask. */
function ask(io: ChainIO, level: Level, scope: string, why: string, ops: string): "asked" | "waiting" | null {
  const win = io.window(level, scope);
  if (!win) return null;
  const k = `${level}:${scope}`;
  const at = io.at ?? now();
  const last = io.asked.get(k);
  if (last && Date.parse(at) - Date.parse(last) < CADENCE_MS[level]) return "waiting";
  const cmd = level === "vp" ? `${ops} report vp all --json '<report>'` : `${ops} report ${level} ${scope} --json '<report>'`;
  const ok = io.tell(win, `[From Mission Control · the reporting chain · not Lannon] Your ${level} report is due (${why}). Refresh first, then write it: ${cmd} (the shape is in your instructions). No reply needed in the chat.`);
  if (!ok) return null;
  io.asked.set(k, at);
  return "asked";
}

export type ChainBeat = { asked: string[]; rolled: string[] };

export function beatChain(io: ChainIO, ops: string): ChainBeat {
  const at = io.at ?? now();
  const asked: string[] = [], rolled: string[] = [];
  const managers = listReports("manager");
  // 1. managers
  for (const dept of DEPTS) for (const key of io.deptKeys(dept)) {
    const r = readReport("manager", key);
    const d = dueFor(r, null, at);
    if (d && ask(io, "manager", key, d === "missing" ? "you haven't reported yet" : "it's been an hour", ops) === "asked") asked.push(`manager ${key}`);
  }
  // 2. directors
  for (const dept of DEPTS) {
    const keys = new Set(io.deptKeys(dept));
    const below = managers.filter((m) => keys.has(m.scope));
    const newest = below.map((m) => m.at).sort().at(-1) ?? null;
    const r = readReport("director", dept);
    const d = dueFor(r, newest, at);
    if (!d) continue;
    const got = ask(io, "director", dept, d === "changed" ? "a manager below you reported" : d === "missing" ? "you haven't reported yet" : "it's been two hours", ops);
    if (got) { if (got === "asked") asked.push(`director ${dept}`); continue; }
    // No live director: a factual roll-up keeps the VP current.
    writeReport(rollup("director", dept, below, at)); rolled.push(`director ${dept}`);
  }
  // 3. the VP
  const directors = listReports("director");
  const newest = directors.map((r) => r.at).sort().at(-1) ?? null;
  const vp = readReport("vp", "all");
  const d = dueFor(vp, newest, at);
  if (d) {
    const got = ask(io, "vp", "all", d === "changed" ? "a director reported" : d === "missing" ? "you haven't reported yet" : "it's been four hours", ops);
    if (got === "asked") asked.push("vp");
    else if (!got) { writeReport(rollup("vp", "all", directors, at)); rolled.push("vp"); }
  }
  return { asked, rolled };
}

/** Live windows for the chain, from Mission Control's segments. */
export function chainWindows(): (level: Level, scope: string) => string | null {
  const open = new Set((wezPanes() ?? []).map((p) => p.surface));
  const segs: Segment[] = listTickets().flatMap((t) => t.segments).filter((s) => s.ended_at === null && s.surface_id && open.has(s.surface_id));
  return (level, scope) => {
    const s = level === "manager"
      ? segs.find((x) => x.role === "manager" && x.jira_key === scope)
      : segs.find((x) => x.role === level && (level === "vp" || x.chain_scope === scope));
    return s?.surface_id ?? null;
  };
}

export const tellWindow = (surface: string, text: string) => typeIntoWezPane(surface, text) === "sent";
export type { Report };
