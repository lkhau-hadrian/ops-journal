// segment — ending a segment, in one place. The CLI ends one because Lannon said so;
// the heartbeat ends one because the work stopped and nobody said anything. Both
// need the same closing facts, so both call this.
import fs from "node:fs";
import { logEvent, now, saveTicket } from "./store.ts";
import { commitsSince, gitInfo, usageBetween } from "./harvest.ts";
import { addChange, harvestRepo } from "./repo.ts";
import { summarizeSegment } from "./summarize.ts";
import { savePastedImages } from "./attachments.ts";
import { lastActivityAt } from "./bind.ts";
import type { Segment, Ticket } from "./types.ts";

// `at` lets a caller close a segment in the past — idle expiry ends it at the last
// real activity, so a forgotten stop does not bill a weekend to the ticket.
export function finalizeSegment(t: Ticket, seg: Segment, reason: Segment["stop_reason"], at?: string) {
  seg.ended_at = at ?? now();
  seg.stop_reason = reason;
  if (seg.cwd) {
    const g = gitInfo(seg.cwd);
    seg.git_end_sha = g.sha;
    seg.commits = commitsSince(seg.cwd, seg.started_at, seg.ended_at);
  }
  if (seg.session_ref && fs.existsSync(seg.session_ref)) seg.usage = usageBetween(seg.session_ref, seg.started_at, seg.ended_at);
  harvestRepo(t, seg);
  try { savePastedImages(t, seg); } catch { /* best-effort */ }
  try { summarizeSegment(seg, { max: 48 }); } catch { /* previews are best-effort */ }
  const label = reason === "close" ? "closed" : reason === "idle" ? "went quiet" : "stopped";
  addChange(t, { ts: seg.ended_at, kind: reason === "close" ? "close" : "stop", text: `${label} · ${seg.usage?.turns ?? 0} turns · ${seg.commits.length} commits`, ref: `${seg.id}:end`, segment_id: seg.id });
}

// Close any running segment whose work stopped more than `idleMinutes` ago, dating
// the end to the last thing that actually happened. Returns what it closed.
export function expireIdle(tickets: Ticket[], idleMinutes: number, nowIso = now()): { ticket_id: string; segment_id: string; ended_at: string; idle_minutes: number }[] {
  const closed: { ticket_id: string; segment_id: string; ended_at: string; idle_minutes: number }[] = [];
  for (const t of tickets) {
    const seg = t.segments.find((s) => s.ended_at === null);
    if (!seg) continue;
    const last = lastActivityAt(seg);
    const idle = (+new Date(nowIso) - +new Date(last)) / 60000;
    if (idle < idleMinutes) continue;
    finalizeSegment(t, seg, "idle", last);
    saveTicket(t);
    logEvent({ ts: last, type: "ticket.stop", ticket_id: t.id, data: { segment_id: seg.id, reason: "idle", idle_minutes: Math.round(idle) } });
    closed.push({ ticket_id: t.id, segment_id: seg.id, ended_at: last, idle_minutes: Math.round(idle) });
  }
  return closed;
}
