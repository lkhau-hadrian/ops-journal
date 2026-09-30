import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { getTicket, runningSegment } from "@/lib/store";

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

  const script = path.join(process.cwd(), "bin", "ops-focus.sh");
  try {
    const { stdout } = await run(script, [seg.cwd, seg.surface_id ?? ""], { timeout: 8000 });
    const [status, window, cwd] = stdout.trim().split("\t");
    if (status !== "focused") {
      return NextResponse.json({ ok: false, reason: "no Ghostty terminal is open in " + seg.cwd, cwd: seg.cwd });
    }
    return NextResponse.json({ ok: true, window, cwd, running: !!live, exact: !!seg.surface_id });
  } catch (e) {
    return NextResponse.json({ ok: false, reason: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
