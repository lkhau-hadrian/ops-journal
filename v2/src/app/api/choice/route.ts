import { NextResponse } from "next/server";
import { choose } from "@/lib/choice";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

// POST { id, n } → Lannon pressed option n on a seat's choice menu row (gh#412). Its pane is read
// first and only the same menu, still there, takes that one option's keypress; the row clears once
// the pane has left the menu. Nothing here ever presses an option he didn't click.
export async function POST(req: Request) {
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { id?: string; n?: number } | null;
  const n = Number(b?.n);
  if (typeof b?.id !== "string" || !b.id || !Number.isInteger(n) || n < 1 || n > 99) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const r = choose(b.id, n);
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
}
