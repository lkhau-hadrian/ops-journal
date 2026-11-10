import { NextResponse } from "next/server";
import { createProject, findProject, getTicket, logEvent, now, runningSegment, runningSegments, saveTicket } from "@/lib/store";
import { claim } from "@/lib/pad";
import { NOTE_ACTIONS, applyNoteAction } from "@/lib/note-doc";
import { titleNotes } from "@/lib/note-titles";
import { commitsSince, gitInfo, transcriptTurns, usageBetween } from "@/lib/harvest";
import { attachImages } from "@/lib/attachments";
import type { NoteTrail, Ticket } from "@/lib/types";
import fs from "node:fs";
import { addChange, harvestRepo, resolveFlags } from "@/lib/repo";
export const dynamic = "force-dynamic";

// The full turn behind a starred line, read from the ticket's transcripts. The
// desk only holds one-line previews, so the copy kept on star comes from here.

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
  // Stop and close act on the whole ticket: every live session ends, one per window.
  const finalize = (reason: "app" | "close") => {
    for (const seg of runningSegments(t)) {
      seg.ended_at = now(); seg.stop_reason = reason;
      if (seg.cwd) { seg.git_end_sha = gitInfo(seg.cwd).sha; seg.commits = commitsSince(seg.cwd, seg.started_at, seg.ended_at); }
      if (seg.session_ref && fs.existsSync(seg.session_ref)) seg.usage = usageBetween(seg.session_ref, seg.started_at, seg.ended_at);
      harvestRepo(t, seg);
      addChange(t, { ts: seg.ended_at, kind: reason === "close" ? "close" : "stop", text: `${reason === "close" ? "closed" : "stopped"} from app · ${seg.usage?.turns ?? 0} turns · ${seg.commits.length} commits`, ref: `${seg.id}:end`, segment_id: seg.id });
      logEvent({ ts: seg.ended_at, type: "ticket.stop", ticket_id: t.id, data: { segment_id: seg.id, via: "app" } });
    }
  };
  // Edits to the notes document, shared with the standup (lib/note-doc.ts).
  if (NOTE_ACTIONS.has(body.action)) {
    const r = applyNoteAction(t.notes, t.notes_trash, body, now(), claim);
    if (r.dup) return NextResponse.json({ ok: true, dup: true });
    if (r.error) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
    if (r.notes) t.notes = r.notes; if (r.trash) t.notes_trash = r.trash;
    saveTicket(t);
    return NextResponse.json({ ok: true, ticket: t, notes: t.notes, cell: r.cell });
  }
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
    // Title any pieces still without one (pieces noted before titles existed).
    case "note_titles": break;
    default: return NextResponse.json({ error: "unknown action" }, { status: 400 });
  }
  saveTicket(t);
  // A noted piece gets its short title in the background; the notes page picks it up on its next refresh.
  if (body.action === "note_add" || body.action === "note_titles") void titleNotes(t.id);
  return NextResponse.json({ ok: true, ticket: t });
}
