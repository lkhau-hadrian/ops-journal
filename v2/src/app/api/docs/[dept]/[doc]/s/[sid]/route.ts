import { NextResponse } from "next/server";
import { readDoc, sectionHtml } from "@/lib/docs";
import { pagesOf } from "@/lib/doc-kit";
import { FRAME_CSP, withHelper } from "@v2/lib/doc-frame";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ dept: string; doc: string; sid: string }> };

// GET ?v=<n> → one section's page, for the reader's sandboxed iframe: its newest text, or the
// version asked for. The page keeps its own styles; the reader's small helper is added (it
// reports the page's height), and a CSP shuts every network door but fonts and images, so an
// agent-written page can't reach the app or anything else.
export async function GET(req: Request, ctx: Ctx) {
  const { dept, doc, sid } = await ctx.params;
  const v = Number(new URL(req.url).searchParams.get("v")) || undefined;
  let html: string | null = null, n = v ?? 0;
  try { const m = readDoc(dept, doc); html = m ? sectionHtml(dept, doc, sid, v) : null; n = v ?? (m && pagesOf(m, true).find((s) => s.id === sid)?.versions.at(-1)?.n) ?? 0; } catch {}
  if (html == null) return new NextResponse("not found", { status: 404 });
  return new NextResponse(withHelper(html, sid, n), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": FRAME_CSP, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" },
  });
}
