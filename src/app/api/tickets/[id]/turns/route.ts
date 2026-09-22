import { NextResponse } from "next/server";
import fs from "node:fs";
import { getTicket, readSummaries } from "@/lib/store";
import { transcriptTurns } from "@/lib/harvest";
import { attachImages } from "@/lib/attachments";
import { collectTouched } from "@/lib/changes";
export const dynamic = "force-dynamic";
function withPreviews(sessionId: string | null, cwd: string | null, turns: ReturnType<typeof transcriptTurns>) {
  const m = sessionId ? readSummaries(sessionId) : {};
  return turns.map((t) => {
    const files = collectTouched(t.tools, cwd, { existing: true });
    return { ...t, summary: m[t.id]?.text ?? null, files: files.length ? files : undefined, tools: t.tools.map(({ name, hint }) => ({ name, hint })) };
  });
}
// GET /api/tickets/:id/turns[?segment=s_x]  → turns per segment (all segments by default)
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id);
  if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const segId = new URL(req.url).searchParams.get("segment");
  const prevEnd = (s: { started_at: string }) => t.segments.filter((x) => x.ended_at && x.ended_at <= s.started_at).map((x) => x.ended_at!).sort().at(-1) ?? null;
  const segments = t.segments.filter((s) => !segId || s.id === segId).map((s) => ({
    id: s.id, started_at: s.started_at, ended_at: s.ended_at, git_branch: s.git_branch,
    turns: s.session_ref && fs.existsSync(s.session_ref) ? withPreviews(s.session_id, s.cwd, attachImages(t, transcriptTurns(s.session_ref, s.started_at, s.ended_at, prevEnd(s)))) : [],
  }));
  return NextResponse.json({ segments });
}
