import { NextResponse } from "next/server";
import { claim } from "@/lib/pad";
import { NOTE_ACTIONS, applyNoteAction } from "@/lib/note-doc";
import { emptyStandup, isDate, readStandup, saveStandup } from "@/lib/standup";
export const dynamic = "force-dynamic";
// GET  /api/standup/notes[?date=YYYY-MM-DD]   that day's standup (today by default) as a notes document.
// POST /api/standup/notes   { action: note_cell | note_cell_set | note_entry_set | note_entry_move | note_entry_delete | note_set, … }
// The same edits a ticket's notes take, applied to today's standup.
const dayOf = (req: Request) => { const d = new URL(req.url).searchParams.get("date"); return isDate(d) ? d : undefined; };
export function GET(req: Request) { const s = readStandup(dayOf(req)); return NextResponse.json({ notes: s?.notes ?? null }); }
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const day = dayOf(req);
  // Sending a note to the standup before it's been generated starts today's standup with it.
  const s = readStandup(day) ?? (!day && body.action === "note_append" ? emptyStandup() : null);
  if (!s) return NextResponse.json({ error: day ? `no standup for ${day}` : "no standup today; generate one first" }, { status: 404 });
  if (!NOTE_ACTIONS.has(body.action)) return NextResponse.json({ error: "unknown action" }, { status: 400 });
  const r = applyNoteAction(s.notes, s.notes_trash, body, new Date().toISOString(), claim);
  if (r.dup) return NextResponse.json({ ok: true, dup: true });
  if (r.error) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
  if (r.notes) s.notes = r.notes; if (r.trash) s.notes_trash = r.trash;
  saveStandup(s);
  return NextResponse.json({ ok: true, notes: s.notes, cell: r.cell });
}
