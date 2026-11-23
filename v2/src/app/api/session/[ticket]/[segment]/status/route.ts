import fs from "node:fs";
import { NextResponse } from "next/server";
import { getTicket } from "@/lib/store";
import { isWezSurface, paneScreen, promptOn } from "@/lib/surface";
import { unsentText } from "@/lib/unsent";
import { openUndelivered, settleUndelivered } from "@/lib/undelivered";
import { chatStatus, readScreen, readTurn } from "@/lib/chat-status";
import { shared } from "@v2/lib/shared";
export const dynamic = "force-dynamic";

// GET /api/session/<MC ticket>/<segment>/status → what the session is doing this second, for
// the line under the chat's last message (gh#149): its step and when it began, the reply so
// far while it streams, a permission dialog it's stopped at, what's typed in its box and not
// sent, and messages from this chat that didn't go. The chat asks every 2–5 s while it's open.
export async function GET(_req: Request, { params }: { params: Promise<{ ticket: string; segment: string }> }) {
  const { ticket, segment } = await params;
  const t = getTicket(ticket);
  const s = t?.segments.find((x) => x.id === segment);
  if (!t || !s) return NextResponse.json({ error: "no such session" }, { status: 404 });
  const same = s.session_id ? t.segments.filter((x) => x.session_id === s.session_id) : [s];
  const from = same.map((x) => x.started_at).sort()[0];
  const win = same.filter((x) => x.ended_at === null && isWezSurface(x.surface_id)).sort((a, b) => b.started_at.localeCompare(a.started_at))[0]?.surface_id ?? null;
  const file = s.session_ref && fs.existsSync(s.session_ref) ? s.session_ref : null;
  const turn = readTurn(file ? tail(file).split("\n") : [], from);
  // One screen read per window every 1.5 s, however many chats and tabs ask (gh#89).
  const screen = win ? await shared(`screen:${win}`, 1500, () => paneScreen(win, 150)) : null;
  const status = chatStatus(turn, win ? readScreen(screen, promptOn(screen)) : null);
  // Receipts settle against the transcripts at most every 10 s: a queued one that arrived leaves.
  await shared("settle-undelivered", 10_000, () => settleUndelivered());
  const undelivered = openUndelivered().filter((u) => u.chat?.ticketId === t.id && u.chat.segmentId === segment)
    .map((u) => ({ id: u.id, text: u.text, ts: u.first ?? u.ts, why: u.queued ? "queued behind its turn and hasn't shown up in 20 minutes" : "its input box wasn't empty, or Enter didn't take" }));
  return NextResponse.json({ ...status, window: win !== null, typed: status.state === "stuck" ? null : unsentText(screen), undelivered }, { headers: { "Cache-Control": "no-store" } });
}

/** The last ~1 MB of a transcript, from its first whole line: the current turn is near the end. */
function tail(file: string, bytes = 1 << 20): string {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size, start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString("utf8");
    return start ? text.slice(text.indexOf("\n") + 1) : text;
  } finally { fs.closeSync(fd); }
}
