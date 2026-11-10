import { NextResponse } from "next/server";
import { deptById } from "@v2/lib/depts";
import { lifecycle } from "@v2/lib/lifecycle";
import { readManager, runManager, saveManager } from "@/lib/manager";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ dept: string; key: string }> };

// POST /api/manager/<dept>/<KEY> { action: "run" | "accept" | "dismiss", proposal?: id }
// run: one manager pass (row for every sub-task, place unplaced sessions via claude -p).
// accept / dismiss: your decision on a proposal. Nothing here writes to Jira.
export async function POST(req: Request, ctx: Ctx) {
  const { dept, key: raw } = await ctx.params;
  const d = deptById(dept), key = raw.toUpperCase();
  if (!d?.source) return NextResponse.json({ error: "unknown department" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { action?: string; proposal?: string };
  if (b.action === "run") {
    const lc = await lifecycle(d.source, key).catch(() => null);
    if (!lc) return NextResponse.json({ error: "not a ticket on this board" }, { status: 404 });
    const steps = lc.steps.filter((s) => s.key).map((s) => ({ key: s.key, title: s.title, requirement: s.requirement }));
    const r = runManager(key, steps);
    return NextResponse.json({ placed: r.placed.length, proposed: r.proposed.length });
  }
  if (b.action === "accept" || b.action === "dismiss") {
    const m = readManager(key);
    const p = m.proposals.find((x) => x.id === b.proposal);
    if (!p) return NextResponse.json({ error: "no such proposal" }, { status: 404 });
    if (b.action === "dismiss") {
      m.dismissed.push(p.id);
      m.placements = m.placements.filter((x) => x.home !== `proposal:${p.id}`); // the session goes back to "placing…"
    } else (p as typeof p & { accepted?: boolean }).accepted = true;
    saveManager(m);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "action must be run, accept or dismiss" }, { status: 400 });
}
