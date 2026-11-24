// Adding to a running doc from the flow map (#108): which doc a seat points at, and what he
// typed (or an agent's reply) written as a section page. Pure and client-safe.
import type { ChapterId, DocRef, DocRow } from "@/lib/docs-types";
import { kitPage } from "../../../src/lib/doc-kit.ts";

/** What a seat on the map points the doc at: its department, and its project's epic when it has one. */
export type DocFor = { dept: string | null; epic?: string | null };

/**
 * The doc for a seat: its project's running doc, else its department's own. A seat whose
 * department has none gets null (the panel offers to start one). No seat: Legal's, the first.
 */
export function docFor(rail: { docs: DocRow[] }, f: DocFor | null): DocRef | null {
  const run = rail.docs.filter((d) => d.status === "running");
  const epic = f?.epic?.toLowerCase();
  const pick = f?.dept
    ? (epic ? run.find((d) => d.dept === f.dept && d.project?.toLowerCase() === epic) : undefined) ?? run.find((d) => d.dept === f.dept && d.id === f.dept) ?? run.find((d) => d.dept === f.dept && !d.project)
    : run.find((d) => d.dept === "legal" && d.id === "legal") ?? run[0] ?? rail.docs[0];
  return pick ? { dept: pick.dept, doc: pick.id } : null;
}

/**
 * The chapter pre-picked in the preview, from what's being added: a question or something
 * waiting on someone is Open and next, a decision is Decisions, an agent's report of a change
 * is What changed, and his own words otherwise are Meetings and notes. He can change it.
 */
export function pickChapter(text: string, from: string): ChapterId {
  if (/\?\s*$|\b(waiting on|waits on|blocked|open question|risk)\b/i.test(text.trim())) return "open";
  if (/\b(decided|decision|we agreed|approved)\b/i.test(text)) return "decisions";
  return /reply$/.test(from) && /\b(merged|shipped|fixed|changed|PR #?\d+)\b/i.test(text) ? "changes" : "notes";
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A title from the first line: the line itself when short, else its first sentence, else its first words. */
export const titleFrom = (text: string) => {
  const first = text.trim().split("\n").find((l) => l.trim())?.replace(/^#+\s*|\*\*|`/g, "").trim() ?? "Note";
  if (first.length <= 70) return first.replace(/[.:]$/, "");
  const sentence = /^(.{12,70}?)[.:!?](\s|$)/.exec(first)?.[1];
  return sentence ?? `${first.slice(0, 67).replace(/\s+\S*$/, "")}…`;
};
/** His words (or an agent's reply) as a section page in the doc's own look: paragraphs, lists, bold, keys. */
export function sectionFrom(title: string, text: string, from: string, images: string[] = []): string {
  const inline = (t: string) => esc(t).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\b([A-Z][A-Z0-9]+-\d+)\b/g, '<span class="key">$1</span>');
  const blocks: string[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { blocks.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join("")}</ul>`); list = []; } };
  const lines = text.trim().split("\n");
  // The first line is dropped from the body only when the whole of it became the title.
  const body = lines[0] && lines[0].replace(/^#+\s*|\*\*|`/g, "").trim().replace(/[.:]$/, "") === title ? lines.slice(1) : lines;
  for (const raw of body) {
    const l = raw.trim();
    const li = /^[-*•]\s+(.*)$/.exec(l) ?? /^\d+[.)]\s+(.*)$/.exec(l);
    if (li) { list.push(li[1]); continue; }
    flush();
    if (!l) continue;
    const h = /^#{1,3}\s+(.*)$/.exec(l);
    blocks.push(h ? `<h2>${inline(h[1])}</h2>` : `<p>${inline(l)}</p>`);
  }
  flush();
  const when = new Date().toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const shots = images.map((src) => `<figure><img src="${esc(src)}" alt="Screenshot"></figure>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
:root{--ink:#16181d;--muted:#5b6270;--rule:#e3e6eb;--accent:#13497d;--accent-soft:#e2f1ff;--code-bg:#f4f6f9;--bg:#fff}
@media (prefers-color-scheme: dark){:root{--ink:#e6ebf3;--muted:#aeb8c8;--rule:#2a3344;--accent:#70b8fd;--accent-soft:#1b2a44;--code-bg:#1b2230;--bg:#0f141d}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 -apple-system,system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:40px 32px 48px}
.k{margin:0 0 10px;font:600 12px/1.3 ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
h1{margin:0 0 18px;font-size:34px;line-height:1.1;letter-spacing:-.01em}
h2{margin:28px 0 8px;font-size:20px}
p,li{margin:0 0 10px}ul{padding-left:22px;margin:0 0 14px}
strong{font-weight:650}code{font:14px ui-monospace,Menlo,monospace;background:var(--code-bg);padding:0 4px}
.key{font:600 13px ui-monospace,Menlo,monospace;background:var(--accent-soft);color:var(--accent);padding:1px 5px}
figure{margin:18px 0}img{max-width:100%;border:1px solid var(--rule)}
</style></head><body><main><p class="k">${esc(from)} · ${esc(when)}</p><h1>${esc(title)}</h1>${blocks.join("\n")}${shots}</main></body></html>`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const inlineOf = (t: string) => esc(t).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\b([A-Z][A-Z0-9]+-\d+)\b/g, '<span class="key">$1</span>');
/** A note's lines as card blocks: paragraphs and lists, as he wrote them. */
const blocksOf = (lines: string[]) => {
  const out: string[] = []; let list: string[] = [];
  const flush = () => { if (list.length) { out.push(`<ul>${list.map((l) => `<li>${inlineOf(l)}</li>`).join("")}</ul>`); list = []; } };
  for (const raw of lines) { const l = raw.trim(), li = /^[-*•]\s+(.*)$/.exec(l) ?? /^\d+[.)]\s+(.*)$/.exec(l); if (li) { list.push(li[1]); continue; } flush(); if (l) out.push(`<p>${inlineOf(l)}</p>`); }
  flush();
  return out.join("");
};

/**
 * Sticky notes as one Meetings-and-notes page, his words as they are (#128): titled from the
 * first note's first line (or a meeting's title, #126), dated, one "In plain words" card per note
 * (its first line in bold, the rest below). No model in between. `facts` replaces Added and From.
 */
export function notesSection(texts: string[], from: string, now = new Date(), opts: { title?: string; facts?: [string, string][] } = {}): { title: string; html: string; line: string } {
  const notes = texts.map((t) => t.trim()).filter(Boolean);
  if (!notes.length) throw new Error("the note is empty");
  const title = opts.title?.trim() || titleFrom(notes[0]);
  const h = now.getHours(), day = `${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;
  const clock = `${day}, ${h % 12 || 12}:${String(now.getMinutes()).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
  const cards = notes.map((t) => { const [first, ...rest] = t.split("\n"); return `<div class="panel plain"><p class="eyebrow">In plain words</p><p><b>${inlineOf(first.replace(/^#+\s*/, "").trim())}</b></p>${blocksOf(rest)}</div>`; });
  const rest = notes[0].split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim();
  const line = notes.length > 1 ? `${notes.length} notes: ${notes.map((t) => titleFrom(t)).join(" · ")}` : opts.title ? titleFrom(notes[0]) : rest || title;
  const html = kitPage({ title, eyebrow: `Meetings and notes · ${day}`, facts: [...(opts.facts ?? [["Added", clock], ["From", from]]), ...(notes.length > 1 ? [["Notes", String(notes.length)] as [string, string]] : [])], body: `<section><h2>${notes.length > 1 ? "The notes" : "The note"}</h2><div class="changes">${cards.join("")}</div></section>` });
  return { title, html, line: line.length > 180 ? `${line.slice(0, 177).replace(/\s+\S*$/, "")}…` : line };
}
