"use client";
// One bubble, in full, opened under the story cells. The strip shows a one-line
// digest of each turn; tap it and this panel shows what that one turn actually
// was: the whole prompt with its screenshots, or the whole reply with the digest
// as a caption and the tools it ran and files it touched folded under it. ◂ ▸
// step bubble by bubble; Esc closes. Graphite like the rest of the desk. The
// full thread stays for the long read; this is for "what was that one?".
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { Turn } from "@/lib/harvest";
import { fmtDate, fmtTime } from "@/lib/format";
import { Markdown } from "./markdown";
import { Scannable } from "./scannable";
import { Files, oneLine, stripImg } from "./stream";

type Seg = { id: string; started_at: string; ended_at: string | null; git_branch: string | null; turns: Turn[] };
type Said = { turn: Turn; seg: Seg };

export function TurnPanel({ ticketId, sel, onSelect, onClose }: { ticketId: string; sel: string; onSelect: (id: string) => void; onClose: () => void }) {
  const [segs, setSegs] = useState<Seg[] | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [sel]);
  useEffect(() => { let on = true; const load = async () => { const r = await fetch(`/api/tickets/${ticketId}/turns`, { cache: "no-store" }); if (r.ok && on) setSegs((await r.json()).segments); }; load(); const iv = setInterval(load, 15000); return () => { on = false; clearInterval(iv); }; }, [ticketId]);
  // The same turns the strip shows: spoken ones only, tool-only turns skipped, so ◂ ▸ step bubble by bubble.
  const said = useMemo<Said[]>(() => (segs ?? []).flatMap((seg) => seg.turns.filter((u) => u.text.trim()).map((turn) => ({ turn, seg }))), [segs]);
  const i = said.findIndex((x) => x.turn.id === sel);
  const cur = i >= 0 ? said[i] : null;
  const prev = i > 0 ? said[i - 1] : null, next = i >= 0 && i < said.length - 1 ? said[i + 1] : null;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName; if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && prev) onSelect(prev.turn.id);
      else if (e.key === "ArrowRight" && next) onSelect(next.turn.id);
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, [prev, next, onClose, onSelect]);
  const who = cur ? (cur.turn.role === "user" ? "You" : "Claude") : "";
  return (
    <section className="desk-x" aria-label="Bubble in full">
      <div className="desk-x-bar">
        <span className="lbl">{who || "Said"}</span>
        {cur && <span className="mono desk-x-when">{fmtDate(cur.turn.ts)} {fmtTime(cur.turn.ts)}{i === said.length - 1 ? " · latest" : ` · ${said.length - 1 - i} before latest`}</span>}
        {!cur && segs && <span className="mono desk-x-when">not in this ticket&apos;s sessions</span>}
        <span className="desk-x-nav">
          <button onClick={() => prev && onSelect(prev.turn.id)} disabled={!prev} aria-label="previous bubble" title="previous (←)">◂</button>
          <button onClick={() => next && onSelect(next.turn.id)} disabled={!next} aria-label="next bubble" title="next (→)">▸</button>
          <button onClick={onClose} aria-label="close" title="close (Esc)">×</button>
        </span>
      </div>
      <div ref={body} className="desk-x-body">
        {segs === null && <span className="text-[16px] text-side-mut">reading…</span>}
        {cur && (cur.turn.role === "user" ? <YouInFull turn={cur.turn} ticketId={ticketId} /> : <ClaudeInFull turn={cur.turn} segId={cur.seg.id} ticketId={ticketId} />)}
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
    if (lead && !/^\s*(?:[-*•]|\d+[.)])\s/.test(first)) {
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

function ReplyDoc({ text }: { text: string }) {
  const secs = sectionsOf(text);
  const titled = secs.some((s) => s.label !== null);
  if (!titled) return <Markdown text={text} />;
  return (
    <div className="desk-x-doc">
      {secs.map((s, i) => s.label === null
        ? <div key={i} className="desk-x-lead"><Markdown text={s.body.join("\n")} /></div>
        : <Fragment key={i}><div className="desk-x-lbl"><Scannable text={s.label} /></div><div className="desk-x-sec">{s.body.join("\n").trim() ? <Markdown text={s.body.join("\n")} /> : null}</div></Fragment>)}
    </div>
  );
}

// Digest on top, in the strip's voice; the whole reply under it as an excerpt; what it ran folded.
function ClaudeInFull({ turn, segId, ticketId }: { turn: Turn; segId: string; ticketId: string }) {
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
      <ReplyDoc text={turn.text} />
      {(turn.tools.length > 0 || files.length > 0) && <button onClick={() => setTools(!tools)} className="desk-x-fold">{tools ? "▾" : "▸"} ran {turn.tools.length} tool{turn.tools.length === 1 ? "" : "s"}{files.length > 0 && ` · touched ${files.length} file${files.length === 1 ? "" : "s"}`}</button>}
      {tools && <div className="desk-x-tools">
        {files.length > 0 && <Files ticketId={ticketId} segId={segId} files={files} />}
        {turn.tools.length > 0 && <ol className="mono">{turn.tools.map((t, i) => <li key={i}><b>{t.name}</b>{t.hint && <span> · {t.hint}</span>}</li>)}</ol>}
      </div>}
    </div>
  );
}
