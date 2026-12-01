// The project level of the flow map: between a director and its managers, one seat per
// Jira epic its department's board knows, then that department's "No project". Built from
// the same Epic Link the Gantt groups by, so the tree and the Gantt can't disagree, and a
// project created from the Gantt shows up here with no code change. Pure and client-safe.
import { projId } from "./flow-parse.ts";
import type { NowLine } from "@/lib/now-line";

/** A project seat: a Jira epic (or a department's "No project"), a group with no agent. */
export type Project = { epic: string | null; url: string | null; planStart: string | null; planEnd: string | null; open: number; late: number; blocked: number; waiting: number; lateDays: number;
  /** Who its open tickets belong to (Jira assignee), one entry per ticket; "" is unassigned. */
  owners: string[];
  /** How its tickets' order was found: Jira Blocks links, or planned dates (no links yet). */
  orderBy?: "links" | "dates";
  /** Tickets whose links go round in a circle: a mistake in Jira to fix. */
  loops?: string[];
  /** Which ticket is working right now, and what's next (gh#451, now-line.ts): the floor's, not Jira's. */
  now?: NowLine };

/** What the project level reads off each board ticket. */
export type ProjTicket = { key: string; title: string; url: string; dept: string; epic: string; isEpic: boolean; rank: string; done: boolean; lateDays: number; planStart: string | null; planEnd: string | null; owner?: string };

// ── projects: the level between a director and its managers ─────────────────
type ProjectSeat = { id: string; dept: string; title: string; task: string; project: Project };

/** Every department's projects from its board: one per epic, in the Gantt's order (rank,
 *  unranked last), then its "No project". Counts are over the department's open tickets.
 *  A department with no epics gets just "No project", so its tree still draws. */
export function projectsOf(board: ProjTicket[], depts: string[]): ProjectSeat[] {
  const out: ProjectSeat[] = [];
  for (const dept of depts) {
    const mine = board.filter((t) => t.dept === dept);
    const epics = mine.filter((t) => t.isEpic).sort((a, c) => (!a.rank || !c.rank ? (a.rank ? -1 : c.rank ? 1 : 0) : a.rank < c.rank ? -1 : a.rank > c.rank ? 1 : 0));
    const known = new Set(epics.map((e) => e.key));
    const open = mine.filter((t) => !t.isEpic && !t.done);
    const group = (epic: string | null) => open.filter((t) => (epic ? t.epic === epic : !known.has(t.epic)));
    const stats = (ts: typeof open) => ({ open: ts.length, late: ts.filter((t) => t.lateDays > 0).length, blocked: 0, waiting: 0, lateDays: Math.max(0, ...ts.map((t) => t.lateDays)), owners: ts.map((t) => t.owner ?? "") });
    for (const e of epics) {
      if (e.done && !group(e.key).length) continue; // a finished project with nothing open left
      out.push({ id: projId(dept, e.key), dept, title: e.title, task: e.key, project: { epic: e.key, url: e.url, planStart: e.planStart, planEnd: e.planEnd, ...stats(group(e.key)) } });
    }
    out.push({ id: projId(dept, null), dept, title: "No project", task: epics.length ? "Tickets with no epic in Jira" : "This department has no projects in Jira yet", project: { epic: null, url: null, planStart: null, planEnd: null, ...stats(group(null)) } });
  }
  return out;
}

/** A seat's ticket and report, as far as a project's blocked count reads them. */
export type CountSeat = { kind: string; parent: string | null; ticket?: { done: boolean }; report: { health: string; blocked?: unknown[] } | null };

/** A project's open tickets by what their reports say: blocked (health is blocked) or
 *  waiting (on track or at risk, but something in its blocked list). A done ticket never
 *  counts, even when its manager is still on the map (it spoke in the window). */
export function blockedIn(projectId: string, seats: Iterable<CountSeat>): { blocked: number; waiting: number } {
  const n = { blocked: 0, waiting: 0 };
  for (const s of seats) {
    if (s.kind !== "manager" || s.parent !== projectId || !s.ticket || s.ticket.done || !s.report) continue;
    if (s.report.health === "blocked") n.blocked++;
    else if ((s.report.blocked?.length ?? 0) > 0) n.waiting++;
  }
  return n;
}

/** Who a manager reports to: its project's manager when that PM has a live session, else its
 *  director, so a ticket with no project, or whose PM slot is empty, is never orphaned (the
 *  chain's rule, chain.ts). The drawn tree (treeParent) goes through the project either way. */
export function reportsTo(dept: string, epic: string, pmLive: (epic: string) => boolean): string {
  return epic && pmLive(epic) ? projId(dept, epic) : `dir:${dept}`;
}

/** Where a manager hangs on the tree: under its ticket's project, else its department's
 *  "No project". For layout only; the reporting chain is director ↔ manager, or through the
 *  project's manager when one is live (reportsTo). */
export function treeParent(dept: string, epic: string, projects: { id: string; dept: string }[]): string {
  const id = projId(dept, epic || null);
  // The epic's seat id is department-free, so check it's this department's project.
  return projects.some((p) => p.id === id && p.dept === dept) ? id : projId(dept, null);
}


// ── the floor on the map (gh#451): the Now ticket, parked tickets, the roadmap's steps ─────
/** A task lead's place in an approved roadmap: one ticket at a time, each after the one before. */
export type LineStep = { step: number; by: "roadmap"; waitsOn: string[]; unblocks: string[]; ready: boolean };

/** The approved roadmap's order over a project's open tickets: step 1 first; a ticket it hasn't placed has no step. */
export function roadmapSteps(placed: string[], open: Set<string>): Map<string, LineStep> {
  const line = placed.filter((k, i) => open.has(k) && placed.indexOf(k) === i);
  return new Map(line.map((k, i) => [k, { step: i + 1, by: "roadmap" as const, waitsOn: i ? [line[i - 1]] : [], unblocks: line[i + 1] ? [line[i + 1]] : [], ready: i === 0 }]));
}

/** The task lead a project's Now lights: the Now ticket's own, else the board key it works under. */
export const nowLeadKey = (now: NowLine["now"], has: (key: string) => boolean): string | null =>
  !now ? null : has(now.key) ? now.key : now.under && has(now.under) ? now.under : null;

/** A seat's parked words: its own, else its task lead's (a Builder, Reviewer or Planner under a parked ticket). */
export function parkedOf<S extends { kind: string; parent: string | null; parked?: string }>(s: S, byId: (id: string) => S | undefined): string | undefined {
  if (s.parked) return s.parked;
  const up = s.parent ? byId(s.parent) : undefined;
  return up && up.kind !== "project" && up.kind !== "director" ? parkedOf(up, byId) : undefined;
}
