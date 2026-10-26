import fs from "node:fs";
import { NextResponse } from "next/server";
import { getTicket, logEvent, now, readSummaries, runningTickets, saveTicket } from "@/lib/store";
import { expireVanished } from "@/lib/segment";
import { focusWezPane, interruptWezPane, isWezSurface, typeIntoWezPane } from "@/lib/surface";
import { findTranscript, transcriptTurns } from "@/lib/harvest";
export const dynamic = "force-dynamic";

// GET /api/session/<MC ticket>/<segment> → one terminal session as a conversation:
// every turn (yours and Claude's), its one-line summary where the summarizer wrote one,
// the tools it used, and the journal entries the heartbeat wrote for it. The same
// transcript V1's desk reads, so both apps show the same conversation.
export async function GET(_req: Request, { params }: { params: Promise<{ ticket: string; segment: string }> }) {
  const { ticket, segment } = await params;
  // A closed window ends its session now, not at the next heartbeat: the panel must never
  // offer to type into, or bring forward, a window that's gone.
  expireVanished(runningTickets());
  const t = getTicket(ticket);
  const s = t?.segments.find((x) => x.id === segment);
  if (!t || !s) return NextResponse.json({ error: "no such session" }, { status: 404 });
  // A window opened from the app binds the moment Claude starts, before Claude has written
  // its transcript, so the path can be missing at first. Find it by the session id now.
  if (!s.session_ref && s.session_id) { const ref = findTranscript(s.session_id); if (ref) { s.session_ref = ref; saveTicket(t); } }
  // Every segment on this conversation (a resumed one continues the same transcript).
  const same = s.session_id ? t.segments.filter((x) => x.session_id === s.session_id) : [s];
  const from = same.map((x) => x.started_at).sort()[0];
  const until = same.some((x) => x.ended_at === null) ? null : same.map((x) => x.ended_at!).sort().at(-1)!;
  const prevEnd = t.segments.filter((x) => x.ended_at && x.ended_at <= from && !same.includes(x)).map((x) => x.ended_at!).sort().at(-1) ?? null;
  const sums = s.session_id ? readSummaries(s.session_id) : {};
  const turns = s.session_ref && fs.existsSync(s.session_ref)
    ? transcriptTurns(s.session_ref, from, until, prevEnd).filter((x) => x.text.trim()).map((x) => ({
        id: x.id, ts: x.ts, role: x.role, text: x.text, summary: sums[x.id]?.text ?? null, tools: (x.tools ?? []).map((k) => k.name),
      }))
    : [];
  const journal = t.journal.filter((e) => same.some((x) => x.id === e.segment_id)).map((e) => ({ ts: e.ts, headline: e.headline, body: e.body }));
  return NextResponse.json({
    ticket: { id: t.id, title: t.title }, live: until === null, started: from, ended: until,
    cwd: s.cwd, branch: s.git_branch, noTranscript: !!s.no_transcript, turns, journal,
    window: liveWindow(t.segments, s) !== null, role: s.role ?? null,
  }, { headers: { "Cache-Control": "no-store" } });
}

// The open window this conversation runs in, if any: the newest live segment on it.
function liveWindow(segs: NonNullable<ReturnType<typeof getTicket>>["segments"], s: NonNullable<ReturnType<typeof getTicket>>["segments"][number]) {
  const same = s.session_id ? segs.filter((x) => x.session_id === s.session_id) : [s];
  return same.filter((x) => x.ended_at === null && isWezSurface(x.surface_id)).sort((a, b) => b.started_at.localeCompare(a.started_at))[0]?.surface_id ?? null;
}

// POST { text } → type it into the session's window and press Enter, as if you'd typed it
// there; { focus: true } → bring that window forward. The same for your own sessions, the
// manager, and agents: one way to talk to any terminal from the app. Local-only app.
export async function POST(req: Request, { params }: { params: Promise<{ ticket: string; segment: string }> }) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const { ticket, segment } = await params;
  const t = getTicket(ticket);
  const s = t?.segments.find((x) => x.id === segment);
  if (!t || !s) return NextResponse.json({ error: "no such session" }, { status: 404 });
  const b = (await req.json().catch(() => null)) as { text?: string; focus?: boolean; interrupt?: boolean } | null;
  const win = liveWindow(t.segments, s);
  if (!win) return NextResponse.json({ error: "this session isn't open in a window. Continue the conversation to reopen it, then send." }, { status: 409 });
  if (b?.interrupt) {
    const r = interruptWezPane(win);
    logEvent({ ts: now(), type: "session.interrupt", ticket_id: t.id, data: { segment_id: segment, window: win } });
    return r === "sent" ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r === "closed" ? "its window is closed" : "WezTerm isn't running" }, { status: 409 });
  }
  if (b?.focus) {
    const r = focusWezPane(win);
    return r === "focused" ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r === "closed" ? "its window is closed" : "WezTerm isn't running" }, { status: 409 });
  }
  const text = (b?.text ?? "").trim().slice(0, 4000);
  if (!text) return NextResponse.json({ error: "nothing to send" }, { status: 400 });
  const r = typeIntoWezPane(win, text);
  if (r !== "sent") return NextResponse.json({ error: r === "closed" ? "its window is closed" : "WezTerm isn't running" }, { status: 409 });
  logEvent({ ts: now(), type: "session.message", ticket_id: t.id, data: { segment_id: segment, window: win, chars: text.length } });
  return NextResponse.json({ ok: true });
}
