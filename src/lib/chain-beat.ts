// The chain's cadence, run on every heartbeat, bottom up:
//
//   1. Each live manager whose report is due (an hour old, missing, or its ticket moved) is
//      asked to write one. A ticket with no live manager simply has no report; its director
//      still sees it on the Gantt.
//   2. Each live PM (one per epic, only when Lannon opened it): due when a manager of one of
//      its tickets reported since, or every 90 minutes. Asked; never rolled up for (a PM slot
//      with no session reports nothing, and its tickets report straight to the director).
//   3. Each department's director: due when a PM or an uncovered manager below it reported
//      since, or every two hours. A live director is asked; otherwise it's rolled up from
//      its live PMs' reports plus the managers of tickets with no live PM, each ticket once.
//   4. The VP, the same way over the directors, every four hours or when a director moved.
//
// A live PM, director or VP whose report is older than the newest below it by more than 90
// minutes is stale (gh#427): it's nudged once for that stretch, by name and count, whatever its
// cadence says. And every live task lead is asked, on a board or not: a ticket that becomes a
// task lead's (a sub-task ticket, gh#408) is asked for its first report on the next beat.
//
// Asking only, never writing for a live agent: a live agent's own judgement beats a roll-up.
// Each ask goes into the agent's window once and waits a full cadence before it's asked
// again, so a busy agent isn't nagged. Server only.
import { CADENCE_MS, directorChildren, dueFor, freshness, listReports, readNudged, readReport, rollup, staleLine, writeNudged, writeReport, type Level, type Report } from "./chain.ts";
import { listTickets, now } from "./store.ts";
import { DEPARTMENTS } from "./departments.ts";
import { openSurfaces, typeIntoPane } from "./surface.ts";
import { seatOf, tellSeat, type Msg } from "./inbox.ts";
import type { Segment } from "./types.ts";

export type ChainIO = {
  /** Jira keys on each department's Gantt. */
  deptKeys: (dept: string) => string[];
  /** The departments on the board right now (listed, or found by a title tag); DEPTS when unset. */
  depts?: string[];
  /** A ticket's epic (its PM slot), from Jira's Epic Link; null when it has none. */
  epicOf?: (key: string) => string | null;
  /** The live window of a manager (by Jira key), director (by dept) or the VP, if any. */
  window: (level: Level, scope: string) => string | null;
  tell: (surface: string, text: string, msg?: Msg) => boolean; // with a Msg, to the seat's inbox (inbox.ts)
  /** When this window was last asked for a report (so it isn't asked twice in a cadence). */
  asked: Map<string, string>;
  /** Departments hidden under the VP (lib/branches.ts): the VP's report leaves them out. */
  hidden?: string[];
  /** Live task leads' keys, on a board or not (liveTaskLeads): each is asked for its report too. */
  leads?: string[];
  /** The stretch each stale level was last nudged for; ~/.ops/reports-chain/nudged.json when unset. */
  nudged?: Map<string, string>;
  /** The other PMs' current steps and the hot files, for a PM's report ask (peers.ts, gh#259). */
  peers?: (epic: string) => string;
  /** Tickets built outside the floor under a director (its department) or the VP (every department shown), from gh (gh#399): a roll-up names them too. */
  outside?: (level: "director" | "vp", scope: string) => string[];
  at?: string;
};

/** The departments that always report, when the board can't be read (lib/departments.ts). */
export const DEPTS = DEPARTMENTS.filter((d) => d.always).map((d) => d.id);

/** "asked" now, "waiting" (asked within its cadence), or null: no live window to ask. */
function ask(io: ChainIO, level: Level, scope: string, why: string, ops: string): "asked" | "waiting" | null {
  const win = io.window(level, scope);
  if (!win) return null;
  const k = `${level}:${scope}`;
  const at = io.at ?? now();
  const last = io.asked.get(k);
  if (last && Date.parse(at) - Date.parse(last) < CADENCE_MS[level]) return "waiting";
  const cmd = level === "vp" ? `${ops} report vp all --json '<report>'` : `${ops} report ${level === "manager" ? "task-lead" : level} ${scope} --json '<report>'`;
  const ok = io.tell(win, `[From Mission Control · the reporting chain · not Lannon] Your ${level === "pm" ? "project manager" : level === "manager" ? "task lead" : level} report is due (${why}). Refresh first, then write it: ${cmd} (the shape is in your instructions). No reply needed in the chat.${level === "pm" && io.peers ? `\n\nThe other project managers' plans now:\n${io.peers(scope)}` : ""}`,
    { kind: "report-due", key: `report-due:${k}:${at}`, seat: seatOf({ role: level, key: scope, scope }) });
  if (!ok) return null;
  io.asked.set(k, at);
  return "asked";
}

/** A roll-up with the tickets built outside the floor on it, when there are any. */
const named = (r: Report, outside: string[] | undefined): Report => (outside?.length ? { ...r, outside } : r);
const WORD: Record<Level, string> = { manager: "task lead", pm: "project manager", director: "director", vp: "VP" };
const pt = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });

/** A live level whose report is stale against the ones below it, told once a stretch (its report's at): true when told. */
function nudge(io: ChainIO, nudged: Map<string, string>, level: Exclude<Level, "manager">, scope: string, r: Report | null, below: Report[], ops: string): boolean {
  const f = freshness(r, below);
  if (!r || !f.stale) return false; // a missing report is asked as missing
  const k = `${level}:${scope}`;
  if (nudged.get(k) === r.at) return false;
  const win = io.window(level, scope);
  if (!win) return false;
  const refresh = level === "vp" ? `${ops} chain vp` : `${ops} chain ${level} ${scope}`;
  const cmd = level === "vp" ? `${ops} report vp all --json '<report>'` : `${ops} report ${level} ${scope} --json '<report>'`;
  const ok = io.tell(win, `[From Mission Control · the reporting chain · not Lannon] Your ${WORD[level]} report is ${staleLine(f)}: the newest is from ${pt(f.newestBelow!)} PT, yours from ${pt(r.at)} PT. Read them (${refresh}), then write yours: ${cmd}. No reply needed in the chat.`,
    { kind: "report-stale", key: `report-stale:${k}:${r.at}`, seat: seatOf({ role: level, key: scope, scope }) });
  if (!ok) return false;
  nudged.set(k, r.at);
  io.asked.set(k, io.at ?? now());
  return true;
}

export type ChainBeat = { asked: string[]; rolled: string[]; nudged: string[] };

export function beatChain(io: ChainIO, ops: string): ChainBeat {
  const DEPTS_NOW = io.depts?.length ? io.depts : DEPTS;
  const at = io.at ?? now();
  const asked: string[] = [], rolled: string[] = [], stale: string[] = [];
  const nudged = io.nudged ?? readNudged(), before = JSON.stringify([...nudged]);
  const managers = listReports("manager");
  const epicOf = io.epicOf ?? (() => null);
  const pmLive = (epic: string) => !!io.window("pm", epic);
  // 1. managers: every ticket on a board, and every live task lead (a sub-task ticket is on none)
  for (const key of new Set([...DEPTS_NOW.flatMap((d) => io.deptKeys(d)), ...(io.leads ?? [])])) {
    const r = readReport("manager", key);
    const d = dueFor(r, null, at);
    if (d && ask(io, "manager", key, d === "missing" ? "you haven't reported yet" : "it's been an hour", ops) === "asked") asked.push(`manager ${key}`);
  }
  // 2. project managers: only the ones with a session; due when a manager of theirs reported.
  const allKeys = DEPTS_NOW.flatMap((d) => io.deptKeys(d));
  const epics = [...new Set(allKeys.map(epicOf).filter((e): e is string => !!e))];
  for (const epic of epics) {
    if (!pmLive(epic)) continue;
    const mine = managers.filter((m) => epicOf(m.scope) === epic);
    const newest = mine.map((m) => m.at).sort().at(-1) ?? null;
    const pr = readReport("pm", epic);
    if (nudge(io, nudged, "pm", epic, pr, mine, ops)) { stale.push(`pm ${epic}`); continue; }
    const d = dueFor(pr, newest, at);
    if (d && ask(io, "pm", epic, d === "changed" ? "a task lead in your project reported" : d === "missing" ? "you haven't reported yet" : "it's been ninety minutes", ops) === "asked") asked.push(`pm ${epic}`);
  }
  // 3. directors: live PMs stand for their tickets; every other ticket's manager stands for itself.
  const pms = listReports("pm");
  for (const dept of DEPTS_NOW) {
    const keys = new Set(io.deptKeys(dept));
    const deptPms = pms.filter((p) => allKeys.some((k) => keys.has(k) && epicOf(k) === p.scope));
    const below = directorChildren(managers.filter((m) => keys.has(m.scope)), deptPms, epicOf, pmLive);
    const newest = below.map((m) => m.at).sort().at(-1) ?? null;
    const r = readReport("director", dept);
    if (nudge(io, nudged, "director", dept, r, below, ops)) { stale.push(`director ${dept}`); continue; }
    const d = dueFor(r, newest, at);
    if (!d) continue;
    const newestRep = [...below].sort((p, q) => q.at.localeCompare(p.at))[0];
    const got = ask(io, "director", dept, d === "changed" ? `a ${newestRep?.level === "pm" ? "project manager" : "task lead"} below you reported` : d === "missing" ? "you haven't reported yet" : "it's been two hours", ops);
    if (got) { if (got === "asked") asked.push(`director ${dept}`); continue; }
    // No live director: a factual roll-up keeps the VP current.
    writeReport(named(rollup("director", dept, below, at), io.outside?.("director", dept))); rolled.push(`director ${dept}`);
  }
  // 4. the VP, over the branches Lannon is showing (a hidden director still reports, above)
  const hidden = io.hidden ?? [];
  const directors = listReports("director").filter((r) => !hidden.includes(r.scope));
  const newest = directors.map((r) => r.at).sort().at(-1) ?? null;
  const vp = readReport("vp", "all");
  const d = dueFor(vp, newest, at);
  if (nudge(io, nudged, "vp", "all", vp, directors, ops)) stale.push("vp");
  else if (d) {
    const got = ask(io, "vp", "all", d === "changed" ? "a director reported" : d === "missing" ? "you haven't reported yet" : "it's been four hours", ops);
    if (got === "asked") asked.push("vp");
    else if (!got) { writeReport(named(rollup("vp", "all", directors, at), io.outside?.("vp", "all"))); rolled.push("vp"); }
  }
  if (!io.nudged && JSON.stringify([...nudged]) !== before) writeNudged(nudged);
  return { asked, rolled, nudged: stale };
}

/** The Jira keys of every live task lead, from Mission Control's segments: a sub-task ticket's too (gh#408). */
export function liveTaskLeads(): string[] {
  const open = openSurfaces();
  return [...new Set(listTickets().flatMap((t) => t.segments).filter((s) => s.role === "manager" && s.ended_at === null && s.jira_key && s.surface_id && open.has(s.surface_id)).map((s) => s.jira_key!))];
}

/** Live windows for the chain, from Mission Control's segments. */
export function chainWindows(): (level: Level, scope: string) => string | null {
  const open = openSurfaces();
  const segs: Segment[] = listTickets().flatMap((t) => t.segments).filter((s) => s.ended_at === null && s.surface_id && open.has(s.surface_id));
  return (level, scope) => {
    const s = level === "manager"
      ? segs.find((x) => x.role === "manager" && x.jira_key === scope)
      : segs.find((x) => x.role === level && (level === "vp" || x.chain_scope === scope)); // pm: chain_scope is the epic
    return s?.surface_id ?? null;
  };
}

/** The heartbeat telling a seat: to its inbox file when it's a seat (the doorbell rings at the beat's end), else typed with a receipt. */
export const tellWindow = (surface: string, text: string, msg?: Msg) => tellSeat(typeIntoPane, surface, text, msg, { seat: windowName(surface), via: "the heartbeat" });

/** A live window's seat, in words, for a receipt. */
function windowName(surface: string): string {
  for (const t of listTickets()) for (const g of t.segments) if (g.surface_id === surface && g.ended_at === null) {
    const key = g.jira_key ?? t.aliases.find((x) => /^[A-Z][A-Z0-9]+-\d+$/.test(x));
    return g.role === "manager" ? `${key} task lead` : g.role === "pm" ? `${g.chain_scope} project manager` : g.role === "director" ? `${g.chain_scope} director` : g.role === "vp" ? "VP" : `${key ?? t.id} session`;
  }
  return surface;
}
export type { Report };
