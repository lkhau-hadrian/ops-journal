import { NextResponse } from "next/server";
import { addArtifact, getTicket } from "@/lib/store";
import { storeUpload } from "@/lib/upload";

export const dynamic = "force-dynamic";

// POST /api/tickets/<id>/upload?name=<file name>   body: the file's bytes
// A file dropped or pasted into the ticket's notes, kept with its other files.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id); if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const r = await storeUpload(t.id, req);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  addArtifact(t, { kind: r.image ? "screenshot" : "file", path: r.file, label: r.image ? "Pasted into notes" : `Dropped into notes: ${r.given || r.file}` });
  return NextResponse.json({ ok: true, file: r.file, markdown: r.markdown });
}
