// A seat stopped on a permission prompt, as one Needs you row (gh#417, FLOOR-14). Task leads sat on
// prompts for their own jobs (ops inbox, closing windows, gh pr create) in windows nobody watched.
// Each beat, every seat's pane waiting on a permission dialog is a row naming the command: "ENTAPPS-293
// task lead can't read its inbox · Allow once / Always for task leads / No". Lannon's click is that
// answer's keypress into that pane, only while the pane still shows the same dialog, and the row
// clears once the pane has left it. Nothing is ever pressed for him, and "Always" only adds the
// command to his allow-list (allow-list.ts); it writes no permission setting. ~/.ops/permissions.json.
// Server only.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { keysFor, type ChoiceOption, type SeatScreen } from "./choice.ts";
import { allowAlways, allowedBy, readAllowList, rolePlural, type AllowEntry, type AllowList, type SeatRole } from "./allow-list.ts";
import { sleepSync, writeJson } from "./atomic.ts";
import { addDecision } from "./decisions.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, logEvent, now } from "./store.ts";
import { pressKeys, promptOn, readWindow, screenOf, typeIntoPane } from "./surface.ts";

/** A permission dialog's parts: its words (promptOn's, the row's identity), the tool, a Bash command, and its
 *  numbered options as choice.ts reads a menu's, so choice.ts's keysFor presses them. */
export type PermissionDialog = { text: string; tool: string; command: string | null; options: ChoiceOption[]; cursor: number | null };

/** A pane waiting on a permission prompt: what this module takes, from the beat's pane read (FLOOR-9's
 *  windowScreens: every WezTerm window and every tmux seat no window shows). Detection is promptOn's
 *  (surface.ts), the one choice.ts's menuOn steps aside for, never a second one. */
export type PermissionPane = { surface: string; title: string; seat: string | null; key: string | null; dialog: PermissionDialog };

export type Permission = PermissionDialog & {
  /** surface + the dialog's words: the same prompt in the same pane is one row, however many beats it sits. */
  id: string;
  surface: string;
  title: string;
  seat: string | null;
  key: string | null;
  role: SeatRole | null;
  since: string;
  /** Lannon's click: what was pressed and when. The row stays until the pane leaves the dialog. */
  sent?: { answer: Answer; at: string };
};

export type Answer = "once" | "always" | "no";

const strip = (l: string) => l.replace(/^\s*│/, "").replace(/│\s*$/, "");
const OPTION = /^\s*(❯)?\s*(\d)\.\s+(.*\S)\s*$/;

/** The permission dialog a screen is stopped at, in parts, or null: the one reader of a dialog's parts (gh#417),
 *  on promptOn's detection. quiet.ts can't hold it (it's client-safe; promptOn is surface.ts's). Pure. */
export function dialogOn(screen: string | null): PermissionDialog | null {
  const p = promptOn(screen);
  if (!p || p.kind !== "permission") return null;
  const lines = screen!.split("\n").map(strip);
  const q = lines.findLastIndex((l) => /Do you want to [^?]*\?/.test(l));
  const top = lines.slice(0, q).findLastIndex((l) => /^\s*[╭┌]?─{3,}/.test(l));
  const body = lines.slice(Math.max(top + 1, q - 12), q).map((l) => l.trim()).filter((l) => l && !/^╌{3,}$/.test(l));
  const bash = body.findLastIndex((l) => /^Bash command$/i.test(l));
  const options: PermissionDialog["options"] = [];
  let cursor: number | null = null;
  for (const l of lines.slice(q + 1)) {
    const m = l.match(OPTION);
    if (!m) continue;
    if (m[1]) cursor = Number(m[2]);
    options.push({ n: Number(m[2]), label: m[3].replace(/\s{2,}.*$/, ""), desc: "", recommended: false });
  }
  return { text: p.text, tool: bash >= 0 ? "Bash command" : body[0] ?? "A tool", command: bash >= 0 ? body[bash + 1] ?? null : null, options, cursor };
}

/** Who a seat is, from its seat id or its window's name. Pure. */
export function roleOf(p: { seat?: string | null; title: string }): SeatRole | null {
  const s = p.seat ?? "";
  if (/^seat:.*:builder$/.test(s)) return "Builder";
  if (/^seat:.*:reviewer$/.test(s)) return "Reviewer";
  if (/^seat:.*:planner$/.test(s)) return "Planner";
  if (s.startsWith("agent:")) return "agent";
  if (s.startsWith("mgr:") || /\btask lead\b/i.test(p.title)) return "task lead";
  if (s.startsWith("proj:") || /\bproject manager\b/i.test(p.title)) return "project manager";
  if (s.startsWith("dir:") || /\bdirector\b/i.test(p.title)) return "director";
  if (s === "vp" || /^VP\b/.test(p.title)) return "VP";
  if (/\bBuilder\b/.test(p.title)) return "Builder";
  if (/\bReviewer\b/.test(p.title)) return "Reviewer";
  if (/\bPlanner\b/.test(p.title)) return "Planner";
  if (/^Agent \d+\b/.test(p.title)) return "agent";
  return null;
}

/** The panes of a beat's read that wait on a permission prompt, and the ones it couldn't read. Pure. */
export function permissionPanes(screens: SeatScreen[]): { panes: PermissionPane[]; unread: string[] } {
  const panes: PermissionPane[] = [];
  for (const w of screens) {
    const dialog = dialogOn(w.screen);
    if (dialog) panes.push({ surface: w.surface, title: w.title, seat: w.seat ?? null, key: w.key ?? w.title.match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0] ?? null, dialog });
  }
  return { panes, unread: screens.filter((w) => w.screen === null).map((w) => w.surface) };
}

/** The command words "Always" would allow: an ops, gh or git command's leading words, never a compound line. Pure. */
export function alwaysPattern(command: string | null): string | null {
  if (!command || /&&|\|\||[;|`$<>]/.test(command)) return null;
  const words = command.trim().split(/\s+/);
  if (!/^(ops|gh|git)$/.test(words[0])) return null;
  const depth = /^(pr|issue|agent|run|repo|rule|project|release)$/.test(words[1] ?? "") ? 3 : 2;
  const out = words.slice(0, depth);
  return out.length === depth && out.every((w) => /^[a-z][a-z0-9._-]*$/i.test(w)) ? out.join(" ") : null;
}

const idOf = (surface: string, d: Pick<PermissionDialog, "text">) => `${surface}|${createHash("sha1").update(d.text).digest("hex").slice(0, 12)}`;

/**
 * One scan: the panes waiting on a permission prompt now, against the rows before. A prompt still there
 * keeps its row (its first-seen time, a click already sent); a new one is a row; a pane that left the
 * prompt, or wasn't listed, drops it. An unread pane keeps its row: that's no answer. Pure.
 */
export function scanPermissions(panes: PermissionPane[], unread: string[], prev: Permission[], at = now()): Permission[] {
  const next = panes.map((p): Permission => {
    const id = idOf(p.surface, p.dialog);
    const was = prev.find((x) => x.id === id);
    return { ...p.dialog, id, surface: p.surface, title: p.title || was?.title || "a window", seat: p.seat ?? was?.seat ?? null, key: p.key ?? was?.key ?? null, role: roleOf(p) ?? was?.role ?? null, since: was?.since ?? at, ...(was?.sent ? { sent: was.sent } : {}) };
  });
  const keep = new Set(unread);
  return [...prev.filter((x) => keep.has(x.surface)), ...next];
}

const FILE = () => path.join(OPS_HOME, "permissions.json");
export function readPermissions(): Permission[] {
  try { return JSON.parse(fs.readFileSync(FILE(), "utf8")) as Permission[]; } catch { return []; }
}
function save(all: Permission[]) {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  writeJson(FILE(), all);
}
const locked = <T>(fn: () => T) => { fs.mkdirSync(OPS_HOME, { recursive: true }); return withLock(path.join(OPS_HOME, ".permissions"), fn); };

/** The beat's call: every seat's pane read, the rows kept. */
export function refreshPermissions(screens: SeatScreen[], at = now()): Permission[] {
  const { panes, unread } = permissionPanes(screens);
  return locked(() => { const next = scanPermissions(panes, unread, readPermissions(), at); save(next); return next; });
}

/** Needs you's call on each read: only the panes already holding a row are read again, so a prompt answered anywhere clears at once. */
export function settlePermissions(read: (surface: string) => ReturnType<typeof readWindow> = (s) => readWindow(s, 60), at = now()): Permission[] {
  if (!readPermissions().length) return [];
  return locked(() => {
    const prev = readPermissions();
    const screens = [...new Set(prev.map((x) => x.surface))].flatMap((s): SeatScreen[] => {
      const w = read(s), x = prev.find((y) => y.surface === s)!;
      return w && "gone" in w ? [] : [{ surface: s, title: x.title, seat: x.seat, key: x.key, screen: w ? w.screen : null }];
    });
    const { panes, unread } = permissionPanes(screens);
    const next = scanPermissions(panes, unread, prev, at);
    save(next);
    return next;
  });
}

/** How long a click holds its row before another click may press again (a keypress the pane never took). */
export const RESEND_MS = 60_000;

/** The keys for an answer: Allow is option 1, pressed as choice.ts presses a menu's option; No is Esc, Claude's own "No (esc)". Pure. */
export const answerKeys = (d: Pick<PermissionDialog, "cursor" | "options">, answer: Answer) => (answer === "no" ? "\x1b" : keysFor(d, 1));

/** What the seat is told after a No, so it doesn't sit waiting at an empty box. */
export const noNote = (command: string | null, tool: string) => `[From Lannon, via Needs you] No to ${command ? `\`${command}\`` : tool}: don't run it. Find another way, or put what you need in your report.`;

export type PermitIo = { screen: (surface: string) => string | null; press: (surface: string, keys: string) => boolean; type: (surface: string, text: string) => string; wait: (ms: number) => void };
const liveIo: PermitIo = { screen: (s) => screenOf(s, 60), press: pressKeys, type: typeIntoPane, wait: sleepSync };

export type Permitted = { ok: true; cleared: boolean; allowed?: AllowEntry } | { ok: false; status: number; error: string };

/**
 * Lannon answered a row. The pane is read first: only the same prompt, still there, takes the keypress
 * (a pane that moved on drops the row, never a key into whatever it shows now). One answer's keys,
 * once; "Always" also puts the command on his allow-list for that role; the decision log gets the line;
 * the pane is read back and the row clears if it left the prompt. Otherwise it stays, marked sent.
 */
export function permit(id: string, answer: Answer, io: PermitIo = liveIo, at = now()): Permitted {
  const pressed = locked((): Permitted | Permission => {
    const all = readPermissions();
    const p = all.find((x) => x.id === id);
    if (!p) return { ok: false, status: 404, error: "that prompt is no longer in its window" };
    const pattern = alwaysPattern(p.command);
    if (answer === "always" && (!p.role || !pattern)) return { ok: false, status: 400, error: "this prompt can only be allowed once or refused" };
    if (p.sent && Date.parse(at) - Date.parse(p.sent.at) < RESEND_MS) return { ok: false, status: 409, error: `answered ${Math.round((Date.parse(at) - Date.parse(p.sent.at)) / 1000)}s ago; waiting for the window to take it` };
    const screen = io.screen(p.surface);
    if (screen === null) return { ok: false, status: 409, error: "its window couldn't be read; nothing was pressed" };
    const d = dialogOn(screen);
    if (!d || idOf(p.surface, d) !== p.id) {
      save(all.filter((x) => x.id !== p.id));
      return { ok: false, status: 409, error: "its window has moved on from that prompt; nothing was pressed" };
    }
    const keys = answerKeys(d, answer);
    if (!keys || !io.press(p.surface, keys)) return { ok: false, status: 409, error: "the keypress didn't reach its window" };
    p.sent = { answer, at };
    save(all);
    return p;
  });
  if ("ok" in pressed) return pressed;
  const p = pressed, pattern = alwaysPattern(p.command);
  const allowed = answer === "always" ? allowAlways(p.role!, pattern!, p.title, at) : undefined;
  logEvent({ ts: at, type: "session.message", data: { permission: p.id, surface: p.surface, answer } });
  const options = ["Allow once", ...(p.role && pattern ? [`Always for ${rolePlural(p.role)}`] : []), "No"];
  const said = answer === "once" ? "Allow once" : answer === "no" ? "No" : `Always for ${rolePlural(p.role!)}`;
  if (p.key) addDecision({ ts: at, key: p.key, id: `perm_${p.id.split("|")[1]}`, question: `May ${p.title} run ${p.command ? `\`${p.command}\`` : p.tool}?`, options, recommend: null, choice: options.indexOf(said), answer: allowed ? `${said} (\`${allowed.command}\`)` : said, by: "Lannon", from: p.title });
  // Read back outside the lock: the row clears once the pane has left this prompt.
  io.wait(800);
  const after = io.screen(p.surface);
  const gone = after !== null && (() => { const x = dialogOn(after); return !x || idOf(p.surface, x) !== p.id; })();
  if (gone) locked(() => save(readPermissions().filter((x) => x.id !== p.id)));
  if (gone && answer === "no") io.type(p.surface, noNote(p.command, p.tool));
  return { ok: true, cleared: gone, ...(allowed ? { allowed } : {}) };
}

/** What the seat can't do, in Lannon's words. */
const DOING: [RegExp, string][] = [
  [/^ops inbox\b/, "can't read its inbox"],
  [/^ops agent close\b/, "can't close a window"],
  [/^ops agent wake\b/, "can't wake a seat"],
  [/^ops (agent )?tell\b/, "can't send its message"],
  [/^gh pr create\b/, "can't open its pull request"],
  [/^gh pr merge\b/, "can't merge its pull request"],
  [/^git push\b/, "can't push its branch"],
];

/** The Needs you row's words: who, what it can't do, the command, and what "Always" would add. */
export function permissionLine(p: Permission, list: AllowList = readAllowList()): { title: string; detail: string } {
  const parts = (p.command ?? "").split(/&&|\|\||;/).map((x) => x.trim());
  const doing = DOING.find(([re]) => parts.some((c) => re.test(c)))?.[1]
    ?? (p.command ? `is waiting on a permission to run \`${p.command.length > 80 ? `${p.command.slice(0, 79)}…` : p.command}\`` : `is waiting on a permission: ${p.tool}`);
  const pattern = alwaysPattern(p.command);
  const on = allowedBy(list, p.role, p.command);
  const detail = [
    p.command ? `${p.tool}: ${p.command}.` : p.text,
    "Its window waits on this prompt until you answer; nothing is pressed for you.",
    pattern && p.role ? `Always also puts \`${pattern}\` on your allow-list for ${rolePlural(p.role)}.` : "",
    on ? `\`${on.command}\` is on your allow-list (${on.from}); seats still ask until the list is applied to them.` : "",
    p.sent ? `You answered ${p.sent.answer === "once" ? "Allow once" : p.sent.answer === "no" ? "No" : "Always"}; it clears once the window takes it.` : "",
  ].filter(Boolean).join(" ");
  const title = `${p.title} ${doing}`;
  return { title: title.length > 200 ? `${title.slice(0, 199)}…` : title, detail };
}
