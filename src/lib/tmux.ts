// tmux — Mission Control's own terminal sessions (gh#152). A seat's Claude runs inside a tmux
// session on Mission Control's own tmux server (`tmux -L mc`), so the one live session can be
// shown in a WezTerm window and in the app at once, and closing either only detaches it.
//
// The right terminal, every time: a session is named mc-<ticket>-<segment> from the record
// Mission Control makes when it starts it, carries that ticket and segment as its own options
// (@mc_ticket, @mc_segment), and is only ever addressed by its exact name (`-t =name`), so
// mc-1-s_a can never reach mc-1-s_ab. The server starts with a clean environment and no config
// file: a session never inherits the starter's Claude session id (it would bind as that seat)
// and Lannon's own tmux settings can't change how these behave. Server only.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

/** The tmux server's socket name: Mission Control's own, never the default one. Tests use mc-test-*. */
export const tmuxLabel = () => process.env.OPS_TMUX_LABEL || "mc";
/**
 * Under `node --test` (NODE_TEST_CONTEXT reaches every process a test starts) only a mc-test-*
 * server is ever touched: a test that runs `ops launch` or `ops resume` without asking for tmux
 * gets the WezTerm path it always had, and never a session on Lannon's live server.
 */
export const testRun = () => !!process.env.NODE_TEST_CONTEXT;
const allowed = () => !testRun() || /^mc-test/.test(tmuxLabel());

/** A Mission Control session name: mc-, then letters, digits, _ and - only. Nothing else is attached to. */
export const MC_NAME = /^mc-[A-Za-z0-9_-]{1,80}$/;
export const isMcName = (name: string) => MC_NAME.test(name);

/** The session name for a seat's segment: mc-<ticket>-<segment>. */
export function sessionName(ticketId: string, segmentId: string): string {
  const name = `mc-${ticketId}-${segmentId}`.replace(/[^A-Za-z0-9_-]/g, "_");
  if (!isMcName(name)) throw new Error(`not a Mission Control session name: ${name}`);
  return name;
}

export function tmuxBin(): string | null {
  if (process.env.OPS_TMUX_BIN) return process.env.OPS_TMUX_BIN;
  for (const p of ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"]) if (fs.existsSync(p)) return p;
  return null;
}

/** New seats start in tmux unless it's missing or OPS_TMUX=0 (then WezTerm alone, as before). */
export const tmuxOn = () => process.env.OPS_TMUX !== "0" && allowed() && tmuxBin() !== null;

/** The environment every tmux call runs with: enough for a login shell, nothing from the caller's session. */
export function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  // Mission Control's own settings pass through (its store, this server); a seat's identity never does.
  const keep = ["HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ", "SSH_AUTH_SOCK", "__CF_USER_TEXT_ENCODING", "OPS_HOME", "OPS_TMUX_LABEL", "OPS_TMUX_BIN", "OPS_BOARD_URL", "NODE_TEST_CONTEXT"];
  const env = {} as NodeJS.ProcessEnv;
  for (const k of keep) if (process.env[k]) env[k] = process.env[k]!;
  env.HOME ??= os.homedir();
  env.SHELL ??= "/bin/zsh";
  // tmux draws Claude's ❯ and ─ only for a UTF-8 client: launchd starts the app with no locale.
  if (!/UTF-?8/i.test(env.LC_ALL ?? env.LC_CTYPE ?? env.LANG ?? "")) env.LANG = "en_US.UTF-8";
  // The caller's PATH behind the usual tools: the login shell rebuilds it anyway, and launchd's is bare.
  env.PATH = [...new Set(["/opt/homebrew/bin", "/usr/local/bin", ...(process.env.PATH ?? "").split(":").filter(Boolean), "/usr/bin", "/bin", "/usr/sbin", "/sbin"])].join(":");
  env.COLORTERM = "truecolor";
  return { ...env, ...extra };
}

/** The argv prefix for this server: its socket, and no config file. */
export const baseArgs = () => ["-L", tmuxLabel(), "-f", "/dev/null"];

type Run = { ok: boolean; out: string; err: string };
function run(args: string[], input?: string): Run {
  const bin = tmuxBin();
  if (!bin) return { ok: false, out: "", err: "tmux isn't installed" };
  if (!allowed()) return { ok: false, out: "", err: `a test may only use a mc-test-* tmux server, not ${tmuxLabel()}` };
  const r = spawnSync(bin, [...baseArgs(), ...args], { input, encoding: "utf8", timeout: 5000, env: cleanEnv() });
  return { ok: r.status === 0, out: r.stdout ?? "", err: (r.stderr ?? "") || (r.error ? String(r.error) : "") };
}
/** tmux's answer when its server isn't running: every session is gone, which is an answer, not a
 *  failure. Only these two: a socket we may not open (a sandboxed call) is "couldn't ask", never "gone". */
export const NO_SERVER = /^no server running on |^error connecting to \S+ \(No such file or directory\)/m;

// How every session on this server behaves, set again before each start (set -g is idempotent;
// array options are set by index so they never pile up). history-limit must be in place before a
// session's first pane exists, or that pane keeps tmux's default 2000 lines.
const SETTINGS: string[][] = [
  ["set", "-g", "history-limit", "50000"],
  ["set", "-s", "escape-time", "0"], // Esc reaches Claude at once (esc to interrupt)
  ["set", "-g", "mouse", "on"], // the wheel scrolls tmux's history, never Claude's prompt history
  ["set", "-g", "status", "off"], // the frame around it says which seat it is
  ["set", "-g", "default-terminal", "tmux-256color"],
  ["set", "-s", "terminal-features[90]", "xterm*:RGB:clipboard:extkeys:focus"],
  ["set", "-s", "set-clipboard", "on"], // a selection copies to the Mac's clipboard (OSC 52)
  ["set", "-s", "extended-keys", "on"],
  ["set", "-g", "focus-events", "on"],
  ["set", "-g", "window-size", "latest"], // the view you last typed in sizes it
  ["set", "-g", "set-titles", "on"],
  ["set", "-g", "set-titles-string", "#{pane_title}"],
  ["set", "-g", "remain-on-exit", "off"],
];
const chain = (cmds: string[][]) => cmds.flatMap((c, i) => (i ? [";", ...c] : c));

export type StartOpts = { name: string; cwd: string; command: string[]; env?: Record<string, string>; ticket: string; segment: string; title?: string; seat?: string; cols?: number; rows?: number };

/**
 * Start a seat's session, detached, already carrying its ticket and segment. One tmux call, so
 * there's never a moment where the session exists without its labels. Throws if the name is
 * taken (two seats never share a session) or tmux refuses.
 */
export function startSession(o: StartOpts): string {
  if (!isMcName(o.name)) throw new Error(`not a Mission Control session name: ${o.name}`);
  const env = Object.entries(o.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const r = run(chain([
    ["start-server"], ...SETTINGS,
    ["new-session", "-d", "-s", o.name, "-c", o.cwd, "-x", String(o.cols ?? 200), "-y", String(o.rows ?? 50), ...env, "--", ...o.command],
    ["set-option", "-t", `=${o.name}:`, "@mc_ticket", o.ticket],
    ["set-option", "-t", `=${o.name}:`, "@mc_segment", o.segment],
    ["set-option", "-t", `=${o.name}:`, "@mc_title", o.title ?? ""],
    ["set-option", "-t", `=${o.name}:`, "@mc_seat", o.seat ?? ""], // the seat it is from its first second (gh#413)
  ]));
  if (!r.ok) throw new Error(`tmux wouldn't start ${o.name}: ${r.err.trim()}`);
  return o.name;
}

/** `seat`: the seat id it was started for (@mc_seat); `command`: what runs in its pane's foreground (claude, zsh…). */
export type SessionInfo = { name: string; ticket: string; segment: string; title: string; attached: number; cwd: string; created: string; seat: string; command: string };
const FMT = ["#{session_name}", "#{@mc_ticket}", "#{@mc_segment}", "#{@mc_title}", "#{session_attached}", "#{pane_current_path}", "#{session_created}", "#{@mc_seat}", "#{pane_current_command}"].join("\t");
const parse = (line: string): SessionInfo => {
  const [name, ticket, segment, title, attached, cwd, created, seat, command] = line.split("\t");
  return { name, ticket: ticket ?? "", segment: segment ?? "", title: title ?? "", attached: Number(attached) || 0, cwd: cwd ?? "", created: created ? new Date(Number(created) * 1000).toISOString() : "", seat: seat ?? "", command: command ?? "" };
};

/** Every Mission Control session on the server: [] when the server isn't running, null when tmux couldn't answer. */
export function listSessions(): SessionInfo[] | null {
  if (!tmuxBin()) return null;
  const r = run(["list-sessions", "-F", FMT]);
  if (!r.ok) return NO_SERVER.test(r.err) ? [] : null;
  return r.out.split("\n").filter(Boolean).map(parse).filter((s) => isMcName(s.name));
}

/** One session by its exact name, with its labels, or null when there's no such session. */
export function sessionInfo(name: string): SessionInfo | null {
  if (!isMcName(name)) return null;
  const r = run(["display-message", "-p", "-t", `=${name}:`, FMT]);
  if (!r.ok) return null;
  const s = parse(r.out.replace(/\n$/, ""));
  return s.name === name ? s : null;
}

export const hasSession = (name: string) => probe(name) === true;

/** Whether a session is there: true, false (no such session, or no server), or null when tmux couldn't be asked. */
export function probe(name: string): boolean | null {
  if (!isMcName(name)) return false;
  if (!tmuxBin() || !allowed()) return null;
  const r = run(["has-session", "-t", `=${name}`]);
  if (r.ok) return true;
  return NO_SERVER.test(r.err) || /^can't find session/m.test(r.err) ? false : null;
}

/** Put a seat's ticket and segment on its session: the record's writer (ops bind) keeps the two in step. */
export function labelSession(name: string, ticket: string, segment: string): boolean {
  if (!isMcName(name)) return false;
  return run(chain([["set-option", "-t", `=${name}:`, "@mc_ticket", ticket], ["set-option", "-t", `=${name}:`, "@mc_segment", segment]])).ok;
}

/** Put a seat's id on its session (@mc_seat): a session started before gh#413, re-bound by the beat, carries it from then on. */
export function labelSeat(name: string, seat: string): boolean {
  return isMcName(name) && run(["set-option", "-t", `=${name}:`, "@mc_seat", seat]).ok;
}

/**
 * Run a command afresh in a session's own pane, killing what runs there (a seat's Claude that
 * exited to its shell, brought back in the same window: gh#413). The session keeps its name, its
 * labels and the environment it started with, so the seat is the same window it was.
 */
export function respawn(name: string, cwd: string, command: string[]): boolean {
  return isMcName(name) && run(["respawn-pane", "-k", "-t", `=${name}:`, "-c", cwd, "--", ...command]).ok;
}

/** The session a tmux pane (TMUX_PANE, e.g. %3) belongs to on this server, asked of tmux itself. */
export function sessionOfPane(pane: string): string | null {
  if (!/^%\d+$/.test(pane)) return null;
  const r = run(["display-message", "-p", "-t", pane, "#{session_name}"]);
  const name = r.out.trim();
  return r.ok && isMcName(name) ? name : null;
}

/** Whether this process runs inside Mission Control's tmux server (TMUX names our socket). */
export function insideOurServer(env: Partial<Record<string, string>> = process.env): boolean {
  const sock = (env.TMUX ?? "").split(",")[0];
  return !!sock && sock.split("/").pop() === tmuxLabel();
}

/**
 * Paste text into a session as one bracketed paste (as WezTerm's send-text does), through a
 * buffer of its own that's deleted after: a long message arrives whole and nothing in it is
 * read as a keystroke.
 */
export function pasteText(name: string, text: string): boolean {
  if (!isMcName(name)) return false;
  const buf = `mc-paste-${process.pid}-${Date.now()}`;
  if (!run(["load-buffer", "-b", buf, "-"], text).ok) return false;
  return run(["paste-buffer", "-p", "-d", "-b", buf, "-t", `=${name}:`]).ok;
}

/** What runs in the foreground of a session's pane (claude, zsh…), or null when tmux couldn't say. */
export function paneCommand(name: string): string | null {
  if (!isMcName(name)) return null;
  const r = run(["display-message", "-p", "-t", `=${name}:`, "#{pane_current_command}"]);
  return r.ok ? r.out.trim() : null;
}

/** Press keys in a session: the exact bytes (Enter is "\r", Esc "\x1b", Down "\x1b[B"), never parsed as tmux key names. */
export function sendBytes(name: string, bytes: string): boolean {
  if (!isMcName(name) || !bytes) return false;
  return run(["send-keys", "-t", `=${name}:`, "-H", ...[...Buffer.from(bytes, "utf8")].map((b) => b.toString(16).padStart(2, "0"))]).ok;
}

/** The session's screen and the `lines` above it, with colours (for dropping Claude's faint suggestion), or null. */
export function capture(name: string, lines = 40): string | null {
  if (!isMcName(name)) return null;
  const r = run(["capture-pane", "-p", "-e", "-t", `=${name}:`, "-S", String(-Math.max(0, lines))]);
  return r.ok ? r.out : null;
}

/** Every line tmux holds for the session (history and screen), plain: for checking scrollback survives. */
export function history(name: string): string | null {
  if (!isMcName(name)) return null;
  const r = run(["capture-pane", "-p", "-t", `=${name}:`, "-S", "-"]);
  return r.ok ? r.out : null;
}

/** End a session: only for Mission Control ending a seat on purpose (an agent's work done, a Close button). */
export function killSession(name: string): boolean {
  return isMcName(name) && run(["kill-session", "-t", `=${name}`]).ok;
}

/** Every attached view (a WezTerm window, the app's pane): its tty and the session it shows. */
export function clients(): { tty: string; session: string }[] {
  const r = run(["list-clients", "-F", "#{client_tty}\t#{session_name}"]);
  if (!r.ok) return [];
  return r.out.split("\n").filter(Boolean).map((l) => { const [tty, session] = l.split("\t"); return { tty, session }; }).filter((c) => isMcName(c.session));
}

/** The argv that attaches a view to a session, for a WezTerm window or the app's pty. */
export function attachArgv(name: string): string[] {
  if (!isMcName(name)) throw new Error(`not a Mission Control session name: ${name}`);
  if (!allowed()) throw new Error(`a test may only use a mc-test-* tmux server, not ${tmuxLabel()}`);
  return [tmuxBin() ?? "tmux", "-u", ...baseArgs(), "attach-session", "-t", `=${name}`];
}

/** Stop the whole server: tests only (their own mc-test-* socket), never Mission Control's. */
export function killServerForTests(): void {
  if (!/^mc-test/.test(tmuxLabel())) throw new Error("killServerForTests only runs on a mc-test-* socket");
  try { execFileSync(tmuxBin()!, [...baseArgs(), "kill-server"], { stdio: "ignore", timeout: 5000 }); } catch { /* not running */ }
  fs.rmSync(`${process.env.TMUX_TMPDIR || "/tmp"}/tmux-${process.getuid?.() ?? ""}/${tmuxLabel()}`, { force: true }); // its socket file too
}
