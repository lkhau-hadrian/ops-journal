// term-target — which terminal a seat's pane shows (gh#152). The app's terminal attaches by
// Mission Control's record only: the segment that was clicked names its tmux session (surface_id
// tmux:<name>, written when the session started), and that session's own labels (@mc_ticket,
// @mc_segment, set by ops) must name that segment back. Nothing is guessed from titles, panes or
// the newest session, and a name never comes from the browser. Server only.
import { isTmuxSurface, isWezSurface, tmuxNameOf } from "./surface.ts";
import { sessionName, type SessionInfo } from "./tmux.ts";
import type { Segment, Ticket } from "./types.ts";

export type Target =
  /** Attach: the session, and the segment and ticket it carries. */
  | { kind: "tmux"; name: string; ticketId: string; segmentId: string; cwd: string; title: string }
  /** An older seat, started before tmux: it lives in its WezTerm window only. */
  | { kind: "wezterm"; surface: string; ticketId: string; segmentId: string }
  /** Its terminal has ended: the time its last segment did, and whether `ops resume` can reopen it. */
  | { kind: "ended"; ticketId: string; segmentId: string; at: string | null; canResume: boolean }
  /** The recorded session is there but says it's someone else's: nothing is attached. */
  | { kind: "mismatch"; name: string; ticketId: string; segmentId: string; why: string }
  /** No such seat, or tmux couldn't be asked. */
  | { kind: "none"; why: string };

/** What the resolver reads from the world: a session's labels (null: no such session; undefined: tmux didn't answer), a WezTerm pane's being open. */
export type TargetIo = { info: (name: string) => SessionInfo | null | undefined; wezOpen: (surface: string) => boolean; lastActive?: (g: Segment) => string | null };

/** One conversation's segments: a resumed session continues the same Claude conversation. */
const conversation = (t: Ticket, s: Segment) => (s.session_id ? t.segments.filter((x) => x.session_id === s.session_id) : [s]);
const newest = (a: Segment, b: Segment) => b.started_at.localeCompare(a.started_at);

/** The terminal for the segment Lannon clicked. */
export function resolveTarget(t: Ticket | undefined, segmentId: string, io: TargetIo): Target {
  const s = t?.segments.find((x) => x.id === segmentId);
  if (t && !s) return starting(t, segmentId, io);
  if (!t || !s) return { kind: "none", why: "no such session" };
  const same = conversation(t, s).sort(newest);
  let mismatch: Target | null = null;
  for (const g of same.filter((x) => isTmuxSurface(x.surface_id))) {
    const name = tmuxNameOf(g.surface_id)!;
    const info = io.info(name);
    if (info === undefined) return { kind: "none", why: "tmux didn't answer" };
    if (info === null) continue; // that session has ended; an older segment may hold another
    if (info.name === name && info.ticket === t.id && info.segment === g.id) return { kind: "tmux", name, ticketId: t.id, segmentId: g.id, cwd: info.cwd, title: info.title };
    mismatch ??= { kind: "mismatch", name, ticketId: t.id, segmentId: g.id, why: info.ticket || info.segment ? `it carries ticket ${info.ticket || "?"}, session ${info.segment || "?"}` : "it carries no seat's labels" };
  }
  if (mismatch) return mismatch;
  const wez = same.find((x) => x.ended_at === null && isWezSurface(x.surface_id) && io.wezOpen(x.surface_id!));
  if (wez) return { kind: "wezterm", surface: wez.surface_id!, ticketId: t.id, segmentId: wez.id };
  // Its session is gone: the record may not have caught up yet (expireVanished closes the segment
  // within seconds), so the time is its last end, or when it last did something.
  const ends = same.map((x) => x.ended_at).filter((x): x is string => !!x).sort();
  const at = same.some((x) => x.ended_at === null) ? io.lastActive?.(same.find((x) => x.ended_at === null)!) ?? null : ends.at(-1) ?? null;
  return { kind: "ended", ticketId: t.id, segmentId: s.id, at, canResume: !!s.session_id };
}

/**
 * A seat ops has just started and Claude hasn't bound yet (gh#164: the app opens its terminal
 * straight after a launch or resume): its session is named for the segment it will become,
 * mc-<ticket>-<segment>, and carries that ticket and segment as its labels from the start. Both
 * must match; the name is made here from the ticket and segment, never taken from the browser.
 */
function starting(t: Ticket, segmentId: string, io: TargetIo): Target {
  let name: string;
  try { name = sessionName(t.id, segmentId); } catch { return { kind: "none", why: "no such session" }; }
  const info = io.info(name);
  if (info === undefined) return { kind: "none", why: "tmux didn't answer" };
  if (info && info.name === name && info.ticket === t.id && info.segment === segmentId) return { kind: "tmux", name, ticketId: t.id, segmentId, cwd: info.cwd, title: info.title };
  return { kind: "none", why: "no such session" };
}
