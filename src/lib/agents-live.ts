// Every agent in the org at once: the VP, the directors, each ticket's manager and its
// workers and reviewers, each with what it's doing this second, read straight from its
// Claude transcript. The control room's one read. Server only.
//
// "Doing" is the transcript's last line: a tool running ("Editing stage-map.tsx"), Claude
// writing, or waiting on you (its last turn ended with text). Busy = written in the last
// 90 seconds. Numbers are this session's: turns, tool calls, tokens, minutes since it opened.
import fs from "node:fs";
import { readCrew, type Worker } from "./crew.ts";
import { findTranscript } from "./harvest.ts";
import { listTickets, saveTicket } from "./store.ts";
import { endedSurfaces, isPaneSurface, openSurfaces, promptOn, screenOf } from "./surface.ts";
import { deptOf } from "./departments.ts";
import { hint } from "./chat-status.ts";
import type { Segment, Ticket } from "./types.ts";

export type AgentKind = "vp" | "director" | "pm" | "manager" | "worker" | "reviewer" | "session"; // session: a plain launched window (ops launch gh#N, a ticket, a loop seat)
export type LiveAgent = {
  id: string; // segment id
  ticketId: string;
  kind: AgentKind;
  name: string; // "VP" · "Legal director" · "ENTAPPS-292 project manager" · "ENTAPPS-99 task lead" · "Agent 3"
  scope: string; // "all" · "legal" · "ENTAPPS-99" · "ENTAPPS-143"
  parent: string | null; // the Jira key a worker's manager owns
  live: boolean; // its window is open, with its Claude in it
  ended?: boolean; // its window is open but its Claude exited to the shell: "Session ended" (gh#413)
  busy: boolean; // wrote to its transcript in the last 90s
  state: "working" | "waiting" | "idle" | "closed"; // waiting = it ended its turn on a real question for you
  stuck: string | null; // why it can't go on by itself: "Logged out", "Echo loop", "API error", "Waiting at the trust-this-folder question"
  prompt?: { prompt: string; answer: string } | null; // a startup prompt its window is stopped at, with the keys that answer it
  ask: string | null; // the question it ended on, when it's waiting
  doing: string; // one line: what it's doing right now
  lastSaid: string; // its last words, a line
  lastAt: string | null;
  started: string;
  metrics: { turns: number; tools: number; tokensOut: number; tokensIn: number; minutes: number; edits: number };
  recent: { ts: string; what: string }[]; // the last few actions, newest first
  workerState?: Worker["state"];
  pr?: { number: number; url: string };
};

const BUSY_MS = 90_000;
const DEPT_NAME: Record<string, string> = new Proxy({}, { get: (_, id) => (typeof id === "string" && id ? deptOf(id).name : undefined) });

type Tail = { doing: string; lastSaid: string; lastText: string; lastAt: string | null; lastLive: string | null; wroteAt: string | null; pending: string[]; errorAt: string | null; waiting: boolean; apiError: string | null; echoes: number; recent: LiveAgent["recent"]; m: Omit<LiveAgent["metrics"], "minutes"> };
const cache = new Map<string, { size: number; mtime: number; tail: Tail }>();

/** One pass over a transcript, from `from`: its last state and its totals. Cached by size. */
function readTail(file: string, from: string): Tail {
  const st = fs.statSync(file);
  const c = cache.get(file + from);
  if (c && c.size === st.size && c.mtime === st.mtimeMs) return c.tail;
  const t: Tail = { doing: "", lastSaid: "", lastText: "", lastAt: null, lastLive: null, wroteAt: null, pending: [], errorAt: null, waiting: false, apiError: null, echoes: 0, recent: [], m: { turns: 0, tools: 0, tokensOut: 0, tokensIn: 0, edits: 0 } };
  const seen = new Set<string>();
  for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
    if (!raw) continue;
    let j: { type?: string; timestamp?: string; isSidechain?: boolean; isApiErrorMessage?: boolean; requestId?: string; message?: { stop_reason?: string; usage?: Record<string, number>; content?: unknown } };
    try { j = JSON.parse(raw); } catch { continue; }
    if (!j.timestamp || j.timestamp < from) continue;
    t.wroteAt = j.timestamp; // any write at all, a subagent's or a tool's result too: the seat isn't hung (revive.ts)
    if (j.isSidechain) continue;
    const content = j.message?.content;
    if (j.type === "user") {
      const text = typeof content === "string" ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text).join(" ") : "";
      const isResult = Array.isArray(content) && (content as { type?: string }[]).some((p) => p.type === "tool_result");
      if (isResult) { const done = new Set((content as { type?: string; tool_use_id?: string }[]).map((p) => p.tool_use_id)); t.pending = t.pending.filter((id) => !done.has(id)); }
      else if (text.trim()) t.pending = []; // a new message: whatever ran before it has ended
      if (!isResult && text.trim() && !text.startsWith("<")) { t.doing = "Reading your message"; t.waiting = false; t.lastAt = j.timestamp; t.recent.unshift({ ts: j.timestamp, what: `Told: ${text.replace(/\s+/g, " ").slice(0, 90)}` }); }
      continue;
    }
    if (j.type !== "assistant" || !Array.isArray(content)) continue;
    t.lastAt = j.timestamp;
    // An API failure ends the turn with its error as the text; the next real turn clears it.
    const said = (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n").trim();
    if (j.isApiErrorMessage) { t.errorAt = j.timestamp; t.apiError = said.replace(/^API Error:\s*/, "").slice(0, 120) || "API error"; continue; }
    t.lastLive = j.timestamp; // a real turn: the model answered
    if (said) { t.apiError = null; t.lastText = said; t.echoes = /^(echo\b|this (one )?is my own reply)/i.test(said) ? t.echoes + 1 : 0; }
    const key = j.requestId ?? j.timestamp;
    if (!seen.has(key)) {
      seen.add(key); t.m.turns++;
      const u = j.message?.usage ?? {};
      t.m.tokensOut += u.output_tokens ?? 0;
      t.m.tokensIn += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    }
    for (const p of content as { type?: string; id?: string; text?: string; name?: string; input?: Record<string, unknown> }[]) {
      if (p.type === "tool_use" && p.name) {
        if (p.id) t.pending.push(p.id);
        t.m.tools++;
        if (p.name === "Edit" || p.name === "Write") t.m.edits++;
        t.doing = hint(p.name, p.input); t.waiting = false;
        t.recent.unshift({ ts: j.timestamp, what: t.doing });
      } else if (p.type === "text" && p.text?.trim()) {
        t.lastSaid = p.text.trim().replace(/\s+/g, " ").slice(0, 220);
        t.doing = "Writing"; t.waiting = false;
      } else if (p.type === "thinking") { t.doing = "Thinking"; t.waiting = false; }
    }
    if (j.message?.stop_reason === "end_turn") { t.waiting = true; t.doing = "Waiting for you"; }
  }
  t.recent = t.recent.slice(0, 6);
  cache.set(file + from, { size: st.size, mtime: st.mtimeMs, tail: t });
  return t;
}

/** A seat's transcript as the woken-seat check reads it (revive.ts): its newest real turn (an API
 *  error is none), the API error its last turn ended on, when it last wrote, and whether it ended
 *  its turn on a question for Lannon. wroteAt and toolOpen (gh#199): its last write of any kind,
 *  and whether a tool it called has no result yet (a long test run, not a hang). */
export function transcriptLife(file: string, from: string): { lastLive: string | null; lastAt: string | null; wroteAt: string | null; toolOpen: boolean; apiError: string | null; waitingOnLannon: boolean } | null {
  if (!fs.existsSync(file)) return null;
  const t = readTail(file, from);
  const failed = !!t.errorAt && t.errorAt > (t.lastLive ?? "");
  return { lastLive: t.lastLive, lastAt: t.lastAt, wroteAt: t.wroteAt, toolOpen: t.pending.length > 0, apiError: failed ? t.apiError : null, waitingOnLannon: t.waiting && !t.apiError && !!askIn(t.lastText) };
}

/**
 * The question an agent ended its turn on, if any. A turn that ends with numbered options
 * ("1. Open the PR"), a question mark in its closing lines, or a plain request ("say go",
 * "tell me", "which…") is an ask. "Report filed", "Echo" or a status line is not.
 */
export function askIn(text: string): string | null {
  const t = text.replace(/\*\*|`/g, "").trim(); // plain words: no bold or code marks
  if (!t) return null;
  const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
  const tail = lines.slice(-6).join("\n");
  // Options Lannon can press are short lines at the very end ("2. Open a pull request");
  // a numbered list of findings mid-reply is not an ask.
  const options = lines.slice(-5).filter((l) => /^\d\.\s+\S/.test(l) && l.length <= 90);
  if (options.length >= 2 && /^\d\./.test(lines.at(-1)!)) return (lines.slice(-8).find((l) => /\?\s*$/.test(l)) ?? lines[Math.max(0, lines.indexOf(options[0]) - 1)] ?? options[0]).slice(0, 200);
  // A question mark in the closing lines, from a line that is itself the question (not a
  // quoted source or a parenthetical), and not a rhetorical "report filed?" style line.
  const q = lines.slice(-4).reverse().find((l) => /\?["”]?\s*$/.test(l) && !/^(echo|report filed|no change|source:|\(|")/i.test(l) && l.length < 240);
  if (q) return q.slice(0, 200);
  // A direct request for his word, in the last lines that are his to act on (not a quoted
  // source line, not a status sentence that merely mentions waiting on him).
  const asks = lines.slice(-3).filter((l) => !/^(source:|"|\()/i.test(l));
  const ask = asks.reverse().find((l) => /\b(say go|say the word|your call|let me know|tell me (which|what|whether|if)|which (one|would|do you)|should i|shall i|do you want|pick [ab1-9]|on your word|i'?m (still )?waiting on you|waiting for you to|need(s)? (you|your) (to|go|ok|call|word|answer))\b/i.test(l));
  return ask ? ask.slice(0, 200) : null;
}

function kindOf(g: Segment, w: Worker | undefined): AgentKind | null {
  if (g.role === "vp" || g.role === "director" || g.role === "pm" || g.role === "manager") return g.role;
  if (w) return w.role;
  if (g.worker_id) return null; // a worker whose crew record is gone
  return "session";
}

/** Every agent session: open ones, plus each agent's last session if it closed today. */
export function liveAgents(at = Date.now(), open = openSurfaces(), ended = endedSurfaces()): LiveAgent[] {
  const workers = new Map<string, { w: Worker; key: string }>();
  const crews = new Map<string, Worker[]>();
  const out: LiveAgent[] = [];
  const tickets = listTickets();
  for (const t of tickets) for (const g of t.segments) {
    if (!g.worker_id || workers.has(g.worker_id)) continue;
    const key = g.jira_key ?? t.aliases.find((a) => /^[A-Z][A-Z0-9]+-\d+$/.test(a));
    if (!key) continue;
    if (!crews.has(key)) crews.set(key, readCrew(key).workers);
    const w = crews.get(key)!.find((x) => x.id === g.worker_id);
    if (w) workers.set(g.worker_id, { w, key });
  }
  // The newest segment per conversation (a resumed one is the same agent).
  const newest = new Map<string, { t: Ticket; g: Segment }>();
  for (const t of tickets) for (const g of t.segments) {
    const ag = g.worker_id ? workers.get(g.worker_id) : undefined;
    if (!kindOf(g, ag?.w)) continue;
    const id = g.worker_id ?? (g.role === "manager" ? `m:${g.jira_key ?? t.id}` : g.role ? `${g.role}:${g.chain_scope ?? "all"}` : `s:${t.id}:${g.session_id ?? g.id}`);
    const prev = newest.get(id);
    if (!prev || g.started_at > prev.g.started_at) newest.set(id, { t, g });
  }
  const today = new Date(at - 18 * 3_600_000).toISOString();
  for (const { t, g } of newest.values()) {
    const ag = g.worker_id ? workers.get(g.worker_id) : undefined;
    const kind = kindOf(g, ag?.w)!;
    const shut = g.ended_at === null && isPaneSurface(g.surface_id) && open.has(g.surface_id) && ended.has(g.surface_id);
    const live = g.ended_at === null && isPaneSurface(g.surface_id) && open.has(g.surface_id) && !shut;
    if (!live && (g.ended_at ?? g.started_at) < today) continue;
    if (!g.session_ref && g.session_id) { const ref = findTranscript(g.session_id); if (ref) { g.session_ref = ref; saveTicket(t); } }
    const same = g.session_id ? t.segments.filter((x) => x.session_id === g.session_id) : [g];
    const from = same.map((x) => x.started_at).sort()[0];
    const tail = g.session_ref && fs.existsSync(g.session_ref) ? readTail(g.session_ref, from) : null;
    const busy = live && !!tail?.lastAt && at - Date.parse(tail.lastAt) < BUSY_MS && !tail.waiting;
    // Ended its turn, but on what? Only a real question for Lannon counts as waiting; a
    // report filed, an echo or a status line is just idle. Stuck beats both.
    const ask = tail?.waiting ? askIn(tail.lastText) : null;
    // A live window with no transcript yet, or none for minutes, may be stopped at a prompt
    // (the trust question, a login): read its screen rather than call it "starting up".
    const quiet = live && (!tail?.lastAt || at - Date.parse(tail.lastAt) > 3 * 60_000);
    const prompt = quiet && !tail?.waiting ? promptOn(screenOf(g.surface_id!)) : null;
    const stuck = !live ? null : prompt ? prompt.prompt : tail?.apiError ? (/login|403|401|unauthori/i.test(tail.apiError) ? "Logged out" : `API error: ${tail.apiError}`) : (tail?.echoes ?? 0) >= 3 ? "Echo loop" : null;
    const key = ag?.key ?? g.jira_key ?? null;
    const alias = g.jira_subtask ?? g.jira_key ?? t.aliases[0] ?? t.id;
    const name = kind === "session" ? (g.seat_id ? g.seat_id.slice(5).replace(/:/g, " · ") : `${alias} session`) : kind === "vp" ? "VP" : kind === "director" && g.chain_scope === "mc" ? "Mission Control director" : kind === "director" ? `${DEPT_NAME[g.chain_scope ?? ""] ?? g.chain_scope} director` : kind === "pm" ? `${g.chain_scope} project manager` : kind === "manager" ? `${key} task lead` : ag!.w.name;
    out.push({
      id: g.id, ticketId: t.id, kind, name,
      scope: kind === "session" ? alias : kind === "vp" ? "all" : kind === "director" || kind === "pm" ? g.chain_scope ?? "" : kind === "manager" ? key ?? t.id : ag!.w.subtask,
      parent: kind === "worker" || kind === "reviewer" ? key : null,
      live, busy, ...(shut ? { ended: true } : {}),
      state: !live ? "closed" : busy ? "working" : ask ? "waiting" : "idle",
      stuck, ask, prompt,
      doing: shut ? "Session ended" : !live ? `Closed${g.ended_at ? ` · ${g.ended_at.slice(11, 16)}` : ""}` : stuck ? stuck : busy ? tail!.doing : ask ? "Waiting for you" : tail?.waiting ? "Idle" : tail?.doing ? `Quiet · last: ${tail.doing}` : "Starting up",
      lastSaid: tail?.lastSaid ?? "", lastAt: tail?.lastAt ?? null, started: from,
      metrics: { ...(tail?.m ?? { turns: 0, tools: 0, tokensOut: 0, tokensIn: 0, edits: 0 }), minutes: Math.round(((live ? at : Date.parse(g.ended_at ?? from)) - Date.parse(from)) / 60_000) },
      recent: tail?.recent ?? [],
      ...(ag ? { workerState: ag.w.state, ...(ag.w.pr ? { pr: ag.w.pr } : {}) } : {}),
    });
  }
  const RANK: Record<AgentKind, number> = { vp: 0, director: 1, pm: 2, manager: 3, worker: 4, reviewer: 5, session: 6 };
  return out.sort((a, b) => Number(b.live) - Number(a.live) || RANK[a.kind] - RANK[b.kind] || a.name.localeCompare(b.name));
}
