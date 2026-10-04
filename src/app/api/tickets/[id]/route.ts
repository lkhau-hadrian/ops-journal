import { NextResponse } from "next/server";
import { createProject, findProject, getTicket, logEvent, now, runningSegment, saveTicket } from "@/lib/store";
import { commitsSince, gitInfo, transcriptTurns, usageBetween } from "@/lib/harvest";
import { attachImages } from "@/lib/attachments";
import type { Ticket } from "@/lib/types";
import fs from "node:fs";
import { addChange, harvestRepo, resolveFlags } from "@/lib/repo";
export const dynamic = "force-dynamic";

// The full turn behind a starred line, read from the ticket's transcripts. The
// desk only holds one-line previews, so the copy kept on star comes from here.
function findTurn(t: Ticket, turnId: string) {
  const prevEnd = (s: { started_at: string }) => t.segments.filter((x) => x.ended_at && x.ended_at <= s.started_at).map((x) => x.ended_at!).sort().at(-1) ?? null;
  for (const s of t.segments) {
    if (!s.session_ref || !fs.existsSync(s.session_ref)) continue;
    const u = transcriptTurns(s.session_ref, s.started_at, s.ended_at, prevEnd(s)).find((x) => x.id === turnId);
    if (u) return attachImages(t, [u])[0];
  }
  return null;
}

// POST { action: "stop" | "close" | "reopen" | "move" | "save", project?: string, turn_id?: string }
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
    // Star or unstar one line. The body carries the copy to keep; unstarring needs only the id.
    case "save": {
      const list = t.saved ?? [];
      const i = list.findIndex((x) => x.turn_id === body.turn_id);
      if (i >= 0) list.splice(i, 1);
      else {
        const u = body.turn_id ? findTurn(t, String(body.turn_id)) : null;
        if (!u) return NextResponse.json({ error: "turn not found in this ticket's transcripts" }, { status: 404 });
        list.push({ turn_id: u.id, role: u.role === "user" ? "you" : "claude", ts: u.ts, text: u.text, ...(u.images?.length ? { images: u.images } : {}), saved_at: now() });
      }
      t.saved = list; break;
    }
    // Reorder saved lines: the body lists turn ids in the new order. Ids not named keep their place at the end.
    case "save_order": {
      const ids: string[] = Array.isArray(body.order) ? body.order.map(String) : [];
      const list = t.saved ?? []; const by = new Map(list.map((x) => [x.turn_id, x]));
      t.saved = [...ids.flatMap((id) => by.get(id) ?? []), ...list.filter((x) => !ids.includes(x.turn_id))]; break;
    }
    default: return NextResponse.json({ error: "unknown action" }, { status: 400 });
  }
  saveTicket(t);
  return NextResponse.json({ ok: true, ticket: t });
}
