// Messages that were typed into a window and didn't go: the input box still held them after
// the submit keystroke and one retry (surface.ts typeAndSubmit). Each one is an inbox line,
// "Undelivered to <seat>: '<first 80 chars>'", with a one-click Send that tries again and a
// Dismiss. Ten of Lannon's messages sat unsent for hours on 28 Oct because nothing checked;
// now the one who sent it, the inbox and the record all say so. One file,
// ~/.ops/undelivered.json, newest last. Server only.
import fs from "node:fs";
import path from "node:path";
import { OPS_HOME, newId, now } from "./store.ts";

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
};

const FILE = () => path.join(OPS_HOME, "undelivered.json");

export function readUndelivered(): Undelivered[] {
  try { return JSON.parse(fs.readFileSync(FILE(), "utf8")) as Undelivered[]; } catch { return []; }
}
function save(all: Undelivered[]) {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(all.slice(-200), null, 2) + "\n");
}

/** Record a message that didn't go. The same text to the same window again is one line, not two. */
export function addUndelivered(u: Omit<Undelivered, "id" | "ts" | "tries">): Undelivered {
  const all = readUndelivered();
  // The same text to the same window is one line. The heartbeat writes its update afresh every
  // tick (all that's unheard so far), so its newest one replaces its older one for that window.
  const same = all.find((x) => !x.sent && !x.dismissed && x.surface === u.surface && (x.text === u.text || (u.via === "the heartbeat" && x.via === "the heartbeat")));
  if (same) { same.tries++; same.ts = now(); same.text = u.text; save(all); return same; }
  const n: Undelivered = { id: newId("u_"), ts: now(), tries: 1, ...u };
  save([...all, n]);
  return n;
}

/** Open ones: not sent, not dismissed. */
export const openUndelivered = (all = readUndelivered()) => all.filter((u) => !u.sent && !u.dismissed);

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
  type: (surface: string, text: string) => "sent" | "undelivered" | "closed" | "no-wezterm",
  surface: string, text: string, who: { seat: string; via: string; chat?: Undelivered["chat"] },
): "sent" | "undelivered" | "closed" | "no-wezterm" {
  const r = type(surface, text);
  if (r === "undelivered") addUndelivered({ surface, text, seat: who.seat, via: who.via, chat: who.chat });
  return r;
}
