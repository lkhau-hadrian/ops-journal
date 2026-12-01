// The reporting chain: managers report to their project's manager (a PM, one per Jira epic)
// when it has a session, else to their department's director; PMs report to their director;
// directors report to the VP; and Lannon (the CTO) can ask any of them anything. Each report
// is a short status in one shape, written on a cadence and whenever something material
// changes, so every level above always has a current picture without rereading transcripts.
//
//   manager  (one per Jira ticket)  → ~/.ops/reports-chain/manager/<KEY>.json
//   pm       (one per Jira epic)    → ~/.ops/reports-chain/pm/<EPIC>.json
//   director (one per department)   → ~/.ops/reports-chain/director/<dept>.json
//   vp       (one, every department) → ~/.ops/reports-chain/vp.json
//
// A PM slot exists for every epic (from Jira's Epic Link); it has a session only when Lannon
// opens one, so idle projects cost nothing. Each level reads only the level below it: a
// director's roll-up is its PMs' reports plus the managers of tickets with no live PM, so a
// ticket is never counted twice and never orphaned.
//
// The heartbeat asks each live agent for its report when one is due (see dueFor), and the
// agent writes it with `ops report`. A level that has no live window still reports: the
// heartbeat writes a factual roll-up from what's below it, so the chain never goes stale.
// Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME, now } from "./store.ts";

export type Level = "manager" | "pm" | "director" | "vp";

/** One status report, the same shape at every level. */
export type Report = {
  level: Level;
  scope: string; // ENTAPPS-99 · legal · all
  at: string;
  by: "agent" | "rollup"; // written by the live agent, or summed up by the heartbeat
  health: "on-track" | "at-risk" | "blocked" | "done";
  headline: string; // one plain sentence: where it stands
  moved: string[]; // what changed since the last report
  next: string[]; // what happens next, with who
  blocked: { what: string; on: string }[]; // waiting on a person or decision
  needsLannon: string[]; // decisions only he can make
  due?: string | null; // YYYY-MM-DD, the scope's own due date
  children?: { scope: string; health: Report["health"]; headline: string; at: string }[]; // what it rolled up
  /** Tickets built outside the floor (gh#399), from gh: added by Mission Control to every PM, director and VP report, so capacity counts stay honest. */
  outside?: string[];
};

const ROOT = () => path.join(OPS_HOME, "reports-chain");
const file = (level: Level, scope: string) =>
  level === "vp" ? path.join(ROOT(), "vp.json") : path.join(ROOT(), level, `${scope.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);

export function readReport(level: Level, scope: string): Report | null {
  try { return JSON.parse(fs.readFileSync(file(level, scope), "utf8")) as Report; } catch { return null; }
}
export function writeReport(r: Report) {
  const f = file(r.level, r.scope);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  writeJson(f, r);
}
export function listReports(level: Exclude<Level, "vp">): Report[] {
  const dir = path.join(ROOT(), level);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Report);
}

const HEALTH: Report["health"][] = ["blocked", "at-risk", "on-track", "done"];
const worst = (hs: Report["health"][]) => (hs.length ? HEALTH.find((h) => hs.includes(h))! : "on-track");

/** Check an agent's report before it's saved: what's missing, in words it can act on. */
export function validate(r: Partial<Report>): string[] {
  const p: string[] = [];
  if (!r.headline?.trim()) p.push("headline is missing: one plain sentence on where it stands");
  if (!r.health || !HEALTH.includes(r.health)) p.push(`health must be one of ${HEALTH.join(", ")}`);
  for (const k of ["moved", "next", "needsLannon"] as const) if (r[k] !== undefined && !Array.isArray(r[k])) p.push(`${k} must be a list`);
  if (r.blocked !== undefined && (!Array.isArray(r.blocked) || r.blocked.some((b) => !b?.what || !b?.on))) p.push("blocked must be a list of { what, on }");
  return p;
}

/**
 * How often each level reports. A report is due when it's older than its cadence, or when
 * something below it moved since (a child report is newer), so a quiet ticket costs nothing
 * and a busy one reports as soon as it changes.
 */
export const CADENCE_MS: Record<Level, number> = { manager: 60 * 60_000, pm: 90 * 60_000, director: 2 * 60 * 60_000, vp: 4 * 60 * 60_000 };

/**
 * How fresh a level's report is against the ones below it (gh#427): stale when the newest report
 * below is more than one stretch (90 min) newer than its own, or it has none while some below do.
 * notAbsorbed counts the reports below written after it.
 */
export const STALE_MS = 90 * 60_000;
export type Freshness = { at: string | null; by: Report["by"] | null; newestBelow: string | null; notAbsorbed: number; stale: boolean };
export function freshness(r: Report | null, below: (Report | null)[]): Freshness {
  const got = below.filter((b): b is Report => !!b);
  const newestBelow = got.map((b) => b.at).sort().at(-1) ?? null;
  const notAbsorbed = got.filter((b) => !r || b.at > r.at).length;
  const stale = r ? !!newestBelow && Date.parse(newestBelow) - Date.parse(r.at) > STALE_MS : notAbsorbed > 0;
  return { at: r?.at ?? null, by: r?.by ?? null, newestBelow, notAbsorbed, stale };
}
/** "stale: 3 reports below not absorbed", or null when it's fresh. */
export const staleLine = (f: Freshness) => (f.stale ? `stale: ${f.notAbsorbed} report${f.notAbsorbed === 1 ? "" : "s"} below not absorbed` : null);

/** The stretch each stale level was nudged for (its report's at), so the beat nudges it once a stretch. */
const NUDGED = () => path.join(ROOT(), "nudged.json");
export function readNudged(): Map<string, string> {
  try { return new Map(Object.entries(JSON.parse(fs.readFileSync(NUDGED(), "utf8")) as Record<string, string>)); } catch { return new Map(); }
}
export function writeNudged(m: Map<string, string>) {
  fs.mkdirSync(ROOT(), { recursive: true });
  writeJson(NUDGED(), Object.fromEntries(m));
}

export function dueFor(r: Report | null, newestBelow: string | null, at = now()): "missing" | "stale" | "changed" | null {
  if (!r) return "missing";
  if (newestBelow && newestBelow > r.at) return "changed";
  if (Date.parse(at) - Date.parse(r.at) > CADENCE_MS[r.level]) return "stale";
  return null;
}

/**
 * A factual roll-up when no live agent is there to write one: the worst health below, the
 * counts, and everything below that's blocked or needs Lannon, each line naming its source.
 * It never guesses; anything judged ("I'd do X next") comes only from a live agent.
 */
export function rollup(level: Exclude<Level, "manager">, scope: string, children: Report[], at = now()): Report {
  const by = (h: Report["health"]) => children.filter((c) => c.health === h).length;
  const open = children.filter((c) => c.health !== "done");
  const n = (k: number, noun: [string, string]) => `${k} ${noun[k === 1 ? 0 : 1]}`;
  // A director's children may be project managers' reports (each standing for its tickets) and
  // tickets' own reports: "1 project and 3 tickets reporting", so each is counted once, as itself.
  const pms = children.filter((c) => c.level === "pm").length;
  const who = level === "vp" ? n(children.length, ["department", "departments"])
    : [pms && n(pms, ["project", "projects"]), children.length - pms && n(children.length - pms, ["ticket", "tickets"])].filter(Boolean).join(" and ");
  const parts = [by("blocked") && `${by("blocked")} blocked`, by("at-risk") && `${by("at-risk")} at risk`, by("on-track") && `${by("on-track")} on track`, by("done") && `${by("done")} done`].filter(Boolean);
  const headline = children.length
    ? `${who} reporting: ${parts.join(", ")}.`
    : `Nothing to report yet: no ${level === "vp" ? "departments" : "tickets"} have reported.`;
  return {
    level, scope, at, by: "rollup", health: worst(open.map((c) => c.health)),
    headline,
    moved: children.flatMap((c) => c.moved.slice(0, 2).map((m) => `${c.scope}: ${m}`)).slice(0, 10),
    next: children.flatMap((c) => c.next.slice(0, 1).map((m) => `${c.scope}: ${m}`)).slice(0, 10),
    blocked: children.flatMap((c) => c.blocked.map((b) => ({ what: `${c.scope}: ${b.what}`, on: b.on }))),
    needsLannon: children.flatMap((c) => c.needsLannon.map((n) => `${c.scope}: ${n}`)),
    due: children.map((c) => c.due).filter(Boolean).sort()[0] ?? null,
    children: children.map((c) => ({ scope: c.scope, health: c.health, headline: c.headline, at: c.at })),
  };
}

/**
 * What a director rolls up: each live PM's report stands for its tickets, and every other
 * ticket's manager report stands for itself. `pmLive(epic)` says whether that PM has a
 * session: a PM slot with no session reports nothing, so its tickets fall straight through
 * to the director. Each ticket is counted once.
 */
export function directorChildren(managers: Report[], pms: Report[], epicOf: (key: string) => string | null, pmLive: (epic: string) => boolean): Report[] {
  const covered = new Set(pms.filter((p) => pmLive(p.scope)).map((p) => p.scope));
  const viaPm = pms.filter((p) => covered.has(p.scope));
  const direct = managers.filter((m) => { const e = epicOf(m.scope); return !e || !covered.has(e); });
  return [...viaPm, ...direct];
}

/** The report as an agent reads it, in plain text. */
export function render(r: Report | null, title: string, f?: Freshness): string {
  const st = f && staleLine(f);
  if (!r) return `${title}: no report yet.${st ? ` ⚠ ${st}` : ""}`;
  const age = Math.round((Date.now() - Date.parse(r.at)) / 60_000);
  const L = [`${title} · ${r.health} · ${r.headline} (${age < 60 ? `${age}m` : `${Math.round(age / 60)}h`} ago, ${r.by === "agent" ? "written by its agent" : "rolled up"})`];
  if (r.moved.length) L.push(`  moved: ${r.moved.join("; ")}`);
  if (r.next.length) L.push(`  next: ${r.next.join("; ")}`);
  if (r.blocked.length) L.push(`  blocked: ${r.blocked.map((b) => `${b.what} (on ${b.on})`).join("; ")}`);
  if (r.needsLannon.length) L.push(`  needs Lannon: ${r.needsLannon.join("; ")}`);
  if (r.due) L.push(`  due ${r.due}`);
  if (r.outside?.length) L.push(`  built outside the floor (${r.outside.length}): ${r.outside.join("; ")}`);
  if (st) L.push(`  ⚠ ${st}: the newest from ${Math.round((Date.now() - Date.parse(f!.newestBelow!)) / 60_000)}m ago`);
  return L.join("\n");
}
