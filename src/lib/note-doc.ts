// A notes document: a ticket's notes, or the day's standup. The text is pieces
// ("> source" line, trail, body, <!--/piece-->) and your own cells
// (<!--cell id--> … <!--/cell-->), numbered together on the page. These are the
// edits both kinds share; each route loads its document, applies one, saves it.
// Pure: no fs, safe to import anywhere on the server.
export type NotesText = { text: string; updated_at: string };
export type TrashItem = { text: string; removed_at: string };
export type NoteResult = { notes?: NotesText; trash?: TrashItem[]; cell?: string; dup?: boolean; error?: string; status?: number };

export const NOTE_ACTIONS = new Set(["note_set", "note_cell", "note_cell_set", "note_entry_delete", "note_entry_set", "note_entry_move", "note_append"]);

// The numbered entries, in order: a piece from its "> " line to <!--/piece-->, a cell from <!--cell to <!--/cell-->.
export function noteEntries(lines: string[]) {
  const es: { start: number; end: number }[] = []; let open: { start: number; kind: "piece" | "cell" } | null = null;
  lines.forEach((l, i) => {
    const x = l.trim();
    if (!open && /^<!--cell \S+-->$/.test(x)) open = { start: i, kind: "cell" };
    else if (!open && /^> /.test(l)) open = { start: i, kind: "piece" };
    else if (open && ((open.kind === "piece" && x === "<!--/piece-->") || (open.kind === "cell" && x === "<!--/cell-->"))) { es.push({ start: open.start, end: i }); open = null; }
  });
  return es;
}
export const tidy = (x: string) => x.replace(/\n{3,}/g, "\n\n").trim() + "\n";
// A piece's own lines can't be mistaken for structure: markers stripped, quotes protected.
export const safeBody = (v: string) => v.replace(/<!--\/?(cell|piece|trail)[^>]*-->/g, "").replace(/^> /gm, ">​ ").trim();

// Apply one edit. `claim` makes a deck press act once however many windows sent it.
export function applyNoteAction(doc: NotesText | undefined, trash: TrashItem[] | undefined, body: Record<string, unknown>, now: string, claim: (id: string) => boolean): NoteResult {
  const text = doc?.text ?? ""; const lines = text.split("\n");
  const once = () => !!body.press && !claim(String(body.press));
  switch (body.action) {
    case "note_set": return { notes: { text: String(body.text ?? ""), updated_at: now } };
    // A cell of your own above or below entry `at` (0 = the end), optionally starting with text (a dropped file).
    case "note_cell": {
      if (once()) return { dup: true };
      const cid = `c_${Date.now().toString(36)}`;
      const block = ["<!--cell " + cid + "-->", String(body.text ?? "").replace(/<!--\/?(cell|piece)[^>]*-->/g, "").trim(), "<!--/cell-->"];
      const es = noteEntries(lines); const at = Math.max(0, Math.min(es.length, Number(body.at) || 0)); const e = at ? es[at - 1] : null;
      if (!e) lines.push("", ...block); else if (body.where === "above") lines.splice(e.start, 0, ...block, ""); else lines.splice(e.end + 1, 0, "", ...block);
      return { notes: { text: lines.join("\n"), updated_at: now }, cell: cid };
    }
    // Remove entry `at`; a copy goes to the trash (last 50).
    case "note_entry_delete": {
      if (once()) return { dup: true };
      const e = noteEntries(lines)[(Number(body.at) || 0) - 1]; if (!e) return { error: "no such entry", status: 404 };
      const block = lines.slice(e.start, e.end + 1).join("\n"); lines.splice(e.start, e.end - e.start + 1);
      return { notes: { text: tidy(lines.join("\n")), updated_at: now }, trash: [...(trash ?? []), { text: block, removed_at: now }].slice(-50) };
    }
    // Replace entry `at`'s text; a piece keeps its source line and trail.
    case "note_entry_set": {
      const e = noteEntries(lines)[(Number(body.at) || 0) - 1]; if (!e) return { error: "no such entry", status: 404 };
      const v = safeBody(String(body.text ?? "")); const isCell = /^<!--cell /.test(lines[e.start].trim());
      const head = isCell ? 1 : (/^<!--trail /.test((lines[e.start + 1] ?? "").trim()) ? 2 : 1);
      lines.splice(e.start + head, e.end - (e.start + head), ...(isCell ? [v] : ["", v]));
      return { notes: { text: tidy(lines.join("\n")), updated_at: now } };
    }
    // Move entry `from` to just below entry `to` (0 = the top), counted before the move.
    case "note_entry_move": {
      const from = Number(body.from) || 0, to = Number(body.to); const e = noteEntries(lines)[from - 1];
      if (!e || !Number.isInteger(to) || to < 0) return { error: "bad move", status: 400 };
      if (to === from || to === from - 1) return { notes: doc };
      const block = lines.slice(e.start, e.end + 1); lines.splice(e.start, e.end - e.start + 1);
      const rest = noteEntries(lines); const below = to > from ? to - 1 : to;
      if (below <= 0) lines.splice(rest[0]?.start ?? 0, 0, ...block, ""); else { const after = rest[Math.min(below, rest.length) - 1]; lines.splice(after.end + 1, 0, "", ...block); }
      return { notes: { text: tidy(lines.join("\n")), updated_at: now } };
    }
    // One cell's text replaced in place, so two windows can't save over each other.
    case "note_cell_set": {
      const cid = String(body.cell ?? ""); if (!/^c_[a-z0-9]+$/.test(cid)) return { error: "bad cell", status: 400 };
      const v = String(body.text ?? "").replace(/<!--\/?cell[^>]*-->/g, ""); const re = new RegExp(`(<!--cell ${cid}-->\\n)[\\s\\S]*?\\n?(<!--/cell-->)`);
      if (!re.test(text)) return { error: "cell not found", status: 404 };
      return { notes: { text: text.replace(re, (_m, a, b) => `${a}${v}\n${b}`), updated_at: now } };
    }
    // A copy of an entry from elsewhere (a ticket's notes) added at the end, as a
    // piece headed by where it came from. Once per deck press.
    case "note_append": {
      if (once()) return { dup: true };
      const v = safeBody(String(body.text ?? "")); if (!v) return { error: "nothing to add", status: 400 };
      const src = String(body.src ?? "Noted").replace(/[\n\r]+/g, " ").slice(0, 160);
      const trail = body.trail && typeof body.trail === "object" ? `<!--trail ${JSON.stringify(body.trail).replace(/--/g, "\\u002d\\u002d")}-->\n` : "";
      return { notes: { text: tidy(`${text.trimEnd()}\n\n> ${src}\n${trail}\n${v}\n<!--/piece-->`), updated_at: now } };
    }
  }
  return { error: "unknown action", status: 400 };
}
