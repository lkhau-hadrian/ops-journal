// Marks are a property of the store, not of the writer. The desk renders
// **double-asterisk** phrases as the violet layer a reader lands on in two
// seconds. Skills and the heartbeat are asked to mark as they write, but any
// story field or where-we-are that arrives flat is marked here on write, and
// `ops marks` backfills what is already stored. Server-only (spawns claude -p).
import { askClaude, extractJson } from "./claude.ts";
import type { Ticket } from "./types.ts";

export const hasMarks = (s: string | null | undefined) => !!s && /\*\*[^*]+\*\*/.test(s);
export const stripMarks = (s: string) => s.replace(/\*\*/g, "");

// The words must survive untouched: the marked text with its asterisks removed
// has to equal the original, whitespace-normalised. Anything else is rejected.
const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
const wellFormed = (s: string) => (s.match(/\*\*/g) ?? []).length % 2 === 0 && hasMarks(s) && !/\*\*\s*\*\*/.test(s);
export function accept(original: string, marked: unknown): string | null {
  if (typeof marked !== "string") return null;
  const m = marked.trim();
  if (!wellFormed(m) || !same(stripMarks(m), original)) return null;
  // Never the whole text as one mark.
  if (/^\*\*[^*]+\*\*$/.test(m) && original.split(/\s+/).length > 6) return null;
  return m;
}

const RULES = `You add emphasis marks to short passages for a reader who scans. In each passage wrap the two or three phrases that carry the meaning in **double asterisks**: the verb and the outcome (e.g. **could not find**, **passing typecheck, lint and e2e**, **waiting on Sean**, **not yet started**). A very short passage gets one mark. Never a whole sentence, never more than three marks, never the whole passage.

Do not change, add, remove, or reorder a single word or punctuation mark. Only insert ** pairs. If you change the words the result is thrown away.

Return strict JSON only: {"<id>": "<passage with marks>", ...} with exactly one key per id given. Nothing else.`;

// Mark several passages in one call. Returns only the ones that passed the guardrail.
export function markTexts(items: Record<string, string>, timeoutMs = 90000): Record<string, string> {
  const ids = Object.keys(items).filter((k) => items[k].trim() && !hasMarks(items[k]));
  if (!ids.length) return {};
  const block = ids.map((k) => `[${k}] ${items[k].replace(/\s+/g, " ").trim()}`).join("\n\n");
  const raw = askClaude(`${RULES}\n\nPASSAGES:\n${block}`, timeoutMs);
  const j = raw ? extractJson(raw) : null;
  const out: Record<string, string> = {};
  if (!j) return out;
  for (const k of ids) { const v = accept(items[k], j[k]); if (v) out[k] = v; }
  return out;
}

const STAR_FIELDS = ["situation", "task", "action", "result"] as const;
type StarField = typeof STAR_FIELDS[number];

// Two steps, so a slow claude call never clobbers a faster writer: plan the marks
// from one copy of the ticket, then apply them onto a fresh copy right before the
// save. A field is only overwritten if its words still match what was marked.
export function planMarks(t: Ticket): Record<string, string> {
  const todo: Record<string, string> = {};
  if (t.star) for (const k of STAR_FIELDS) if (t.star[k] && !hasMarks(t.star[k])) todo[`star.${k}`] = t.star[k];
  if (t.where_we_are && !hasMarks(t.where_we_are)) todo.where = t.where_we_are;
  return Object.keys(todo).length ? markTexts(todo) : {};
}

export function applyMarks(t: Ticket, got: Record<string, string>): string[] {
  const changed: string[] = [];
  for (const [k, v] of Object.entries(got)) {
    if (k === "where") { if (t.where_we_are && !hasMarks(t.where_we_are) && same(t.where_we_are, stripMarks(v))) { t.where_we_are = v; changed.push(k); } }
    else if (t.star) { const f = k.slice(5) as StarField; if (t.star[f] && !hasMarks(t.star[f]) && same(t.star[f], stripMarks(v))) { t.star[f] = v; changed.push(k); } }
  }
  if (changed.some((k) => k.startsWith("star.")) && t.star) t.star.updated_at = new Date().toISOString();
  return changed;
}

// Plan and apply on the same copy; for callers that own the ticket and save it themselves.
export function markTicket(t: Ticket): string[] { return applyMarks(t, planMarks(t)); }
