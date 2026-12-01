// seat-panes — which tmux pane a seat is in, asked of tmux itself (gh#413, FLOOR-10).
//
// A seat's record said its window was closed while its Builder sat alive in tmux (ENTAPPS-746,
// 30 Nov), and retried wakes opened three copies of one Builder (#211). The record only ever
// knew what the last wake wrote. This asks tmux: every session carries the seat it was started
// for (@mc_seat; one started before that is known by the segment bound in it), its cwd and what
// runs in its foreground. A seat is the pane of its id in its own worktree: live (Claude, or its
// script starting it), or ended (Claude exited to its shell). A worktree holds one live seat per
// role: a second is refused, naming the first. Server only.
import fs from "node:fs";
import path from "node:path";
import { sleepSync } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, listTickets } from "./store.ts";
import { SHELL, paneLife, promptLine, promptOn, screenOf, tmuxSurface } from "./surface.ts";
import { labelSeat, listSessions, type SessionInfo } from "./tmux.ts";
import type { Ticket } from "./types.ts";

/** A seat's role is its id's last part: seat:<KEY>:builder, seat:<KEY>:S1:reviewer, seat:<KEY>:planner. */
export const seatRole = (id: string) => id.split(":").at(-1) ?? "";

const real = (p: string) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
/** Whether a pane's cwd is the worktree or a folder in it (a loop seat opens in the project's folder there). */
export function inWorktree(cwd: string, worktree: string): boolean {
  if (!cwd || !worktree) return false;
  const a = real(cwd), b = real(worktree).replace(/\/+$/, "");
  return a === b || a.startsWith(`${b}/`);
}

export type SeatPanes = {
  /** Its live pane (the newest, if a race left more than one). */
  live: SessionInfo | null;
  /** Its pane whose Claude exited to the shell: the window to bring it back in. */
  ended: SessionInfo | null;
  /** Another live seat of the same role in the same worktree: a second one is refused, naming it. */
  clash: SessionInfo | null;
  /** Every other live pane of this seat: copies a race opened (#211). */
  extra: SessionInfo[];
};

/** A seat's panes among `sessions`, by the seat each one is (`seatOf`) and its cwd. Pure. */
export function seatPanesOf(seat: { id: string; worktree: string }, sessions: SessionInfo[], seatOf: (s: SessionInfo) => string | null, at = Date.now()): SeatPanes {
  const here = sessions.filter((s) => inWorktree(s.cwd, seat.worktree)).sort((a, b) => b.created.localeCompare(a.created));
  const mine = here.filter((s) => seatOf(s) === seat.id);
  const live = mine.filter((s) => paneLife(s, at) === "live");
  const role = seatRole(seat.id);
  return {
    live: live[0] ?? null,
    ended: mine.find((s) => paneLife(s, at) === "ended") ?? null,
    clash: here.find((s) => { const id = seatOf(s); return !!id && id !== seat.id && seatRole(id) === role && paneLife(s, at) === "live"; }) ?? null,
    extra: live.slice(1),
  };
}

/** The seat a session is: its own @mc_seat, else the seat of the newest segment bound in it. */
export function seatOfSession(tickets: Ticket[] = listTickets()): (s: SessionInfo) => string | null {
  const by = new Map<string, { seat: string; at: string }>();
  for (const t of tickets) for (const g of t.segments) {
    if (!g.seat_id || !g.surface_id) continue;
    const prev = by.get(g.surface_id);
    if (!prev || g.started_at > prev.at) by.set(g.surface_id, { seat: g.seat_id, at: g.started_at });
  }
  return (s) => s.seat || by.get(tmuxSurface(s.name))?.seat || null;
}

/** A seat's panes now; null when tmux couldn't be asked (a sandboxed call), which is never "none". */
export function findSeat(seat: { id: string; worktree: string }, sessions = listSessions(), seatOf = seatOfSession()): SeatPanes | null {
  return sessions ? seatPanesOf(seat, sessions, seatOf) : null;
}

/** The live pane a seat is in now, as a surface (tmux:<name>), or null. */
export function liveSeatPane(seat: { id: string; worktree: string }): string | null {
  const p = findSeat(seat);
  return p?.live ? tmuxSurface(p.live.name) : null;
}

/** Refused: the worktree already holds a live seat of this role (gh#413). */
export class SeatTaken extends Error {}

/**
 * Before a seat's window opens: where it may run. A live pane of its own or of another seat of its
 * role in that worktree refuses, naming the pane, so a retried wake never opens a second window.
 * Its own ended pane is returned, to run in again (`reuse`); else null, for a new session. Pure.
 */
export function placeSeat(p: SeatPanes, seatId: string): { reuse: SessionInfo | null } {
  const role = seatRole(seatId);
  if (p.live) throw new SeatTaken(`the ${role} ${seatId} is already live in tmux ${p.live.name}: it's told there, never opened twice`);
  if (p.clash) throw new SeatTaken(`this worktree already has a live ${role}, ${seatOfLabel(p.clash)} in tmux ${p.clash.name}: one ${role} per worktree`);
  return { reuse: p.ended };
}
const seatOfLabel = (s: SessionInfo) => s.seat || s.title || s.name;

/** Check-and-open under the seat's lock: two wakes at once (the beat and ops) open one window between them. */
export function withSeatLock<T>(seatId: string, fn: () => T): T {
  return withLock(path.join(OPS_HOME, "seats", seatId.replace(/[^A-Za-z0-9_-]/g, "_")), fn, { timeoutMs: 30_000 });
}

/** Wait for a revived Claude's input box (no dialog over it), up to `ms`: true once it's there. */
export function waitForBox(surface: string, ms = 60_000, read = (s: string) => screenOf(s, 30), wait = sleepSync): boolean {
  for (let t = 0; t <= ms; t += 500) {
    const sc = read(surface);
    if (promptLine(sc) === "" && !promptOn(sc)) return true;
    wait(500);
  }
  return false;
}

/** What a window is now, for windowHolds: gone (null), or open with what runs in it (tmux's command; "" when it can't be told) and its screen. */
export type WindowLook = { command: string; screen: string | null } | null;
/** How long a wake watches its new window (gh#443). OPS_WAKE_HOLD_MS: a test's own. */
export const holdMs = () => Number(process.env.OPS_WAKE_HOLD_MS ?? 30_000);

/**
 * A window just opened by a wake, watched for up to `ms` (gh#443): null once its Claude is up (its
 * input box, or a dialog), or if it's still starting at the end; else why it didn't hold: closed,
 * or at its shell (the seat's script ends in `exec $SHELL -l`, so a Claude that exited leaves one).
 */
export function windowHolds(surface: string, look: (s: string) => WindowLook, ms = holdMs(), wait = sleepSync): string | null {
  let ran = false;
  for (let t = 0; ; t += 500) {
    const w = look(surface), secs = Math.round(t / 1000);
    if (!w) return `its window closed within ${secs} s of opening`;
    if (promptLine(w.screen) !== null || promptOn(w.screen)) return null;
    const shell = SHELL.test(w.command);
    if (shell && ran) return `its Claude exited to the shell within ${secs} s of opening`;
    if (w.command && !shell) ran = true;
    if (t >= ms) return shell ? `its Claude never came up in ${secs} s: the window sits at its shell` : null;
    wait(500);
  }
}

/** One thing the beat's step found: a record re-bound (written to the crew log), or a seat with copies (the heartbeat's log only: it repeats each beat). */
export type Reconciled = { kind: "rebound" | "copies"; text: string };

/** A seat in a crew file: its record's surface and what the beat may set it to. */
export type SeatRecord = { id: string; worktree: string; surface: string | null | undefined; set: (surface: string) => void; label: string };

/**
 * The beat's step (gh#413): each seat's record checked against tmux. A seat whose record names a
 * pane that isn't its live one, while a live one is there, is re-bound to it, and the session gets
 * its @mc_seat label if it lacked one. Returns one line per change, and one per seat a race left
 * with copies (never closed here: a copy may hold work). Pure but for `label`.
 */
export function reconcileSeats(seats: SeatRecord[], sessions: SessionInfo[], seatOf: (s: SessionInfo) => string | null, at = Date.now(), label: (name: string, seat: string) => void = () => {}): Reconciled[] {
  const out: Reconciled[] = [];
  for (const r of seats) {
    const p = seatPanesOf(r, sessions, seatOf, at);
    if (p.live) {
      const live = tmuxSurface(p.live.name);
      if (!p.live.seat) label(p.live.name, r.id);
      if (r.surface !== live) { out.push({ kind: "rebound", text: `${r.label} re-bound to its live window ${p.live.name}${r.surface ? ` (its record said ${r.surface})` : ""}` }); r.set(live); }
    }
    // An ended pane is left to the record as it is: wake and tell find it again (findSeat) and resume it there.
    if (p.extra.length) out.push({ kind: "copies", text: `${r.label} has ${p.extra.length + 1} live windows: ${[p.live!, ...p.extra].map((x) => x.name).join(", ")}; it's told in ${p.live!.name}` });
  }
  return out;
}

/** Every seat a crew file holds: the loop's two, each plan step's two, the Planner, and each issue step's Builder. */
export function crewSeats(c: { key: string; loop?: { seats: Record<string, { id: string; worktree: string; surface: string | null }> }; plan?: { planner?: { id: string; worktree: string; surface: string | null }; steps?: Record<string, { seats: Record<string, { id: string; worktree: string; surface: string | null }> }>; issue?: Record<string, { worktree: string; surface?: string | null }> } }): SeatRecord[] {
  const rec = (s: { id: string; worktree: string; surface: string | null }, label: string): SeatRecord => ({ id: s.id, worktree: s.worktree, surface: s.surface, set: (x) => { s.surface = x; }, label });
  const out: SeatRecord[] = [];
  for (const [role, s] of Object.entries(c.loop?.seats ?? {})) out.push(rec(s, `${c.key}'s ${role}`));
  for (const [id, l] of Object.entries(c.plan?.steps ?? {})) for (const [role, s] of Object.entries(l.seats)) out.push(rec(s, `${c.key} ${id}'s ${role}`));
  if (c.plan?.planner) out.push(rec(c.plan.planner, `${c.key}'s Planner`));
  for (const [id, r] of Object.entries(c.plan?.issue ?? {})) out.push({ id: issueSeatId(c.key, id), worktree: r.worktree, surface: r.surface, set: (x) => { r.surface = x; }, label: `${c.key} ${id}'s builder` });
  return out;
}
/** An issue step's Builder seat, as its window is launched with it (seats.ts issueStepIo). */
export const issueSeatId = (key: string, step: string) => `seat:${key}:${step}:builder`;

/** The live wiring of the beat's step: tmux asked once, labels written to sessions that lacked one. Null when tmux couldn't be asked. */
export function reconcileLive(seats: SeatRecord[], sessions = listSessions()): Reconciled[] | null {
  if (!sessions) return null;
  return reconcileSeats(seats, sessions, seatOfSession(), Date.now(), (name, seat) => { labelSeat(name, seat); });
}
