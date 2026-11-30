// surface — which Ghostty window is this? Answered by asking the window itself.
//
// Everything before this inferred the window: from the focused terminal (whatever you
// last clicked), from the shell's working directory (always home when a Claude session
// runs its tools in a worktree), or from TERM_SESSION_ID (inherited by nested sessions,
// so two windows share one). All three lied at least once on the same night.
//
// This does not infer. The `ops start` process walks up to its controlling tty, writes a
// one-off marker into the window title through that tty, asks Ghostty which surface now
// carries the marker, and puts the title back. Exactly one surface answers: this window.
// That UUID is the segment's identity: the focus target, the "same seat" key, and the
// liveness check (a surface that Ghostty no longer lists is a closed window).
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import type { DialogKind } from "./quiet.ts";
import { attachArgv, capture, clients, hasSession, insideOurServer, isMcName, killSession, listSessions, pasteText, probe, sendBytes, sessionOfPane } from "./tmux.ts";

// ---------- pure helpers (unit-tested) ----------

// Two segments are the same seat when they run in the same Ghostty surface. Without a
// surface on either side (a segment recorded before this, or a non-Ghostty terminal) we
// fall back to the Claude session id, which is the best we have there.
export function sameSurface(
  cur: { surface: string | null; sid: string | null },
  seg: { surface_id: string | null; session_id: string | null },
): boolean {
  if (cur.surface && seg.surface_id) return cur.surface === seg.surface_id;
  return !!cur.sid && seg.session_id === cur.sid;
}

// Parse Ghostty's tab-separated listing (one "id\tcwd\ttitle" per line).
export function parseSurfaces(raw: string): { id: string; cwd: string; title: string }[] {
  return raw.split("\n").map((l) => l.split("\t")).filter((r) => r.length >= 3).map((r) => ({ id: r[0], cwd: r[1], title: r.slice(2).join("\t") }));
}

// Given the live listing, which running segments have lost their window? A segment with
// no surface recorded is left alone: we cannot say it is gone, so we do not.
export function vanishedSegments<T extends { surface_id: string | null }>(segs: T[], live: Set<string>): T[] {
  return segs.filter((s) => s.surface_id !== null && !live.has(s.surface_id));
}

// A conversation reopened in `here` leaves behind the segments that still say it runs in a
// window that's gone. Left running, they make the new window look like it's already bound,
// so it never gets a segment and the app can't find its terminal (211, 2026-11-23). Only a
// WezTerm pane or tmux session can be checked; a window that's still open is left alone.
export function supersededSegments<T extends { surface_id: string | null; session_id: string | null }>(segs: T[], sid: string, here: string | null, open: Set<string>): T[] {
  return segs.filter((s) => s.session_id === sid && isPaneSurface(s.surface_id) && s.surface_id !== here && !open.has(s.surface_id));
}

// ---------- Ghostty + tty plumbing ----------

const isGhostty = () => process.platform === "darwin" && process.env.TERM_PROGRAM === "ghostty";

function osa(script: string, args: string[] = []): string | null {
  try {
    return execFileSync("osascript", ["-", ...args], { input: script, encoding: "utf8", timeout: 4000, stdio: ["pipe", "pipe", "ignore"] });
  } catch { return null; }
}

// Is Ghostty running? Asked of System Events so we never launch it by asking it.
function ghosttyRunning(): boolean {
  const r = osa(`tell application "System Events" to return (name of processes) contains "Ghostty"`);
  return (r ?? "").trim() === "true";
}

// The tty this process was ultimately typed into. A Claude tool call runs several
// processes deep with no tty of its own, so walk up until an ancestor has one.
export function controllingTty(): string | null {
  let pid = process.pid;
  for (let i = 0; i < 12 && pid > 1; i++) {
    let tty = "", ppid = "";
    try {
      tty = execSync(`ps -o tty= -p ${pid}`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      ppid = execSync(`ps -o ppid= -p ${pid}`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { return null; }
    if (tty && tty !== "??") return `/dev/${tty}`;
    pid = Number(ppid);
    if (!pid) break;
  }
  return null;
}

const LIST_SCRIPT = `tell application "Ghostty"
  set out to ""
  repeat with w in every window
    repeat with t in every tab of w
      repeat with s in every terminal of t
        set out to out & (id of s as text) & (ASCII character 9) & (working directory of s) & (ASCII character 9) & (name of s) & linefeed
      end repeat
    end repeat
  end repeat
  return out
end tell`;

// Every Ghostty surface, across all Spaces. null when Ghostty is not running or not ours.
export function listSurfaces(): { id: string; cwd: string; title: string }[] | null {
  if (process.platform !== "darwin" || !ghosttyRunning()) return null;
  const raw = osa(LIST_SCRIPT);
  return raw === null ? null : parseSurfaces(raw);
}

const FIND_SCRIPT = `on run argv
  set mark to item 1 of argv
  tell application "Ghostty"
    repeat with w in every window
      repeat with t in every tab of w
        repeat with s in every terminal of t
          if (name of s) contains mark then return (id of s as text)
        end repeat
      end repeat
    end repeat
  end tell
  return ""
end run`;


const sleep = (ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { /* spin: this is a 300ms CLI wait */ } };

// ---------- WezTerm ----------
// WezTerm names its panes itself: `wezterm cli list` gives every pane's id and tty, so the
// pane this command was typed in is the one whose tty is ours. No marking, no guessing.
// Its surface ids are "wezterm:<pane id>", so they never collide with Ghostty's UUIDs.

const WEZ = "/Applications/WezTerm.app/Contents/MacOS/wezterm";
export const isWezSurface = (id: string | null) => !!id && id.startsWith("wezterm:");

// Every live WezTerm pane, or null when WezTerm is not running (nothing to compare).
export function wezPanes(): { surface: string; pane: number; tty: string }[] | null {
  if (process.platform !== "darwin" || !fs.existsSync(WEZ)) return null;
  try {
    const raw = execFileSync(WEZ, ["cli", "--no-auto-start", "list", "--format", "json"], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] });
    return (JSON.parse(raw) as { pane_id: number; tty_name: string }[]).map((p) => ({ surface: `wezterm:${p.pane_id}`, pane: p.pane_id, tty: p.tty_name }));
  } catch { return null; }
}

// Bring a WezTerm pane to the front, across Spaces. Order matters, and was tested both
// ways: macOS will not let a background app raise itself, so WezTerm is activated from
// here first; only then does its own window:focus() (asked for through a user var on the
// pane's tty, answered in the WezTerm config) take, and pick the right window.
export function focusWezPane(surface: string): "focused" | "closed" | "no-wezterm" {
  const panes = wezPanes();
  if (!panes) return "no-wezterm";
  const p = panes.find((x) => x.surface === surface);
  if (!p) return "closed";
  try { execFileSync(WEZ, ["cli", "--no-auto-start", "activate-pane", "--pane-id", String(p.pane)], { timeout: 4000, stdio: "ignore" }); } catch { /* the raise below still helps */ }
  osa(`tell application "WezTerm" to activate`);
  sleep(300);
  try { fs.writeFileSync(p.tty, `\x1b]1337;SetUserVar=ops_focus=${Buffer.from(String(Date.now())).toString("base64")}\x07`); } catch { return "closed"; }
  return "focused";
}

/** The keystroke that submits a Claude window's input box: Enter, a carriage return. Probed on
 *  28 Oct in the VP's and the ENTAPPS-221 task lead's windows with a message sitting in each:
 *  "\n" left it there (it only adds a line), "\r" sent it at once (both transcripts show it
 *  arriving that second). */
export const SUBMIT = "\r";
/** Tried once when Enter leaves the message in the box: a build that submits on "\n" sends it,
 *  one that doesn't adds a line to our own text. */
export const SUBMIT_ALT = "\n";

/** Claude's own hint in an empty box while a message waits its turn: not typed text. */
export const QUEUED_HINT = /^Press up to edit queued messages$/i;

/** Whether a message is waiting in this window's queue (its box shows Claude's queued hint). */
export function hasQueued(screen: string | null): boolean {
  const l = rawPromptLine(screen);
  return !!l && QUEUED_HINT.test(l);
}

export function promptLine(screen: string | null): string | null {
  const l = rawPromptLine(screen);
  return l !== null && QUEUED_HINT.test(l) ? "" : l;
}

function rawPromptLine(screen: string | null): string | null {
  if (!screen) return null;
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  const rule = (l: string) => /^\s*─{3,}/.test(l);
  let bottom = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (rule(lines[i])) { bottom = i; break; }
  let top = -1;
  for (let i = bottom - 1; i >= 0; i--) if (rule(lines[i])) { top = i; break; }
  if (top < 0) return null;
  const box = lines.slice(top + 1, bottom);
  // Claude draws the box at the window's width, so a trailing │ on its lines is a stale border
  // left by a resize or a dialog's redraw (pane 185, 29 Oct), not text: drop it.
  const clean = (l: string) => l.replace(/\s*│\s*$/, "").trim();
  const m = box[0]?.match(/^\s*❯\s?(.*)$/);
  if (!m) return null;
  return [m[1], ...box.slice(1)].map(clean).join(" ").replace(/\s+/g, " ").trim();
}

/** Whether a message is still sitting in the input box: the box holds its start (wrapping can
 *  break a line anywhere, so whitespace is ignored), or Claude's placeholder for a long paste. */
export function stillTyped(line: string | null, text: string): boolean {
  const strip = (x: string) => x.replace(/\s+/g, "");
  // A pasted image path becomes Claude's "[Image #1]" chip in the box, so the box and the
  // message are compared with images on both sides taken out.
  const box = strip((line ?? "").replace(/\[Image #\d+\]/g, "")), msg = strip(text.replace(/(^|\s)\/\S+\.(png|jpe?g|gif|webp)(?=\s|$)/gi, " "));
  if (!box && /\[Image #\d+\]/.test(line ?? "")) return true; // only the image chip: the paste landed
  if (!box || !msg) return false;
  if (/^\[Pastedtext/i.test(box)) return true;
  return box.length >= Math.min(8, msg.length) && (msg.startsWith(box) || box.startsWith(msg));
}

/** What typing into a pane does, injected so the submit-and-check logic is testable. */
export type PaneIO = { paste: (text: string) => void; key: (k: string) => void; screen: () => string | null; wait: (ms: number) => void };

/**
 * Paste a message into a window, submit it, and check it went. Only into an empty input box
 * (the design's gate, pipeline §5): a box already holding text, or no box at all (a dialog
 * over it), is "undelivered" with nothing typed, so a message is never merged with someone's
 * draft and Enter never lands on their words. The paste must show in the box before Enter: a
 * busy window reads a paste and an Enter sent right behind it in one go and takes the Enter as
 * part of the paste (a new line in the box), which is how a message is left sitting there. Then
 * Enter, and the box read back: empty is "sent"; Claude's queued hint is "queued" (mid-turn, it
 * takes it after this turn); our text still there is one try of SUBMIT_ALT; still there after
 * that, or the paste never showing, is "undelivered".
 */
export function typeAndSubmit(io: PaneIO, text: string): "sent" | "queued" | "undelivered" {
  const one = text.replace(/\s*\n\s*/g, " ");
  if (promptLine(io.screen()) !== "") return "undelivered";
  io.paste(one);
  let landed = false;
  for (let i = 0; i < 10 && !landed; i++) { io.wait(250); landed = stillTyped(promptLine(io.screen()), one); }
  if (!landed) return "undelivered"; // nothing in the box to send: never press Enter on an empty box and call it sent
  for (const key of [SUBMIT, SUBMIT_ALT]) {
    io.key(key);
    io.wait(500);
    const screen = io.screen(), line = promptLine(screen);
    if (line === "") return hasQueued(screen) ? "queued" : "sent";
    if (!stillTyped(line, one)) return "undelivered";
  }
  return "undelivered";
}

// Type a message into a WezTerm pane and submit it, as if you'd typed it there, then read the
// input box back to be sure it went (typeAndSubmit). Claude Code takes typing while it works
// and queues it, so this is safe mid-reply. The text goes in as one bracketed paste: sent as
// keystrokes, a long message lost its start and arrived as only its last ~600 characters
// (ENTAPPS-264's brief, 2026-10-22). Newlines become spaces so it reads as one line.
export function typeIntoWezPane(surface: string, text: string): "sent" | "queued" | "undelivered" | "closed" | "no-wezterm" {
  const panes = wezPanes();
  if (!panes) return "no-wezterm";
  const p = panes.find((x) => x.surface === surface);
  if (!p) return "closed";
  const pane = String(p.pane);
  return typeAndSubmit({
    paste: (t) => execFileSync(WEZ, ["cli", "--no-auto-start", "send-text", "--pane-id", pane], { input: t, timeout: 4000, stdio: ["pipe", "ignore", "ignore"] }),
    key: (k) => execFileSync(WEZ, ["cli", "--no-auto-start", "send-text", "--pane-id", pane, "--no-paste", k], { timeout: 4000, stdio: "ignore" }),
    screen: () => readPane(pane, 30),
    wait: sleep,
  }, text);
}

// The last lines on a WezTerm pane's screen, for telling a Claude that is waiting at a
// startup prompt (the workspace trust question, a login) from one that is working.
export function paneScreen(surface: string, lines = 40): string | null {
  const panes = wezPanes();
  if (!panes) return null;
  const p = panes.find((x) => x.surface === surface);
  if (!p) return null;
  return readPane(String(p.pane), lines);
}

/** A pane's screen as plain text, read with its colours so Claude's faint prompt suggestion
 *  can be dropped (withoutSuggestion). Every screen read goes through here. */
function readPane(pane: string, lines: number): string | null {
  try { return withoutSuggestion(execFileSync(WEZ, ["cli", "--no-auto-start", "get-text", "--pane-id", pane, "--start-line", String(-lines), "--escapes"], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] })); }
  catch { return null; }
}

/**
 * A screen read with --escapes, as the plain text get-text gives without it, minus Claude's
 * prompt suggestion. In an empty input box Claude shows a guess at your next message ("yes go
 * ahead and build it", "close it") in faint text (SGR 2). As plain text it is indistinguishable
 * from a typed, unsent message, so every window showing one read as holding text: ops tell
 * refused to type there and the inbox listed it as unsent, 58 times on 29 Oct alone. Faint runs
 * are dropped, so a box holding only a suggestion reads as empty; typed text is never faint.
 * Typing replaces the suggestion, so pasting into that box sends only our message.
 */
export function withoutSuggestion(raw: string): string {
  let out = "", faint = false;
  // CSI sequences (colours, erase-line), charset designations (ESC ( B), and OSC (titles, links).
  const re = /\x1b\[([0-9;:?]*)([A-Za-z])|\x1b[()][0-9A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
  let last = 0, m: RegExpExecArray | null;
  // Faint runs on past the line end until the next reset, so line breaks are always kept.
  const text = (s: string) => { out += faint ? s.replace(/[^\n]/g, "") : s; };
  while ((m = re.exec(raw))) {
    text(raw.slice(last, m.index));
    last = re.lastIndex;
    if (m[2] !== "m") continue;
    const ps = (m[1] ?? "").split(";").map((x) => x.split(":")[0]);
    for (let i = 0; i < ps.length; i++) {
      const n = Number(ps[i] || "0");
      if (n === 0 || n === 22) faint = false; else if (n === 2) faint = true;
      else if (n === 38 || n === 48 || n === 58) { if (ps[i + 1] === "5") i += 2; else if (ps[i + 1] === "2") i += 4; }
    }
  }
  text(raw.slice(last));
  return out.replace(/\r/g, "");
}

/** A prompt Claude is stopped at, read off its screen, or null when it isn't at one. `text` is
 *  what the dialog says (the tool, the command, the question), so the same dialog reads the same
 *  on every beat and a different one doesn't (quiet.ts dialogStep). */
export function promptOn(screen: string | null): { prompt: string; answer: string; kind: DialogKind; text: string } | null {
  if (!screen) return null;
  if (/Is this a project you created or one you trust\?/.test(screen) && /Yes, I trust this folder/.test(screen)) return { prompt: "Waiting at the trust-this-folder question", answer: "\x1b[B\r", kind: "trust", text: "Is this a project you created or one you trust?" }; // Down to "Yes", Enter
  if (/Please run \/login|Select login method|Sign in to Claude/i.test(screen) && !/❯\s*$/m.test(screen.trimEnd())) return { prompt: "Needs a login", answer: "", kind: "login", text: "Needs a login" };
  const text = permissionText(screen);
  if (text) return { prompt: "Waiting for a permission answer", answer: "", kind: "permission", text };
  return null;
}

/** A permission dialog's words, from its top rule to its question ("Bash command · git push · Do you
 *  want to proceed?"), or null when the screen isn't at one. Any "Do you want to …?" counts (run, edit,
 *  create); one answered and left in the scrollback above the input box does not. */
function permissionText(screen: string): string | null {
  const lines = screen.split("\n");
  const q = lines.findLastIndex((l) => /Do you want to [^?]*\?/.test(l));
  if (q < 0) return null;
  const tail = lines.slice(q).join("\n");
  if (!/❯\s*1\. Yes/.test(tail) || promptLine(tail) !== null) return null;
  const top = lines.slice(0, q).findLastIndex((l) => /^\s*[╭┌]?─{3,}/.test(l));
  // Lines of one paragraph join with a space, paragraphs with " · ": a window resized between beats
  // rewraps the dialog, and it must still read as the same one.
  // A ╌ divider (around the command or the file's new text in today's dialogs) is a paragraph break.
  const words = lines.slice(Math.max(top + 1, q - 12), q + 1).map((l) => /^\s*╌{3,}\s*$/.test(l) ? "" : l.replace(/^\s*│|│\s*$/g, "").replace(/\s+/g, " ").trim());
  const text = words.join("\n").split(/\n{2,}/).map((p) => p.replace(/\n/g, " ").trim()).filter(Boolean).join(" · ");
  return text.length > 240 ? `${text.slice(0, 239)}…` : text;
}

// ---------- any seat's window: WezTerm or tmux ----------
// A seat's surface is "wezterm:<pane>" or, for the sessions run inside tmux (gh#152),
// "tmux:<session name>". Reading the window goes through here so the beat needs neither. A tmux
// session is read on Mission Control's own server (tmux.ts), never the default one.

/** A window's last lines: its screen, gone when the window is closed, null when it couldn't be read. */
export function readWindow(surface: string, lines = 40): { screen: string } | { gone: true } | null {
  if (surface.startsWith("tmux:")) {
    const name = surface.slice(5);
    const up = probe(name);
    if (up === null) return null; // no tmux, or it wouldn't answer: can't say
    if (!up) return { gone: true };
    const raw = capture(name, lines);
    return raw === null ? null : { screen: withoutSuggestion(raw) };
  }
  const panes = wezPanes();
  if (!panes) return null; // WezTerm unreachable: can't say
  const p = panes.find((x) => x.surface === surface);
  if (!p) return { gone: true };
  const screen = readPane(String(p.pane), lines);
  return screen === null ? null : { screen };
}

/** The dialog a window is stopped at: null when there's none (or the window is gone), undefined when it couldn't be read. */
export function windowDialog(surface: string): { kind: DialogKind; text: string } | null | undefined {
  const w = readWindow(surface);
  if (!w) return undefined;
  if ("gone" in w) return null;
  const p = promptOn(w.screen);
  return p ? { kind: p.kind, text: p.text } : null;
}

// Press Escape in a WezTerm pane: Claude Code stops what it's doing and waits, keeping the
// conversation, as if you'd pressed Esc in the terminal.
export function interruptWezPane(surface: string): "sent" | "closed" | "no-wezterm" {
  const panes = wezPanes();
  if (!panes) return "no-wezterm";
  const p = panes.find((x) => x.surface === surface);
  if (!p) return "closed";
  execFileSync(WEZ, ["cli", "--no-auto-start", "send-text", "--pane-id", String(p.pane), "--no-paste", "\x1b"], { timeout: 4000, stdio: "ignore" });
  return "sent";
}

// ---------- tmux (gh#152) ----------
// A seat started in Mission Control's tmux server is "tmux:<session name>": the session is the
// seat's terminal, and any WezTerm window or app pane showing it is only a view of it. Everything
// below takes either kind of surface, so a caller never needs to know which a seat runs in.

export const isTmuxSurface = (id: string | null | undefined): id is string => !!id && id.startsWith("tmux:") && isMcName(id.slice(5));
export const tmuxNameOf = (id: string | null | undefined) => (isTmuxSurface(id) ? id.slice(5) : null);
export const tmuxSurface = (name: string) => `tmux:${name}`;
/** A surface Mission Control can type into and read: a WezTerm pane or a tmux session. */
export const isPaneSurface = (id: string | null | undefined): id is string => isWezSurface(id ?? null) || isTmuxSurface(id);

/** Every surface open now: WezTerm's panes and Mission Control's tmux sessions. */
export function openSurfaces(): Set<string> {
  return new Set([...(wezPanes() ?? []).map((p) => p.surface), ...(listSessions() ?? []).map((s) => tmuxSurface(s.name))]);
}

/** A shell in a pane's foreground: every seat's script ends in `exec $SHELL -l`, so its Claude has exited. */
export const SHELL = /^-?(zsh|bash|fish|sh|dash|ksh|tcsh)$/;
/** A pane younger than this is starting (its script runs before Claude does), never ended. OPS_PANE_START_MS: a test's own. */
export const startingMs = () => Number(process.env.OPS_PANE_START_MS ?? 60_000);

/**
 * A tmux pane's life, from what runs in its foreground (gh#413). "ended": Claude exited to the
 * shell the seat's script ends in (ENTAPPS-214 S1, 30 Nov), so the window is open but no one is
 * in it. "live" otherwise: Claude, or the script still starting it (npm ci, the shell before claude).
 */
export function paneLife(s: { command: string; created: string }, at = Date.now()): "live" | "ended" {
  return SHELL.test(s.command) && at - (Date.parse(s.created) || 0) > startingMs() ? "ended" : "live";
}

/** The tmux sessions whose Claude has exited to its shell: open, but nothing there reads a message. */
export function endedSurfaces(sessions = listSessions(), at = Date.now()): Set<string> {
  return new Set((sessions ?? []).filter((s) => paneLife(s, at) === "ended").map((s) => tmuxSurface(s.name)));
}

/** Every surface a seat can be reached in now: openSurfaces without the sessions at a shell. */
export function liveSurfaces(): Set<string> {
  const sessions = listSessions() ?? [];
  const ended = endedSurfaces(sessions);
  return new Set([...(wezPanes() ?? []).map((p) => p.surface), ...sessions.map((s) => tmuxSurface(s.name)).filter((x) => !ended.has(x))]);
}

/** Type a message into a seat's terminal and submit it, with the same read-back as WezTerm's (typeAndSubmit). */
export function typeIntoPane(surface: string, text: string): "sent" | "queued" | "undelivered" | "closed" | "no-wezterm" {
  const name = tmuxNameOf(surface);
  if (!name) return typeIntoWezPane(surface, text);
  if (!hasSession(name)) return "closed";
  return typeAndSubmit({
    paste: (t) => { if (!pasteText(name, t)) throw new Error(`tmux wouldn't paste into ${name}`); },
    key: (k) => { sendBytes(name, k); },
    screen: () => screenOf(surface, 30),
    wait: sleep,
  }, text);
}

/** The last lines on a seat's screen (WezTerm pane or tmux session), Claude's faint suggestion dropped; null when gone or unread. */
export function screenOf(surface: string, lines = 40): string | null {
  const w = readWindow(surface, lines);
  return w && "screen" in w ? w.screen : null;
}

/** Press keys in a seat's terminal, as bytes (Enter "\r", Esc "\x1b"). False when it's gone. */
export function pressKeys(surface: string, keys: string): boolean {
  const name = tmuxNameOf(surface);
  if (name) return sendBytes(name, keys);
  const p = wezPanes()?.find((x) => x.surface === surface);
  if (!p) return false;
  try { execFileSync(WEZ, ["cli", "--no-auto-start", "send-text", "--pane-id", String(p.pane), "--no-paste", keys], { timeout: 4000, stdio: "ignore" }); return true; } catch { return false; }
}

/** Esc in a seat's terminal: Claude stops what it's doing and keeps the conversation. */
export function interruptPane(surface: string): "sent" | "closed" | "no-wezterm" {
  const name = tmuxNameOf(surface);
  if (!name) return interruptWezPane(surface);
  return sendBytes(name, "\x1b") ? "sent" : "closed";
}

/**
 * End a seat's terminal on purpose (a finished agent, a Close button): a WezTerm pane closes, a
 * tmux session ends (its WezTerm windows close with it). True if it was open. Never called for
 * a view being closed: closing a window or the app's pane only detaches.
 */
export function closeSurface(surface: string): boolean {
  const name = tmuxNameOf(surface);
  if (name) return killSession(name);
  const pane = isWezSurface(surface) ? surface.split(":")[1] : null;
  if (!pane || !/^\d+$/.test(pane)) return false;
  try { execFileSync(WEZ, ["cli", "--no-auto-start", "kill-pane", "--pane-id", pane], { stdio: "ignore", timeout: 4000 }); return true; } catch { return false; }
}

/** The WezTerm windows showing a tmux session now: their panes, matched by the tty tmux says each view is on. */
export function viewersOf(surface: string): { surface: string; pane: number; tty: string }[] {
  const name = tmuxNameOf(surface);
  if (!name) return [];
  const ttys = new Set(clients().filter((c) => c.session === name).map((c) => c.tty));
  return (wezPanes() ?? []).filter((p) => ttys.has(p.tty));
}

/**
 * Bring a seat's terminal forward. A tmux session's own WezTerm window when one shows it; with
 * none, "in-app": it's seen in the app's terminal pane, and no window is opened for it (gh#164).
 * A WezTerm-only seat (from before tmux) is focused as before.
 */
export function focusPane(surface: string): "focused" | "closed" | "no-wezterm" | "in-app" {
  const name = tmuxNameOf(surface);
  if (!name) return focusWezPane(surface);
  if (!hasSession(name)) return "closed";
  const v = viewersOf(surface)[0];
  if (v) return focusWezPane(v.surface);
  return "in-app";
}

/** A WezTerm window on a seat's tmux session, asked for (`ops open`, the pane's Open in WezTerm): its own if one shows it, else a new one. */
export function openWindow(surface: string, cwd?: string): "focused" | "opened" | "closed" | "no-wezterm" {
  const name = tmuxNameOf(surface);
  if (!name) return focusWezPane(surface);
  if (!hasSession(name)) return "closed";
  const v = viewersOf(surface)[0];
  if (v) return focusWezPane(v.surface);
  return openViewer(name, cwd) ? "opened" : "no-wezterm";
}

/** A new WezTerm window showing a tmux session (a view: closing it detaches). The pane id, or null. */
export function openViewer(name: string, cwd?: string): string | null {
  // A test never opens a window on Lannon's screen: its throwaway sessions have no viewer.
  if (process.env.NODE_TEST_CONTEXT && !process.env.OPS_TEST_WEZTERM) return null; // a test opens a window only through its own fake
  try {
    // `wezterm` from PATH, as ops has always spawned its windows; the app's own copy when PATH has none.
    const bin = (process.env.PATH ?? "").split(":").map((d) => `${d}/wezterm`).find((f) => fs.existsSync(f)) ?? WEZ;
    const pane = execFileSync(bin, ["cli", "spawn", "--new-window", ...(cwd ? ["--cwd", cwd] : []), "--", ...attachArgv(name)], { encoding: "utf8", timeout: 15_000 }).trim();
    if (!process.env.NODE_TEST_CONTEXT) osa(`tell application "WezTerm" to activate`); // a test's fake window never raises the real WezTerm
    return pane || null;
  } catch { return null; }
}

/** The tmux session this process runs in, when it's one of Mission Control's: asked of tmux, else its launch env. */
export function currentTmuxSurface(env: Partial<Record<string, string>> = process.env): string | null {
  if (!insideOurServer(env)) return null;
  const asked = env.TMUX_PANE ? sessionOfPane(env.TMUX_PANE) : null;
  if (asked) return tmuxSurface(asked);
  // tmux unreachable from here (a sandboxed tool call): the name it was started with, set by ops.
  const named = env.OPS_TMUX_SESSION;
  return named && isMcName(named) ? tmuxSurface(named) : null;
}

// The surface this command was typed in, by self-marking. Claude Code repaints the title
// every ~500ms while it works, so the marker is short-lived: read immediately, keep
// re-marking between reads, and give up only after several tries. The title is put back
// afterwards (Claude Code rewrites it within a second anyway; the restore avoids a flash).
export function currentSurface(): string | null {
  // Inside one of Mission Control's tmux sessions, the session is the seat, whichever window shows it.
  const tmux = currentTmuxSurface();
  if (tmux) return tmux;
  if (process.env.TERM_PROGRAM === "WezTerm") {
    // WezTerm puts the pane id in every process it starts. That needs nothing else, so
    // it works where `wezterm cli` cannot reach WezTerm (a sandboxed Claude tool call),
    // which left 072 with no window to jump to. The tty match is the fallback.
    const pane = process.env.WEZTERM_PANE;
    if (pane && /^\d+$/.test(pane)) return `wezterm:${pane}`;
    const tty = controllingTty();
    return (tty && wezPanes()?.find((p) => p.tty === tty)?.surface) || null;
  }
  if (!isGhostty()) return null;
  const tty = controllingTty();
  if (!tty) return null;
  const before = listSurfaces();
  const mark = `OPSMARK-${process.pid}-${Date.now()}`;
  const write = () => { try { fs.writeFileSync(tty, `\x1b]2;${mark}\x07`); return true; } catch { return false; } };
  if (!write()) return null;
  let found = "";
  for (let i = 0; i < 8 && !found; i++) {
    found = (osa(FIND_SCRIPT, [mark]) ?? "").trim();
    if (!found) { write(); sleep(60); }
  }
  const prev = before?.find((s) => s.id === found);
  try { fs.writeFileSync(tty, `\x1b]2;${prev?.title ?? ""}\x07`); } catch { /* cosmetic */ }
  return found || null;
}
