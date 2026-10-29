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

/** The keystroke that submits what's in a Claude window's input box. A newline, not a carriage
 *  return: in these windows "\r" leaves the text sitting in the box (found 28 Oct: ten of
 *  Lannon's messages sat unsent for hours, and "\n" sent each at once). */
export const SUBMIT = "\n";

/**
 * The text in a Claude window's input box, read off its screen. The box is the lines between
 * the last two rules (────) at the bottom of the screen, and its first line starts with ❯: a
 * submitted message in the history above also starts with ❯, so the last ❯ line alone would
 * read an old turn whenever a dialog covers the box (pane 183, 28 Oct). A wrapped message's
 * lines are joined. "" for an empty box; null when no box is on screen (a dialog, a startup
 * prompt, a shell).
 */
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
  const m = box[0]?.match(/^\s*❯\s?(.*)$/);
  if (!m) return null;
  return [m[1], ...box.slice(1)].map((l) => l.trim()).join(" ").replace(/\s+/g, " ").trim();
}

/** Whether a message is still sitting in the input box: the box holds its start (wrapping can
 *  break a line anywhere, so whitespace is ignored), or Claude's placeholder for a long paste. */
export function stillTyped(line: string | null, text: string): boolean {
  const strip = (x: string) => x.replace(/\s+/g, "");
  const box = strip(line ?? ""), msg = strip(text);
  if (!box || !msg) return false;
  if (/^\[Pastedtext/i.test(box)) return true;
  return box.length >= Math.min(8, msg.length) && (msg.startsWith(box) || box.startsWith(msg));
}

/**
 * Whether Claude is mid-turn in this window: its working line ("· Julienning… (49s · ↓ 2.4k
 * tokens)") sits just above the input box. A message submitted mid-turn waits, still shown in
 * the box, until the turn ends: that is queued, not undelivered (the VP's arrived 38 s after it
 * was first called undelivered, 28 Oct). A finished turn reads "✻ Brewed for 29s · done".
 */
export function turnInFlight(screen: string | null): boolean {
  if (!screen) return false;
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  const rule = (l: string) => /^\s*─{3,}/.test(l);
  let bottom = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) if (rule(lines[i])) { bottom = i; break; }
  let top = bottom;
  for (let i = bottom - 1; i >= 0; i--) if (rule(lines[i])) { top = i; break; }
  return lines.slice(Math.max(0, top - 6), top).some((l) => /^\s*\S\s+[A-Z][\w'-]*…\s*\(/.test(l) || /esc to interrupt/i.test(l));
}

/** What typing into a pane does, injected so the submit-and-check logic is testable. */
export type PaneIO = { paste: (text: string) => void; key: (k: string) => void; screen: () => string | null; wait: (ms: number) => void };

/**
 * Paste a message into a window, submit it, and check it went. Only into an empty input box
 * (the design's gate, pipeline §5): a box already holding text, or no box at all (a dialog
 * over it), is "undelivered" with nothing typed, so a message is never merged with someone's
 * draft and Enter never lands on their words. After the submit keystroke, wait and read the
 * box: empty is "sent"; still our text is one more submit, then "sent" or "undelivered";
 * anything else is "undelivered".
 */
export function typeAndSubmit(io: PaneIO, text: string): "sent" | "queued" | "undelivered" {
  const one = text.replace(/\s*\n\s*/g, " ");
  if (promptLine(io.screen()) !== "") return "undelivered";
  io.paste(one);
  io.wait(400);
  io.key(SUBMIT);
  io.wait(500);
  let screen = io.screen();
  // Taken into Claude's queue (mid-turn): the box shows its hint instead of the text.
  if (promptLine(screen) === "") return hasQueued(screen) ? "queued" : "sent";
  if (!stillTyped(promptLine(screen), one)) return "undelivered";
  // Mid-turn, Claude keeps a submitted message in the box until the turn ends: that's queued.
  // A second press then would queue it twice, so none.
  if (turnInFlight(screen)) return "queued";
  io.key(SUBMIT);
  io.wait(500);
  screen = io.screen();
  if (promptLine(screen) === "") return hasQueued(screen) ? "queued" : "sent";
  return turnInFlight(screen) && stillTyped(promptLine(screen), one) ? "queued" : "undelivered";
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
    screen: () => { try { return execFileSync(WEZ, ["cli", "--no-auto-start", "get-text", "--pane-id", pane, "--start-line", "-30"], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } },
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
  try { return execFileSync(WEZ, ["cli", "--no-auto-start", "get-text", "--pane-id", String(p.pane), "--start-line", String(-lines)], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }); }
  catch { return null; }
}

/** A prompt Claude is stopped at, read off its screen, or null when it isn't at one. */
export function promptOn(screen: string | null): { prompt: string; answer: string } | null {
  if (!screen) return null;
  if (/Is this a project you created or one you trust\?/.test(screen) && /Yes, I trust this folder/.test(screen)) return { prompt: "Waiting at the trust-this-folder question", answer: "\x1b[B\n" }; // Down to "Yes", then submit (a newline: see SUBMIT)
  if (/Please run \/login|Select login method|Sign in to Claude/i.test(screen) && !/❯\s*$/m.test(screen.trimEnd())) return { prompt: "Needs a login", answer: "" };
  if (/Do you want to proceed\?[\s\S]*❯\s*1\. Yes/.test(screen)) return { prompt: "Waiting for a permission answer", answer: "" };
  return null;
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

// The surface this command was typed in, by self-marking. Claude Code repaints the title
// every ~500ms while it works, so the marker is short-lived: read immediately, keep
// re-marking between reads, and give up only after several tries. The title is put back
// afterwards (Claude Code rewrites it within a second anyway; the restore avoids a flash).
export function currentSurface(): string | null {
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
