// The loop as the app reads it: each ticket's loop with its two seats' states, computed from
// the seat's window and session the same way every other agent's state is (agents-live.ts:
// pane open, transcript activity within the cadence, last turn not an API error or a login
// prompt). One reader for the /api/loop route and the flow map, so the map draws a ticket's
// loop without a call per ticket. Server only.
import fs from "node:fs";
import { liveAgents, type LiveAgent } from "./agents-live.ts";
import { loopOf, onRing, summarize, type Loop, type LoopSummary, type SeatRole, type SeatState, type SeatView } from "./build-loop.ts";
import { readCrew } from "./crew.ts";
import { git, prChecks, repoSlug } from "./loop-git.ts";
import { prStates } from "./shipped.ts";
import { listTickets } from "./store.ts";

// A checkout's GitHub repo, read once per checkout: the map asks on every poll, and a git
// call per old-path ticket each time was a sixth of its build (gh#89).
const slugs = new Map<string, string>();
const slugOf = (repo: string) => { if (!slugs.has(repo)) slugs.set(repo, repoSlug(repo)); return slugs.get(repo)!; };

/** A seat's state from the agent reading of its newest window: dead-auth beats everything, then waiting, live, idle; a window whose Claude exited is ended; no window or none today is off. */
export function seatState(a: LiveAgent | undefined): SeatState {
  if (a?.ended) return "ended";
  if (!a || !a.live) return "off";
  if (a.stuck && /logged out|login|401|403|unauthori/i.test(a.stuck)) return "dead-auth";
  if (a.state === "waiting") return "waiting";
  if (a.state === "working") return "live";
  return "idle";
}

/**
 * Every ticket's loop view, keyed by Jira key: a ticket on the loop as its loop; a ticket with
 * old crew records as those records folded into two seats (loopOf), so the map never draws a
 * card per agent. On the old path the Builder chip is the newest worker record and the
 * Reviewer the newest reviewer record, each with its real window/session state and its chat.
 * Display only: the old commands keep running the old path. `agents` may be passed in when
 * the caller already read them.
 */
export function readLoops(keys: string[], agents = liveAgents()): Map<string, { loop: Loop; summary: LoopSummary }> {
  const out = new Map<string, { loop: Loop; summary: LoopSummary }>();
  // An old agent's newest session: by worker id, from the agents reading (a worker's segments carry worker_id).
  const byWorker = new Map<string, LiveAgent>();
  const wsegs = listTickets().flatMap((t) => t.segments.filter((g) => g.worker_id).map((g) => ({ t, g })));
  for (const a of agents) {
    const g = wsegs.find((x) => x.g.id === a.id);
    if (!g?.g.worker_id) continue;
    const prev = byWorker.get(g.g.worker_id);
    if (!prev || a.started > prev.started) byWorker.set(g.g.worker_id, a);
  }
  const lastSeg = (workerId: string) => wsegs.filter((x) => x.g.worker_id === workerId).sort((a, b) => b.g.started_at.localeCompare(a.g.started_at))[0];
  // A seat's newest session: the newest segment carrying its seat_id, and the agent reading of it.
  const bySeat = new Map<string, LiveAgent>();
  const segs = listTickets().flatMap((t) => t.segments.filter((g) => g.seat_id).map((g) => ({ t, g })));
  for (const a of agents) {
    const g = segs.find((x) => x.g.id === a.id);
    if (!g?.g.seat_id) continue;
    const prev = bySeat.get(g.g.seat_id);
    if (!prev || a.started > prev.started) bySeat.set(g.g.seat_id, a);
  }
  for (const key of keys) {
    const c = readCrew(key);
    if (!c.loop && !c.workers.length) continue;
    const l = loopOf(c);
    const onLoop = !!c.loop;
    // An old-path ticket has no watcher: its legacy PRs are settled for display from the cached
    // repo list (one gh call per repo every two minutes, shared with the stage map), not written.
    if (!onLoop) {
      const slug = l.repo ? slugOf(l.repo) : "";
      const prs = slug ? prStates(slug) : null;
      for (const i of l.items) {
        const p = i.legacy && i.state === "pr-open" && i.pr ? prs?.get(i.pr.number) : undefined;
        if (p?.state === "merged") { i.state = "merged"; i.pr!.merged = p.at; } else if (p?.state === "closed") i.state = "closed";
      }
    }
    const cur = onRing(l);
    const view = (role: SeatRole): SeatView => {
      const onIt = cur && (role === "builder" ? ["building", "changes"].includes(cur.state) : cur.state === "in review");
      if (onLoop) {
        const seat = l.seats[role];
        const a = bySeat.get(seat.id);
        return { role, state: seatState(a), item: onIt ? cur!.key : null, lastSaid: a?.lastSaid ?? "", since: a?.started ?? null, session: seat.session ?? null };
      }
      // The old path: the newest agent record of this role stands in the seat.
      const w = [...c.workers].reverse().find((x) => x.role === (role === "builder" ? "worker" : "reviewer"));
      if (!w) return { role, state: "off", item: null, lastSaid: "", since: null, session: null, agent: null, chat: null };
      const a = byWorker.get(w.id);
      const seg = lastSeg(w.id);
      const holding = ["working", "needs-you", "review", "changes", "approved"].includes(w.state);
      return { role, state: seatState(a), item: onIt && (holding || w.subtask === cur!.key) ? cur!.key : null, lastSaid: a?.lastSaid ?? "", since: a?.started ?? w.started, session: a?.id ?? null,
        agent: w.name, chat: a ? { ticketId: a.ticketId, segmentId: a.id } : seg ? { ticketId: seg.t.id, segmentId: seg.g.id } : null };
    };
    out.set(key, { loop: l, summary: summarize(l, { builder: view("builder"), reviewer: view("reviewer") }, onLoop) });
  }
  return out;
}

/** What the workspace shows beyond the loop: each seat's sessions (for its chat), each open PR's checks, and the tags freeBranch kept. */
export type Workspace = {
  loop: Loop; summary: LoopSummary;
  sessions: Record<SeatRole, { ticketId: string; segmentId: string; started: string; live: boolean }[]>; // newest first
  checks: Record<number, "success" | "failure" | "pending" | null>; // by PR number, for pr-open items
  tags: { tag: string; sha: string }[]; // ops/<KEY>/… tags on the ticket's worktree
  head: string | null; // the branch's HEAD now: a review of an older commit is stale (#80)
};

export function readWorkspace(key: string, agents = liveAgents()): Workspace | null {
  const hit = readLoops([key], agents).get(key);
  if (!hit) return null;
  const l = hit.loop;
  const sessions = { builder: [] as Workspace["sessions"]["builder"], reviewer: [] as Workspace["sessions"]["reviewer"] };
  const live = new Set(agents.filter((a) => a.live).map((a) => a.id));
  // On the old path a seat's sessions are its agents' (the worker ids in the seat's history).
  const legacy = { builder: new Set(l.seats.builder.history.map((h) => h.agent).filter(Boolean)), reviewer: new Set(l.seats.reviewer.history.map((h) => h.agent).filter(Boolean)) };
  for (const t of listTickets()) for (const g of t.segments) {
    const role = g.seat_id === l.seats.builder.id || (g.worker_id && legacy.builder.has(g.worker_id)) ? "builder" : g.seat_id === l.seats.reviewer.id || (g.worker_id && legacy.reviewer.has(g.worker_id)) ? "reviewer" : null;
    if (role) sessions[role].push({ ticketId: t.id, segmentId: g.id, started: g.started_at, live: live.has(g.id) });
  }
  for (const r of ["builder", "reviewer"] as const) sessions[r].sort((a, b) => b.started.localeCompare(a.started));
  const checks: Workspace["checks"] = {};
  const slug = repoSlug(l.worktree) || repoSlug(l.repo);
  // Checks are read per open PR, at most a handful, only here (the workspace), never on the map's poll.
  for (const i of l.items) if (i.state === "pr-open" && i.pr && slug) checks[i.pr.number] = prChecks(slug, i.pr.number);
  let tags: Workspace["tags"] = [];
  try { tags = git(l.worktree, "for-each-ref", `refs/tags/ops/${key}/`, "--format=%(refname:short) %(objectname:short)").split("\n").filter(Boolean).map((ln) => { const [tag, sha] = ln.split(" "); return { tag, sha }; }); } catch {}
  let head: string | null = null;
  try { head = git(l.worktree, "rev-parse", "HEAD") || null; } catch {}
  return { ...hit, sessions, checks, tags, head };
}

/** Every ticket that has a loop, from the crew files. */
export function loopKeys(): string[] {
  const dir = `${process.env.OPS_HOME ?? `${process.env.HOME}/.ops`}/crew`;
  try { return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((k) => !!readCrew(k).loop); } catch { return []; }
}
