import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { getTicket, listTickets, runningSegment, runningSegments } from "@/lib/store";
import { focusPane, isPaneSurface } from "@/lib/surface";

export const dynamic = "force-dynamic";

const run = promisify(execFile);

// POST /api/tickets/<id>/focus
// Jump the screen to the terminal this ticket is running in. The app is local-only, so
// this is the one place it reaches out of the browser and drives the desktop.
//
// Which cwd: the running segment's, falling back to the newest segment that had one —
// a ticket you stopped an hour ago is usually still open in the same split.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id);
  if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });

  const live = runningSegment(t);
  const seg = live?.cwd
    ? live
    : [...t.segments].reverse().find((s) => s.cwd) ?? null;
  if (!seg?.cwd) {
    return NextResponse.json({ ok: false, reason: "this ticket has never run in a directory" });
  }

  // A stopped ticket's old window may now be running another ticket. Never pan
  // there: the card you picked must bring you to its own terminal or nowhere.
  if (!live && seg.surface_id) {
    const holder = listTickets().find((o) => o.id !== t.id && runningSegments(o).some((x) => x.surface_id === seg.surface_id));
    if (holder) return NextResponse.json({ ok: false, reason: `the window this ticket last ran in is now running ticket ${holder.id}`, held_by: holder.id });
  }
  // The surface id is the window, named by the terminal itself at start. When we have one
  // we focus it and nothing else: a directory match is a guess, and every shell here
  // reports its directory as home, so the guess was always wrong or empty. Directory
  // matching remains only for segments recorded before surfaces existed.
  if (isPaneSurface(seg.surface_id)) {
    const r = focusPane(seg.surface_id!);
    if (r === "in-app") return NextResponse.json({ ok: false, reason: "it has no WezTerm window: open it in Mission Control's terminal pane", in_app: true, surface_id: seg.surface_id });
    if (r !== "focused") return NextResponse.json({ ok: false, reason: r === "closed" ? "the window this ticket was started in is closed" : "WezTerm is not running", surface_id: seg.surface_id });
    return NextResponse.json({ ok: true, window: seg.surface_id, cwd: seg.cwd, running: !!live, exact: true });
  }
  const script = path.join(process.cwd(), "bin", "ops-focus.sh");
  try {
    const { stdout } = await run(script, [seg.surface_id ? "" : seg.cwd, seg.surface_id ?? ""], { timeout: 8000 });
    const [status, window, cwd] = stdout.trim().split("\t");
    if (status !== "focused") {
      const reason = seg.surface_id ? "the window this ticket was started in is closed" : "no Ghostty terminal is open in " + seg.cwd;
      return NextResponse.json({ ok: false, reason, cwd: seg.cwd, surface_id: seg.surface_id });
    }
    return NextResponse.json({ ok: true, window, cwd, running: !!live, exact: !!seg.surface_id });
  } catch (e) {
    return NextResponse.json({ ok: false, reason: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
