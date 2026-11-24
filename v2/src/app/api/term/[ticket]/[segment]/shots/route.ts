import { NextResponse } from "next/server";
import { getTicket } from "@/lib/store";
import { saveShots } from "@/lib/shots";
import { notLocal, seatOk } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

// POST /api/term/<ticket>/<segment>/shots, multipart { how: paste | drop, image… } → screenshots
// pasted into or dropped on the seat's live terminal (gh#162), saved as the chat saves them
// (shots.ts: the ticket's folder, a screenshot artifact, the same limits). Answers their full
// paths; the pane types them at the session's prompt, and nothing is sent until Lannon presses Enter.
export async function POST(req: Request, { params }: { params: Promise<{ ticket: string; segment: string }> }) {
  const { ticket, segment } = await params;
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!seatOk(ticket, segment)) return NextResponse.json({ error: "which seat?" }, { status: 400 });
  const t = getTicket(ticket);
  if (!t?.segments.some((x) => x.id === segment)) return NextResponse.json({ error: "no such session" }, { status: 404 });
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "couldn't read the upload" }, { status: 400 });
  const images = form.getAll("image").filter((x): x is File => typeof x !== "string" && x.size > 0);
  if (!images.length) return NextResponse.json({ error: "no image in it" }, { status: 400 });
  const pasted = form.get("how") === "paste";
  const saved = await saveShots(t, images, { prefix: pasted ? "paste" : "drop", mark: "t", label: pasted ? "Pasted in the terminal" : "Dropped on the terminal", from: "terminal" });
  if (typeof saved === "string") return NextResponse.json({ error: saved }, { status: 400 });
  return NextResponse.json({ ok: true, paths: saved.map((x) => x.full) }, { headers: { "Cache-Control": "no-store" } });
}
