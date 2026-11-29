// The write-up framework (#192): every ticket, project or department write-up is the same eight
// parts, always in PARTS order, each a <section data-part data-ink> in the running-doc look. A part
// with nothing in it is left out. Pure and client-safe.
import { chip, esc, kitPage } from "./doc-kit.ts";

/** The eight parts, in the one order every write-up uses. */
export const PARTS = [
  { id: "stands", title: "Where it stands", holds: "One word and one line." },
  { id: "needs", title: "Needs you", holds: "What waits on Lannon, with Done." },
  { id: "plan", title: "The plan of action", holds: "The steps and what waits on what." },
  { id: "design", title: "The system design", holds: "The parts, how they connect, and how a thing moves." },
  { id: "changes", title: "What changed", holds: "PRs and commits, facts from git." },
  { id: "decisions", title: "Decisions", holds: "From the decision log." },
  { id: "risks", title: "Risks and dates", holds: "From Jira." },
  { id: "score", title: "Scoreboard", holds: "The numbers." },
] as const;

export type PartId = (typeof PARTS)[number]["id"];
/** A part's contents: a status word (shown as a chip), a line beside it, then blocks as HTML. */
export type PartData = { status?: string; line?: string; html?: string };
export type Subject = { kind: "ticket" | "project" | "dept"; id: string };
export type Writeup = { subject: Subject; title?: string; parts: Partial<Record<PartId, PartData>> };

export const isPart = (v: unknown): v is PartId => PARTS.some((p) => p.id === v);
const titleOf = (id: PartId) => PARTS.find((p) => p.id === id)!.title;
const KIND: Record<Subject["kind"], string> = { ticket: "Ticket", project: "Project", dept: "Department" };
const blank = (s?: string) => !s?.trim();

/** True when a part has something in it. */
export const filled = (d?: PartData): d is PartData => !!d && !(blank(d.status) && blank(d.line) && blank(d.html));

/** An outlook's chip (stands): on track and done green, at risk amber, blocked red; any other status in the kit's own colours. */
const OUTLOOK: Record<string, string> = { "on track": "ok", done: "ok", "at risk": "warn", blocked: "bad" };
const statusChip = (s: string) => (OUTLOOK[s.trim().toLowerCase()] ? `<span class="chip c-${OUTLOOK[s.trim().toLowerCase()]}">${esc(s)}</span>` : chip(s));

/** A part's inside after its heading: the status chip and line, then its blocks. */
function inside(d: PartData): string {
  const status = blank(d.status) ? "" : statusChip(d.status!), line = blank(d.line) ? "" : `<span class="lede">${esc(d.line!)}</span>`;
  return `${status || line ? `<p class="part-line">${status}${status && line ? " " : ""}${line}</p>` : ""}${blank(d.html) ? "" : d.html}`;
}

/** One part as its section, or "" when it has nothing in it. */
export const partHtml = (id: PartId, d?: PartData) =>
  filled(d) ? `<section data-part="${id}" data-ink="part:${id}"><h2>${esc(titleOf(id))}</h2>${inside(d)}</section>` : "";

/** The filled parts as sections, in PARTS order, for a page or another page's body. */
export const partsBody = (parts: Writeup["parts"]) => PARTS.map((p) => partHtml(p.id, parts[p.id])).join("");

/** A write-up as a page in the look. */
export function renderWriteup(w: Writeup): string {
  const who = `${KIND[w.subject.kind]} ${w.subject.id}`;
  return kitPage({ title: w.title ?? who, eyebrow: `${who} · write-up`, body: partsBody(w.parts) });
}

type Span = { id: PartId; start: number; open: number; close: number; end: number };
const TAG = /<section\b[^>]*>|<\/section>/gi;

/** Where each top-level part sits in the HTML, nested sections counted; the first of an id wins. */
function spans(html: string): Span[] {
  const out: Span[] = [], stack: { at: number; open: number; id: PartId | null }[] = [];
  for (const m of html.matchAll(TAG)) {
    if (m[0][1] !== "/") {
      const id = m[0].match(/\bdata-part="([^"]*)"/)?.[1];
      stack.push({ at: m.index, open: m.index + m[0].length, id: !stack.length && isPart(id) ? id : null });
      continue;
    }
    const top = stack.pop();
    if (top?.id && !stack.length && !out.some((s) => s.id === top.id)) out.push({ id: top.id, start: top.at, open: top.open, close: m.index, end: m.index + m[0].length });
  }
  return out;
}

const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
const HEAD = /^\s*<h2\b[^>]*>[\s\S]*?<\/h2>/i;
const LINE = /^<p class="part-line">(?:<span class="chip c-[a-z]+">([^<]*)<\/span>)? ?(?:<span class="lede">([^<]*)<\/span>)?<\/p>/;

/** A part's contents read back from its section's inside. */
function readPart(inner: string): PartData {
  const body = inner.replace(HEAD, ""), m = body.match(LINE), d: PartData = {};
  if (m?.[1] !== undefined) d.status = unesc(m[1]);
  if (m?.[2] !== undefined) d.line = unesc(m[2]);
  const html = m ? body.slice(m[0].length) : body;
  if (html) d.html = html;
  return d;
}

/** The parts a write-up's HTML carries, read back. */
export const partsOf = (html: string): Writeup["parts"] =>
  Object.fromEntries(spans(html).map((s) => [s.id, readPart(html.slice(s.open, s.close))]));

/** The HTML with one part's inside replaced; added in PARTS order when absent, removed when empty. Nothing else moves. */
export function withPart(html: string, id: PartId, inner: PartData | string): string {
  const d = typeof inner === "string" ? { html: inner } : inner, all = spans(html), at = all.find((s) => s.id === id);
  if (at) return filled(d) ? html.slice(0, at.open) + `<h2>${esc(titleOf(id))}</h2>${inside(d)}` + html.slice(at.close) : html.slice(0, at.start) + html.slice(at.end);
  if (!filled(d)) return html;
  const rank = (p: PartId) => PARTS.findIndex((x) => x.id === p), before = all.filter((s) => rank(s.id) < rank(id)).at(-1), after = all.find((s) => rank(s.id) > rank(id));
  const main = html.match(/<main\b[^>]*>/i), pos = before?.end ?? after?.start ?? (main ? main.index! + main[0].length : html.length);
  return html.slice(0, pos) + partHtml(id, d) + html.slice(pos);
}
