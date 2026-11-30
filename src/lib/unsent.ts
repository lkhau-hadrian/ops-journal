// Text sitting in a window's input box that never went: the heartbeat reads every WezTerm
// window's input line (the last ❯ line) each tick, and each one that holds text is an inbox
// line, "Unsent in <window>: '<text>'", with Send and Dismiss. Found 28 Oct, when ten of
// Lannon's typed instructions had sat in agent windows for hours. His own half-typed words
// show up too; Dismiss is one click (the director's call). One line per window and text;
// a line clears itself when the box empties or the text changes. A dismissed text stays
// quiet until the box holds something else. Text left more than two minutes in the box of a seat
// that works under a task lead (a Builder, a Reviewer, a crew agent) is flagged to that task lead
// once, and never sent for it (gh#412: 746's answer sat typed for hours). ~/.ops/unsent.json. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME, now } from "./store.ts";
import { promptLine } from "./surface.ts";

export type Unsent = {
  /** pane + text: the same text in the same window is one line, however many ticks it sits. */
  id: string;
  surface: string;
  /** The window's name as WezTerm shows it (its seat's name when Mission Control named it). */
  title: string;
  text: string;
  /** When it was first seen sitting there. */
  since: string;
  dismissed?: string;
  /** The seat (seat:<KEY>:…, agent:<id>) and ticket, when it works under a task lead. */
  seat?: string | null;
  key?: string | null;
  /** When its task lead was told. */
  flagged?: string;
};

type Screen = { surface: string; title: string; screen: string | null; seat?: string | null; key?: string | null };

const FILE = () => path.join(OPS_HOME, "unsent.json");
export function readUnsent(): Unsent[] {
  try { return JSON.parse(fs.readFileSync(FILE(), "utf8")) as Unsent[]; } catch { return []; }
}
function save(all: Unsent[]) {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  writeJson(FILE(), all);
}

/** An input line's text, if it's text someone typed and didn't send. A bare ❯, or a line
 *  that starts with a bracket (Mission Control's own "[From …]" lines, a system notice), isn't. */
export function unsentText(screen: string | null): string | null {
  const line = promptLine(screen);
  if (!line) return null;
  if (/^\[Pasted text/i.test(line)) return line; // a paste Claude collapsed: typed, not a system line
  if (/^[[(<]/.test(line)) return null;
  return line;
}

const idOf = (surface: string, text: string) => `${surface}|${text.slice(0, 200)}`;

/**
 * One scan: every window's input line now, against what was sitting before. A text still there
 * keeps its line (and its first-seen time); a new one gets a line; a box that emptied or holds
 * other text drops the old line. Dismissed lines are kept (quiet) while their text still sits.
 */
export function scanUnsent(windows: Screen[], prev: Unsent[] = readUnsent(), at = now()): Unsent[] {
  const next: Unsent[] = [];
  for (const w of windows) {
    const text = unsentText(w.screen);
    if (!text) continue;
    const id = idOf(w.surface, text);
    const was = prev.find((u) => u.id === id);
    const seat = { seat: w.seat ?? was?.seat ?? null, key: w.key ?? was?.key ?? null };
    next.push(was ? { ...was, title: w.title || was.title, ...seat } : { id, surface: w.surface, title: w.title, text, since: at, ...seat });
  }
  return next;
}

/** Run a scan and keep it: the heartbeat's call. */
export function refreshUnsent(windows: Screen[]): Unsent[] {
  const next = scanUnsent(windows);
  save(next);
  return next;
}

/** How long text sits in a seat's box before its task lead is told (gh#412). */
export const FLAG_MS = 2 * 60_000;

/** The lines whose task lead is told now: open, in a seat under a task lead, sitting FLAG_MS or more, not told yet. Pure. */
export const dueFlags = (all: Unsent[], at = now()) => all.filter((u) => !u.dismissed && !u.flagged && u.seat && u.key && Date.parse(at) - Date.parse(u.since) >= FLAG_MS);

/** The task lead's message: where, what, since when, and that nothing was sent. */
export const flagText = (u: Unsent, at = now()) => {
  const min = Math.max(2, Math.round((Date.parse(at) - Date.parse(u.since)) / 60_000));
  const t = u.text.replace(/\s+/g, " ").trim();
  return `[From Mission Control's heartbeat · not Lannon] Text has sat unsent in ${u.title || "a seat's window"}'s input box for ${min} minutes: '${t.length > 160 ? `${t.slice(0, 160)}…` : t}'. Nothing was sent. If it's a message to that seat that didn't go, send it again with ops tell; if it's Lannon's own typing, leave it: he has it in Needs you.`;
};

/**
 * The beat's call after a scan: each due line's task lead is told once (`toLead`: its key, the
 * message, the inbox key that makes it one message), and the line is marked. Nothing is typed
 * into the seat's box. Returns the lines told.
 */
export function flagUnsent(toLead: (key: string, text: string, msgKey: string) => boolean, at = now()): Unsent[] {
  const all = readUnsent();
  const told = dueFlags(all, at).filter((u) => toLead(u.key!, flagText(u, at), `unsent:${u.surface}:${u.since}`));
  if (!told.length) return told;
  for (const u of told) u.flagged = at;
  save(all);
  return told;
}

/** Open lines: not dismissed. */
export const openUnsent = (all = readUnsent()) => all.filter((u) => !u.dismissed);

export function dismissUnsent(id: string): boolean {
  const all = readUnsent();
  const u = all.find((x) => x.id === id);
  if (!u) return false;
  u.dismissed = now();
  save(all);
  return true;
}

/** The inbox's line: "Unsent in ENTAPPS-221 task lead: 'Keep the rule'". */
export const unsentTitle = (u: Pick<Unsent, "title" | "text">) => {
  const t = u.text.replace(/\s+/g, " ").trim();
  return `Unsent in ${u.title || "a window"}: '${t.length > 80 ? `${t.slice(0, 80)}…` : t}'`;
};
