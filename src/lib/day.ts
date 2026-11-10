// day — Today v2. One local calendar day of work, measured from the terminals and then
// written up. Server-only (reads transcripts and runs `claude -p`).
//
// Measured here, in code: active time per ticket comes from the times of your messages
// and Claude's replies in that ticket's sessions, bucketed in 10-minute slots (a slot
// with any message counts), so a clock left running all day doesn't read as a day of
// work. Hours, entries, messages, merged PRs and closures are facts.
//
// Written by the model, once per Generate: each ticket's short name, what it is, before
// and after, and its steps typed as decisions, dead ends and wins, from that day's
// journal and starred replies. Saved per day under ~/.ops/days, so reading a day back
// never re-runs the model.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { askClaude, extractJson } from "./claude.ts";
import { transcriptTurns } from "./harvest.ts";
import { OPS_HOME, listProjects, listTickets } from "./store.ts";
import type { Day, DayLink, DayStep, DayTicket, DayWait } from "./day-types.ts";
import type { Ticket } from "./types.ts";

const DIR = path.join(OPS_HOME, "days");
const SLOT = 10; // minutes
export const localDate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
const bounds = (date: string) => { const a = new Date(`${date}T00:00:00`); return [a.getTime(), a.getTime() + 864e5] as const; };
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function readDay(date: string): Day | null { try { return JSON.parse(fs.readFileSync(path.join(DIR, `${date}.json`), "utf8")); } catch { return null; } }
function writeDay(d: Day) { fs.mkdirSync(DIR, { recursive: true }); writeJson(path.join(DIR, `${d.date}.json`), d); }
export type DaySummary = { date: string; built: string; minutes: number; tickets: number; closed: number; projects: { name: string; color: string; minutes: number }[]; lead: string | null };
// Every built day, newest first, with what the history list shows for it.
export function daySummaries(): DaySummary[] {
  return listDays().flatMap((date) => { const d = readDay(date); if (!d) return [];
    const top = d.tickets[0];
    return [{ date, built: d.generated_at, minutes: d.minutes, tickets: d.tickets.length, closed: d.closed, projects: d.projects.filter((p) => p.minutes > 0).map((p) => ({ name: p.name, color: p.color, minutes: p.minutes })), lead: top ? `${top.name}: ${top.result.replace(/\*\*/g, "")}` : null }]; });
}
export function listDays(): string[] { try { return fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort().reverse(); } catch { return []; } }

// Every message time in a ticket's sessions that falls on the day. Each session file is
// read once per ticket, from the segment's own window, so two tickets that shared a
// session don't both get its time.
function messageTimes(t: Ticket, a: number, b: number): { you: number[]; all: number[] } {
  const you: number[] = [], all: number[] = [];
  for (const s of t.segments) {
    if (!s.session_ref || !fs.existsSync(s.session_ref)) continue;
    const end = s.ended_at ? +new Date(s.ended_at) : Date.now();
    if (end < a || +new Date(s.started_at) > b) continue;
    let turns: ReturnType<typeof transcriptTurns> = [];
    try { turns = transcriptTurns(s.session_ref, s.started_at, s.ended_at); } catch { continue; }
    for (const u of turns) {
      const ms = +new Date(u.ts); if (ms < a || ms >= b || !u.text.trim()) continue;
      all.push(ms); if (u.role === "user") you.push(ms);
    }
  }
  return { you, all: all.sort((x, y) => x - y) };
}

type Facts = { t: Ticket; slots: Set<number>; you: number; first: number; last: number; journal: Ticket["journal"]; starred: { at: string; text: string }[]; merged: number; closed: boolean };

function gather(date: string): Facts[] {
  const [a, b] = bounds(date);
  const out: Facts[] = [];
  for (const t of listTickets()) {
    const journal = t.journal.filter((e) => { const ms = +new Date(e.ts); return ms >= a && ms < b; });
    const { you, all } = messageTimes(t, a, b);
    const starred = (t.saved ?? []).filter((s) => { const ms = +new Date(s.saved_at); return ms >= a && ms < b; }).map((s) => ({ at: clock(+new Date(s.ts)), text: s.text.replace(/\s+/g, " ").trim().slice(0, 420) }));
    const merged = t.prs.filter((p) => p.merged_at && +new Date(p.merged_at) >= a && +new Date(p.merged_at) < b).length;
    const closed = t.status === "closed" && !!t.closed_at && +new Date(t.closed_at) >= a && +new Date(t.closed_at) < b;
    if (!all.length && !journal.length && !starred.length && !merged && !closed) continue;
    out.push({ t, slots: new Set(all.map((ms) => Math.floor((ms - a) / (SLOT * 60000)))), you: you.length, first: all[0] ?? 0, last: all.at(-1) ?? 0, journal, starred, merged, closed });
  }
  return out;
}

const plain = (s: string | null | undefined) => (s ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

// What the model reads for one ticket: its goal, where it stood, and the day's journal in
// time order with each entry's own time, so the steps it writes keep real times.
function brief(f: Facts): string {
  const lines = f.journal.map((e) => `- ${clock(+new Date(e.ts))}: ${plain(e.headline)}${e.body ? ` (${plain(e.body).slice(0, 260)})` : ""}`);
  const stars = f.starred.map((s) => `- STARRED at ${s.at}: "${s.text.slice(0, 300)}"`);
  return `TICKET ${f.t.id} "${plain(f.t.title)}"
goal: ${plain(f.t.star?.task) || "—"}
where it stands: ${plain(f.t.where_we_are).slice(0, 400) || "—"}
waiting on: ${f.t.waiting_on.map(plain).join("; ") || "—"}
${f.you ? `${f.you} messages from Lannon today` : "NO MESSAGES FROM LANNON TODAY: anything in the journal is other people's work around him"}
JOURNAL TODAY:
${lines.join("\n") || "- none"}
${stars.length ? `STARRED REPLIES:\n${stars.join("\n")}` : ""}`;
}

const PROMPT = (blocks: string) => `You are writing Lannon's day, one card per ticket, for a page he reads at the end of the day and at standup the next morning. He has to understand each ticket without remembering the day.

For each ticket below, return:
- "name": a short name, 2 to 4 words, plain ("LMS overdue report", "Diana's people list"). Not the ticket title.
- "what": one sentence saying what the ticket is, for someone who forgot.
- "status": 2 to 5 words in capitals summarising the day ("BROKE THROUGH · V1 WORKS", "SHIPPED · BOTH MERGED", "DECIDED", "CLOSED", "PICKED BACK UP").
- "result": one sentence, what the day came to. Wrap one or two phrases in **double asterisks**.
- "before": one sentence, how things stood when the day started.
- "after": one sentence, how things stand now. Wrap one phrase in **double asterisks**.
- "steps": 1 to 8 steps in time order, merging journal entries that are the same event. Each step:
  - "time": the time of its journal entry, exactly as given (e.g. "3:09 PM").
  - "tag": "" or one word or two in capitals: DECIDED, DEAD END, ROUTE FOUND, WORKED, SHIPPED, CLOSED, FINDING, NEW ASK, LEANING, HICCUP.
  - "text": what was tried or what happened, as a plain action, 16 words or fewer. Name a product the first time ("Workflow Studio, Rippling's built-in automation tool"). No symbols standing in for words.
  - "why": for a dead end, why it failed; otherwise a short clarifying line or "". 20 words or fewer.
  - "dead": true for a dead end or a hiccup that was undone.
  - "big": true for the one to three moments of this ticket that mattered most today.
- "next": what he does next, or "".
- "people": names of people involved today, first names only.
Leave out anything about the tools themselves (terminal badges, windows, restarts). For a ticket with no messages from Lannon, write it as work that happened around him, in one or two steps.

Then "waiting": every open item, as {"who": name, "what": the action, 12 words or fewer, "ticket": the ticket id or "", "owe": true if Lannon owes it}.

TICKETS:

${blocks}

Return strict JSON only:
{"tickets":[{"id":"","name":"","what":"","status":"","result":"","before":"","after":"","steps":[{"time":"","tag":"","text":"","why":"","dead":false,"big":false}],"next":"","people":[""]}],"waiting":[{"who":"","what":"","ticket":"","owe":false}]}`;

export function generateDay(date = localDate()): Day | { error: string } {
  const facts = gather(date);
  if (!facts.length) return { error: "Nothing happened in any terminal on this day." };
  const projects = listProjects(); const pById = Object.fromEntries(projects.map((p) => [p.id, p]));
  const mine = facts.filter((f) => f.you > 0 || f.starred.length);
  const around = facts.filter((f) => f.you === 0 && !f.starred.length && f.journal.length);
  const raw = askClaude(PROMPT(mine.map(brief).join("\n\n")), 240000);
  const j = raw ? extractJson(raw) : null;
  if (!j || !Array.isArray(j.tickets)) return { error: "The model did not return a usable day. Try again." };
  const str = (x: unknown) => String(x ?? "").trim();
  const byId = new Map((j.tickets as Record<string, unknown>[]).map((x) => [str(x.id), x]));
  const tickets: DayTicket[] = mine.map((f) => {
    const x = byId.get(f.t.id) ?? {}; const p = pById[f.t.project_id ?? ""];
    const steps: DayStep[] = (Array.isArray(x.steps) ? x.steps : []).map((s: Record<string, unknown>) => ({ time: str(s.time), tag: str(s.tag).toUpperCase(), text: str(s.text), why: str(s.why) || undefined, dead: !!s.dead, big: !!s.big })).filter((s) => s.text);
    for (const s of f.starred) { const hit = steps.find((st) => st.time === s.at); if (hit) hit.star = true; }
    return {
      id: f.t.id, name: str(x.name) || plain(f.t.title).split(/[:—]/)[0].slice(0, 40), title: plain(f.t.title), project: p?.name ?? null, color: p?.color ?? null,
      minutes: f.slots.size * SLOT, span: f.first ? `${clock(f.first)} – ${clock(f.last)}` : "", entries: f.journal.length, messages: f.you,
      what: str(x.what), status: str(x.status).toUpperCase(), result: str(x.result), before: str(x.before), after: str(x.after),
      starred: f.starred, steps, next: str(x.next) || null, waiting: plain(f.t.waiting_on[0]) || null,
      people: Array.isArray(x.people) ? (x.people as unknown[]).map(str).filter(Boolean) : [],
    };
  }).sort((p, q) => q.minutes - p.minutes);
  // the heat map: whole day and per project, minutes per hour from the slots
  const perHour = (fs_: Facts[]) => { const h = new Array(24).fill(0); for (const f of fs_) for (const s of f.slots) h[Math.floor((s * SLOT) / 60)] += SLOT; return h.map((m) => Math.min(60, m)); };
  const busy = perHour(mine).map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
  const firstHour = Math.min(8, busy[0] ?? 8), lastHour = Math.max(23, busy.at(-1) ?? 23);
  const span = (h: number[]) => h.slice(firstHour, lastHour + 1);
  const order = ["ops-journal", "nexus", "entapps", "legal"];
  const dayProjects = projects.filter((p) => order.includes(p.name) || mine.some((f) => f.t.project_id === p.id)).sort((p, q) => (order.indexOf(p.name) + 1 || 99) - (order.indexOf(q.name) + 1 || 99)).map((p) => {
    const fs_ = mine.filter((f) => f.t.project_id === p.id);
    return { id: p.id, name: p.name, color: p.color, minutes: fs_.reduce((s, f) => s + f.slots.size * SLOT, 0), hours: span(perHour(fs_)) };
  });
  const waiting: DayWait[] = (Array.isArray(j.waiting) ? j.waiting : []).map((w: Record<string, unknown>) => ({ who: str(w.who), what: str(w.what), ticket: str(w.ticket) || null, owe: !!w.owe })).filter((w) => w.who && w.what);
  const links: DayLink[] = [];
  for (const t of tickets) {
    for (const n of t.people) {
      const w = waiting.find((x) => x.ticket === t.id && x.who.toLowerCase().includes(n.toLowerCase()));
      links.push({ ticket: t.id, person: n, kind: w ? (w.owe ? "owed" : "owes") : "worked" });
    }
  }
  const day: Day = {
    date, generated_at: new Date().toISOString(),
    minutes: tickets.reduce((s, t) => s + t.minutes, 0), prsMerged: facts.reduce((s, f) => s + f.merged, 0), closed: facts.filter((f) => f.closed).length,
    firstHour, lastHour, hours: span(perHour(mine)), projects: dayProjects, tickets,
    around: around.length ? `${around.reduce((s, f) => s + f.journal.length, 0)} changes landed on ${around.map((f) => plain(f.t.title).split(/[:—]/)[0]).join(", ")}. You sent no messages there.` : null,
    waiting, links,
  };
  writeDay(day);
  return day;
}
