// A lock around read-change-save on one ~/.ops file, so two writers never interleave: the
// heartbeat and an agent's `ops agent done` both saving a crew file, the later save putting
// the earlier one's change back (the item reads `building` again though the Builder said
// done). The lock is a file beside the one it guards, created with O_EXCL ("wx") and holding
// "<pid> <time>". A holder that has died, or has held it far longer than any save takes, is
// taken over by renaming its lock away: only one taker can win a rename. Ported from
// Trailboss's lib/lock.ts (cowboy-scripts), docs/trailboss.md take 1.
//
// Hold it briefly: gather the slow facts (GitHub, windows) first, then lock → read again →
// apply → save. Trailboss's daemon held its lock for a whole tick and starved an agent's
// `ack` for 6+ minutes (plans/vexillum-1/retro.md:421). Server only.
import fs from "node:fs";
import path from "node:path";
import { sleepSync } from "./atomic.ts";

export type LockOpts = {
  /** How long to wait for a live holder before giving up. */
  timeoutMs?: number;
  /** A lock older than this is abandoned whatever its pid says (a pid can be reused). */
  staleMs?: number;
};

function holderOf(lock: string): { raw: string; pid: number; at: number } | null {
  try {
    const raw = fs.readFileSync(lock, "utf8");
    const [pid, at] = raw.trim().split(" ");
    return { raw, pid: Number(pid), at: Date.parse(at ?? "") || fs.statSync(lock).mtimeMs };
  } catch { return null; } // released while we looked
}

function running(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/** Moves a dead holder's lock away. If it changed hands since we read it, puts the new one back. */
function reclaim(lock: string, seen: string) {
  const away = `${lock}.stale-${process.pid}-${Math.random().toString(36).slice(2)}`;
  try { fs.renameSync(lock, away); } catch { return; } // another taker got there first
  let got = "";
  try { got = fs.readFileSync(away, "utf8"); } catch {}
  if (got !== seen) { try { fs.linkSync(away, lock); } catch {} }
  fs.rmSync(away, { force: true });
}

/** Runs fn holding `file`'s lock. Waits for a live holder, and after timeoutMs throws naming it. */
export function withLock<T>(file: string, fn: () => T, { timeoutMs = 10_000, staleMs = 120_000 }: LockOpts = {}): T {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const mine = `${process.pid} ${new Date().toISOString()}\n`;
  const start = Date.now();
  for (let wait = 2; ; wait = Math.min(wait * 2, 50)) {
    try { fs.writeFileSync(lock, mine, { flag: "wx" }); break; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
    const h = holderOf(lock);
    if (!h) continue;
    // An empty lock is one being written this instant: its holder is alive.
    const dead = h.raw.trim() !== "" && !(Number.isInteger(h.pid) && h.pid > 0 && running(h.pid));
    if (dead || Date.now() - h.at > staleMs) { reclaim(lock, h.raw); continue; }
    if (Date.now() - start >= timeoutMs) {
      throw new Error(`${path.basename(file)} is locked by process ${h.pid || "?"} (still running, holding it since ${new Date(h.at).toISOString()}); gave up after ${timeoutMs / 1000}s. Lock file: ${lock}`);
    }
    sleepSync(wait);
  }
  const got = Date.now();
  try { return fn(); } finally {
    const took = Date.now() - got;
    if (took > 1000) console.error(`lock: held ${path.basename(file)} for ${took} ms; a lock is for read → apply → save, nothing slow`);
    // Only our own: if we were taken over as stale, the lock is someone else's now.
    try { if (fs.readFileSync(lock, "utf8") === mine) fs.rmSync(lock); } catch {}
  }
}
