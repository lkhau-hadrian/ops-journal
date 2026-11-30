// The flow map's shared helpers (gh#389): the words its cards, panels and feed use, its clocks,
// a seat's colour and name, which seats are on the map, what a sticky ties to, and the calls the
// panels make. Pure and client-safe: no node modules.
import type { Tag } from "./sketch";
import type { Flow, Message, Seat } from "./flow";
import { deptColor, deptName } from "./depts";
import type { Pt, Size } from "./flow-layout";

export type View = { x: number; y: number; k: number };
export type Pulse = { id: string; m: Message; path: string[]; t0: number; dur: number };
export type Chat = { title: string; kind: Seat["kind"]; task: string; chat: { ticketId: string; segmentId: string }; dept?: string | null };
export type Side = "inbox" | "feed" | "gantt" | "windows" | "recent";
export type Replay = { from: number; to: number; t: number; speed: number; playing: boolean };

export const KIND_WORD: Record<Message["kind"], string> = { ask: "asked", answer: "answered", order: "told", handoff: "handed work to", done: "finished, to", review: "reviewed, to", report: "reported to", read: "was read by", nudge: "asked for a report from", action: "did, for" };
export const HEALTH: Record<string, string> = { "on-track": "On track", "at-risk": "At risk", blocked: "Blocked", done: "Done" };
export const LEVEL: Record<Seat["kind"], string> = { you: "You · CTO", vp: "VP", director: "Director", project: "Project manager", manager: "Task lead", planner: "Planner", builder: "Builder", reviewer: "Reviewer", check: "Check", worker: "Agent", session: "Your session", issue: "GitHub issue" };
export const RANGES = [{ id: "1h", ms: 3_600_000, label: "1 hour" }, { id: "6h", ms: 6 * 3_600_000, label: "6 hours" }, { id: "24h", ms: 86_400_000, label: "24 hours" }, { id: "3d", ms: 3 * 86_400_000, label: "3 days" }];
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
export const ago = (iso: string, now: number) => { const s = Math.max(0, (now - Date.parse(iso)) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
export const colorOf = (s: Seat | undefined) => (s?.dept ? deptColor(s.dept) ?? "var(--ink-3)" : "var(--ink)");
// A seat's name in a sentence: a task lead by its ticket's title (short), never by its number.
export const nameOf = (s: Seat | undefined) => {
  if (!s) return "?";
  if (s.kind === "builder" || s.kind === "reviewer") return `${s.parent?.slice(4) ?? ""} ${LEVEL[s.kind]}${s.seat?.agent ? ` (${s.seat.agent})` : ""}`;
  if (s.kind === "manager") { const t = s.task.split(/[:.]\s/)[0].trim(); return `${t.length > 48 ? `${t.slice(0, 46)}…` : t} task lead`; }
  return s.title;
};
export const shortDay = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** The seats on the map: hidden departments, folded projects and shut epics left out; with Active only, the ones that are live or spoke, and their branches. */
export function visibleSeats(flow: Flow | null, hideIdle: boolean, folded: Set<string>, hiddenDepts: string[]): Seat[] {
  const parentIn = new Map((flow?.seats ?? []).map((s) => [s.id, s.parent]));
  const underFold = (id: string) => { let c = parentIn.get(id); while (c) { if (folded.has(c)) return true; c = parentIn.get(c); } return false; };
  const off = new Set(hiddenDepts);
  // A folded epic's task leads with no running Builder leave at once; the next answer from the server leaves them out too.
  const shutEpics = new Set((flow?.seats ?? []).filter((s) => s.epic && !folded.has(`${s.id}:open`)).map((s) => s.id));
  // Running, as the server reads it: its Builder's window is open, or its Planner is up.
  const running = new Set((flow?.seats ?? []).flatMap((s) => (s.epic?.subs ?? []).filter((x) => x.live).map((x) => `issue:${x.number}`)));
  const shutOut = (id: string): boolean => { const p = parentIn.get(id); return !!p && ((shutEpics.has(p) && !running.has(id)) || shutOut(p)); };
  const all = (flow?.seats ?? []).filter((s) => !(s.dept && off.has(s.dept)) && !underFold(s.id) && !shutOut(s.id));
  if (!hideIdle) return all;
  const spoke = new Set((flow?.messages ?? []).flatMap((m) => [m.from, m.to]));
  // A project stays while anything under it is showing, so a live manager keeps its branch.
  const shown = all.filter((s) => s.kind === "you" || s.kind === "vp" || s.kind === "director" || s.live || spoke.has(s.id));
  const keep = new Set(shown.map((s) => s.id));
  for (const s of shown) { let c = s.parent; while (c) { keep.add(c); c = parentIn.get(c) ?? null; } }
  return all.filter((s) => keep.has(s.id));
}

type Box = { x: number; y: number; w: number; h: number };
/** What a sticky connected to a card is tied to (#128), for every card, hidden ones too, so a
 *  sticky keeps its tie and its label while its branch is off the map: a director → its
 *  department's doc; a project manager (or No project) → its project's doc; a task lead, builder,
 *  reviewer, session or issue leaf → its ticket's project doc, else its department's. */
export function tiesOf(flow: Flow | null, sel: string | null, seatBox: (id: string) => Box | null) {
  const all = flow?.seats ?? [], seatOf = new Map(all.map((s) => [s.id, s]));
  const epicUp = (s: Seat) => { for (let x: Seat | undefined = s, i = 0; x && i < 8; x = x.parent ? seatOf.get(x.parent) : undefined, i++) if (x.kind === "project") return x.project?.epic ?? null; return null; };
  const tagOf = (id: string): Tag | null => { const s = seatOf.get(id); if (!s?.dept || s.kind === "you" || s.kind === "vp") return null; return { dept: s.dept, project: s.kind === "director" ? null : epicUp(s), seat: id }; };
  const projName = new Map(all.flatMap((s) => (s.kind === "project" && s.project?.epic ? [[s.project.epic, s.title.split(":")[0].trim()] as const] : [])));
  const nameOf = (t: Tag) => [deptName(t.dept) || t.dept, t.project ? projName.get(t.project) ?? t.project : ""].filter(Boolean).join(" · ");
  const sendName = (t: Tag) => {
    const s = t.seat ? seatOf.get(t.seat) : undefined;
    if (!s) return t.project ? projName.get(t.project) ?? t.project : `the ${deptName(t.dept) || t.dept} director`;
    if (s.kind === "director") return s.dept === "mc" ? "Mission Control" : `the ${s.title}`;
    if (s.epic) return `the ${s.task} project`;
    if (s.kind === "project") return s.project?.epic ? s.title.split(":")[0].trim() : `${deptName(s.dept) || s.dept} (no project)`;
    if (s.kind === "manager") return `${s.title} task lead`;
    if (s.kind === "issue") return `issue ${s.title}`;
    const lead = s.parent ? seatOf.get(s.parent) : undefined;
    return lead?.kind === "manager" ? `${lead.title} ${s.title.toLowerCase()}` : s.title;
  };
  // "Add note" is offered on a selected director or project manager card.
  const picked = sel ? seatOf.get(sel) : undefined, box = picked ? seatBox(picked.id) : null, tag = picked && (picked.kind === "director" || picked.kind === "project") ? tagOf(picked.id) : null;
  return { tagOf, nameOf, sendName, selCard: box && tag ? { id: picked!.id, box, tag } : null };
}

/** The view that fits every card on the board, with room for the bars over its top and bottom; null before the board exists. */
export function fitView(el: HTMLElement | null, seats: Seat[], pos: (id: string) => Pt, sizeOf: (id: string, kind: string) => Size): View | null {
  if (!el || !seats.length) return null;
  const xs = seats.flatMap((s) => { const p = pos(s.id), c = sizeOf(s.id, s.kind); return [p.x - c.w / 2, p.x + c.w / 2]; });
  const ys = seats.flatMap((s) => { const p = pos(s.id), c = sizeOf(s.id, s.kind); return [p.y - c.h / 2, p.y + c.h / 2]; });
  // Room for the bars floating over the top and bottom of the board.
  const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + 40, minY = Math.min(...ys) - 24, maxY = Math.max(...ys) + 70;
  const TOP = 52; // the strip across the top of the board
  const H = el.clientHeight - TOP;
  const k = clamp(Math.min(el.clientWidth / (maxX - minX), H / (maxY - minY)), 0.2, 1.2);
  return { k, x: (el.clientWidth - (maxX - minX) * k) / 2 - minX * k, y: TOP + (H - (maxY - minY) * k) / 2 - minY * k };
}

/** Who the Ask bar can ask: the VP, each shown department's director, each live project manager and task lead. */
export function askTargets(seats: Seat[], hiddenDepts: string[]) {
  return [
    { to: "vp" as const, scope: "all", label: "VP" },
    ...seats.filter((s) => s.kind === "director" && s.dept && !hiddenDepts.includes(s.dept)).map((s) => ({ to: "director" as const, scope: s.dept!, label: s.title })),
    ...seats.filter((s) => s.kind === "project" && s.live && s.project?.epic).map((s) => ({ to: "pm" as const, scope: s.project!.epic!, label: `${s.project!.epic} project manager` })),
    ...seats.filter((s) => s.kind === "manager" && s.live).map((s) => ({ to: "manager" as const, scope: s.title, label: `${s.task.split(/[:.]\s/)[0].slice(0, 40)} task lead` })),
  ];
}

// A Mission Control task lead's panel speaks for its Builder (the issue's session): its state and chat.
export const withBuilder = (s: Seat, byId: Map<string, Seat>): Seat => { const b = byId.get(`seat:gh#${s.issue?.number}:builder`); return b ? { ...s, live: b.live, state: b.state, stuck: b.stuck, ask: b.ask, doing: b.doing, chat: b.chat } : s; };

/** "Show terminal": its WezTerm window when one shows it; else (inApp) its terminal opens here, in the drawer (gh#164). */
export async function showTerm(sess: { ticketId: string; segmentId: string }, onLand: (r: unknown) => void) {
  const b = await post(`/api/session/${sess.ticketId}/${sess.segmentId}`, { focus: true }) as { inApp?: boolean };
  if (b.inApp) onLand({ ticket_id: sess.ticketId, segment: sess.segmentId });
  return b;
}

export async function post(url: string, body?: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
  return b;
}
