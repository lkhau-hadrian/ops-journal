// Every ticket's notes as dated entries, for the Notes page and the standup.
// A piece is dated by when you noted it (its trail); one of your own notes by
// when you made it (its cell id). Both pages read from here. Server-only.
import { listProjects, listTickets } from "./store.ts";
import type { NoteTrail, Ticket } from "./types.ts";

export type NoteEntry = {
  ticket: string; n: number; kind: "piece" | "cell";
  title: string; body: string; at: string; trail: NoteTrail | null; highlights: string[];
};
export type NotesTicket = { id: string; title: string; project: string | null; color: string | null; status: string; entries: NoteEntry[]; last: string };

const TRAIL = /^<!--trail (.*)-->$/;
const CELL = /^<!--cell c_([a-z0-9]+)-->$/;

export function entriesOf(t: Ticket): NoteEntry[] {
  const lines = (t.notes?.text ?? "").split("\n"); const out: NoteEntry[] = [];
  let cur: { kind: "piece" | "cell"; src: string; trail: NoteTrail | null; at: string; body: string[] } | null = null;
  const close = () => {
    if (!cur) return;
    const body = cur.body.join("\n").trim();
    const title = cur.kind === "cell" ? "Your note" : cur.trail?.title ?? (cur.src.split(" · ")[0] || "Noted");
    out.push({ ticket: t.id, n: out.length + 1, kind: cur.kind, title, body, at: cur.at, trail: cur.trail, highlights: [...body.matchAll(/==([^=\n]+)==/g)].map((m) => m[1]) });
    cur = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], x = l.trim();
    const cm = x.match(CELL);
    if (!cur && cm) { cur = { kind: "cell", src: "", trail: null, at: new Date(parseInt(cm[1], 36)).toISOString(), body: [] }; continue; }
    if (!cur && /^> /.test(l)) { cur = { kind: "piece", src: l.slice(2).trim(), trail: null, at: t.notes?.updated_at ?? "", body: [] }; continue; }
    if (!cur) continue;
    if (cur.kind === "piece" && TRAIL.test(x) && !cur.trail) { try { cur.trail = JSON.parse(x.match(TRAIL)![1]); cur.at = cur.trail!.noted_at || cur.at; } catch {} continue; }
    if ((cur.kind === "piece" && x === "<!--/piece-->") || (cur.kind === "cell" && x === "<!--/cell-->")) { close(); continue; }
    cur.body.push(l.replace(/^>​ /, "> "));
  }
  close();
  return out;
}

// Tickets that have notes, newest activity first.
export function notesIndex(): NotesTicket[] {
  const proj = Object.fromEntries(listProjects().map((p) => [p.id, p]));
  return listTickets()
    .map((t) => { const entries = entriesOf(t); const p = proj[t.project_id ?? ""]; return { id: t.id, title: t.title.replace(/\*\*/g, ""), project: p?.name ?? null, color: p?.color ?? null, status: t.status, entries, last: entries.reduce((a, e) => (e.at > a ? e.at : a), t.notes?.updated_at ?? "") }; })
    .filter((x) => x.entries.length > 0)
    .sort((a, b) => b.last.localeCompare(a.last));
}
