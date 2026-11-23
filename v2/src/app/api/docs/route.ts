import { NextResponse } from "next/server";
import { addSection, answerSuggestion, docBrief, editSection, listDocs, newDoc, readState, readSuggestions, sinceOf, touchState, waitingAll } from "@/lib/docs";
import { deptName } from "@v2/lib/depts";
import { docFor, notesSection } from "@v2/lib/doc-add";
export const dynamic = "force-dynamic";

// Running docs (#108): every doc in ~/.ops/docs for the Docs tab's rail, with Recent, Pinned and
// the agents' "start a new doc?" cards, and how much is new in each doc he has looked at (#150).
export async function GET() {
  const docs = listDocs(), suggestions = readSuggestions(), state = readState();
  const names = Object.fromEntries([...new Set([...docs.map((d) => d.dept), ...suggestions.map((s) => s.dept)])].map((d) => [d, deptName(d)]));
  const fresh = Object.fromEntries(docs.filter((d) => d.status === "running").flatMap((d) => {
    const since = sinceOf(state, { dept: d.dept, doc: d.id }), n = since ? docBrief(d.dept, d.id, since)?.fresh.length ?? 0 : 0;
    return n ? [[`${d.dept}/${d.id}`, n]] : [];
  }));
  return NextResponse.json({ docs, names, state, suggestions, fresh, waiting: waitingAll().filter((w) => w.lannon).length }, { headers: { "Cache-Control": "no-store" } });
}

// POST, Lannon's actions from the rail:
//   { action: "new", dept, name?, title?, project? }      start a running doc (archives the one on that line)
//   { action: "suggestion", id, start }                    answer an agent's card
//   { action: "state", dept, doc, opened?, pin?, place?, seen? }  recent, pinned, where he left off, everything read
//   { action: "note", dept, project?, texts, from? }      stickies tied to a card (#128): one Meetings-and-notes
//                                                          section in the project's running doc, else the department's
//   { action: "note", dept, doc, section, texts, from? }  "Send update": the same section again, as a new version
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "send JSON" }, { status: 400 });
  const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : undefined);
  try {
    if (b.action === "new") {
      const r = newDoc(s("dept") ?? "", { name: s("name"), title: s("title"), project: s("project") });
      return NextResponse.json({ ok: true, doc: r.doc, archived: r.archived?.id ?? null });
    }
    if (b.action === "note") {
      const dept = s("dept") ?? "", texts = Array.isArray(b.texts) ? b.texts.filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 4000)).slice(0, 40) : [];
      const page = notesSection(texts, s("from")?.slice(0, 80) || "Sticky notes on the flow map");
      if (s("section") && s("doc")) {
        const section = editSection(dept, s("doc")!, s("section")!, page.html, "lannon", "updated from its note");
        return NextResponse.json({ ok: true, dept, doc: s("doc"), section: section.id, at: section.versions.at(-1)?.at, version: section.versions.at(-1)?.n });
      }
      const ref = dept ? docFor({ docs: listDocs(dept) }, { dept, epic: s("project") ?? null }) : null;
      if (!ref) return NextResponse.json({ error: `no running doc for ${deptName(dept) || "that department"}` }, { status: 400 });
      const section = addSection(ref.dept, ref.doc, { title: page.title, html: page.html, chapter: "notes", line: page.line, note: "from a note" });
      return NextResponse.json({ ok: true, dept: ref.dept, doc: ref.doc, section: section.id, at: section.added, version: 1 });
    }
    if (b.action === "suggestion") return NextResponse.json({ ok: true, doc: answerSuggestion(s("id") ?? "", b.start === true) });
    if (b.action === "state") {
      const place = b.place && typeof b.place === "object" ? (b.place as { section?: string; scroll: number }) : undefined;
      const st = touchState({ dept: s("dept") ?? "", doc: s("doc") ?? "" }, { opened: b.opened === true, seen: b.seen === true, pin: typeof b.pin === "boolean" ? b.pin : undefined, place: place && Number.isFinite(place.scroll) ? { section: place.section, scroll: place.scroll } : undefined });
      return NextResponse.json({ ok: true, state: st });
    }
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
