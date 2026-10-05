import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { addArtifact, artifactDir, getTicket } from "@/lib/store";

export const dynamic = "force-dynamic";

// POST /api/tickets/<id>/upload?name=<file name>   body: the file's bytes
// A file dropped or pasted into the notes: a screenshot, a PDF, a doc, anything.
// Saved with the ticket's other files under its own name (made unique), so the
// notes always say where a document lives. Answers the markdown for the note:
// an image shows inline, anything else is a file chip that opens it.
const IMG: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const MAX = 100 * 1024 * 1024;
const safe = (n: string) => n.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "-").replace(/^[.-]+/, "").slice(-120) || "file";
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id); if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim();
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) return NextResponse.json({ error: "empty file" }, { status: 400 });
  if (buf.length > MAX) return NextResponse.json({ error: "over 100 MB" }, { status: 413 });
  const given = new URL(req.url).searchParams.get("name") ?? "";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  // Images keep the old "note-<time>.png" naming; other files keep their own name, with a stamp only if it's taken.
  let name = IMG[type] ? `note-${stamp}.${IMG[type]}` : safe(given);
  if (!IMG[type] && fs.existsSync(path.join(artifactDir(t.id), name))) { const e = path.extname(name); name = `${path.basename(name, e)}-${stamp}${e}`; }
  fs.writeFileSync(path.join(artifactDir(t.id), name), buf);
  addArtifact(t, { kind: IMG[type] ? "screenshot" : "file", path: name, label: IMG[type] ? "Pasted into notes" : `Dropped into notes: ${given || name}` });
  const url = `/api/artifact/${t.id}/${encodeURIComponent(name)}`;
  const size = buf.length < 1024 * 1024 ? `${Math.max(1, Math.round(buf.length / 1024))} KB` : `${(buf.length / 1024 / 1024).toFixed(1)} MB`;
  return NextResponse.json({ ok: true, file: name, markdown: IMG[type] ? `![screenshot](${url})` : `[📎 ${given || name} · ${size}](${url})` });
}
