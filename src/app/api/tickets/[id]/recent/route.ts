import { NextResponse } from "next/server";
import fs from "node:fs";
import { getTicket, readSummaries } from "@/lib/store";
import { transcriptTurns } from "@/lib/harvest";
export const dynamic = "force-dynamic";

// GET /api/tickets/:id/recent[?n=10] → the last n spoken lines across all
// segments, newest last, as the summarizer's one-liner where it exists. Cheap
// on purpose: no images, no files, no tool inputs. Feeds the desk's "last said".
// Each line carries its turn id so a tap on a bubble can open that one turn in
// full in the desk panel.
const plain = (s: string) => s.replace(/```[\s\S]*?```/g, " [code] ").replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1").replace(/^\s*[-*•]\s+/gm, "").replace(/^\s*\d+[.)]\s+/gm, "").replace(/^\s*\|.*\|\s*$/gm, "").replace(/\[Image #\d+\]\s*-?\s*/g, "").replace(/\s+/g, " ").trim();
const oneLine = (s: string, n = 200) => { const t = plain(s); const m = t.match(/^[^.!?]*[.!?]/); const x = m ? m[0] : t; return x.length > n ? x.slice(0, n - 1) + "…" : x; };

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id);
  if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const n = Math.min(50, Math.max(1, Number(new URL(req.url).searchParams.get("n") ?? 10)));
  const prevEnd = (s: { started_at: string }) => t.segments.filter((x) => x.ended_at && x.ended_at <= s.started_at).map((x) => x.ended_at!).sort().at(-1) ?? null;
  const lines: { id: string; ts: string; role: "you" | "claude"; text: string }[] = [];
  for (const s of t.segments) {
    if (!s.session_ref || !fs.existsSync(s.session_ref)) continue;
    const m = s.session_id ? readSummaries(s.session_id) : {};
    for (const u of transcriptTurns(s.session_ref, s.started_at, s.ended_at, prevEnd(s))) {
      if (!u.text.trim()) continue;
      const text = m[u.id]?.text ?? (u.role === "user" ? plain(u.text).slice(0, 200) : oneLine(u.text));
      if (text) lines.push({ id: u.id, ts: u.ts, role: u.role === "user" ? "you" : "claude", text });
    }
  }
  // When the current terminal saves no transcript (Claude child session), say so rather
  // than "nothing said yet" — the panel is empty for a reason the user can act on.
  const active = t.segments.find((x) => x.ended_at === null) ?? [...t.segments].reverse()[0];
  const noTranscript = lines.length === 0 && !!active?.no_transcript;
  return NextResponse.json({ lines: lines.slice(-n), noTranscript });
}
