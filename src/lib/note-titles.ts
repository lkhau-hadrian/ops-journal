// Titles for noted pieces: three words or fewer saying what a piece is about,
// written by `claude -p` from the piece and its trail (the ticket's goal and the
// question that led to the reply). They replace the reply's section name ("What
// I checked", "Claude") on the notes page. Stored on the trail as `title`.
// Server-only. Runs after a Note press without holding up the press.
import { execFile } from "node:child_process";
import { extractJson } from "./claude";
import { getTicket, saveTicket } from "./store";
import type { NoteTrail } from "./types";

const TRAIL = /^<!--trail (.*)-->$/;
const enc = (t: NoteTrail) => `<!--trail ${JSON.stringify(t).replace(/--/g, "\\u002d\\u002d")}-->`;
// The trail's identity: which reply, noted when. Survives edits elsewhere in the notes.
const keyOf = (t: NoteTrail) => `${t.reply?.id ?? ""}|${t.noted_at}`;

type Piece = { trail: NoteTrail; body: string };
function piecesOf(text: string): Piece[] {
  const out: Piece[] = []; let cur: Piece | null = null;
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (/^> /.test(line)) { cur = null; continue; }
    if (TRAIL.test(l)) { try { cur = { trail: JSON.parse(l.match(TRAIL)![1]), body: "" }; out.push(cur); } catch { cur = null; } continue; }
    if (l === "<!--/piece-->") { cur = null; continue; }
    if (cur) cur.body += line + "\n";
  }
  return out;
}

function ask(prompt: string): Promise<string | null> {
  const env = { ...process.env }; delete env.CLAUDECODE; delete env.CLAUDE_CODE_SESSION_ID;
  delete env.OPS_LAUNCH_TICKET; delete env.OPS_LAUNCH_JIRA; delete env.OPS_LAUNCH_SUB; env.OPS_NO_BIND = "1"; // never re-bind from a headless run
  return new Promise((res) => execFile("claude", ["-p", prompt, "--output-format", "text"], { env, timeout: 120000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => res(err ? null : out)));
}

let running: Promise<void> | null = null;
// Title every piece on this ticket that has a trail and no title yet. One call for all of them.
export function titleNotes(ticketId: string): Promise<void> {
  const go = async () => {
    const t0 = getTicket(ticketId); if (!t0?.notes?.text) return;
    const todo = piecesOf(t0.notes.text).filter((p) => !p.trail.title && p.body.trim());
    if (!todo.length) return;
    const list = todo.map((p, i) => `#${i + 1}
GOAL: ${p.trail.goal ?? "(none)"}
THEY ASKED: ${(p.trail.asked?.text ?? "(unknown)").replace(/\s+/g, " ").slice(0, 400)}
SECTION IT CAME FROM: ${p.trail.section ?? "(none)"}
PIECE: ${p.body.replace(/<!--.*?-->/g, "").replace(/\s+/g, " ").trim().slice(0, 700)}`).join("\n\n");
    const prompt = `Each item below is a piece of an assistant's reply that Lannon saved into his notes, with the goal of the work and the question he asked that led to it. Give each piece a title of one to three words that says what the piece is about, so he can tell pieces apart at a glance in a list. The title must be a complete phrase on its own: never end on "and", "or", "per", "for", "so", "to", "of", "with" or "the". Two pieces about different things must get different titles. Use his plain words where they fit. No generic titles like "Summary", "Update", "What I checked", "Details". No punctuation at the end. Sentence case.

Return only JSON: {"titles": ["...", "..."]} with one title per item, in order.

${list}`;
    const raw = await ask(prompt); const j = raw ? extractJson(raw) : null;
    // Over three words means the model ignored the rule: drop it and retry on the next press, never cut it mid-phrase.
    const titles = Array.isArray(j?.titles) ? (j!.titles as unknown[]).map((x) => String(x).trim().replace(/[.,;:!?]+$/, "")).map((x) => (x.split(/\s+/).length <= 3 && !/\b(and|or|per|for|so|to|of|with|the)$/i.test(x) && !/^(none|null|untitled|n\/a)$/i.test(x) ? x : "")) : [];
    if (titles.length !== todo.length) { console.error(`note titles: got ${titles.length} for ${todo.length}`); return; }
    const want = new Map<string, string>(); todo.forEach((p, i) => { if (titles[i]) want.set(keyOf(p.trail), titles[i]); });
    // Write into the latest text, so a Note press or typing during the call is kept.
    const t = getTicket(ticketId); if (!t?.notes?.text) return;
    t.notes.text = t.notes.text.split("\n").map((line) => {
      const m = line.trim().match(TRAIL); if (!m) return line;
      try { const tr = JSON.parse(m[1]) as NoteTrail; const title = want.get(keyOf(tr)); return title && !tr.title ? enc({ ...tr, title }) : line; } catch { return line; }
    }).join("\n");
    saveTicket(t);
  };
  // One at a time: a second press while titling waits, then titles whatever is still untitled.
  running = (running ?? Promise.resolve()).then(go, go).finally(() => {});
  return running;
}
