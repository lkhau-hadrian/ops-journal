import { NextResponse } from "next/server";
import { readDoc, readHeights, saveHeights, type DocHeights } from "@/lib/docs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ dept: string; doc: string }> };

// GET → one doc: its sections (deleted ones too, flagged), and each section's last measured height.
export async function GET(_req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  const m = (() => { try { return readDoc(dept, doc); } catch { return null; } })();
  if (!m) return NextResponse.json({ error: "no such doc" }, { status: 404 });
  return NextResponse.json({ doc: m, heights: readHeights(dept, doc) }, { headers: { "Cache-Control": "no-store" } });
}

// POST { action: "heights", heights } → what the reader measured, kept with the doc.
export async function POST(req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "send JSON" }, { status: 400 });
  try {
    if (b.action === "heights" && b.heights && typeof b.heights === "object") return NextResponse.json({ ok: true, heights: saveHeights(dept, doc, b.heights as DocHeights) });
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
