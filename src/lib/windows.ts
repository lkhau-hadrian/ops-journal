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
import { closeSurface, screenOf, tmuxSurface, wezPanes } from "./surface.ts";
import { clients } from "./tmux.ts";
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

/** Every open WezTerm window, with its seat, newest segment first per window. */
export function listWindows(): Win[] {
  const panes = wezPanes() ?? [];
  if (!panes.length) return [];
  const viewing = new Map(clients().map((c) => [c.tty, tmuxSurface(c.session)])); // a pane's tty → the tmux session it shows
  const crews = new Map<string, ReturnType<typeof readCrew>>();
  const crewWorker = (id: string) => {
    for (const t of listTickets()) {
      const key = t.segments.find((g) => g.worker_id === id)?.jira_key ?? t.aliases.find((a) => JIRA.test(a));
      if (!key) continue;
      const c = crews.get(key) ?? crews.set(key, readCrew(key)).get(key)!;
      const w = c.workers.find((x) => x.id === id);
      if (w) return { key, name: w.name, role: w.role, subtask: w.subtask };
    }
    return null;
  };
  const bySurface = new Map<string, { t: Ticket; g: Segment }>();
  for (const t of listTickets()) for (const g of t.segments) {
    if (g.ended_at !== null || !g.surface_id) continue;
    const prev = bySurface.get(g.surface_id);
    if (!prev || g.started_at > prev.g.started_at) bySurface.set(g.surface_id, { t, g });
  }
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

/** Every window's input line now, for the unsent scan: its seat's name (or WezTerm's title)
 *  and the bottom of its screen. */
export function windowScreens(wins = listWindows()): { surface: string; title: string; screen: string | null }[] {
  const one = [...new Map(wins.map((w) => [w.surface, w])).values()]; // a tmux session shown twice is read once
  return one.map((w) => ({ surface: w.surface, title: w.seat.kind === "untracked" ? w.title.replace(/^[✳◑◐✻*·\s]+/, "") : w.seat.title, screen: screenOf(w.surface, 30) }));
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
