import { NextResponse } from "next/server";
import { inkViewFile, readInkFile, saveInkFile } from "@/lib/ink-store";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ view: string[] }> };

// The ink on a view that isn't a running doc (gh#216, lib/ink-store.ts): a plan (plan/<KEY>), a
// Report on… draft (report-on/<id>), a delivery report (report/<SUB>/<id>), the PR board (prs);
// any other path is a 400, and nothing is read or written outside ~/.ops/ink. GET → every mark and
// its rev. PUT { shapes, base, removed } → merged by mark into the file, the merged set back, as a
// doc's ink route does. POST is the same: it is what a page's beacon sends on its way out.
const fileOf = async (ctx: Ctx) => inkViewFile((await ctx.params).view.map((s) => decodeURIComponent(s)).join("/"));
export async function GET(_req: Request, ctx: Ctx) {
  const file = await fileOf(ctx);
  if (!file) return NextResponse.json({ error: "no such view" }, { status: 400 });
  return NextResponse.json(readInkFile(file), { headers: { "Cache-Control": "no-store" } });
}
export async function PUT(req: Request, ctx: Ctx) {
  const file = await fileOf(ctx);
  if (!file) return NextResponse.json({ error: "no such view" }, { status: 400 });
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { shapes?: unknown; base?: unknown; removed?: unknown } | null;
  if (!b || !Array.isArray(b.shapes)) return NextResponse.json({ error: "send { shapes: [...], base, removed }" }, { status: 400 });
  try { return NextResponse.json({ ok: true, ...saveInkFile(file, b.shapes, { base: b.base, removed: b.removed }) }); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
}
export const POST = PUT;
