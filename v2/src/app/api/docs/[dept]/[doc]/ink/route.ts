import { NextResponse } from "next/server";
import { readInk, saveInk } from "@/lib/docs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ dept: string; doc: string }> };

// A doc's ink (lib/doc-ink.ts), kept beside the doc in ~/.ops/docs, apart from the flow map's
// sketch.json. GET → every mark. PUT { shapes } → the whole set, as the reader has it a moment
// after the pen lifts; each save logs what changed, so every stroke stays in the history.
export async function GET(_req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  try { return NextResponse.json(readInk(dept, doc), { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ error: "no such doc" }, { status: 404 }); }
}
export async function PUT(req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { shapes?: unknown } | null;
  if (!b || !Array.isArray(b.shapes)) return NextResponse.json({ error: "send { shapes: [...] }" }, { status: 400 });
  try { return NextResponse.json({ ok: true, ...saveInk(dept, doc, b.shapes) }); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
}
