import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { addArtifact, artifactDir, getTicket } from "@/lib/store";

export const dynamic = "force-dynamic";

// POST /api/tickets/<id>/upload   body: the image bytes, content-type image/*
// A screenshot pasted or dropped into a note cell. Saved with the ticket's other
// artifacts; answers the markdown to put in the cell.
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id); if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const type = req.headers.get("content-type") ?? ""; const ext = EXT[type];
  if (!ext) return NextResponse.json({ error: "images only (png, jpg, gif, webp)" }, { status: 415 });
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length || buf.length > 15 * 1024 * 1024) return NextResponse.json({ error: "empty or over 15 MB" }, { status: 413 });
  const name = `note-${new Date().toISOString().replace(/[:.]/g, "-")}.${ext}`;
  fs.writeFileSync(path.join(artifactDir(t.id), name), buf);
  addArtifact(t, { kind: "screenshot", path: name, label: "Pasted into notes" });
  return NextResponse.json({ ok: true, file: name, markdown: `![screenshot](/api/artifact/${t.id}/${name})` });
}
