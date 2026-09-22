import { NextResponse } from "next/server";
import { getTicket } from "@/lib/store";
import { fileDiff } from "@/lib/changes";
export const dynamic = "force-dynamic";
// GET /api/tickets/:id/diff?segment=s_x&file=src/lib/foo.ts[&file=...]
// The diff of each file from the segment's start sha to its end sha, or to the
// working tree while it runs. Facts from git only.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id);
  if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const u = new URL(req.url);
  const seg = t.segments.find((s) => s.id === u.searchParams.get("segment")) ?? t.segments.at(-1);
  if (!seg?.cwd) return NextResponse.json({ files: [] });
  const files = u.searchParams.getAll("file").slice(0, 12);
  return NextResponse.json({ segment: seg.id, from: seg.git_start_sha, to: seg.git_end_sha, files: files.map((f) => fileDiff(seg.cwd!, f, seg.git_start_sha, seg.ended_at ? seg.git_end_sha : null)) });
}
