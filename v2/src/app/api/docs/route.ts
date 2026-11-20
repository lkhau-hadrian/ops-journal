import { NextResponse } from "next/server";
import { answerSuggestion, listDocs, newDoc, readState, readSuggestions, touchState, waitingAll } from "@/lib/docs";
import { deptName } from "@v2/lib/depts";
export const dynamic = "force-dynamic";

// Running docs (#108): every doc in ~/.ops/docs for the Docs tab's rail, with Recent, Pinned and
// the agents' "start a new doc?" cards.
export async function GET() {
  const docs = listDocs(), suggestions = readSuggestions();
  const names = Object.fromEntries([...new Set([...docs.map((d) => d.dept), ...suggestions.map((s) => s.dept)])].map((d) => [d, deptName(d)]));
  return NextResponse.json({ docs, names, state: readState(), suggestions, waiting: waitingAll().filter((w) => w.lannon).length }, { headers: { "Cache-Control": "no-store" } });
}

// POST, Lannon's actions from the rail:
//   { action: "new", dept, name?, title?, project? }      start a running doc (archives the one on that line)
//   { action: "suggestion", id, start }                    answer an agent's card
//   { action: "state", dept, doc, opened?, pin?, place? }  recent, pinned, where he left off
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "send JSON" }, { status: 400 });
  const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : undefined);
  try {
    if (b.action === "new") {
      const r = newDoc(s("dept") ?? "", { name: s("name"), title: s("title"), project: s("project") });
      return NextResponse.json({ ok: true, doc: r.doc, archived: r.archived?.id ?? null });
    }
    if (b.action === "suggestion") return NextResponse.json({ ok: true, doc: answerSuggestion(s("id") ?? "", b.start === true) });
    if (b.action === "state") {
      const place = b.place && typeof b.place === "object" ? (b.place as { section?: string; scroll: number }) : undefined;
      const st = touchState({ dept: s("dept") ?? "", doc: s("doc") ?? "" }, { opened: b.opened === true, pin: typeof b.pin === "boolean" ? b.pin : undefined, place: place && Number.isFinite(place.scroll) ? { section: place.section, scroll: place.scroll } : undefined });
      return NextResponse.json({ ok: true, state: st });
    }
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
