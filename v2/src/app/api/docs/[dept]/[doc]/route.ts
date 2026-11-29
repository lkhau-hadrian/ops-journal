import { NextResponse } from "next/server";
import { isChapter, unfoldBoard } from "@/lib/doc-kit";
import { docStamp } from "@/lib/doc-stamp";
import { groundOf, lookOf, LOOKS, type Look } from "@/lib/doc-skin";
import { liveStamp } from "@/lib/plan-live";
import { acceptSuggestion, addSection, clearWaiting, deleteSection, dismissSuggestion, docBrief, drawnOn, editSection, readDoc, readHeights, readInk, readState, reorderSections, sectionHtml, restoreVersion, saveHeights, setDoc, sinceOf, type DocHeights } from "@/lib/docs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ dept: string; doc: string }> };

// GET → one doc: its sections (deleted ones too, flagged), its ink, each section's last measured
// height, and its brief (#150): what needs him, what's new since he last looked, what's at risk;
// and for each section with a live picture, a token that changes when its plan moves (#192).
// and for ink from before blocks, the page each mark was drawn on (drawnOn, gh#213), to convert it.
export async function GET(req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  // ?stamp=1 → only the doc's stamp (#205): the reader's 4 s poll, read from doc.json and the ink file.
  if (new URL(req.url).searchParams.has("stamp")) {
    const st = (() => { try { return docStamp(dept, doc); } catch { return null; } })();
    return st ? NextResponse.json(st, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "no such doc" }, { status: 404 });
  }
  const m = (() => { try { return readDoc(dept, doc); } catch { return null; } })();
  if (!m) return NextResponse.json({ error: "no such doc" }, { status: 404 });
  // A navy doc: which sections can go navy (the rest stay light), so the ink on them shows light.
  const look = lookOf(m.look);
  const navy = look === "hadrian-navy" ? m.sections.filter((s) => groundOf(look, sectionHtml(dept, doc, s.id) ?? "") === "navy").map((s) => s.id) : [];
  const brief = docBrief(dept, doc, sinceOf(readState(), { dept, doc }));
  return NextResponse.json({ doc: m, ink: readInk(dept, doc), navy, heights: readHeights(dept, doc), brief, live: liveStamp(dept, doc), drawnOn: drawnOn(dept, doc) }, { headers: { "Cache-Control": "no-store" } });
}

// POST, Lannon's edits. Every text change is a new version; nothing an agent wrote is lost.
//   { action: "add", title, html, chapter, note? }   a new section from the chat or a note, in the chapter he picked
//   { action: "edit", section, html }   { action: "restore", section, version }
//   { action: "delete" | "undelete", section }   { action: "reorder", ids }
//   { action: "set", title?, order?, look? }   { action: "heights", heights }   what the reader measured, kept with the doc
//   { action: "done" | "undone", what, note? }   a Needs you item marked done (or back), and its owner's inbox told (#163)
export async function POST(req: Request, ctx: Ctx) {
  const { dept, doc } = await ctx.params;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "send JSON" }, { status: 400 });
  const sec = typeof b.section === "string" ? b.section : "";
  try {
    if (b.action === "add" && typeof b.html === "string" && typeof b.title === "string") {
      if (!isChapter(b.chapter)) return NextResponse.json({ error: "pick the chapter it goes in" }, { status: 400 });
      return NextResponse.json({ ok: true, section: addSection(dept, doc, { title: b.title, html: b.html, chapter: b.chapter, note: typeof b.note === "string" ? b.note.slice(0, 200) : undefined }) });
    }
    if (b.action === "edit" && typeof b.html === "string") return NextResponse.json({ ok: true, section: editSection(dept, doc, sec, stripHelper(b.html)) });
    // A write-up's suggested update (gh#228): Accept puts it in as his version; Dismiss drops it for good.
    if ((b.action === "accept" || b.action === "dismiss") && typeof b.part === "string") return NextResponse.json({ ok: true, section: (b.action === "accept" ? acceptSuggestion : dismissSuggestion)(dept, doc, sec, b.part) });
    if (b.action === "restore" && typeof b.version === "number") return NextResponse.json({ ok: true, section: restoreVersion(dept, doc, sec, b.version) });
    if (b.action === "delete" || b.action === "undelete") return NextResponse.json({ ok: true, section: deleteSection(dept, doc, sec, b.action === "undelete") });
    if (b.action === "reorder" && Array.isArray(b.ids)) return NextResponse.json({ ok: true, ids: reorderSections(dept, doc, b.ids.filter((x): x is string => typeof x === "string")) });
    if (b.action === "set") return NextResponse.json({ ok: true, doc: setDoc(dept, doc, { title: typeof b.title === "string" ? b.title : undefined, order: b.order === "newest-top" || b.order === "newest-bottom" ? b.order : undefined, look: LOOKS.includes(b.look as Look) ? (b.look as Look) : undefined }) });
    if ((b.action === "done" || b.action === "undone") && typeof b.what === "string") return NextResponse.json({ ok: true, ...clearWaiting(dept, doc, { what: b.what.slice(0, 400), note: typeof b.note === "string" ? b.note : undefined, undo: b.action === "undone" }) });
    if (b.action === "heights" && b.heights && typeof b.heights === "object") return NextResponse.json({ ok: true, heights: saveHeights(dept, doc, b.heights as DocHeights) });
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}

// The reader's own helper script and edit marks never go into a saved version.
const stripHelper = (html: string) => unfoldBoard(html).replace(/<(base|link) data-mc-doc[^>]*>/g, "").replace(/<script data-mc-doc[^>]*>[\s\S]*?<\/script>/g, "").replace(/<style data-mc-doc[^>]*>[\s\S]*?<\/style>/g, "").replace(/\s(contenteditable|spellcheck)="[^"]*"/g, "");
