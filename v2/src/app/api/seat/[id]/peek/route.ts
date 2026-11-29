import { NextResponse } from "next/server";
import { seatPeek } from "@v2/lib/peek";
import { shared } from "@v2/lib/shared";
export const dynamic = "force-dynamic";

// GET /api/seat/<seat id>/peek?ticket=<id>&segment=<id> → the hover peek's extra lines for the
// seat's session (gh#201): what it's on, its last steps, its totals, and its worktree's work so
// far. Only on hover, so /api/flow stays as it was; one answer per session every 10 seconds.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const q = new URL(req.url).searchParams, ticket = q.get("ticket"), segment = q.get("segment");
  if (!ticket || !segment) return NextResponse.json({ error: "ticket and segment are needed" }, { status: 400 });
  const peek = await shared(`peek:${ticket}:${segment}`, 10_000, () => seatPeek(ticket, segment));
  if (!peek) return NextResponse.json({ error: `no session ${segment} on ticket ${ticket} (seat ${id})` }, { status: 404 });
  return NextResponse.json(peek, { headers: { "Cache-Control": "no-store" } });
}
