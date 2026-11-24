import { NextResponse } from "next/server";
import { termServer, targetOf } from "@/lib/term-app";
export const dynamic = "force-dynamic";

// GET /api/term/<ticket>/<segment> → what the pane shows for that seat (gh#152): its live tmux
// session (with this boot's token and the terminal server's port, to open the WebSocket), an older
// seat's WezTerm window, a terminal that has ended, or a session that isn't this seat's. Only a
// page on this machine gets the token: a request from another site, or by another name, is refused.
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
export async function GET(req: Request, { params }: { params: Promise<{ ticket: string; segment: string }> }) {
  const { ticket, segment } = await params;
  if (!LOCAL.test(req.headers.get("host") ?? "")) return NextResponse.json({ error: "not this machine" }, { status: 403 });
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return NextResponse.json({ error: "not from a Mission Control page" }, { status: 403 });
  if (!/^\d{1,6}$/.test(ticket) || !/^s_[a-z0-9]{1,24}$/.test(segment)) return NextResponse.json({ error: "which seat?" }, { status: 400 });
  const t = targetOf(ticket, segment);
  const headers = { "Cache-Control": "no-store" };
  if (t.kind !== "tmux") return NextResponse.json(t, { headers });
  try {
    const s = await termServer();
    return NextResponse.json({ ...t, port: s.port, token: s.token }, { headers });
  } catch (e) {
    return NextResponse.json({ kind: "none", why: `the terminal server didn't start: ${(e as Error).message}` }, { status: 503, headers });
  }
}
