import { NextResponse } from "next/server";
import { readCrew } from "@/lib/crew";
import { checkPlan, DEFAULT_CAP, isIssueKey, planKeyOf, stepState } from "@/lib/plan";
import { issueBoxes, issueRun, prsByBranch } from "@/lib/plan-issue";
import { STARTS_ON, startedSteps } from "@/lib/plan-run";
import { MC_REPO } from "@/lib/gh-issues";
import { readPrs } from "@/lib/prs";
import { planHistory, readPlanFile } from "@/lib/plan-store";
import type { StepFacts, WorkshopData } from "@v2/lib/workshop";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ key: string }> };
const JIRA = /^[A-Z][A-Z0-9]+-\d+$/; // a Jira ticket; a Mission Control issue's plan is gh#<n> (plan.ts isIssueKey)

// GET → one planned ticket's Workshop (gh#193 §6, F6b): the reads /api/plan/<KEY> makes (the plan,
// each step's box, the check now, the revisions, the Planner's question) and each started step's
// loop in brief, in one answer. An issue's plan (gh#<n>) reads its steps as plan-issue.ts runs
// them, one at a time. Read only; Approve and Change stay /api/plan's.
export async function GET(_req: Request, ctx: Ctx) {
  const key = planKeyOf(decodeURIComponent((await ctx.params).key));
  if (!JIRA.test(key) && !isIssueKey(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const plan = readPlanFile(key);
  if (!plan) return NextResponse.json({ error: `${key} has no plan` }, { status: 404 });
  const c = readCrew(key);
  const issue = isIssueKey(key), prOf = issue ? prsByBranch(readPrs(MC_REPO).prs) : undefined;
  const loops = issue ? issueRun(plan, c.plan, prOf).steps : c.plan?.steps ?? {}, desk = c.plan?.desk;
  const run = { steps: loops, stuck: c.plan?.stuck, ...(desk ? { desk: { on: desk.on, line: desk.line } } : {}) };
  const started = c.plan && !c.plan.skipped ? startedSteps(c as Parameters<typeof startedSteps>[0]) : [];
  const steps: Record<string, StepFacts> = {};
  for (const [id, l] of Object.entries(loops)) {
    const i = l.items[0];
    if (i) steps[id] = { branch: l.branch, worktree: l.worktree, state: i.state, started: i.started ?? null, pr: i.pr ? { number: i.pr.number, url: i.pr.url } : null, rounds: i.rounds.map((r) => ({ verdict: r.verdict, at: r.at, notes: (r.notes ?? "").slice(0, 600) })) };
  }
  const body: WorkshopData = {
    at: new Date().toISOString(), key, plan, steps,
    states: issue ? issueBoxes(plan, c.plan, prOf) : stepState(plan, run, DEFAULT_CAP, STARTS_ON),
    findings: plan.revision ? checkPlan(plan, { ...(started.length ? { started } : {}), ...(issue ? { issue: true } : {}) }) : [],
    revisions: planHistory(key).map((p) => ({ revision: p.revision, status: p.status, written: p.written })),
    ask: c.plan?.ask ?? null,
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
