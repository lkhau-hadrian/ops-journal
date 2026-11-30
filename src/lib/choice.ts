// A question asked in a seat's own terminal menu (gh#412, FLOOR-9). ENTAPPS-831's Builder asked its
// "S1 scope" question in Claude's choice menu (AskUserQuestion, the "Enter to select" footer), where
// only someone looking at that window could see it. Each beat reads every seat's pane; a menu at the
// bottom of one is a Needs you row with its options, the recommended one first. Lannon's click is
// that option's one keypress into that pane, only after the pane still shows the same menu, and the
// row clears only once the pane has left it. A terminal menu has no default: it waits for him, and
// nothing is ever pressed for him. ~/.ops/choices.json. Server only.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sleepSync, writeJson } from "./atomic.ts";
import { addDecision } from "./decisions.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, logEvent, now } from "./store.ts";
import { pressKeys, promptOn, readWindow, screenOf } from "./surface.ts";

export type ChoiceOption = { n: number; label: string; desc: string; recommended: boolean };

/** A choice menu read off a screen. `cursor`: the option ❯ is on (Enter takes it). */
export type Menu = { header: string | null; question: string; options: ChoiceOption[]; cursor: number | null; multi: boolean };

export type Choice = Menu & {
  /** surface + the menu's words: the same menu in the same pane is one row, however many beats it sits. */
  id: string;
  surface: string;
  /** The seat's name ("ENTAPPS-831 S1 Builder"), its seat id and ticket when known. */
  title: string;
  seat: string | null;
  key: string | null;
  since: string;
  /** Lannon's click: the option pressed and when. The row stays until the pane leaves the menu. */
  sent?: { n: number; at: string };
};

/** A choice menu's footer, Claude's own: "Enter to select · ↑/↓ to navigate · Esc to cancel". */
const FOOTER = /\bEnter to select\b/;
const OPTION = /^\s*(❯)?\s*(\d{1,2})\.\s+(.*\S)\s*$/;
const RULE = /^\s*─{3,}\s*$/;
// The header row: " ☐ S1 scope", or the tabs of several questions "←  ☒ Colour  ☐ Extras  ✔ Submit  →".
const HEADER = /^\s*(?:←\s*)?[☐☒✔✓]\s/;
// The menu's own rows that answer in words, never a button here.
const FREE = /^(Type something\.?|Chat about this)$/i;
const BOX = /^\[[ ✔✓x×]\]\s*/i;

/**
 * The choice menu a screen is stopped at, or null. Only a menu at the very bottom counts (its
 * footer the last line drawn), so one answered and left in the scrollback never does, and a
 * permission dialog is the dialog ping's (quiet.ts), not a question. Pure.
 */
export function menuOn(screen: string | null): Menu | null {
  if (!screen || promptOn(screen)) return null;
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  let foot = lines.length - 1;
  while (foot >= 0 && !lines[foot].trim()) foot--;
  if (foot < 0 || !FOOTER.test(lines[foot])) return null;
  // Upward from the footer: options, their descriptions (indented under them), Claude's rule, blanks.
  let first = -1;
  for (let i = foot - 1; i >= 0; i--) {
    const l = lines[i];
    if (OPTION.test(l)) { first = i; continue; }
    if (!l.trim() || RULE.test(l) || /^\s{3,}\S/.test(l)) continue;
    break;
  }
  if (first < 0) return null;
  const options: ChoiceOption[] = [];
  let cursor: number | null = null, multi = false;
  for (let i = first; i < foot; i++) {
    const m = lines[i].match(OPTION);
    if (!m) continue;
    const desc: string[] = [];
    for (let j = i + 1; j < foot && /^\s{3,}\S/.test(lines[j]) && !OPTION.test(lines[j]); j++) desc.push(lines[j].trim());
    const n = Number(m[2]);
    if (m[1]) cursor = n;
    let label = m[3];
    if (BOX.test(label)) { multi = true; label = label.replace(BOX, ""); }
    if (FREE.test(label)) continue;
    options.push({ n, label, desc: desc.join(" "), recommended: /\(Recommended\)\s*$/i.test(label) });
  }
  if (!options.length) return null;
  // The question: the lines just above the options, up to a blank, a rule or the header.
  let i = first - 1;
  while (i >= 0 && !lines[i].trim()) i--;
  const q: string[] = [];
  for (; i >= 0 && lines[i].trim() && !RULE.test(lines[i]) && !HEADER.test(lines[i]); i--) q.unshift(lines[i].trim());
  while (i >= 0 && !lines[i].trim()) i--;
  const head = i >= 0 && HEADER.test(lines[i]) ? lines[i].replace(/[←→]/g, "").split(/\s{2,}/).map((x) => x.trim().replace(/^[☐☒✔✓]\s*/, "")).filter((x) => x && x !== "Submit") : [];
  return { header: head.length ? head.join(" · ") : null, question: q.join(" ").replace(/\s+/g, " "), options, cursor, multi };
}

/** The options as Needs you shows them: the recommended one first, the rest in the menu's order. */
export const ordered = (m: Pick<Menu, "options">) => [...m.options.filter((o) => o.recommended), ...m.options.filter((o) => !o.recommended)];

/**
 * The keys that choose option `n` in a menu: Enter when ❯ is on it, else its digit (Claude takes
 * a digit as choose-and-submit), else arrows to it and Enter. One option's keys only. Pure.
 */
export function keysFor(m: Pick<Menu, "cursor" | "options">, n: number): string | null {
  if (!m.options.some((o) => o.n === n)) return null;
  if (m.cursor === n) return "\r";
  if (n <= 9) return String(n);
  if (m.cursor === null) return null;
  const step = n > m.cursor ? "\x1b[B" : "\x1b[A";
  return step.repeat(Math.abs(n - m.cursor)) + "\r";
}

const idOf = (surface: string, m: Menu) => `${surface}|${createHash("sha1").update(JSON.stringify([m.header, m.question, m.options.map((o) => o.label)])).digest("hex").slice(0, 12)}`;

/** A pane the beat reads (windows.ts windowScreens): its seat's name, its seat id (seat:<KEY>:…, a crew
 *  worker's agent:<id>) and ticket when it works under a task lead, and the bottom of its screen. */
export type SeatScreen = { surface: string; title: string; seat?: string | null; key?: string | null; screen: string | null };

/**
 * One scan: every open pane's menu now, against the rows before. A menu still there keeps its row
 * (its first-seen time, a click already sent); a new one is a row; a pane that left its menu, or
 * isn't open any more, drops it. A pane listed but unread (null) keeps its row: that's no answer. Pure.
 */
export function scanChoices(windows: SeatScreen[], prev: Choice[], at = now()): Choice[] {
  const next: Choice[] = [];
  const unread = new Set(windows.filter((w) => w.screen === null).map((w) => w.surface));
  for (const w of windows) {
    if (w.screen === null) continue;
    const m = menuOn(w.screen);
    if (!m) continue;
    const id = idOf(w.surface, m);
    const was = prev.find((c) => c.id === id);
    next.push({ ...m, id, surface: w.surface, title: w.title || was?.title || "a window", seat: w.seat ?? was?.seat ?? null, key: w.key ?? was?.key ?? null, since: was?.since ?? at, ...(was?.sent ? { sent: was.sent } : {}) });
  }
  return [...prev.filter((c) => unread.has(c.surface)), ...next];
}

const FILE = () => path.join(OPS_HOME, "choices.json");
export function readChoices(): Choice[] {
  try { return JSON.parse(fs.readFileSync(FILE(), "utf8")) as Choice[]; } catch { return []; }
}
function save(all: Choice[]) {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  writeJson(FILE(), all);
}
const locked = <T>(fn: () => T) => { fs.mkdirSync(OPS_HOME, { recursive: true }); return withLock(path.join(OPS_HOME, ".choices"), fn); };

/** The beat's call: every seat's pane read, the rows kept. */
export function refreshChoices(windows: SeatScreen[], at = now()): Choice[] {
  return locked(() => { const next = scanChoices(windows, readChoices(), at); save(next); return next; });
}

/** Needs you's call on each read: only the panes already holding a row are read again, so a menu answered anywhere clears at once. */
export function settleChoices(read: (surface: string) => ReturnType<typeof readWindow> = (s) => readWindow(s, 60), at = now()): Choice[] {
  const had = readChoices();
  if (!had.length) return had;
  return locked(() => {
    const prev = readChoices();
    const panes = [...new Set(prev.map((c) => c.surface))].flatMap((s): SeatScreen[] => {
      const w = read(s), c = prev.find((x) => x.surface === s)!;
      return w && "gone" in w ? [] : [{ surface: s, title: c.title, seat: c.seat, key: c.key, screen: w ? w.screen : null }];
    });
    const next = scanChoices(panes, prev, at);
    save(next);
    return next;
  });
}

/** How long a click holds its row before another click may press again (a keypress the pane never took). */
export const RESEND_MS = 60_000;

export type ChooseIo = { screen: (surface: string) => string | null; press: (surface: string, keys: string) => boolean; wait: (ms: number) => void };
const liveIo: ChooseIo = { screen: (s) => screenOf(s, 60), press: pressKeys, wait: sleepSync };

export type Chosen = { ok: true; cleared: boolean; option: ChoiceOption } | { ok: false; status: number; error: string };

/**
 * Lannon pressed option `n` on a row. The pane is read first: only the same menu, still there,
 * takes the keypress (a pane that moved on drops the row, never a key into whatever it shows now).
 * One option's keys, once; the decision log gets the line; the pane is read back and the row
 * clears if it left the menu. Otherwise it stays, marked sent, until a read finds the menu gone.
 */
export function choose(id: string, n: number, io: ChooseIo = liveIo, at = now()): Chosen {
  return locked(() => {
    const all = readChoices();
    const c = all.find((x) => x.id === id);
    if (!c) return { ok: false, status: 404, error: "that question is no longer in its window" };
    const opt = c.options.find((o) => o.n === n);
    if (!opt) return { ok: false, status: 400, error: `option ${n} isn't one of its options` };
    if (c.multi) return { ok: false, status: 409, error: "it's a pick-several menu: answer it in its chat" };
    if (c.sent && Date.parse(at) - Date.parse(c.sent.at) < RESEND_MS) return { ok: false, status: 409, error: `option ${c.sent.n} was sent ${Math.round((Date.parse(at) - Date.parse(c.sent.at)) / 1000)}s ago; waiting for the window to take it` };
    const screen = io.screen(c.surface);
    if (screen === null) return { ok: false, status: 409, error: "its window couldn't be read; nothing was pressed" };
    const m = menuOn(screen);
    if (!m || idOf(c.surface, m) !== c.id) {
      save(all.filter((x) => x.id !== c.id));
      return { ok: false, status: 409, error: "its window has moved on from that question; nothing was pressed" };
    }
    const keys = keysFor(m, n);
    if (!keys || !io.press(c.surface, keys)) return { ok: false, status: 409, error: "the keypress didn't reach its window" };
    c.sent = { n, at };
    logEvent({ ts: at, type: "session.message", data: { choice: c.id, surface: c.surface, option: n } });
    const rec = c.options.findIndex((o) => o.recommended);
    if (c.key) addDecision({ ts: at, key: c.key, id: `menu_${c.id.split("|")[1]}`, question: c.question, options: c.options.map((o) => o.label), recommend: rec >= 0 ? rec : null, choice: c.options.indexOf(opt), answer: `${n}. ${opt.label}`, by: "Lannon", from: c.title });
    io.wait(800);
    const after = io.screen(c.surface);
    const gone = after !== null && (() => { const x = menuOn(after); return !x || idOf(c.surface, x) !== c.id; })();
    save(gone ? all.filter((x) => x.id !== c.id) : all);
    return { ok: true, cleared: gone, option: opt };
  });
}

/** A seat's name from its id: seat:ENTAPPS-831:S1:builder → "ENTAPPS-831 S1 Builder". */
export function seatName(id: string): string {
  const p = id.replace(/^seat:/, "").split(":");
  const role = p.at(-1) ?? "";
  return [...p.slice(0, -1), role.charAt(0).toUpperCase() + role.slice(1)].join(" ");
}

/** The Needs you row's words: who asks, the one line, and what happens if no one answers. */
export function choiceLine(c: Choice): { title: string; detail: string } {
  const what = c.header ? `${c.header}: ` : "";
  const title = `${c.title} is asking in its window: ${what}${c.question || "a choice"}`;
  const sent = c.sent ? ` You chose ${c.sent.n}; it clears once the window takes it.` : "";
  const detail = c.multi
    ? `A pick-several menu: answer it in its chat.${sent}`
    : `No default: its window waits on this menu until you choose, and nothing is pressed for you.${sent}`;
  return { title: title.length > 200 ? `${title.slice(0, 199)}…` : title, detail };
}
