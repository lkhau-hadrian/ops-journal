// What Mission Control knows of a ticket's seats, for outside.ts (gh#399): when its first task lead,
// Planner, Builder or Reviewer opened, and every PR its loops recorded. From ~/.ops only. Server only.
import { execFileSync } from "node:child_process";
import { readCrew } from "./crew.ts";
import type { Loop } from "./build-loop.ts";
import { listTickets } from "./store.ts";
import type { Ticket } from "./types.ts";
import { OUTSIDE_FLOOR, outsideList, outsidePrs, type OutsidePr, type PrFact, type SeatTrace } from "./outside.ts";

/** A ticket's seats as outsidePrs reads them. `tickets` once per read, when the caller has them. */
export function seatTrace(key: string, tickets: Ticket[] = listTickets()): SeatTrace {
  const K = key.toUpperCase(), seat = `SEAT:${K}:`;
  const starts: string[] = [];
  for (const t of tickets) for (const g of t.segments) {
    if ((g.role === "manager" && g.jira_key?.toUpperCase() === K) || g.seat_id?.toUpperCase().startsWith(seat)) starts.push(g.started_at);
  }
  const c = readCrew(K);
  for (const w of c.workers) starts.push(w.started);
  if (c.plan?.since) starts.push(c.plan.since);
  const loops: Loop[] = [...(c.loop ? [c.loop] : []), ...Object.values(c.plan?.steps ?? {})];
  const prs = new Set<string>([...loops.flatMap((l) => l.items.flatMap((i) => (i.pr ? [i.pr.url] : []))), ...c.workers.flatMap((w) => (w.pr ? [w.pr.url] : []))]);
  return { since: starts.sort()[0] ?? null, prs };
}

/** Each ticket's outside PRs (only the ones that have any), its sub-tasks' keys counted as its own. */
export function outsideByTicket(keys: string[], prs: PrFact[], subsOf: (key: string) => string[] = () => [], tickets: Ticket[] = listTickets()): Map<string, OutsidePr[]> {
  const out = new Map<string, OutsidePr[]>();
  for (const k of keys) {
    const o = outsidePrs([k, ...subsOf(k)], prs, seatTrace(k, tickets));
    if (o.length) out.set(k, o);
  }
  return out;
}

/** The app's PR list as it already is (`/api/prs?cached=1`: no gh call of its own); null when the app doesn't answer. */
export function appPrs(base: string): PrFact[] | null {
  try { return (JSON.parse(execFileSync("curl", ["-sS", "-m", "30", `${base}/api/prs?cached=1`], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] })) as { prs?: PrFact[] }).prs ?? null; } catch { return null; }
}

/** One line per ticket built outside the floor, for ops chain and the reports: "ENTAPPS-742 · built outside the floor · PR #205 merged 30 Nov". */
export function outsideLines(keys: string[], prs: PrFact[], tickets?: Ticket[]): string[] {
  return [...outsideByTicket(keys, prs, undefined, tickets)].map(([k, o]) => `${k} · ${OUTSIDE_FLOOR} · ${outsideList(o)}`);
}
