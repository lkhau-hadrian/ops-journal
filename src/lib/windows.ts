// Every WezTerm window, and the seat it belongs to. Agent windows take their names from
// whatever Claude last did, so seven windows read "People Ops director session" when one
// is that director and the rest are managers and agents it spoke to (2026-10-25). Here a
// window is named by its seat, from the segment Mission Control opened in it, and the
// name is pinned through the same user var the ticket badge uses, so WezTerm's title and
// tab formatters show it over anything the shell writes. A window that is a view of one of
// Mission Control's tmux sessions (gh#152) is that session's seat; the session, not the window, is
// what Mission Control types into and reads, so it's the surface listed. Server only.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { readCrew } from "./crew.ts";
import { listTickets } from "./store.ts";
import { seatOfSession } from "./seat-panes.ts";
import { closeSurface, paneLife, screenOf, tmuxSurface, wezPanes } from "./surface.ts";
import { clients, listSessions, type SessionInfo } from "./tmux.ts";
import { seatName, type SeatScreen } from "./choice.ts";
import { deptOf } from "./departments.ts";
import type { Segment, Ticket } from "./types.ts";

export type WindowSeat =
  | { kind: "vp" | "director" | "pm" | "manager" | "worker" | "reviewer" | "session"; id: string; title: string; ticketId: string; segmentId: string; dept: string | null }
  | { kind: "untracked"; id: null; title: string; ticketId: null; segmentId: null; dept: null };
/** surface: what Mission Control talks to (the pane, or the tmux session a pane shows); pane: the WezTerm window. */
export type Win = { surface: string; pane: number; tty: string; title: string; seat: WindowSeat; duplicate: boolean; tmux?: string };

const WEZ = "/Applications/WezTerm.app/Contents/MacOS/wezterm";
const JIRA = /^[A-Z][A-Z0-9]+-\d+$/;
const DEPT_NAME: Record<string, string> = new Proxy({}, { get: (_, id) => (typeof id === "string" && id ? deptOf(id).name : undefined) });

/** The seat a live segment is, and the name its window should carry. */
export function seatOf(t: Ticket, g: Segment, crewWorker: (workerId: string) => { key: string; name: string; role: "worker" | "reviewer"; subtask: string } | null): WindowSeat {
  const key = g.jira_key ?? t.aliases.find((a) => JIRA.test(a)) ?? null;
  if (g.role === "vp") return { kind: "vp", id: "vp", title: "VP", ticketId: t.id, segmentId: g.id, dept: null };
  if (g.role === "director") return { kind: "director", id: `dir:${g.chain_scope}`, title: `${DEPT_NAME[g.chain_scope ?? ""] ?? g.chain_scope} director`, ticketId: t.id, segmentId: g.id, dept: g.chain_scope ?? null };
  if (g.role === "pm" && g.chain_scope) return { kind: "pm", id: `proj:${g.chain_scope}`, title: `${g.chain_scope} project manager`, ticketId: t.id, segmentId: g.id, dept: null };
  if (g.role === "manager" && key) return { kind: "manager", id: `mgr:${key}`, title: `${key} task lead`, ticketId: t.id, segmentId: g.id, dept: null };
  if (g.worker_id) {
    const w = crewWorker(g.worker_id);
    if (w) return { kind: w.role, id: `agent:${g.worker_id}`, title: `${w.name} · ${w.role === "reviewer" ? "reviews" : "on"} ${w.subtask} · ${w.key}`, ticketId: t.id, segmentId: g.id, dept: null };
  }
  const sub = g.jira_subtask ? ` · ${g.jira_subtask}` : "";
  return { kind: "session", id: `sess:${g.id}`, title: `${t.id}${key ? ` · ${key}` : ""}${sub} · ${t.title}`.slice(0, 80), ticketId: t.id, segmentId: g.id, dept: null };
}

type CrewWorker = (workerId: string) => { key: string; name: string; role: "worker" | "reviewer"; subtask: string } | null;

/** A crew worker by its id, reading each ticket's crew once. */
function crewWorkers(tickets: Ticket[]): CrewWorker {
  const crews = new Map<string, ReturnType<typeof readCrew>>();
  return (id) => {
    for (const t of tickets) {
      const key = t.segments.find((g) => g.worker_id === id)?.jira_key ?? t.aliases.find((a) => JIRA.test(a));
      if (!key) continue;
      const c = crews.get(key) ?? crews.set(key, readCrew(key)).get(key)!;
      const w = c.workers.find((x) => x.id === id);
      if (w) return { key, name: w.name, role: w.role, subtask: w.subtask };
    }
    return null;
  };
}

/** Each surface's newest open segment. */
function openSegments(tickets: Ticket[]): Map<string, { t: Ticket; g: Segment }> {
  const bySurface = new Map<string, { t: Ticket; g: Segment }>();
  for (const t of tickets) for (const g of t.segments) {
    if (g.ended_at !== null || !g.surface_id) continue;
    const prev = bySurface.get(g.surface_id);
    if (!prev || g.started_at > prev.g.started_at) bySurface.set(g.surface_id, { t, g });
  }
  return bySurface;
}

/** Every open WezTerm window, with its seat, newest segment first per window. */
export function listWindows(): Win[] {
  const panes = wezPanes() ?? [];
  if (!panes.length) return [];
  const viewing = new Map(clients().map((c) => [c.tty, tmuxSurface(c.session)])); // a pane's tty → the tmux session it shows
  const tickets = listTickets();
  const crewWorker = crewWorkers(tickets);
  const bySurface = openSegments(tickets);
  let titles: Map<number, string>;
  try {
    const raw = execFileSync(WEZ, ["cli", "--no-auto-start", "list", "--format", "json"], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] });
    titles = new Map((JSON.parse(raw) as { pane_id: number; title: string }[]).map((p) => [p.pane_id, p.title]));
  } catch { titles = new Map(); }
  const wins: Win[] = panes.map((p) => {
    const tmux = viewing.get(p.tty);
    const surface = tmux ?? p.surface;
    const hit = bySurface.get(surface);
    const seat: WindowSeat = hit ? seatOf(hit.t, hit.g, crewWorker) : { kind: "untracked", id: null, title: titles.get(p.pane) ?? "", ticketId: null, segmentId: null, dept: null };
    return { surface, pane: p.pane, tty: p.tty, title: titles.get(p.pane) ?? "", seat, duplicate: false, ...(tmux ? { tmux } : {}) };
  });
  // Two windows on one seat: the older one is the duplicate (the newer is the one Mission
  // Control would talk to).
  // Two views of one tmux session are one seat in two windows, never a duplicate seat.
  const seen = new Map<string, Win>();
  for (const w of [...wins].sort((a, b) => (bySurface.get(b.surface)?.g.started_at ?? "").localeCompare(bySurface.get(a.surface)?.g.started_at ?? ""))) {
    if (!w.seat.id) continue;
    const first = seen.get(w.seat.id);
    if (first && first.surface !== w.surface) w.duplicate = true; else if (!first) seen.set(w.seat.id, w);
  }
  return wins;
}

const seatKey = (seat: string | null) => seat?.match(/^seat:([^:]+):/)?.[1] ?? null;
/** The seat id and ticket of a segment's window: a loop or plan seat's, or a crew worker's. A task lead's, a PM's or the VP's is none. */
function seatOfSeg(g: Segment | undefined, tmuxSeat = ""): { seat: string | null; key: string | null } {
  const seat = g?.seat_id ?? (g?.worker_id ? `agent:${g.worker_id}` : null) ?? (tmuxSeat || null);
  return { seat, key: seat ? (g?.jira_key ?? seatKey(seat)) : null };
}

/**
 * Every seat's pane now, for the beat's scans (unsent text, choice menus: gh#412): each WezTerm
 * window, and every live Mission Control tmux session no window shows, so a Builder running
 * unwatched is read too. A tmux session shown twice is read once. `lines`: how far up to read.
 */
export function windowScreens(wins = listWindows(), sessions: SessionInfo[] | null = listSessions(), lines = 60): SeatScreen[] {
  const tickets = listTickets();
  const bySurface = openSegments(tickets);
  const one = [...new Map(wins.map((w) => [w.surface, w])).values()];
  const out: SeatScreen[] = one.map((w) => ({ surface: w.surface, title: w.seat.kind === "untracked" ? w.title.replace(/^[✳◑◐✻*·\s]+/, "") : w.seat.title, ...seatOfSeg(bySurface.get(w.surface)?.g), screen: screenOf(w.surface, lines) }));
  const seen = new Set(out.map((w) => w.surface));
  const seatOfS = seatOfSession(tickets), crewWorker = crewWorkers(tickets);
  for (const s of sessions ?? []) {
    const surface = tmuxSurface(s.name);
    if (seen.has(surface) || paneLife(s) === "ended") continue; // a shell reads nothing and asks nothing
    const hit = bySurface.get(surface), at = seatOfS(s) ?? "";
    const title = at ? seatName(at) : hit ? seatOf(hit.t, hit.g, crewWorker).title : s.title || s.name;
    out.push({ surface, title, ...seatOfSeg(hit?.g, at), screen: screenOf(surface, lines) });
  }
  return out;
}

/** Pin each tracked window's name to its seat, through the ops_seat user var the WezTerm
 *  config reads. Returns the surfaces renamed this pass (title changed). */
export function nameWindows(wins = listWindows(), remembered = new Map<string, string>()): string[] {
  const done: string[] = [];
  for (const w of wins) {
    if (w.seat.kind === "untracked") continue;
    const want = w.seat.title;
    if (remembered.get(w.tty) === want) continue; // by window: two views of one tmux session are each named
    try {
      fs.writeFileSync(w.tty, `\x1b]1337;SetUserVar=ops_seat=${Buffer.from(want).toString("base64")}\x07`);
      remembered.set(w.tty, want);
      done.push(w.surface);
    } catch { /* the pane closed between listing and naming */ }
  }
  return done;
}

/** Close a WezTerm window by its pane. On a tmux seat that only detaches the view: the session runs on. */
export function closeWindow(pane: number): boolean {
  if (!Number.isInteger(pane) || pane < 0) return false;
  return closeSurface(`wezterm:${pane}`);
}
