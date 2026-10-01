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

// The surface this command was typed in, by self-marking. Claude Code repaints the title
// every ~500ms while it works, so the marker is short-lived: read immediately, keep
// re-marking between reads, and give up only after several tries. The title is put back
// afterwards (Claude Code rewrites it within a second anyway; the restore avoids a flash).
export function currentSurface(): string | null {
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
