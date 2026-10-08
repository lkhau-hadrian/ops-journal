"use client";
// One bubble, in full, opened under the story cells. The desk's Skim / Read
// switch reaches in here: Skim cuts each section to one line, a click opens it. The strip shows a one-line
// digest of each turn; tap it and this panel shows what that one turn actually
// was: the whole prompt with its screenshots, or the whole reply with the digest
// as a caption and the tools it ran and files it touched folded under it. ◂ ▸
// step bubble by bubble; Esc closes. Graphite like the rest of the desk. The
// full thread stays for the long read; this is for "what was that one?".
import { useEffect, useMemo, useRef, useState } from "react";
import type { Turn } from "@/lib/harvest";
import { fmtDate, fmtTime } from "@/lib/format";
import { Markdown } from "./markdown";
import { Scannable } from "./scannable";
import { FoldOpen } from "./fold-open";
import { Files, oneLine, stripImg } from "./stream";
import { StarButton } from "./desk";
import { firstSentence, marks } from "./desk";

type Seg = { id: string; started_at: string; ended_at: string | null; git_branch: string | null; turns: Turn[] };
type Said = { turn: Turn; seg: Seg };

const turnsCache = new Map<string, Seg[]>();
const turnsLoading = new Map<string, Promise<Seg[] | null>>();
// Read a ticket's turns once into the cache. The ticket page calls this as it opens, so
// a reply opened a moment later already has its text: on a long ticket the read takes
// about two seconds, and the panel used to open on "reading…" with nothing for the
// selector to stand on, which sent it to the top-left corner of the page.
export function loadTurns(ticketId: string): Promise<Seg[] | null> {
  const going = turnsLoading.get(ticketId); if (going) return going;
  const p = fetch(`/api/tickets/${ticketId}/turns`, { cache: "no-store" })
    .then(async (r) => { if (!r.ok) return null; const sg = (await r.json()).segments as Seg[]; turnsCache.set(ticketId, sg); return sg; })
    .catch(() => null).finally(() => turnsLoading.delete(ticketId));
  turnsLoading.set(ticketId, p); return p;
}

export function TurnPanel({ ticketId, sel, skim, saved, onSave, onSelect, onClose }: { ticketId: string; sel: string; skim: boolean; saved: Set<string>; onSave: (turnId: string) => void; onSelect: (id: string) => void; onClose: () => void }) {
  // Turns are kept per ticket between openings, so a reply opens with its text
  // already there (the panel's open animation never plays over "reading…").
  const [segs, setSegs] = useState<Seg[] | null>(() => turnsCache.get(ticketId) ?? null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [sel]);
  useEffect(() => { let on = true; const load = async () => { const sg = await loadTurns(ticketId); if (sg && on) setSegs(sg); }; load(); const iv = setInterval(load, 15000); return () => { on = false; clearInterval(iv); }; }, [ticketId]);
  // The same turns the strip shows: spoken ones only, tool-only turns skipped, so ◂ ▸ step bubble by bubble.
  const said = useMemo<Said[]>(() => (segs ?? []).flatMap((seg) => seg.turns.filter((u) => u.text.trim()).map((turn) => ({ turn, seg }))), [segs]);
  const i = said.findIndex((x) => x.turn.id === sel);
  const cur = i >= 0 ? said[i] : null;
  const prev = i > 0 ? said[i - 1] : null, next = i >= 0 && i < said.length - 1 ? said[i + 1] : null;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName; if (tag === "INPUT" || tag === "TEXTAREA") return;
      // The arrows belong to the selector (pad.tsx), which moves through this panel's
      // parts; stepping replies here as well swapped the reply out from under it.
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const who = cur ? (cur.turn.role === "user" ? "You" : "Claude") : "";
  return (
    <section className="desk-x" aria-label="Bubble in full" data-turn={cur?.turn.id}>
      <div className="desk-x-bar">
        <span className="lbl">{who || "Said"}</span>
        {cur && <span className="mono desk-x-when">{fmtDate(cur.turn.ts)} {fmtTime(cur.turn.ts)}{i === said.length - 1 ? " · latest" : ` · ${said.length - 1 - i} before latest`}</span>}
        {!cur && segs && <span className="mono desk-x-when">not in this ticket&apos;s sessions</span>}
        {cur && <StarButton on={saved.has(cur.turn.id)} onToggle={() => onSave(cur.turn.id)} className="bar" />}
        <span className="desk-x-nav">
          <button onClick={() => prev && onSelect(prev.turn.id)} disabled={!prev} aria-label="previous bubble" title="previous (←)">◂</button>
          <button onClick={() => next && onSelect(next.turn.id)} disabled={!next} aria-label="next bubble" title="next (→)">▸</button>
          <button onClick={onClose} aria-label="close" title="close (Esc)">×</button>
        </span>
      </div>
      <div ref={body} key={sel} className="desk-x-body">
        {segs === null && <span className="text-[16px] text-side-mut">reading…</span>}
        {cur && (cur.turn.role === "user" ? <YouInFull turn={cur.turn} ticketId={ticketId} /> : <ClaudeInFull key={cur.turn.id} turn={cur.turn} segId={cur.seg.id} ticketId={ticketId} skim={skim} />)}
      </div>
    </section>
  );
}

// Your prompt as you wrote it, with any earlier re-sent wording and the screenshots you pasted.
function YouInFull({ turn, ticketId }: { turn: Turn; ticketId: string }) {
  return (
    <div className="desk-x-turn you">
      {turn.superseded && turn.superseded.length > 0 && <div className="desk-x-earlier">{turn.superseded.map((s) => <div key={s.ts}><span className="mono">{fmtTime(s.ts)} ↻</span> {s.text}</div>)}</div>}
      <Markdown text={stripImg(turn.text) || turn.text} />
      {turn.images && turn.images.length > 0 && <div className="desk-x-shots">{turn.images.map((f) => (
        <a key={f} href={`/api/artifact/${ticketId}/${f}`} target="_blank" rel="noreferrer" title="Open full size">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/artifact/${ticketId}/${f}`} alt="pasted screenshot" />
        </a>))}</div>}
    </div>
  );
}

// A reply as an excerpt. The writer already structured it: headings and the
// bold lead-in that opens a paragraph are section titles. Those go into a left
// margin, in violet; the body sits beside them, so the panel's width does the
// reading work instead of leaving two thirds of it empty. Blocks before the
// first title are the lead and span the full width. Fenced code never splits.
type Section = { label: string | null; body: string[] };
function sectionsOf(text: string): Section[] {
  const blocks: string[][] = []; let cur: string[] = []; let fence = false;
  for (const l of text.replace(/\r/g, "").split("\n")) {
    if (/^\s*```/.test(l)) fence = !fence;
    if (!fence && !l.trim()) { if (cur.length) blocks.push(cur); cur = []; continue; }
    cur.push(l);
  }
  if (cur.length) blocks.push(cur);
  const out: Section[] = [];
  for (const b of blocks) {
    const first = b[0];
    const h = first.match(/^\s*#{1,6}\s+(.+?)\s*$/);
    const lead = first.match(/^\*\*([^*]+?)[.:]?\*\*[\s:.\-–—]*(.*)$/);
    if (h) { out.push({ label: h[1], body: b.slice(1) }); continue; }
    // A bold run is a section title only when it reads like one: a few words, or a
    // short phrase ending in a colon. A bold sentence ("**My pick is A's top half…**")
    // is the writer's point, so it stays in the body where it can read at full width.
    const titleLike = lead && (lead[1].split(/\s+/).length <= 4 || (/[:]\*\*/.test(first) && lead[1].split(/\s+/).length <= 7));
    if (lead && titleLike && !/^\s*(?:[-*•]|\d+[.)])\s/.test(first)) {
      const rest = [lead[2], ...b.slice(1)].filter((x, i) => i > 0 || x.trim());
      // A paragraph that is only a bold line is a lead, not a title for nothing.
      if (!rest.length && !out.length) { out.push({ label: null, body: b }); continue; }
      out.push({ label: lead[1], body: rest }); continue;
    }
    const last = out.at(-1);
    if (last && last.label !== null) { last.body.push("", ...b); continue; }
    if (last && last.label === null) { last.body.push("", ...b); continue; }
    out.push({ label: null, body: b });
  }
  return out;
}

// Skim shows what a section says at a glance, code left out.
// One run at a time, in the writer's order: a paragraph skims to its first
// sentence (or its marks when it has two or more), a list to one row per item.
type Skim = { kind: "line"; text: string } | { kind: "marks"; items: string[] } | { kind: "rows"; items: string[] };
const isItem = (l: string) => /^\s*(?:[-*•]|\d+[.)])\s/.test(l);
const strip = (l: string) => l.replace(/^\s*(?:[-*•]|\d+[.)]|#{1,6}|>)\s*/, "").replace(/`/g, "");
const tidy = (m: string) => m.replace(/[\s:;,.—–-]+$/, "");
const lead = (s: string) => firstSentence(s.split(/(?<=[.!?])\s+(?=[A-Z])/)[0]);
function skimOf(body: string[]): Skim[] {
  const runs: { list: boolean; lines: string[] }[] = []; let fence = false;
  for (const l of body) {
    if (/^\s*```/.test(l)) { fence = !fence; continue; }
    if (fence || !l.trim()) { if (!fence) runs.push({ list: false, lines: [] }); continue; }
    const list = isItem(l) || (/^\s{2,}\S/.test(l) && !!runs.at(-1)?.list);
    const last = runs.at(-1);
    if (last && last.list === list && (list || last.lines.length)) last.lines.push(l); else runs.push({ list, lines: [l] });
  }
  return runs.filter((r) => r.lines.length).map((r): Skim => {
    if (r.list) return { kind: "rows", items: r.lines.filter(isItem).map((l) => { const m = marks(l); return m.length ? `**${tidy(m[0])}**` : lead(strip(l)); }) };
    const text = r.lines.map(strip).join(" "); const ms = marks(text).map(tidy);
    return ms.length > 1 ? { kind: "marks", items: ms } : { kind: "line", text: lead(text) };
  });
}

function SkimLine({ body }: { body: string[] }) {
  return <div className="desk-x-skims">{skimOf(body).map((k, i) => k.kind === "rows"
    ? <ul key={i} className="desk-x-rows">{k.items.map((r, j) => <li key={j}><Scannable text={r} /></li>)}</ul>
    : k.kind === "marks" ? <ul key={i} className="desk-skim">{k.items.map((m, j) => <li key={j}>{m}</li>)}</ul>
    : <p key={i} className="desk-x-skim"><Scannable text={k.text} /></p>)}</div>;
}

function ReplyDoc({ text, skim }: { text: string; skim: boolean }) {
  const secs = sectionsOf(text);
  const titled = secs.some((s) => s.label !== null);
  // Sections opened by a click while skimming. Reset when the reply changes (the panel keys this on the turn).
  const [open, setOpen] = useState<Set<number>>(new Set());
  const flip = (i: number) => setOpen((o) => { const n = new Set(o); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  if (!titled) return skim ? <div className="desk-x-lead"><SkimLine body={text.split("\n")} /></div> : <Markdown text={text} className="desk-x-blocks" />;
  return (
    <div className={`desk-x-doc ${skim ? "skim" : ""}`}>
      {secs.map((s, i) => {
        const body = s.body.join("\n");
        if (s.label === null) return <div key={i} className="desk-x-lead">{skim ? <SkimLine body={s.body} /> : <Markdown text={body} />}</div>;
        const full = !skim || open.has(i);
        const head = <>{s.label.split(/(`[^`]+`)/).map((x, j) => x.startsWith("`") ? <code key={j}>{x.slice(1, -1)}</code> : x)}</>;
        return <div key={i} className="desk-x-row">
          <div className="desk-x-lbl">{skim ? <button onClick={() => flip(i)} aria-expanded={full} title={full ? "Back to the skim" : "Read this section"}>{head}<span className="mono desk-x-caret">{full ? "▾" : "▸"}</span></button> : head}</div>
          <div className={`desk-x-sec ${skim && !full ? "skimmed" : ""}`} onClick={skim && !full ? () => flip(i) : undefined}>{body.trim() ? (full ? <div key="full" className={skim ? "fold-in" : ""}><Markdown text={body} /></div> : <SkimLine body={s.body} />) : null}</div>
        </div>; })}
    </div>
  );
}

// Digest on top, in the strip's voice; the whole reply under it as an excerpt; what it ran folded.
function ClaudeInFull({ turn, segId, ticketId, skim }: { turn: Turn; segId: string; ticketId: string; skim: boolean }) {
  const [tools, setTools] = useState(false);
  const files = (turn.files ?? []).map((f) => f.path);
  // The digest earns its line only when the reply is long enough to need one.
  // A short reply is its own digest; showing both reads as a stutter.
  const digest = turn.summary ?? oneLine(turn.text);
  const plainLen = turn.text.replace(/\s+/g, " ").trim().length;
  const showDigest = plainLen > 320 && digest.replace(/\*\*/g, "").trim() !== turn.text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  return (
    <div className="desk-x-turn claude">
      {showDigest && <p className="desk-x-digest"><Scannable text={digest} /></p>}
      <ReplyDoc text={turn.text} skim={skim} />
      {(turn.tools.length > 0 || files.length > 0) && <button onClick={() => setTools(!tools)} className="desk-x-fold">{tools ? "▾" : "▸"} ran {turn.tools.length} tool{turn.tools.length === 1 ? "" : "s"}{files.length > 0 && ` · touched ${files.length} file${files.length === 1 ? "" : "s"}`}</button>}
      <FoldOpen open={tools} className="desk-x-tools">
        {files.length > 0 && <Files ticketId={ticketId} segId={segId} files={files} />}
        {turn.tools.length > 0 && <ol className="mono">{turn.tools.map((t, i) => <li key={i}><b>{t.name}</b>{t.hint && <span> · {t.hint}</span>}</li>)}</ol>}
      </FoldOpen>
    </div>
  );
}
