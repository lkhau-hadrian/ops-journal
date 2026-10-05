import { NextResponse } from "next/server";
import { createProject, findProject, getTicket, logEvent, now, runningSegment, saveTicket } from "@/lib/store";
import { claim } from "@/lib/pad";
import { titleNotes } from "@/lib/note-titles";
import { commitsSince, gitInfo, transcriptTurns, usageBetween } from "@/lib/harvest";
import { attachImages } from "@/lib/attachments";
import type { NoteTrail, Ticket } from "@/lib/types";
import fs from "node:fs";
import { addChange, harvestRepo, resolveFlags } from "@/lib/repo";
export const dynamic = "force-dynamic";

// The full turn behind a starred line, read from the ticket's transcripts. The
// desk only holds one-line previews, so the copy kept on star comes from here.
// The numbered entries in the notes, in order, as the notes page counts them: a
// piece runs from its "> " line to <!--/piece-->, a cell from <!--cell to <!--/cell-->.
function noteEntries(lines: string[]) {
  const es: { start: number; end: number }[] = []; let open: { start: number; kind: "piece" | "cell" } | null = null;
  lines.forEach((l, i) => {
    const x = l.trim();
    if (!open && /^<!--cell \S+-->$/.test(x)) open = { start: i, kind: "cell" };
    else if (!open && /^> /.test(l)) open = { start: i, kind: "piece" };
    else if (open && ((open.kind === "piece" && x === "<!--/piece-->") || (open.kind === "cell" && x === "<!--/cell-->"))) { es.push({ start: open.start, end: i }); open = null; }
  });
  return es;
}
const tidy = (x: string) => x.replace(/\n{3,}/g, "\n\n").trim() + "\n";

// The trail behind a reply: the reply itself and the prompt you sent before it,
// read from the ticket's transcripts. A reply with no prompt in the window keeps
// asked as null rather than guessing.
function trailOf(t: Ticket, replyId: string | null, section: string | null): NoteTrail {
  const goal = t.star?.task?.replace(/\*\*/g, "") ?? null;
  const base: NoteTrail = { ticket: t.id, goal, asked: null, reply: null, section, noted_at: now() };
  if (!replyId) return base;
  const prevEnd = (s: { started_at: string }) => t.segments.filter((x) => x.ended_at && x.ended_at <= s.started_at).map((x) => x.ended_at!).sort().at(-1) ?? null;
  for (const s of t.segments) {
    if (!s.session_ref || !fs.existsSync(s.session_ref)) continue;
    const turns = transcriptTurns(s.session_ref, s.started_at, s.ended_at, prevEnd(s));
    const i = turns.findIndex((x) => x.id === replyId); if (i < 0) continue;
    const u = turns.slice(0, i).findLast((x) => x.role === "user");
    const r = turns[i];
    return { ...base, reply: { id: r.id, ts: r.ts, summary: r.text.split("\n").find((l) => l.trim())?.replace(/\*\*/g, "").slice(0, 200) ?? null }, asked: u ? { id: u.id, ts: u.ts, text: u.text.slice(0, 600) } : null };
  }
  return base;
}

function findTurn(t: Ticket, turnId: string) {
  const prevEnd = (s: { started_at: string }) => t.segments.filter((x) => x.ended_at && x.ended_at <= s.started_at).map((x) => x.ended_at!).sort().at(-1) ?? null;
  for (const s of t.segments) {
    if (!s.session_ref || !fs.existsSync(s.session_ref)) continue;
    const u = transcriptTurns(s.session_ref, s.started_at, s.ended_at, prevEnd(s)).find((x) => x.id === turnId);
    if (u) return attachImages(t, [u])[0];
  }
  return null;
}

// POST { action: "stop" | "close" | "reopen" | "move" | "save", project?: string, turn_id?: string }
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = getTicket(id);
  if (!t) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = await req.json();
  const seg = runningSegment(t);
  const finalize = (reason: "app" | "close") => {
    if (!seg) return;
    seg.ended_at = now(); seg.stop_reason = reason;
    if (seg.cwd) { seg.git_end_sha = gitInfo(seg.cwd).sha; seg.commits = commitsSince(seg.cwd, seg.started_at, seg.ended_at); }
    if (seg.session_ref && fs.existsSync(seg.session_ref)) seg.usage = usageBetween(seg.session_ref, seg.started_at, seg.ended_at);
    harvestRepo(t, seg);
    addChange(t, { ts: seg.ended_at, kind: reason === "close" ? "close" : "stop", text: `${reason === "close" ? "closed" : "stopped"} from app · ${seg.usage?.turns ?? 0} turns · ${seg.commits.length} commits`, ref: `${seg.id}:end`, segment_id: seg.id });
    logEvent({ ts: seg.ended_at, type: "ticket.stop", ticket_id: t.id, data: { segment_id: seg.id, via: "app" } });
  };
  switch (body.action) {
    case "stop": finalize("app"); break;
    case "close": finalize("close"); t.status = "closed"; t.closed_at = now(); logEvent({ ts: t.closed_at, type: "ticket.close", ticket_id: t.id }); break;
    case "reopen": t.status = "open"; t.closed_at = null; logEvent({ ts: now(), type: "ticket.reopen", ticket_id: t.id }); break;
    case "move": {
      const p = body.project ? (findProject(body.project) ?? createProject(body.project)) : null;
      t.project_id = p?.id ?? null; logEvent({ ts: now(), type: "ticket.move", ticket_id: t.id, project_id: p?.id }); break;
    }
    case "resolve": t.waiting_on = t.waiting_on.filter((w) => w !== body.item); break;
    case "resolve_flag": resolveFlags(t, [body.id], "manual"); break;
    case "sync": harvestRepo(t, seg); break;
    // Star or unstar one line. The body carries the copy to keep; unstarring needs only the id.
    case "save": {
      const list = t.saved ?? [];
      const i = list.findIndex((x) => x.turn_id === body.turn_id);
      if (i >= 0) list.splice(i, 1);
      else {
        const u = body.turn_id ? findTurn(t, String(body.turn_id)) : null;
        if (!u) return NextResponse.json({ error: "turn not found in this ticket's transcripts" }, { status: 404 });
        list.push({ turn_id: u.id, role: u.role === "user" ? "you" : "claude", ts: u.ts, text: u.text, ...(u.images?.length ? { images: u.images } : {}), saved_at: now() });
      }
      t.saved = list; break;
    }
    // Reorder saved lines: the body lists turn ids in the new order. Ids not named keep their place at the end.
    case "save_order": {
      const ids: string[] = Array.isArray(body.order) ? body.order.map(String) : [];
      const list = t.saved ?? []; const by = new Map(list.map((x) => [x.turn_id, x]));
      t.saved = [...ids.flatMap((id) => by.get(id) ?? []), ...list.filter((x) => !ids.includes(x.turn_id))]; break;
    }
    // Add a piece of a reply to the end of the notes. The press id makes it once
    // per Stream Deck press, however many windows heard it.
    case "note_add": {
      if (body.press && !claim(String(body.press))) return NextResponse.json({ ok: true, dup: true });
      // A piece's own lines can't be mistaken for note structure: markers are stripped,
      // and a quote line gets a zero-width space after ">" so it's never a source line.
      const piece = String(body.text ?? "").replace(/<!--\/?(cell|piece|trail)[^>]*-->/g, "").replace(/^> /gm, ">\u200b ").trim();
      if (!piece) return NextResponse.json({ error: "nothing to add" }, { status: 400 });
      const head = `> ${[body.where, body.ts].filter(Boolean).join(" · ")}`.trimEnd();
      const trail = trailOf(t, body.reply ? String(body.reply) : null, body.section ? String(body.section) : null);
      const prev = (t.notes?.text ?? "").replace(/\s+$/, "");
      t.notes = { text: `${prev}${prev ? "\n\n" : ""}${head === ">" ? "> Noted" : head}\n<!--trail ${JSON.stringify(trail).replace(/--/g, "\\u002d\\u002d")}-->\n\n${piece}\n<!--/piece-->\n`, updated_at: now() }; break;
    }
    // The notes page saves what you typed, whole.
    case "note_set": t.notes = { text: String(body.text ?? ""), updated_at: now() }; break;
    // A cell of your own, empty, at the same level as the pieces: above or below
    // entry number `at` (1-based, counting pieces and cells alike), so it takes
    // that number and everything after moves down one. Once per deck press.
    case "note_cell": {
      if (body.press && !claim(String(body.press))) return NextResponse.json({ ok: true, dup: true });
      const cid = `c_${Date.now().toString(36)}`;
      // A cell can start with text: a screenshot dropped between entries arrives as its markdown.
      const start = String(body.text ?? "").replace(/<!--\/?(cell|piece)[^>]*-->/g, "").trim();
      const block = ["<!--cell " + cid + "-->", start, "<!--/cell-->"];
      const lines = (t.notes?.text ?? "").split("\n");
      const entries = noteEntries(lines);
      const at = Math.max(0, Math.min(entries.length, Number(body.at) || 0)); const e = at ? entries[at - 1] : null;
      if (!e) lines.push("", ...block);
      else if (body.where === "above") lines.splice(e.start, 0, ...block, "");
      else lines.splice(e.end + 1, 0, "", ...block);
      t.notes = { text: lines.join("\n"), updated_at: now() };
      saveTicket(t);
      return NextResponse.json({ ok: true, cell: cid, ticket: t });
    }
    // Remove entry `at` (a piece or a cell), once per press. A copy goes to the
    // ticket's notes trash, so a removal can be undone by hand.
    case "note_entry_delete": {
      if (body.press && !claim(String(body.press))) return NextResponse.json({ ok: true, dup: true });
      const lines = (t.notes?.text ?? "").split("\n"); const e = noteEntries(lines)[(Number(body.at) || 0) - 1];
      if (!e) return NextResponse.json({ error: "no such entry" }, { status: 404 });
      const block = lines.slice(e.start, e.end + 1).join("\n");
      lines.splice(e.start, e.end - e.start + 1);
      t.notes = { text: tidy(lines.join("\n")), updated_at: now() };
      t.notes_trash = [...(t.notes_trash ?? []), { text: block, removed_at: now() }].slice(-50);
      break;
    }
    // Replace the text of entry `at` (a piece or one of your notes) with what you
    // edited in the preview. A piece keeps its source line and trail; only the
    // body between them and its end marker changes.
    case "note_entry_set": {
      const lines = (t.notes?.text ?? "").split("\n"); const e = noteEntries(lines)[(Number(body.at) || 0) - 1];
      if (!e) return NextResponse.json({ error: "no such entry" }, { status: 404 });
      const v = String(body.text ?? "").replace(/<!--\/?(cell|piece|trail)[^>]*-->/g, "").replace(/^> /gm, ">\u200b ").trim();
      const isCell = /^<!--cell /.test(lines[e.start].trim());
      const head = isCell ? 1 : (/^<!--trail /.test((lines[e.start + 1] ?? "").trim()) ? 2 : 1);
      lines.splice(e.start + head, e.end - (e.start + head), ...(isCell ? [v] : ["", v]));
      t.notes = { text: tidy(lines.join("\n")), updated_at: now() };
      break;
    }
    // Move entry `from` to just below entry `to` (0 = the top), counted before the move.
    case "note_entry_move": {
      const lines = (t.notes?.text ?? "").split("\n"); const from = Number(body.from) || 0, to = Number(body.to);
      const e = noteEntries(lines)[from - 1];
      if (!e || !Number.isInteger(to) || to < 0) return NextResponse.json({ error: "bad move" }, { status: 400 });
      if (to === from || to === from - 1) break;
      const block = lines.slice(e.start, e.end + 1);
      lines.splice(e.start, e.end - e.start + 1);
      const rest = noteEntries(lines); const below = to > from ? to - 1 : to;
      if (below <= 0) lines.splice(rest[0]?.start ?? 0, 0, ...block, "");
      else { const after = rest[Math.min(below, rest.length) - 1]; lines.splice(after.end + 1, 0, "", ...block); }
      t.notes = { text: tidy(lines.join("\n")), updated_at: now() };
      break;
    }
    // The text of one of your cells, replaced in place. Only that cell changes,
    // so two open windows can't save over each other's notes.
    case "note_cell_set": {
      const cid = String(body.cell ?? ""); if (!/^c_[a-z0-9]+$/.test(cid)) return NextResponse.json({ error: "bad cell" }, { status: 400 });
      const v = String(body.text ?? "").replace(/<!--\/?cell[^>]*-->/g, "");
      const text = t.notes?.text ?? ""; const re = new RegExp(`(<!--cell ${cid}-->\\n)[\\s\\S]*?\\n?(<!--/cell-->)`);
      if (!re.test(text)) return NextResponse.json({ error: "cell not found" }, { status: 404 });
      t.notes = { text: text.replace(re, (_m, a, b) => `${a}${v}\n${b}`), updated_at: now() }; break;
    }
    // Title any pieces still without one (pieces noted before titles existed).
    case "note_titles": break;
    default: return NextResponse.json({ error: "unknown action" }, { status: 400 });
  }
  saveTicket(t);
  // A noted piece gets its short title in the background; the notes page picks it up on its next refresh.
  if (body.action === "note_add" || body.action === "note_titles") void titleNotes(t.id);
  return NextResponse.json({ ok: true, ticket: t });
}
