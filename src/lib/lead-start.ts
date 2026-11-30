// One start for a task lead (gh#400 FLOOR-8). The floor's Start (/api/launch), the Workshop's
// Kick off and the PM's `ops kickoff` (ops kickoff), and `ops launch <KEY> --task-lead` in a
// terminal all call startTaskLead: the same seat (its launch env), the same brief, the same floor
// row (the segment `ops bind` opens from that env), the same log line, and one check-in in the
// epic PM's inbox. Only who started it and why differ. The world is injected (seats.ts wires the
// real one), so the four paths are tested as one. Server only.
import { post, seatOf, type Msg } from "./inbox.ts";
import { log, readCrew, saveCrew } from "./crew.ts";
import { listTickets, logEvent } from "./store.ts";
import { held, type Claim, type Claims } from "./claims.ts";

export type LeadBy = "floor" | "workshop" | "pm" | "terminal";
export const LEAD_BY: readonly LeadBy[] = ["floor", "workshop", "pm", "terminal"];
/** Who started a lead, as its brief, its log and its PM's check-in say it. */
export const LEAD_WHO: Record<LeadBy, string> = {
  floor: "Lannon, from the floor's Start",
  workshop: "Lannon, from the Workshop's Kick off",
  pm: "the project manager, through its kick-off",
  terminal: "Lannon, from a terminal (ops launch --task-lead)",
};
/** A start's words when its caller gives none. */
export const LEAD_WORDS: Record<LeadBy, string> = { floor: "Lannon pressed Start on the floor", workshop: "Lannon pressed Kick off in the Workshop", pm: "the project manager kicked it off", terminal: "Lannon ran ops launch --task-lead" };

export type LeadStart = { key: string; at: string; by: LeadBy; words: string; epic: string | null };
/** The seat every path opens: the env `ops bind` reads to open the floor row (role manager, the Jira key, no sub-task). */
export type LeadSeat = { env: Record<string, string>; cwd: string; title: string };
/** The floor row the seat binds as: what the floor, the map and the PM's Workshop list. */
export type LeadRow = { role: "manager"; jira_key: string; jira_subtask: null; seat: string };

export type LeadStartIo = {
  now: () => string;
  /** The Mission Control ticket the lead lives on, and the folder it opens in. */
  ticket: () => { id: string; home: string };
  /** The project (epic) the ticket sits in, or null. */
  epic: () => string | null;
  /** The lead's window when one is open already: a second start brings it forward, nothing else. */
  live: () => { segment: string; surface: string } | null;
  focus: (surface: string) => void;
  /** The whole brief: the task lead's standing brief with the start's block in it (briefs.ts). */
  brief: (s: LeadStart) => Promise<string> | string;
  /** The first line of its plan, else of its kick-off: what the check-in names. */
  firstLine: (s: LeadStart) => string;
  /** Opens the window: writes the brief, starts Claude in it with the seat's env. */
  open: (seat: LeadSeat, brief: string) => { surface: string; segment: string | null; pane: string | null; file: string };
  /** The PM's window, when it's open: its doorbell rings now; else the heartbeat rings it when it opens. */
  ring: (seat: string) => void;
};

export type LeadStarted = {
  ok: true; key: string; ticket_id: string; by: LeadBy; who: string; words: string; epic: string | null;
  seat: LeadSeat; row: LeadRow; brief: string; dry?: true; already_open?: true;
  segment: string | null; surface: string | null; pane_id: string | null; brief_file: string | null;
  checkin: { seat: string; text: string; fresh: boolean } | null;
};

/** The check-in Mission Control posts to the epic PM's inbox: who started the lead, its first line, and how to answer. */
export function checkinText(s: LeadStart, line: string, ops = "ops"): string {
  return [
    `[From Mission Control · not Lannon] ${s.key}'s task lead started (by ${LEAD_WHO[s.by]}): ${line.trim() || s.words}`,
    "",
    `It has your context (your doc's lines on ${s.key}, the decisions, its open PRs, your last report, what the other leads on ${s.epic} hold and the roadmap's order), and it reads your reply in its inbox before its first hand or kick-off.`,
    `Answer it now with what it should know to jump in: where it fits in the order, what the other leads are doing, what it should claim first. Your reply goes to its inbox and its doorbell rings:`,
    `  ${ops} tell ${s.key} "<your reply>"`,
    `What every lead on ${s.epic} holds: ${ops} claim list ${s.epic}`,
  ].join("\n");
}

/** The one start. `dry` builds the seat and the brief and opens, posts and logs nothing. */
export async function startTaskLead(key: string, start: { by: LeadBy; words?: string }, io: LeadStartIo, o: { dry?: boolean; ops?: string } = {}): Promise<LeadStarted> {
  const t = io.ticket(), epic = io.epic();
  const s: LeadStart = { key, at: io.now(), by: start.by, words: start.words?.trim() || LEAD_WORDS[start.by], epic };
  const seat: LeadSeat = { env: { OPS_LAUNCH_TICKET: t.id, OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: "", OPS_ROLE: "manager" }, cwd: t.home, title: `${t.id} · ${key} task lead · starting…` };
  const row: LeadRow = { role: "manager", jira_key: key, jira_subtask: null, seat: seatOf({ role: "manager", key })! };
  const base = { ok: true as const, key, ticket_id: t.id, by: s.by, who: LEAD_WHO[s.by], words: s.words, epic, seat, row };
  // One task lead per ticket: an open one comes forward, and nothing is posted or logged again.
  const run = o.dry ? null : io.live();
  if (run) { io.focus(run.surface); return { ...base, brief: "", already_open: true, segment: run.segment, surface: run.surface, pane_id: null, brief_file: null, checkin: null }; }
  const brief = await io.brief(s);
  if (o.dry) return { ...base, brief, dry: true, segment: null, surface: null, pane_id: null, brief_file: null, checkin: null };
  const w = io.open(seat, brief);
  // The check-in: one file in the PM's inbox per start (its key is this start), and its doorbell.
  const pm = epic ? seatOf({ role: "pm", scope: epic }) : null;
  const text = pm ? checkinText(s, io.firstLine(s), o.ops) : null;
  const msg: Msg | null = pm ? { kind: "lead-start", key: `lead-start:${key}:${s.at}`, from: "Mission Control, not Lannon" } : null;
  const posted = pm && text && msg ? post(pm, { ...msg, text }, s.at) : null;
  if (pm && posted?.fresh) io.ring(pm);
  // The log line, the same from every path: the crew's (the ticket picture and the PM's Workshop read it) and the event log.
  const c = readCrew(key);
  c.leadStart = { at: s.at, by: s.by, words: s.words.slice(0, 300), epic, checkin: posted?.name ?? null };
  log(c, `${key}'s task lead started (by ${LEAD_WHO[s.by]}): "${s.words.slice(0, 200)}".${pm ? ` Its check-in is in the ${epic} project manager's inbox.` : " It sits in no project, so no project manager was told."}`);
  saveCrew(c);
  logEvent({ ts: s.at, type: "lead.start", ticket_id: t.id, data: { key, by: s.by, words: s.words, epic, segment: w.segment, surface: w.surface, checkin: posted?.name ?? null } });
  return { ...base, brief, segment: w.segment, surface: w.surface, pane_id: w.pane, brief_file: w.file, checkin: pm && text ? { seat: pm, text, fresh: !!posted?.fresh } : null };
}

/** `ops tell <KEY>` answering a check-in: true while the lead's last start has a check-in its PM hasn't answered. */
export const checkinOpen = (key: string) => { const s = readCrew(key).leadStart; return !!s?.checkin && !s.replied; };
/** Marks the lead's check-in answered: its PM's next tell needs Lannon's word again. */
export function checkinAnswered(key: string, at: string) {
  const c = readCrew(key);
  if (!c.leadStart || c.leadStart.replied) return;
  c.leadStart.replied = at;
  saveCrew(c);
}

/** A task lead on an epic, however it was started: its newest window's state, who started it last and why, and what it holds. */
export type EpicLead = { key: string; state: "live" | "open" | "closed"; since: string; segment: string; ticket: string; by: LeadBy | null; words: string | null; claims: Claim[] };

/** Every task lead on the epic's tickets (`keys`), newest window each, live ones first; `open` is the windows open now. */
export function leadsOn(keys: string[], open: Set<string>, claims: Claims): EpicLead[] {
  const want = new Set(keys.map((k) => k.toUpperCase())), mine = held(claims);
  const newest = new Map<string, { t: string; g: { id: string; started_at: string; ended_at: string | null; surface_id: string | null } }>();
  for (const t of listTickets()) for (const g of t.segments) {
    const k = (g.role === "manager" ? g.jira_key ?? t.aliases.find((a) => want.has(a.toUpperCase())) : null)?.toUpperCase();
    if (!k || !want.has(k)) continue;
    const had = newest.get(k);
    if (!had || g.started_at > had.g.started_at) newest.set(k, { t: t.id, g });
  }
  const rank = { live: 0, open: 1, closed: 2 } as const;
  return [...newest].map(([key, { t, g }]): EpicLead => {
    const s = readCrew(key).leadStart;
    const state = g.ended_at !== null ? "closed" : g.surface_id && open.has(g.surface_id) ? "live" : "open";
    return { key, state, since: g.started_at, segment: g.id, ticket: t, by: s?.by ?? null, words: s?.words ?? null, claims: mine.filter((x) => x.key === key) };
  }).sort((a, b) => rank[a.state] - rank[b.state] || b.since.localeCompare(a.since));
}
