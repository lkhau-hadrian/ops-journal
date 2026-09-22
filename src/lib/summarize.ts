// Bubble previews. Every turn in the conversation view shows a one-line preview
// the way a text from a good friend reads; click it for the full text. The
// previews are narrative, so the model writes them; they are cached per session
// under ~/.ops/summaries/<session_id>.json and never rewritten once set.
import fs from "node:fs";
import { askClaude, extractJson } from "./claude.ts";
import { transcriptTurns, type Turn } from "./harvest.ts";
import { readSummaries, writeSummaries } from "./store.ts";
import type { Segment, Ticket } from "./types.ts";

export const PREVIEW_MIN_CHARS = 120; // shorter turns are shown as-is
const BATCH = 24;

export function needsPreview(t: Turn) {
  return t.text.replace(/\s+/g, " ").trim().length > PREVIEW_MIN_CHARS;
}

const VOICE = `You write the one-line preview shown under each message in a chat log, the way a text from a good friend reads. The friend is a stand-up person: polite, easy to get along with, smart, and concise. Plain words, warm but direct, no fluff, no cheerleading, no emojis.

Rules:
- One sentence, two at most, under 140 characters.
- Write in first person as the sender. For "you" messages, speak as the person who typed them ("Asked for the nexus issues in my sidebar"). For "claude" messages, speak as Claude ("Pulled your four nexus issues in as tickets; typecheck is clean").
- Keep the ticket ids, numbers, file names, and decisions that matter. Drop the rest.
- Say what happened or what was asked, not how it felt.
- EVERY "claude" preview has exactly one phrase wrapped in **double asterisks**; "you" previews get NO marks, ever: the verb and outcome ("**Pulled your four nexus issues** in as tickets", "typecheck **is clean**", "**Lint passed**", "**Blocked on Sean** for the scope"). Short lines are not exempt: "**Typecheck passed.**", "**Diff is now clean.**". Never the whole line when the line is longer than the phrase.
- Return strict JSON only: {"<id>": "<preview>", ...} with exactly one key per message id given. Nothing else.`;

function previewsFor(turns: Turn[]): Record<string, string> {
  const block = turns.map((t) => {
    const tools = Object.entries(t.tools.reduce((a, x) => ({ ...a, [x.name]: (a[x.name] ?? 0) + 1 }), {} as Record<string, number>)).map(([n, c]) => `${n}${c > 1 ? "×" + c : ""}`).join(", ");
    return `[${t.id}] ${t.role === "user" ? "you" : "claude"}: ${t.text.replace(/\s+/g, " ").slice(0, 1800)}${tools ? ` (tools: ${tools})` : ""}`;
  }).join("\n\n");
  const raw = askClaude(`${VOICE}\n\nMESSAGES:\n${block}`, 120000);
  const j = raw ? extractJson(raw) : null;
  const out: Record<string, string> = {};
  if (!j) return out;
  for (const t of turns) { const v = j[t.id]; if (typeof v === "string" && v.trim()) out[t.id] = v.trim().slice(0, 220); }
  return out;
}

// Write previews for every long turn in this segment that has none yet.
export function summarizeSegment(seg: Segment, opts: { max?: number } = {}): number {
  if (!seg.session_id || !seg.session_ref || !fs.existsSync(seg.session_ref)) return 0;
  const have = readSummaries(seg.session_id);
  const todo = transcriptTurns(seg.session_ref, seg.started_at, seg.ended_at).filter((t) => needsPreview(t) && !have[t.id]);
  const limit = opts.max ?? 96;
  let written = 0;
  for (let i = 0; i < todo.length && written < limit; i += BATCH) {
    const got = previewsFor(todo.slice(i, i + BATCH));
    for (const [id, text] of Object.entries(got)) have[id] = { text, at: new Date().toISOString() };
    written += Object.keys(got).length;
    if (Object.keys(got).length) writeSummaries(seg.session_id, have);
  }
  return written;
}

export function summarizeTicket(t: Ticket, opts: { max?: number } = {}): number {
  let n = 0;
  for (const seg of t.segments) n += summarizeSegment(seg, opts);
  return n;
}
