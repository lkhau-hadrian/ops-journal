// segment — ending a segment, in one place. The CLI ends one because Lannon said so;
// the heartbeat ends one because the work stopped and nobody said anything. Both
// need the same closing facts, so both call this.
import fs from "node:fs";
import { logEvent, newId, now, saveTicket } from "./store.ts";
import { commitsSince, gitInfo, transcriptTurns, usageBetween } from "./harvest.ts";
import { addChange, harvestRepo } from "./repo.ts";
import { summarizeSegment } from "./summarize.ts";
import { savePastedImages } from "./attachments.ts";
import { lastActivityAt } from "./bind.ts";
import { isPaneSurface, isTmuxSurface, isWezSurface, listSurfaces, tmuxSurface, vanishedSegments, wezPanes } from "./surface.ts";
import { labelSession, listSessions } from "./tmux.ts";
import type { Segment, Ticket } from "./types.ts";

// `at` lets a caller close a segment in the past — idle expiry ends it at the last
// real activity, so a forgotten stop does not bill a weekend to the ticket.
// `previews: false` skips the bubble previews (a `claude -p` call per batch), for callers that
// can't wait on them, like the SessionStart hook.
export function finalizeSegment(t: Ticket, seg: Segment, reason: Segment["stop_reason"], at?: string, opts: { previews?: boolean } = {}) {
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
  if (opts.previews !== false) try { summarizeSegment(seg, { max: 48 }); } catch { /* previews are best-effort */ }
  const label = reason === "close" ? "closed" : reason === "idle" ? "went quiet" : "stopped";
  addChange(t, { ts: seg.ended_at, kind: reason === "close" ? "close" : "stop", text: `${label} · ${seg.usage?.turns ?? 0} turns · ${seg.commits.length} commits`, ref: `${seg.id}:end`, segment_id: seg.id });
}

/** Whether a pane surface's window is open now: true, false, or null when its terminal couldn't be asked. */
export type IsOpen = (surface: string) => boolean | null;
export function windowIsOpen(): IsOpen {
  const tmux = listSessions(), wez = wezPanes();
  const tmuxIds = tmux && new Set(tmux.map((s) => tmuxSurface(s.name))), wezIds = new Set((wez ?? []).map((p) => p.surface));
  return (surface) => (isTmuxSurface(surface) ? (tmuxIds ? tmuxIds.has(surface) : null) : isWezSurface(surface) ? wezIds.has(surface) : false);
}

// Close any running segment whose work stopped more than `idleMinutes` ago, dating
// the end to the last thing that actually happened. Returns what it closed. A segment whose
// window is still open (a WezTerm pane, a tmux session) is never closed for idle: someone can
// still be talking to it (gh#194). Idle closes one whose window is gone, or has no surface record.
export function expireIdle(tickets: Ticket[], idleMinutes: number, nowIso = now(), isOpen: IsOpen = windowIsOpen()): { ticket_id: string; segment_id: string; ended_at: string; idle_minutes: number }[] {
  const closed: { ticket_id: string; segment_id: string; ended_at: string; idle_minutes: number }[] = [];
  for (const t of tickets) for (const seg of t.segments.filter((s) => s.ended_at === null)) {
    const last = lastActivityAt(seg);
    const idle = (+new Date(nowIso) - +new Date(last)) / 60000;
    if (idle < idleMinutes) continue;
    if (isPaneSurface(seg.surface_id) && isOpen(seg.surface_id) !== false) continue; // open, or tmux couldn't say
    finalizeSegment(t, seg, "idle", last);
    saveTicket(t);
    logEvent({ ts: last, type: "ticket.stop", ticket_id: t.id, data: { segment_id: seg.id, reason: "idle", idle_minutes: Math.round(idle) } });
    closed.push({ ticket_id: t.id, segment_id: seg.id, ended_at: last, idle_minutes: Math.round(idle) });
  }
  return closed;
}

// The repair for gh#194: idle expiry used to close segments whose tmux session was still open,
// and a closed segment never reopens, so the map read "not running" (237's s_y1ci4mt5, 24 Nov).
// For one idle closed whose tmux session is alive and whose conversation took a real turn there
// after the close, a new segment starts on the same window and conversation at that turn. The old
// one stays closed where idle dated it, so the gap is never billed. Once the new one exists it
// holds the window, so a second beat finds nothing to do. `label` puts the new segment on the
// tmux session's labels, as ops bind does, so the app's terminal still attaches to it.
export function reopenIdleClosed(tickets: Ticket[], nowIso = now(), isOpen: IsOpen = windowIsOpen(), label: (name: string, ticket: string, segment: string) => unknown = labelSession): { ticket_id: string; segment_id: string; resumed_from: string; closed_at: string; started_at: string }[] {
  const all = tickets.flatMap((t) => t.segments);
  const out: { ticket_id: string; segment_id: string; resumed_from: string; closed_at: string; started_at: string }[] = [];
  for (const t of tickets) {
    if (t.status !== "open") continue;
    for (const seg of t.segments.slice()) {
      if (seg.ended_at === null || seg.stop_reason !== "idle" || !isTmuxSurface(seg.surface_id) || isOpen(seg.surface_id) !== true) continue;
      if (all.some((x) => x !== seg && x.started_at > seg.started_at && (x.surface_id === seg.surface_id || (!!seg.session_id && x.session_id === seg.session_id)))) continue;
      const closedAt = seg.ended_at;
      const first = seg.session_ref && fs.existsSync(seg.session_ref) ? transcriptTurns(seg.session_ref, closedAt, null, closedAt).find((x) => x.ts > closedAt)?.ts : undefined;
      if (!first) continue; // Claude exited there, or nobody has spoken since: it stays closed
      const next: Segment = {
        id: newId("s_"), started_at: first, ended_at: null,
        session_id: seg.session_id, term_id: seg.term_id, surface_id: seg.surface_id, session_ref: seg.session_ref,
        cwd: seg.cwd, git_branch: seg.git_branch, git_start_sha: seg.git_end_sha, git_end_sha: null, commits: [], usage: null, stop_reason: null,
        ...(seg.jira_key ? { jira_key: seg.jira_key } : null), ...(seg.jira_subtask ? { jira_subtask: seg.jira_subtask } : null),
        ...(seg.worker_id ? { worker_id: seg.worker_id } : null), ...(seg.seat_id ? { seat_id: seg.seat_id } : null),
        ...(seg.role ? { role: seg.role } : null), ...(seg.chain_scope ? { chain_scope: seg.chain_scope } : null),
        ...(seg.no_transcript ? { no_transcript: true } : null),
      };
      t.segments.push(next);
      all.push(next);
      const why = `idle expiry closed ${seg.id} while its tmux session was open (gh#194)`;
      addChange(t, { ts: first, kind: "start", text: `picked up again in the same window: ${why}`, ref: `${next.id}:start`, segment_id: next.id });
      saveTicket(t);
      try { label(seg.surface_id.slice(5), t.id, next.id); } catch { /* the labels follow on its next bind */ }
      logEvent({ ts: nowIso, type: "ticket.resume", ticket_id: t.id, data: { segment_id: next.id, resumed_from: seg.id, reason: why, closed_at: closedAt, started_at: first, surface_id: seg.surface_id } });
      out.push({ ticket_id: t.id, segment_id: next.id, resumed_from: seg.id, closed_at: closedAt, started_at: first });
    }
  }
  return out;
}

// Close any running segment whose terminal window (Ghostty or WezTerm) or tmux session no longer exists. A closed window is the
// clearest "stopped" there is, and it should not wait out the idle timer: the dot on a
// ticket means a terminal is on it, so when the terminal is gone the dot goes out, dated
// to the last real activity. Segments without a recorded surface are left to idle expiry.
// Returns what it closed; an empty list when Ghostty is not running (nothing to compare).
export function expireVanished(tickets: Ticket[]): { ticket_id: string; segment_id: string; ended_at: string }[] {
  // Each terminal answers for its own windows only: a WezTerm pane is never "missing" from
  // Ghostty's list, and a terminal that is not running cannot say anything is gone. A tmux
  // seat is gone only when its session is: a closed WezTerm window on it was just a view. A
  // tmux server that isn't running answers [] (every session gone); one that won't answer, null.
  const ghostty = listSurfaces(), wez = wezPanes(), tmux = listSessions();
  const ghosttyIds = ghostty && new Set(ghostty.map((s) => s.id)), wezIds = wez && new Set(wez.map((p) => p.surface)), tmuxIds = tmux && new Set(tmux.map((s) => tmuxSurface(s.name)));
  const closed: { ticket_id: string; segment_id: string; ended_at: string }[] = [];
  for (const t of tickets) for (const seg of t.segments.filter((s) => s.ended_at === null)) {
    const ids = isTmuxSurface(seg.surface_id) ? tmuxIds : isWezSurface(seg.surface_id) ? wezIds : ghosttyIds;
    if (!ids || vanishedSegments([seg], ids).length === 0) continue;
    const last = lastActivityAt(seg);
    finalizeSegment(t, seg, "idle", last);
    saveTicket(t);
    logEvent({ ts: last, type: "ticket.stop", ticket_id: t.id, data: { segment_id: seg.id, reason: "window-closed", surface_id: seg.surface_id } });
    closed.push({ ticket_id: t.id, segment_id: seg.id, ended_at: last });
  }
  return closed;
}
