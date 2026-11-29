import { NextResponse } from "next/server";
import { asWritten, readDoc, sectionHtml } from "@/lib/docs";
import { SUMMARY_ID, forReading, pagesOf, withKit, withOpenWaiting } from "@/lib/doc-kit";
import { lookOf, withSkin } from "@/lib/doc-skin";
import { expandLive } from "@/lib/plan-live";
import { FRAME_CSP, withHelper } from "@v2/lib/doc-frame";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ dept: string; doc: string; sid: string }> };

// GET ?v=<n> → one section's page, for the reader's sandboxed iframe: its newest text, or the
// version asked for. &as=read|written (gh#213): shown the way it was when ink was drawn on it,
// for the reader to measure out of sight and hook that ink on its words; measured (&m=1), the
// summary's folded tickets are open: ink can only have been drawn on rows he could see. The page keeps its own styles, under the doc's look when it has one
// (lib/doc-skin.ts); the reader's small helper is added (it reports the page's height and carries
// text edits), and a CSP shuts every network door but fonts and images, so an
// agent-written page can't reach the app or anything else.
export async function GET(req: Request, ctx: Ctx) {
  const { dept, doc, sid } = await ctx.params;
  const q = new URL(req.url).searchParams, v = Number(q.get("v")) || undefined, as = q.get("as");
  let html: string | null = null, look = lookOf(null), n = v ?? 0, newest = 0, m: ReturnType<typeof readDoc> = null;
  try { m = readDoc(dept, doc); look = lookOf(m?.look); html = m ? sectionHtml(dept, doc, sid, v) : null; newest = (m && pagesOf(m, true).find((s) => s.id === sid)?.versions.at(-1)?.n) ?? 0; n = v ?? newest; } catch {}
  if (html == null) return new NextResponse("not found", { status: 404 });
  // The summary's "Waiting on Lannon" box drops what he marked done, as shown (#179).
  if (sid === SUMMARY_ID && n === newest && m) html = withOpenWaiting(html, m);
  // A live picture is drawn now (#192): the plan as it is for the newest version, as it was for an older one.
  html = expandLive(html, n === newest);
  // The doc's look goes on after the page's own styles; the stored page stays as written.
  // A page in the running-doc look wears that look as it is today, and is shown for reading (#150)
  // unless ink drawn on it as written holds it there. An older version shows as it was.
  const reading = as === "read" || (as !== "written" && n === newest && !asWritten(dept, doc, sid));
  const kit = reading ? forReading(withKit(html), sid === SUMMARY_ID, q.get("m") === "1") : withKit(html);
  return new NextResponse(withHelper(withSkin(kit, look), sid, n), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": FRAME_CSP, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" },
  });
}
