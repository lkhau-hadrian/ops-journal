// Text sitting in a window's input box that never went: the heartbeat reads every WezTerm
// window's input line (the last ❯ line) each tick, and each one that holds text is an inbox
// line, "Unsent in <window>: '<text>'", with Send and Dismiss. Found 28 Oct, when ten of
// Lannon's typed instructions had sat in agent windows for hours. His own half-typed words
// show up too; Dismiss is one click (the director's call). One line per window and text;
// a line clears itself when the box empties or the text changes. A dismissed text stays
// quiet until the box holds something else. ~/.ops/unsent.json. Server only.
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
};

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
export function scanUnsent(windows: { surface: string; title: string; screen: string | null }[], prev: Unsent[] = readUnsent(), at = now()): Unsent[] {
  const next: Unsent[] = [];
  for (const w of windows) {
    const text = unsentText(w.screen);
    if (!text) continue;
    const id = idOf(w.surface, text);
    const was = prev.find((u) => u.id === id);
    next.push(was ? { ...was, title: w.title || was.title } : { id, surface: w.surface, title: w.title, text, since: at });
  }
  return next;
}

/** Run a scan and keep it: the heartbeat's call. */
export function refreshUnsent(windows: { surface: string; title: string; screen: string | null }[]): Unsent[] {
  const next = scanUnsent(windows);
  save(next);
  return next;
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
