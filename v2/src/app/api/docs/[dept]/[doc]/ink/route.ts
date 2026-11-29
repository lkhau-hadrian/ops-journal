import { NextResponse } from "next/server";
import { readInk, saveInk } from "@/lib/docs";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ dept: string; doc: string }> };

// A doc's ink (lib/doc-ink.ts), kept beside the doc in ~/.ops/docs, apart from the flow map's
// sketch.json. GET → every mark and its rev. PUT { shapes, base, removed } → the view's set, a
// moment after the pen lifts, merged by mark into the file (#204: the doc may be open in two
// places), and the merged set back; with no base it only adds. Each save logs what changed, so
// every stroke stays in the history. POST is the same: it is what a page's beacon sends on its way out.
export async function GET(_req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  try { return NextResponse.json(readInk(dept, doc), { headers: { "Cache-Control": "no-store" } }); } catch { return NextResponse.json({ error: "no such doc" }, { status: 404 }); }
}
export async function PUT(req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { shapes?: unknown; base?: unknown; removed?: unknown } | null;
  if (!b || !Array.isArray(b.shapes)) return NextResponse.json({ error: "send { shapes: [...], base, removed }" }, { status: 400 });
  try { return NextResponse.json({ ok: true, ...saveInk(dept, doc, b.shapes, { base: b.base, removed: b.removed }) }); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
}
export const POST = PUT;
