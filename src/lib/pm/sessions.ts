// Terminal sessions behind a Jira ticket. A Mission Control ticket carries its
// Jira key as an alias (009 → ENTAPPS-19); every segment on it is one terminal
// session. This joins the two, letters each Jira ticket's sessions A, B, C in
// time order across every MC ticket that points at it, and measures each by
// active time, not wall clock: a forgotten `ops stop` must not read as 70 hours.
// Server only (reads transcripts).
import fs from "node:fs";
import type { Segment, Ticket } from "../types.ts";

/** Silence longer than this between two transcript turns is a break, not work. */
export const ACTIVE_GAP_MS = 30 * 60_000;

/** Active milliseconds in a run of turn timestamps: the gaps between them, each gap counted only if short. */
export function activeMs(stamps: number[], gap = ACTIVE_GAP_MS): number {
  let ms = 0;
  for (let i = 1; i < stamps.length; i++) { const d = stamps[i] - stamps[i - 1]; if (d > 0 && d <= gap) ms += d; }
  return ms;
}

/** Spreadsheet-style letters: A..Z, then AA, AB, … */
export function letter(i: number): string {
  let s = ""; i += 1;
  while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

export type Session = {
  label: string; // ENTAPPS-167-B
  jiraKey: string;
  subtask: string | null; // the sub-task this session was started for, when known
  ticketId: string; // Mission Control ticket
  ticketTitle: string;
  segmentId: string;
  start: string;
  end: string | null; // null while running
  activeMin: number;
  wallMin: number;
  running: boolean;
  repo: string | null;
  branch: string | null;
  conversation: string | null; // Claude's session id: segments that share one are the same conversation
  manager: boolean; // the ticket's manager window, not work on a step
  workerId: string | null; // the crew agent this session is, when an agent ran it
};

const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/;

// Turn timestamps per transcript, cached on the file's size and mtime so a poll doesn't reread.
const cache = new Map<string, { sig: string; stamps: number[] }>();
function turnStamps(ref: string): number[] {
  let st: fs.Stats;
  try { st = fs.statSync(ref); } catch { return []; }
  const sig = `${st.size}:${st.mtimeMs}`;
  const hit = cache.get(ref);
  if (hit?.sig === sig) return hit.stamps;
  const stamps: number[] = [];
  for (const raw of fs.readFileSync(ref, "utf8").split("\n")) {
    if (!raw.includes('"timestamp"')) continue;
    try {
      const j = JSON.parse(raw) as { type?: string; timestamp?: string; isSidechain?: boolean };
      if ((j.type === "user" || j.type === "assistant") && j.timestamp && !j.isSidechain) stamps.push(Date.parse(j.timestamp));
    } catch { /* partial line */ }
  }
  stamps.sort((a, b) => a - b);
  cache.set(ref, { sig, stamps });
  return stamps;
}

function segmentActive(seg: Segment, now: number): number {
  const a = +new Date(seg.started_at), b = seg.ended_at ? +new Date(seg.ended_at) : now;
  if (!seg.session_ref) return 0; // no transcript: no evidence of work, so no time
  return activeMs(turnStamps(seg.session_ref).filter((t) => t >= a && t <= b));
}

/**
 * Every session for each Jira key, oldest first, lettered per key. A segment
 * belongs to the Jira key it was started for (seg.jira_key, set by `ops start
 * <KEY>`), else to its ticket's first Jira alias. Segments with no activity at
 * all (opened and closed with nothing said) are left out.
 */
export function sessionsByJiraKey(tickets: Ticket[], now = Date.now()): Map<string, Session[]> {
  const out = new Map<string, Session[]>();
  for (const t of tickets) {
    const alias = t.aliases.find((a) => JIRA_KEY.test(a)) ?? null;
    for (const seg of t.segments) {
      const key = seg.jira_key ?? alias;
      if (!key) continue;
      const active = segmentActive(seg, now);
      if (active === 0 && seg.ended_at) continue;
      const wall = (seg.ended_at ? +new Date(seg.ended_at) : now) - +new Date(seg.started_at);
      (out.get(key) ?? out.set(key, []).get(key)!).push({
        label: "", jiraKey: key, subtask: seg.jira_subtask ?? null,
        ticketId: t.id, ticketTitle: t.title, segmentId: seg.id, start: seg.started_at, end: seg.ended_at,
        activeMin: Math.round(active / 60_000), wallMin: Math.round(wall / 60_000), running: seg.ended_at === null,
        repo: seg.cwd ? seg.cwd.split("/").pop() ?? null : null, branch: seg.git_branch, conversation: seg.session_id ?? null, manager: seg.role === "manager", workerId: seg.worker_id ?? null,
      });
    }
  }
  // One conversation = one session. Continuing a conversation (claude --resume) opens a new
  // segment on the same transcript; merge those back into the session they continue, so
  // the map shows one marker per conversation, not one per window it was opened in.
  for (const [key, list] of out) {
    const byConvo = new Map<string, Session>();
    const merged: Session[] = [];
    for (const s of list.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))) {
      const c = s.conversation ? byConvo.get(s.conversation) : undefined;
      if (!c) { merged.push(s); if (s.conversation) byConvo.set(s.conversation, s); continue; }
      c.activeMin += s.activeMin; c.wallMin += s.wallMin;
      c.end = c.running || s.running ? null : s.end; c.running = c.running || s.running;
      c.subtask ??= s.subtask;
      if (s.running) c.segmentId = s.segmentId; // the open window is the one to jump to
    }
    out.set(key, merged);
  }
  for (const [key, list] of out) {
    list.forEach((s, i) => { s.label = `${key}-${letter(i)}`; });
  }
  return out;
}
