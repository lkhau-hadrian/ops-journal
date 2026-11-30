import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { notLocal } from "@v2/lib/local-only";
import { isIssueKey, planKeyOf, toVerify } from "@/lib/plan";
import { readPlanFile } from "@/lib/plan-store";
import { checkRoadmap, roadmapToVerify } from "@/lib/roadmap";
import { planParts } from "@/lib/floor";
import { MC_REPO } from "@/lib/gh-issues";
import { liveRoadmapIo, Refused } from "@/lib/roadmap-cli";
import { readKept, readRoadmapFile, readRoadmapRevision } from "@/lib/roadmap-store";
import { approvedOf, northStarToVerify } from "@/lib/northstar";
import { readNorthStar, readNorthStarFile, readNorthStarVersion } from "@/lib/northstar-store";
import type { RoadmapData } from "@v2/lib/roadmap-gantt";
import { held, readClaims } from "@/lib/claims";
import { leadsOn } from "@/lib/lead-start";
import { openSurfaces } from "@/lib/surface";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ epic: string }> };
const JIRA = /^[A-Z][A-Z0-9]+-\d+$/;
/** A Jira epic, or a Mission Control one (gh#N, gh#317): its key as the store files it. */
const epicOf = async (ctx: Ctx) => { const k = planKeyOf(decodeURIComponent((await ctx.params).epic)); return JIRA.test(k) || isIssueKey(k) ? k : null; };
const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's

// GET → one epic's PM's Workshop (gh#195 195-3, docs/pm-workshop.md §7): its tickets on the board,
// done ones included, the roadmap and its last approved revision, the done tickets kept past the
// board's 90 days, each ticket's plan dot, the roadmap's own, and today's check. Read only: the kept
// record is written by `ops roadmap` and the heartbeat, never here. A gh#N epic's board is GitHub's (gh#317).
// gh#400: its task leads (each ticket's newest lead window, live or not, and who started it) and the claims they hold.
export async function GET(_req: Request, ctx: Ctx) {
  const epic = await epicOf(ctx);
  if (!epic) return NextResponse.json({ error: "bad epic" }, { status: 400 });
  const roadmap = readRoadmapFile(epic);
  let b;
  try { b = await (await liveRoadmapIo(epic, { repo: MC_REPO })).board(roadmap?.dept); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: e instanceof Refused ? 404 : 502 }); }
  const plans: RoadmapData["plans"] = {};
  for (const t of b.tickets) { const p = readPlanFile(t.key); if (p && p.revision > 0) plans[t.key] = toVerify(p); }
  // The north star (gh#326): the current version and, under a proposal, the approved one it changes; a gh#N epic's is the blueprint.
  const star = isIssueKey(epic) ? readNorthStar(epic, MC_REPO) : readNorthStarFile(epic);
  const starBase = star?.status === "proposed" ? approvedOf(star, (n) => readNorthStarVersion(epic, n)) : null;
  const at = new Date().toISOString();
  const body: RoadmapData = {
    at, today: new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }),
    epic: { key: epic, title: b.epic.title, dept: b.dept, url: b.epic.url ?? "", planStart: b.epic.planStart, planEnd: b.epic.planEnd },
    roadmap, base: roadmap?.approved ? readRoadmapRevision(epic, roadmap.approved.revision) : null,
    tickets: b.tickets.map((t) => ({ key: t.key, title: t.title, url: t.url ?? "", statusCategory: t.statusCategory, actualStart: t.actualStart, actualEnd: t.actualEnd, planStart: t.planStart, planEnd: t.planEnd, blockedBy: t.blockedBy ?? [] })),
    kept: readKept(epic), plans, verify: roadmapToVerify(roadmap),
    findings: roadmap ? checkRoadmap(roadmap, { tickets: b.tickets, parts: (k) => planParts(readPlanFile(k)) }) : [],
    northstar: star, northstarBase: starBase, northstarVerify: northStarToVerify(star),
    // Every task lead on the epic's tickets however it was started, and what each holds (gh#400).
    ...((c) => ({ leads: leadsOn(b.tickets.map((t) => t.key), openSurfaces(), c), claims: held(c) }))(readClaims(epic)),
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}

// POST { action: "approve", revision } | { action: "change", note } → Lannon's buttons on the roadmap (195-4);
// { action: "northstar-approve", version } | { action: "northstar-refuse", version, note } → his on the north star (gh#326).
// They run `ops roadmap …` from this checkout as Lannon: approve is pinned to the revision he saw and
// writes each changed open ticket's target dates once, never Due date; change writes his words to the
// decision log and tells the PM to redraw. A preview (OPS_PREVIEW) never acts.
export async function POST(req: Request, ctx: Ctx) {
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const no = notLocal(req); // it writes Jira (never GitHub): a Mission Control page on this machine only
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const epic = await epicOf(ctx);
  if (!epic) return NextResponse.json({ error: "bad epic" }, { status: 400 });
  const b = (await req.json().catch(() => null)) as { action?: string; revision?: number; version?: number; note?: string } | null;
  let args: string[], cmd = "roadmap";
  if (b?.action === "northstar-approve" && Number.isInteger(b.version) && b.version! > 0) { cmd = "northstar"; args = ["approve", epic, "--version", String(b.version), "--because", `Lannon pressed Approve on north star v${b.version} in the PM's Workshop`]; }
  else if (b?.action === "northstar-refuse" && Number.isInteger(b.version) && b.version! > 0 && b.note?.trim()) { cmd = "northstar"; args = ["refuse", epic, "--version", String(b.version), "--because", b.note.trim().slice(0, 1200), "--by", "lannon"]; }
  else if (b?.action === "approve" && Number.isInteger(b.revision) && b.revision! > 0) args = ["approve", epic, "--revision", String(b.revision), "--because", `Lannon pressed Approve on roadmap r${b.revision} in the PM's Workshop`];
  else if (b?.action === "change" && b.note?.trim()) args = ["change", epic, "--because", b.note.trim().slice(0, 1200), "--by", "lannon"];
  else return NextResponse.json({ error: "bad request" }, { status: 400 });
  // The app's own process isn't a seat: these run as Lannon.
  const env = { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin`, OPS_SEAT: "", OPS_WORKER: "", OPS_ROLE: "" };
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, cmd, ...args], { timeout: 180_000, env });
    return NextResponse.json(JSON.parse(stdout));
  } catch (e) {
    return NextResponse.json({ error: ((e as { stderr?: string }).stderr ?? String(e)).replace(/^ops: /, "").trim().slice(-400) }, { status: 502 });
  }
}
