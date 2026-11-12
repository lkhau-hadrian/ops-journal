// Messages that were typed into a window and didn't go: the input box still held them after
// the submit keystroke and one retry (surface.ts typeAndSubmit). Each one is an inbox line,
// "Undelivered to <seat>: '<first 80 chars>'", with a one-click Send that tries again and a
// Dismiss. Ten of Lannon's messages sat unsent for hours on 28 Oct because nothing checked;
// now the one who sent it, the inbox and the record all say so. One file,
// ~/.ops/undelivered.json, newest last. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME, listTickets, newId, now } from "./store.ts";
import { findTranscript } from "./harvest.ts";

export type Undelivered = {
  id: string;
  ts: string;
  /** The window it was typed into (wezterm:<pane>). */
  surface: string;
  /** Who it was for, in words: "ENTAPPS-221 task lead", "Agent 20", "Legal director". */
  seat: string;
  /** What sent it: "ops tell", "ops agent tell", "the heartbeat", "the app". */
  via: string;
  /** The whole message, so Send can type it again as it was. */
  text: string;
  /** The conversation it belongs to, when known, so the inbox can open its chat. */
  chat?: { ticketId: string; segmentId: string };
  /** When it was finally sent (by Send), or dismissed. Either takes it off the inbox. */
  sent?: string;
  dismissed?: string;
  tries: number;
  /** Typed while the seat was mid-turn: Claude holds it until the turn ends. Not shown unless it
   *  hasn't arrived 20 minutes on. */
  queued?: boolean;
  /** When it was first typed (ts moves with each try). */
  first?: string;
  /** When it showed up in the seat's transcript: delivered after all. */
  arrived?: string;
};

const FILE = () => path.join(OPS_HOME, "undelivered.json");

export function readUndelivered(): Undelivered[] {
  try { return JSON.parse(fs.readFileSync(FILE(), "utf8")) as Undelivered[]; } catch { return []; }
}
function save(all: Undelivered[]) {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  writeJson(FILE(), all.slice(-200));
}

/** A heartbeat message's kind, from its opening: the chain's report reminder, a crew or loop
 *  update, an inbox doorbell (inbox.ts). A newer one of the same kind to the same window says
 *  everything the older one did. */
const kindOf = (text: string) => (/^\[From Mission Control · the reporting chain/.test(text) ? "chain" : /^(Crew|Loop) update for /.test(text) ? "update" : /^\[Mission Control · not Lannon\] \d+ new in your inbox\./.test(text) ? "doorbell" : null);

/** Record a message that didn't go. The same text to the same window again is one line, not two. */
export function addUndelivered(u: Omit<Undelivered, "id" | "ts" | "tries">): Undelivered {
  const all = readUndelivered();
  // The same text to the same window is one line. The heartbeat writes its reminders and
  // updates afresh (all that's unheard so far), so its newest one of a kind replaces its older one.
  const same = all.find((x) => !x.sent && !x.dismissed && x.surface === u.surface && (x.text === u.text || (u.via === "the heartbeat" && x.via === "the heartbeat" && !!kindOf(u.text) && kindOf(x.text) === kindOf(u.text))));
  if (same) { same.tries++; same.ts = now(); same.text = u.text; same.queued = u.queued; save(all); return same; }
  const t = now();
  const n: Undelivered = { id: newId("u_"), ts: t, first: t, tries: 1, ...u };
  save([...all, n]);
  return n;
}

const QUEUED_GRACE_MS = 20 * 60_000;
/** Open ones: not sent, not dismissed, and not a queued one still inside its grace. */
export const openUndelivered = (all = readUndelivered(), at = Date.now()) =>
  all.filter((u) => !u.sent && !u.dismissed && !(u.queued && at - Date.parse(u.first ?? u.ts) < QUEUED_GRACE_MS));

const norm = (s: string) => s.replace(/<\/?pasted_content[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/** The last ~512 KB of a transcript: a message typed today is near its end. */
function tail(file: string, bytes = 512_000): string {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size, from = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    return buf.toString("utf8");
  } finally { fs.closeSync(fd); }
}

/** When this message reached the seat's transcript (a user turn holding its first 160
 *  characters, no earlier than 30 s before it was first typed), or null. */
export function arrivedIn(transcript: string | null | undefined, text: string, since: string): string | null {
  if (!transcript || !fs.existsSync(transcript)) return null;
  const want = norm(text).slice(0, 160), from = Date.parse(since) - 30_000;
  if (!want) return null;
  for (const line of tail(transcript).split("\n")) {
    let j: { type?: string; timestamp?: string; message?: { content?: unknown } };
    try { j = JSON.parse(line); } catch { continue; }
    if (j.type !== "user" || !j.timestamp || Date.parse(j.timestamp) < from) continue;
    const c = j.message?.content;
    const s = typeof c === "string" ? c : Array.isArray(c) ? (c as { text?: string }[]).map((p) => p?.text ?? "").join(" ") : "";
    if (norm(s).includes(want)) return j.timestamp;
  }
  return null;
}

/** The transcript of each window's newest open session. Tickets are read once for a whole
 *  settle, not once per receipt (87 open receipts read ~/.ops 87 times: 2.3 s a map poll, gh#89). */
function transcriptsBySurface(): (surface: string) => string | null {
  const best = new Map<string, { ref: string | null; sid: string | null; at: string }>();
  for (const t of listTickets()) for (const g of t.segments) {
    if (!g.surface_id || g.ended_at !== null) continue;
    const b = best.get(g.surface_id);
    if (!b || g.started_at > b.at) best.set(g.surface_id, { ref: g.session_ref, sid: g.session_id, at: g.started_at });
  }
  const found = new Map<string, string | null>();
  return (surface) => {
    if (!found.has(surface)) { const b = best.get(surface); found.set(surface, b?.ref ?? (b?.sid ? findTranscript(b.sid) : null)); }
    return found.get(surface)!;
  };
}

/**
 * Settle the open receipts against what the seats actually received: a message that shows up in
 * its seat's transcript was delivered (queued mid-turn, or the box was read before it cleared),
 * so it leaves the inbox and Send can never type it twice. `find` is injectable for tests.
 */
export function settleUndelivered(find?: (surface: string) => string | null): number {
  const all = readUndelivered();
  if (!all.some((u) => !u.sent && !u.dismissed)) return 0;
  find ??= transcriptsBySurface();
  let n = 0;
  for (const u of all) {
    if (u.sent || u.dismissed) continue;
    // A receipt from before `first` was kept: its earliest known time is ts, or a tick before.
    const since = u.first ?? new Date(Date.parse(u.ts) - 10 * 60_000).toISOString();
    const tx = find(u.surface);
    let at = arrivedIn(tx, u.text, since);
    // A heartbeat reminder or update is superseded by a newer one of its kind that did arrive
    // (each says everything unheard so far): the seat has the news, so this one is settled.
    const k = u.via === "the heartbeat" ? kindOf(u.text) : null;
    if (!at && k) at = arrivedIn(tx, k === "chain" ? "[From Mission Control · the reporting chain" : k === "doorbell" ? "[Mission Control · not Lannon]" : u.text.slice(0, u.text.indexOf("(") > 0 ? u.text.indexOf("(") : 30), since);
    if (at) { u.arrived = at; u.sent = at; n++; }
  }
  if (n) save(all);
  return n;
}

/** Mark one sent or dismissed; returns it, or null if there's no such open one. */
export function closeUndelivered(id: string, how: "sent" | "dismissed"): Undelivered | null {
  const all = readUndelivered();
  const u = all.find((x) => x.id === id && !x.sent && !x.dismissed);
  if (!u) return null;
  u[how] = now();
  save(all);
  return u;
}

/** One more failed try on an open one (Send was pressed and it still didn't go). */
export function retried(id: string): void {
  const all = readUndelivered();
  const u = all.find((x) => x.id === id);
  if (u) { u.tries++; u.ts = now(); save(all); }
}

/** The inbox's line: "Undelivered to ENTAPPS-221 task lead: 'Keep the rule…'". */
export const undeliveredTitle = (u: Pick<Undelivered, "seat" | "text">) => {
  const t = u.text.replace(/\s+/g, " ").trim();
  return `Undelivered to ${u.seat}: '${t.length > 80 ? `${t.slice(0, 80)}…` : t}'`;
};

/**
 * Type into a window and keep a receipt: "sent" when the input box cleared, otherwise the
 * message is recorded as undelivered (an inbox line with Send) and the reason comes back.
 * Every path that types into a seat's window goes through here, so none of them can drop a
 * message silently. `type` is injected so tests needn't drive WezTerm.
 */
export function deliver(
  type: (surface: string, text: string) => "sent" | "queued" | "undelivered" | "closed" | "no-wezterm",
  surface: string, text: string, who: { seat: string; via: string; chat?: Undelivered["chat"] },
): "sent" | "queued" | "undelivered" | "closed" | "no-wezterm" {
  const r = type(surface, text);
  // Queued keeps a quiet receipt: settled when it arrives, shown only if it never does.
  if (r === "undelivered" || r === "queued") addUndelivered({ surface, text, seat: who.seat, via: who.via, chat: who.chat, queued: r === "queued" });
  return r;
}

/** Delivered or on its way: what the old `=== "sent"` callers mean by "it went". */
export const went = (r: string) => r === "sent" || r === "queued";
