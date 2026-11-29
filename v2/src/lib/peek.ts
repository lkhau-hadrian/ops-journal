// A seat's peek (gh#201), server side: its transcript read for the peek's lines, and its
// worktree's work so far from git. Only asked for on hover (GET /api/seat/<id>/peek), so the
// map's poll stays as it was. Server only.
import fs from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getTicket } from "@/lib/store";
import { findTranscript } from "@/lib/harvest";
import { parseShortstat, readPeek, type PeekData, type PeekRead } from "./peek-read.ts";

const run = promisify(execFile);
const reads = new Map<string, { size: number; mtime: number; read: PeekRead }>();

/** Its work so far: the worktree against where its branch left main (commits and edits not yet committed), and its branch. */
async function workOf(cwd: string | null): Promise<Pick<PeekData, "work" | "branch">> {
  if (!cwd || !fs.existsSync(cwd)) return { work: null, branch: null };
  const git = (...a: string[]) => run("git", ["-C", cwd, ...a], { timeout: 4000 }).then((r) => r.stdout.trim(), () => "");
  const branch = (await git("rev-parse", "--abbrev-ref", "HEAD")) || null;
  if (!branch) return { work: null, branch: null };
  const base = (await git("merge-base", "HEAD", "origin/main")) || "HEAD";
  return { work: parseShortstat(await git("diff", "--shortstat", base)), branch };
}

/** The peek for one session (a ticket's segment); null when there's no such session. */
export async function seatPeek(ticketId: string, segmentId: string): Promise<PeekData | null> {
  const t = getTicket(ticketId);
  const g = t?.segments.find((x) => x.id === segmentId);
  if (!t || !g) return null;
  // A resumed conversation is one session: read it from its first segment's start, as agents-live does.
  const from = (g.session_id ? t.segments.filter((x) => x.session_id === g.session_id) : [g]).map((x) => x.started_at).sort()[0] ?? null;
  const file = g.session_ref ?? (g.session_id ? findTranscript(g.session_id) : null);
  let read: PeekRead = { on: null, since: null, lastAt: null, steps: [], turns: 0, tokens: 0 };
  if (file && fs.existsSync(file)) {
    const st = fs.statSync(file), c = reads.get(file + from);
    if (c && c.size === st.size && c.mtime === st.mtimeMs) read = c.read;
    else { read = readPeek(fs.readFileSync(file, "utf8").split("\n"), from, g.cwd); reads.set(file + from, { size: st.size, mtime: st.mtimeMs, read }); }
  }
  return { ...read, ...(await workOf(g.cwd)) };
}
