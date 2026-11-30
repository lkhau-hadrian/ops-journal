import path from "node:path";
import { NextResponse } from "next/server";
import { liveAgents } from "@/lib/agents-live";
import { autoAllowed } from "@/lib/auto";
import { readCrew } from "@/lib/crew";
import { checkPlan, isIssueKey, northHeld, planKeyOf, stepState } from "@/lib/plan";
import { agentGraph, agentsOf, agentStates } from "@/lib/plan-agents";
import { issueBoxes, issueRun, prsByBranch } from "@/lib/plan-issue";
import { STARTS_ON, startedSteps } from "@/lib/plan-run";
import { MC_REPO } from "@/lib/gh-issues";
import { readHistory, readPrs } from "@/lib/prs";
import { planHistory, readPlanFile } from "@/lib/plan-store";
import { actualOf, forecast, type Actual } from "@/lib/plan-time";
import { readPool, repoName } from "@/lib/pool-read";
import { firstDone } from "@/lib/scoreboard";
import { OPS_HOME, listTickets } from "@/lib/store";
import { findWriteup } from "@/lib/docs";
import { readDeck } from "@/lib/plan-deck-read";
import { epicOfPlan, readNorthStar } from "@/lib/northstar-store";
import type { NorthHold } from "@/lib/plan";
import { planBoxes } from "@/lib/plan-live";
import { planScore } from "@/lib/plan-score";
import { isPaneSurface, openSurfaces } from "@/lib/surface";
import { jsonOr304 } from "@v2/lib/etag";
import { byMtime } from "@v2/lib/file-memo";
import { kept } from "@v2/lib/shared";
import { clockAt, seatsOf, type StepFacts, type WorkshopData } from "@v2/lib/workshop";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ key: string }> };
const JIRA = /^[A-Z][A-Z0-9]+-\d+$/; // a Jira ticket; a Mission Control issue's plan is gh#<n> (plan.ts isIssueKey)
const TICKETS = path.join(OPS_HOME, "tickets");

/** Every ticket, read again only once one is written (file-memo.ts: the folder's mtime). */
const tickets = () => byMtime("workshop:tickets", [TICKETS], listTickets);
type Live = { open: Set<string>; agents: Map<string, ReturnType<typeof liveAgents>[number]> };
/** The open windows and every agent's state, at most 3 s old: the last read at once, the next one after the answer
 *  goes (shared.ts kept). Reading them starts tmux and WezTerm and reads every ticket again, so no ask waits on it. */
const live = () => kept<Live>("workshop:live", 3000, () => new Promise((done, fail) => setImmediate(() => {
  try { const open = openSurfaces(); done({ open, agents: new Map(liveAgents(Date.now(), open).map((a) => [a.id, a])) }); } catch (e) { fail(e); }
})));

// GET → one planned ticket's Workshop (gh#193 §6, F6b): the reads /api/plan/<KEY> makes (the plan,
// each step's box, the check now, the revisions, the Planner's question) and each started step's
// loop in brief, in one answer. An issue's plan (gh#<n>) reads its steps as plan-issue.ts runs
// them, one at a time. And its agents (193-2): the graph drawn from the plan, each node's state from
// the step boxes and the desk, and the session each opens in place, as agents-live reads it. And
// a Jira ticket's lower deck (gh#328): its sub-tasks, the PM's row for it, each change set's days.
// Read only; Approve and Change stay /api/plan's. gh#395: answered under its ETag, a 304 with no body while
// nothing changed (etag.ts); read on a five-minute clock, so time passing alone doesn't change it.
export async function GET(req: Request, ctx: Ctx) {
  const key = planKeyOf(decodeURIComponent((await ctx.params).key));
  if (!JIRA.test(key) && !isIssueKey(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const plan = readPlanFile(key);
  const c = readCrew(key);
  if (!plan) return NextResponse.json({ error: `${key} has no plan`, auto: { allowed: autoAllowed(key), mode: c.auto ?? null } }, { status: 404 });
  const issue = isIssueKey(key), prOf = issue ? prsByBranch(readPrs(MC_REPO).prs) : undefined;
  const loops = issue ? issueRun(plan, c.plan, prOf).steps : c.plan?.steps ?? {}, desk = c.plan?.desk;
  const run = { steps: loops, stuck: c.plan?.stuck, checks: c.plan?.checks, north: northHeld(c.plan), ...(desk ? { desk: { on: desk.on, line: desk.line } } : {}) };
  const started = c.plan && !c.plan.skipped ? startedSteps(c as Parameters<typeof startedSteps>[0]) : [];
  const steps: Record<string, StepFacts> = {}, actual: Record<string, Actual> = {};
  for (const [id, l] of Object.entries(loops)) {
    const i = l.items[0];
    if (i) actual[id] = actualOf(i, firstDone(c.log, i.key));
    if (i) steps[id] = { branch: l.branch, worktree: l.worktree, state: i.state, started: i.started ?? null, pr: i.pr ? { number: i.pr.number, url: i.pr.url } : null, rounds: i.rounds.map((r) => ({ verdict: r.verdict, at: r.at, notes: (r.notes ?? "").slice(0, 600) })) };
  }
  const at = clockAt(Date.now()), states = issue ? issueBoxes(plan, c.plan, prOf) : stepState(plan, run, agentsOf(plan).cap, STARTS_ON);
  // The Builder lanes: the forecast's (plan-time.ts), from the pool of past steps (pool-read.ts, a minute old at most).
  const f = forecast(plan, { now: at, pool: readPool(), repo: repoName(Object.values(loops)[0]?.repo), actual });
  const graph = agentGraph(plan, f.lanes), { open, agents } = await live();
  const seats = seatsOf(key, graph, states, loops, desk, tickets(), (g) => g.ended_at === null && isPaneSurface(g.surface_id) && open.has(g.surface_id));
  for (const s of Object.values(seats)) { const a = agents.get(s.segmentId); if (a) { s.state = a.state; s.stuck = a.stuck; } }
  const body: WorkshopData = {
    at, key, plan, steps, states, graph, seats, forecast: f,
    agents: agentStates(plan, states, graph, desk ? { on: desk.on, line: desk.line } : undefined, c.plan?.checks ?? {}),
    findings: plan.revision ? checkPlan(plan, { ...(started.length ? { started } : {}), ...(issue ? { issue: true } : {}) }) : [],
    revisions: planHistory(key).map((p) => ({ revision: p.revision, status: p.status, written: p.written })),
    ask: c.plan?.ask ?? null,
    auto: { allowed: autoAllowed(key), mode: c.auto ?? null, held: (c.held ?? []).slice(-20).reverse() },
    writeup: (() => { try { return findWriteup(`ticket:${key}`); } catch { return null; } })(),
    ...(issue ? {} : { deck: await readDeck(key, plan, states, f, at) }),
    ...northOf(key, c.plan?.north),
    // The page's scoreboard (plan-score.ts), from the PR histories /prs keeps: in this answer, so it needs no poll of its own.
    score: plan.status === "approved" && c.plan ? { of: planScore(plan, c.plan, c.log, (url) => readHistory(url)), boxes: planBoxes(key, plan) } : null,
  };
  return jsonOr304(req, body);
}

/** The north star the plan's parts build on (gh#327): its labels for the inspector's words, and the asks holding steps. */
function northOf(key: string, hold: NorthHold | undefined): Pick<WorkshopData, "north"> {
  const epic = hold?.epic ?? epicOfPlan(key);
  if (!epic) return {};
  const star = readNorthStar(epic, MC_REPO);
  return { north: { epic, version: star?.version ?? null, labels: Object.fromEntries([...(star?.design.parts ?? []).map((p) => [p.id, p.label]), ...(star?.outside ?? []).map((o) => [o.id, o.label])]), waits: hold?.waits ?? [] } };
}
