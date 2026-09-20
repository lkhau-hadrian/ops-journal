import { NextResponse } from "next/server";
import { createProject, findProject, getTicket, logEvent, now, runningSegment, saveTicket } from "@/lib/store";
import { commitsSince, gitInfo, usageBetween } from "@/lib/harvest";
import fs from "node:fs";
import { addChange, harvestRepo, resolveFlags } from "@/lib/repo";
export const dynamic = "force-dynamic";

// POST { action: "stop" | "close" | "reopen" | "move", project?: string }
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id);
  if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = await req.json();
  const seg = runningSegment(t);
  const finalize = (reason: "app" | "close") => {
    if (!seg) return;
    seg.ended_at = now(); seg.stop_reason = reason;
    if (seg.cwd) { seg.git_end_sha = gitInfo(seg.cwd).sha; seg.commits = commitsSince(seg.cwd, seg.started_at, seg.ended_at); }
    if (seg.session_ref && fs.existsSync(seg.session_ref)) seg.usage = usageBetween(seg.session_ref, seg.started_at, seg.ended_at);
    harvestRepo(t, seg);
    addChange(t, { ts: seg.ended_at, kind: reason === "close" ? "close" : "stop", text: `${reason === "close" ? "closed" : "stopped"} from app · ${seg.usage?.turns ?? 0} turns · ${seg.commits.length} commits`, ref: `${seg.id}:end`, segment_id: seg.id });
    logEvent({ ts: seg.ended_at, type: "ticket.stop", ticket_id: t.id, data: { segment_id: seg.id, via: "app" } });
  };
  switch (body.action) {
    case "stop": finalize("app"); break;
    case "close": finalize("close"); t.status = "closed"; t.closed_at = now(); logEvent({ ts: t.closed_at, type: "ticket.close", ticket_id: t.id }); break;
    case "reopen": t.status = "open"; t.closed_at = null; logEvent({ ts: now(), type: "ticket.reopen", ticket_id: t.id }); break;
    case "move": {
      const p = body.project ? (findProject(body.project) ?? createProject(body.project)) : null;
      t.project_id = p?.id ?? null; logEvent({ ts: now(), type: "ticket.move", ticket_id: t.id, project_id: p?.id }); break;
    }
    case "resolve": t.waiting_on = t.waiting_on.filter((w) => w !== body.item); break;
    case "resolve_flag": resolveFlags(t, [body.id], "manual"); break;
    case "sync": harvestRepo(t, seg); break;
    default: return NextResponse.json({ error: "unknown action" }, { status: 400 });
  }
  saveTicket(t);
  return NextResponse.json({ ok: true, ticket: t });
}
