import { NextResponse } from "next/server";
import { toVerify } from "@/lib/plan";
import { readPlanFile } from "@/lib/plan-store";
import { checkRoadmap, roadmapToVerify } from "@/lib/roadmap";
import { liveRoadmapIo, Refused } from "@/lib/roadmap-cli";
import { readKept, readRoadmapFile, readRoadmapRevision } from "@/lib/roadmap-store";
import type { RoadmapData } from "@v2/lib/roadmap-gantt";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ epic: string }> };
const JIRA = /^[A-Z][A-Z0-9]+-\d+$/;

// GET → one epic's PM's Workshop (gh#195 195-3, docs/pm-workshop.md §7): its tickets on the board,
// done ones included, the roadmap and its last approved revision, the done tickets kept past the
// board's 90 days, each ticket's plan dot, the roadmap's own, and today's check. Read only: the kept
// record is written by `ops roadmap` and the heartbeat, never here.
export async function GET(_req: Request, ctx: Ctx) {
  const epic = decodeURIComponent((await ctx.params).epic).toUpperCase();
  if (!JIRA.test(epic)) return NextResponse.json({ error: "bad epic" }, { status: 400 });
  const roadmap = readRoadmapFile(epic);
  let b;
  try { b = await (await liveRoadmapIo(epic)).board(roadmap?.dept); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: e instanceof Refused ? 404 : 502 }); }
  const plans: RoadmapData["plans"] = {};
  for (const t of b.tickets) { const p = readPlanFile(t.key); if (p && p.revision > 0) plans[t.key] = toVerify(p); }
  const at = new Date().toISOString();
  const body: RoadmapData = {
    at, today: new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }),
    epic: { key: epic, title: b.epic.title, dept: b.dept, url: b.epic.url ?? "", planStart: b.epic.planStart, planEnd: b.epic.planEnd },
    roadmap, base: roadmap?.approved ? readRoadmapRevision(epic, roadmap.approved.revision) : null,
    tickets: b.tickets.map((t) => ({ key: t.key, title: t.title, url: t.url ?? "", statusCategory: t.statusCategory, actualStart: t.actualStart, actualEnd: t.actualEnd, planStart: t.planStart, planEnd: t.planEnd, blockedBy: t.blockedBy ?? [] })),
    kept: readKept(epic), plans, verify: roadmapToVerify(roadmap),
    findings: roadmap ? checkRoadmap(roadmap, { tickets: b.tickets }) : [],
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
