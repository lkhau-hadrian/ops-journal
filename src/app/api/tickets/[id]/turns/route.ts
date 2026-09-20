import { NextResponse } from "next/server";
import fs from "node:fs";
import { getTicket } from "@/lib/store";
import { transcriptTurns } from "@/lib/harvest";
export const dynamic = "force-dynamic";
// GET /api/tickets/:id/turns[?segment=s_x]  → turns per segment (all segments by default)
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id);
  if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const segId = new URL(req.url).searchParams.get("segment");
  const segments = t.segments.filter((s) => !segId || s.id === segId).map((s) => ({
    id: s.id, started_at: s.started_at, ended_at: s.ended_at, git_branch: s.git_branch,
    turns: s.session_ref && fs.existsSync(s.session_ref) ? transcriptTurns(s.session_ref, s.started_at, s.ended_at) : [],
  }));
  return NextResponse.json({ segments });
}
