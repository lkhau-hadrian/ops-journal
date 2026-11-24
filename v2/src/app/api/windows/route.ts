import { NextResponse } from "next/server";
import { closeWindow, listWindows, nameWindows } from "@/lib/windows";
import { logEvent, now } from "@/lib/store";
export const dynamic = "force-dynamic";

// GET → every WezTerm window with the seat it belongs to, duplicates and untracked ones
// marked. POST { close: <surface>, pane: <WezTerm pane> } closes that window (a view of a tmux
// seat only detaches: its session runs on); POST { name: true } renames them all.
export async function GET() {
  return NextResponse.json({ at: now(), windows: listWindows() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { close?: string; pane?: number; name?: boolean } | null;
  if (b?.close) {
    const w = listWindows().find((x) => x.surface === b.close && (b.pane === undefined || x.pane === b.pane));
    if (!w) return NextResponse.json({ error: "that window is already gone" }, { status: 404 });
    if (!closeWindow(w.pane)) return NextResponse.json({ error: "WezTerm wouldn't close it" }, { status: 409 });
    logEvent({ ts: now(), type: "window.close", ticket_id: w.seat.ticketId ?? "", data: { surface: w.surface, pane: w.pane, detached: !!w.tmux, seat: w.seat.title, kind: w.seat.kind, duplicate: w.duplicate } });
    return NextResponse.json({ ok: true, closed: w.surface });
  }
  if (b?.name) return NextResponse.json({ ok: true, named: nameWindows().length });
  return NextResponse.json({ error: "send { close } or { name: true }" }, { status: 400 });
}
