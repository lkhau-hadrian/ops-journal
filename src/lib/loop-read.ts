// The loop as the app reads it: each ticket's loop with its two seats' states, computed from
// the seat's window and session the same way every other agent's state is (agents-live.ts:
// pane open, transcript activity within the cadence, last turn not an API error or a login
// prompt). One reader for the /api/loop route and the flow map, so the map draws a ticket's
// loop without a call per ticket. Server only.
import fs from "node:fs";
import { liveAgents, type LiveAgent } from "./agents-live.ts";
import { current, summarize, type Loop, type LoopSummary, type SeatRole, type SeatState, type SeatView } from "./build-loop.ts";
import { readCrew } from "./crew.ts";
import { listTickets } from "./store.ts";

/** A seat's state from the agent reading of its newest window: dead-auth beats everything, then waiting, live, idle; no window or none today is off. */
export function seatState(a: LiveAgent | undefined): SeatState {
  if (!a || !a.live) return "off";
  if (a.stuck && /logged out|login|401|403|unauthori/i.test(a.stuck)) return "dead-auth";
  if (a.state === "waiting") return "waiting";
  if (a.state === "working") return "live";
  return "idle";
}

/** Every loop ticket's summary, keyed by Jira key. `agents` may be passed in when the caller already read them. */
export function readLoops(keys: string[], agents = liveAgents()): Map<string, { loop: Loop; summary: LoopSummary }> {
  const out = new Map<string, { loop: Loop; summary: LoopSummary }>();
  // A seat's newest session: the newest segment carrying its seat_id, and the agent reading of it.
  const bySeat = new Map<string, LiveAgent>();
  const segs = listTickets().flatMap((t) => t.segments.filter((g) => g.seat_id).map((g) => ({ t, g })));
  for (const a of agents) {
    const g = segs.find((x) => x.g.id === a.id);
    if (!g?.g.seat_id) continue;
    const prev = bySeat.get(g.g.seat_id);
    if (!prev || a.started > prev.started) bySeat.set(g.g.seat_id, a);
  }
  for (const key of keys) {
    const c = readCrew(key);
    if (!c.loop) continue;
    const l = c.loop;
    const cur = current(l);
    const view = (role: SeatRole): SeatView => {
      const seat = l.seats[role];
      const a = bySeat.get(seat.id);
      const onIt = cur && (role === "builder" ? ["building", "changes"].includes(cur.state) : cur.state === "in review");
      return { role, state: seatState(a), item: onIt ? cur!.key : null, lastSaid: a?.lastSaid ?? "", since: a?.started ?? null, session: seat.session ?? null };
    };
    out.set(key, { loop: l, summary: summarize(l, { builder: view("builder"), reviewer: view("reviewer") }) });
  }
  return out;
}

/** Every ticket that has a loop, from the crew files. */
export function loopKeys(): string[] {
  const dir = `${process.env.OPS_HOME ?? `${process.env.HOME}/.ops`}/crew`;
  try { return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((k) => !!readCrew(k).loop); } catch { return []; }
}
