// The lower deck's reads (gh#328, docs/task-lead-workshop.md §3): the ticket's sub-tasks (Jira, else
// the kick-off's copy), the PM's row for the ticket (an approved roadmap that places it, else the
// board's Target dates), the plan's days from the forecast, and the one Jira write Approve makes.
// Server only: the Workshop's route and `ops plan approve|write` read through here.
import { readCrew, type Crew } from "./crew.ts";
import { northHeld, stepState, type Box, type Plan, type StepId } from "./plan.ts";
import { agentsOf } from "./plan-agents.ts";
import { deckDates, dayPT, type Deck, type DeckFrame, type DeckSub } from "./plan-deck.ts";
import { STARTS_ON } from "./plan-run.ts";
import { readKickoffFile } from "./plan-store.ts";
import { actualOf, forecast, type Actual, type Forecast } from "./plan-time.ts";
import { readPool, repoName } from "./pool-read.ts";
import { readRoadmapFile, readRoadmapRevision, roadmapKeys } from "./roadmap-store.ts";
import { firstDone } from "./scoreboard.ts";

/** `frame`: the key whose row frames the plan, when it isn't the ticket's own (a sub-task's parent). */
type JiraRead = { dept: string; epic: string; planStart: string; planEnd: string; subs: DeckSub[]; frame?: string };
/** Jira's answer per ticket, a minute old at most: the Workshop asks every 4 s, Jira is asked once a minute. */
const TTL = 60_000;
const g = globalThis as unknown as { __deckJira?: Map<string, { at: number; v: JiraRead | null }> };

/** What the deck needs of one department's tracker (service.ts). */
export type DeckSvc = {
  onBoard: (key: string) => Promise<boolean>;
  subtasks: (key: string) => Promise<{ task: { epic: string; planStart: string; planEnd: string }; subs: DeckSub[] }>;
  parentOf: (key: string) => Promise<string | null>;
};

/**
 * The ticket's sub-tasks and Target dates from whichever department's board has it. A ticket that is
 * itself a sub-task (ENTAPPS-831, gh#408) is on no board: its one sub is itself, and its frame is its
 * parent's row. Null when neither it nor its parent is on a board.
 */
export async function deckJiraOf(key: string, depts: string[], svcOf: (dept: string) => DeckSvc | null): Promise<JiraRead | null> {
  const k = key.toUpperCase();
  const holder = async (x: string) => { for (const d of depts) { const s = svcOf(d); if (s && (await s.onBoard(x))) return { d, s }; } return null; };
  const own = await holder(k);
  if (own) { const r = await own.s.subtasks(k); return { dept: own.d, epic: r.task.epic, planStart: r.task.planStart, planEnd: r.task.planEnd, subs: r.subs }; }
  const any = depts.map(svcOf).find((s): s is DeckSvc => !!s);
  const parent = any ? (await any.parentOf(k))?.toUpperCase() : null;
  const up = parent ? await holder(parent) : null;
  if (!up) return null;
  const r = await up.s.subtasks(parent!);
  const self = r.subs.filter((x) => x.key.toUpperCase() === k);
  return self.length ? { dept: up.d, epic: r.task.epic, planStart: r.task.planStart, planEnd: r.task.planEnd, subs: self, frame: parent! } : null;
}

/** deckJiraOf on the real boards, cached for a minute; the last answer when Jira fails. */
export async function readDeckJira(key: string, fresh = false): Promise<JiraRead | null> {
  const cache = (g.__deckJira ??= new Map()), hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.v;
  let v: JiraRead | null = null;
  try {
    const { service, departmentsOnBoard } = await import("./pm/service.ts");
    v = await deckJiraOf(key, (await departmentsOnBoard()).map((d) => d.id), (d) => service(d));
  } catch { v = hit?.v ?? null; }
  cache.set(key, { at: Date.now(), v });
  return v;
}

/** The kick-off's copy of the sub-tasks (its payload), for when Jira can't be read: titles and open, no dates. */
export function kickoffSubs(key: string): { subs: DeckSub[]; epic: string | null } | null {
  const k = readKickoffFile(key);
  return k ? { subs: k.subtasks.map((s) => ({ key: s.key, title: s.title, status: s.status, open: s.open })), epic: k.pm.epic } : null;
}

/** The PM's row for the ticket (§3.5): the approved revision of a roadmap that places it (its epic's first), else the board's Target start and end. */
export function frameOf(key: string, epic: string | null, board?: { planStart: string; planEnd: string } | null): DeckFrame | null {
  for (const e of [...(epic ? [epic] : []), ...roadmapKeys().filter((x) => x !== epic)]) {
    const r = readRoadmapFile(e), a = r?.status === "approved" ? r : r?.approved ? readRoadmapRevision(e, r.approved.revision) : null;
    const row = a?.rows.find((x) => x.key === key);
    if (row) return { start: row.start, end: row.end, from: "roadmap", epic: e, revision: a!.revision };
  }
  return board?.planStart && board.planEnd ? { start: board.planStart, end: board.planEnd, from: "jira", epic } : null;
}

/** Each started step's times from its loop, as the forecast takes them. */
export function actualsOf(c: Crew): Record<StepId, Actual> {
  const out: Record<StepId, Actual> = {};
  for (const [id, l] of Object.entries(c.plan?.steps ?? {})) { const i = l.items[0]; if (i) out[id] = actualOf(i, firstDone(c.log, i.key)); }
  return out;
}

/** A Jira ticket's plan as the scheduler sees it now: its boxes and its forecast. */
export function planTimes(plan: Plan, c: Crew, now: string): { states: Record<StepId, Box>; f: Forecast } {
  const loops = c.plan?.steps ?? {}, desk = c.plan?.desk;
  const run = { steps: loops, stuck: c.plan?.stuck, checks: c.plan?.checks, north: northHeld(c.plan), ...(desk ? { desk: { on: desk.on, line: desk.line } } : {}) };
  return { states: stepState(plan, run, agentsOf(plan).cap, STARTS_ON), f: forecast(plan, { now, pool: readPool(), repo: repoName(Object.values(loops)[0]?.repo), actual: actualsOf(c) }) };
}

/** The deck for /api/workshop/<KEY>: the sub-tasks, the frame, and each change set's days. */
export async function readDeck(key: string, plan: Plan, states: Record<StepId, Box>, f: Forecast, now: string): Promise<Deck> {
  const j = await readDeckJira(key), k = j ? null : kickoffSubs(key);
  return {
    today: dayPT(Date.parse(now)), subs: j?.subs ?? k?.subs ?? [], from: j ? "jira" : k ? "kickoff" : null,
    frame: frameOf(j?.frame ?? key, j?.epic || k?.epic || null, j), dates: deckDates(plan, f, states), ready: f.ready === null ? null : dayPT(f.ready),
  };
}

/** The deck as Approve sees it: Jira read fresh (it must say what it has before it's written), never the kick-off's copy. */
export async function deckForWrite(key: string, plan: Plan, now: string): Promise<{ deck: Deck; states: Record<StepId, Box>; dept: string } | null> {
  const c = readCrew(key), { states, f } = planTimes(plan, c, now), j = await readDeckJira(key, true);
  if (!j) return null;
  return { states, dept: j.dept, deck: { today: dayPT(Date.parse(now)), subs: j.subs, from: "jira", frame: frameOf(j.frame ?? key, j.epic || null, j), dates: deckDates(plan, f, states), ready: f.ready === null ? null : dayPT(f.ready) } };
}

/** The one write (§3.6): Target start and end on one sub-task, through the tracker's service; never Due date. */
export async function setSubtaskDates(dept: string, sub: string, p: { start: string; end: string }): Promise<{ line?: true }> {
  const { service } = await import("./pm/service.ts");
  const svc = service(dept);
  if (!svc) throw new Error("Jira isn't configured: write your PAT to ~/.ops/jira.token");
  const r = await svc.setSubtaskPlan(sub, p);
  return r.line ? { line: true } : {};
}
