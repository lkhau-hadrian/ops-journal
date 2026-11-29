import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { readCrew } from "@/lib/crew";
import { checkPlan, isIssueKey, planKeyOf } from "@/lib/plan";
import { planBoxes } from "@/lib/plan-live";
import { startedSteps } from "@/lib/plan-run";
import { planScore } from "@/lib/plan-score";
import { readHistory } from "@/lib/prs";
import { planHistory, readPlanFile } from "@/lib/plan-store";
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's
type Ctx = { params: Promise<{ key: string }> };
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
/** The key from the path: a Jira key, or an issue's gh#191 (sent as gh%23191, gh#220). */
const keyOf = async (ctx: Ctx) => { const raw = (await ctx.params).key; let k = raw; try { k = decodeURIComponent(raw); } catch { /* as sent */ } return planKeyOf(k); };
const okKey = (k: string) => KEY.test(k) || isIssueKey(k);

// GET → a big ticket's plan (gh#174): the plan, each step's box, what the check says of it now,
// the revisions it replaced, the Planner's seat and open question, and once it runs, its scoreboard.
export async function GET(_req: Request, ctx: Ctx) {
  const key = await keyOf(ctx);
  if (!okKey(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const plan = readPlanFile(key);
  if (!plan) return NextResponse.json({ error: `${key} has no plan` }, { status: 404 });
  const c = readCrew(key);
  const started = c.plan && !c.plan.skipped ? startedSteps(c as Parameters<typeof startedSteps>[0]) : [];
  return NextResponse.json({ at: new Date().toISOString(), key, plan, states: planBoxes(key, plan), findings: plan.revision ? checkPlan(plan, { ...(started.length ? { started } : {}), ...(isIssueKey(key) ? { issue: true } : {}) }) : [], revisions: planHistory(key).map((p) => ({ revision: p.revision, status: p.status, written: p.written })),
    planner: c.plan ? { ask: c.plan.ask ?? null, skipped: !!c.plan.skipped, surface: c.plan.planner?.surface ?? null, session: c.plan.planner?.session ?? null } : null,
    // The per-step scoreboard (plan-score.ts): PR histories from the cache /prs keeps (one gh read per open PR every two minutes, in the background).
    score: plan.status === "approved" && c.plan ? planScore(plan, c.plan, c.log, (url) => readHistory(url)) : null }, { headers: { "Cache-Control": "no-store" } });
}

// POST { action: "approve", revision } | { action: "change", note } | { action: "edit", revision, edits, note } → Lannon's buttons on the plan.
// They run `ops plan …` from this checkout, the same command the task lead would type; the words
// on approve say he pressed it. A preview (OPS_PREVIEW) never acts.
export async function POST(req: Request, ctx: Ctx) {
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const key = await keyOf(ctx);
  if (!okKey(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const b = (await req.json().catch(() => null)) as { action?: string; revision?: number; note?: string; edits?: unknown[] } | null;
  let args: string[];
  if (b?.action === "approve" && Number.isInteger(b.revision) && b.revision! > 0) args = ["approve", key, "--revision", String(b.revision), "--because", `Lannon pressed Approve on plan r${b.revision} in Mission Control`];
  else if (b?.action === "change" && b.note?.trim()) args = ["change", key, b.note.trim().slice(0, 1200), "--because", "Lannon sent a change from Mission Control"];
  // His own edits in the Workshop (gh#193 193-5): ops plan edit checks them; a refusal comes back with every reason.
  else if (b?.action === "edit" && Number.isInteger(b.revision) && b.revision! > 0 && Array.isArray(b.edits) && b.edits.length) args = ["edit", key, "--revision", String(b.revision), "--edits", JSON.stringify(b.edits).slice(0, 20_000), "--note", (b.note ?? "").trim().slice(0, 600), "--because", `Lannon edited plan r${b.revision} in the Workshop`];
  else return NextResponse.json({ error: "bad request" }, { status: 400 });
  // The app's own process isn't a seat: these run as Lannon.
  const env = { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin`, OPS_SEAT: "", OPS_WORKER: "", OPS_ROLE: "" };
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, "plan", ...args], { timeout: 120_000, env });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: ((e as { stderr?: string }).stderr ?? String(e)).replace(/^ops: /, "").trim().slice(-400) }, { status: 502 });
  }
}
