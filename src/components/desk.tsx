"use client";
// The desk. Built for one moment: you alt-tab into a terminal and think
// "which one was this?". Every running ticket is a tab with its next action
// under the name and a small time bar; the selected tab shows its story as
// cells and the last few lines said. A Gantt tab at the end shows every
// ticket's segments on one axis. Graphite, like the sidebar, because this is
// the part of the page that behaves like a console.
import { Fragment, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LoopStep, Project, Ticket } from "@/lib/types";
import { loopStep } from "@/lib/loop";
import { fmtDur, fmtTime, isRunning, segDuration } from "@/lib/format";
import { Timeline } from "./timeline";
import { Scannable } from "./scannable";
import { FoldOpen } from "./fold-open";
import { sourceLink } from "@/lib/source";

export const firstSentence = (s: string) => { const m = s.match(/^(?:[^.!?]|\*\*[^*]*\*\*)*?[.!?](?=\s|$)/); return m ? m[0].trim() : s; };
const DAY = 24 * 3600e3;

// Skim or Read for the whole desk: the story and the opened reply follow one
// switch. Remembered per browser under the key the story used before.
export function useSkim(): [boolean, (v: boolean) => void] {
  const [skim, setSkim] = useState(false);
  useEffect(() => { const id = setTimeout(() => { try { setSkim(localStorage.getItem("ops.story") === "skim"); } catch {} }, 0); return () => clearTimeout(id); }, []);
  return [skim, (v) => { setSkim(v); try { localStorage.setItem("ops.story", v ? "skim" : "read"); } catch {} }];
}

export function SkimSwitch({ skim, onChange }: { skim: boolean; onChange: (v: boolean) => void }) {
  return <div className="seg desk-seg-ctl" role="group" aria-label="How to read this desk"><button onClick={() => onChange(true)} className={skim ? "on" : ""} aria-pressed={skim} title="Only the marked phrases">Skim</button><button onClick={() => onChange(false)} className={skim ? "" : "on"} aria-pressed={!skim} title="The full prose">Read</button></div>;
}

// This ticket alone on a clock axis. Sessions are bars, now is the red line.
// No commit ticks: they read as noise at this size and the facts line has the count. The range is the tightest that still shows every
// session. The Gantt tab at the right edge opens every ticket's sessions.
const RANGE_MS = { day: 24 * 3600e3, week: 7 * 24 * 3600e3, month: 30 * 24 * 3600e3 } as const;
const laneRange = (t: Ticket, now: number): keyof typeof RANGE_MS => { const oldest = Math.min(...t.segments.map((s) => +new Date(s.started_at)), now); const age = now - oldest; return age <= DAY ? "day" : age <= 7 * DAY ? "week" : "month"; };

export function DeskLane({ t, tickets, color, now, gantt, onGantt, onStop }: { t: Ticket; tickets: Ticket[]; color: string; now: number; gantt: boolean; onGantt: (v: boolean) => void; onStop: (id: string) => void }) {
  const range = laneRange(t, now); const span = RANGE_MS[range]; const end = now + span * 0.04, start = end - span;
  const pct = (x: number) => Math.max(0, Math.min(100, ((x - start) / span) * 100));
  const step = range === "day" ? 3 * 3600e3 : range === "week" ? DAY : 5 * DAY;
  const ticks: number[] = []; for (let x = Math.ceil(start / step) * step; x < end; x += step) ticks.push(x);
  const label = (x: number) => range === "day" ? new Date(x).toLocaleTimeString("en-US", { hour: "numeric" }) : new Date(x).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const live = t.segments.find((s) => !s.ended_at);
  const total = t.segments.reduce((a, s) => a + segDuration(s, now), 0);
  return (
    <div className="desk-lane-wrap">
      <div className="desk-lane">
        <div className="desk-lane-axis">{ticks.map((x) => <span key={x} className="mono" style={{ left: `${pct(x)}%` }}>{label(x)}</span>)}</div>
        <div className="desk-lane-track">
          {ticks.map((x) => <i key={x} className="desk-grid" style={{ left: `${pct(x)}%` }} />)}
          <i className="desk-now" style={{ left: `${pct(now)}%` }} />
          {t.segments.map((s) => { const a = +new Date(s.started_at), b = s.ended_at ? +new Date(s.ended_at) : now; if (b < start) return null; return (
            <span key={s.id} className={`desk-seg ${s.ended_at ? "" : "live"}`} title={`${fmtTime(s.started_at)} → ${s.ended_at ? fmtTime(s.ended_at) : "now"} · ${fmtDur(segDuration(s, now))}${s.commits.length ? ` · ${s.commits.length} commit${s.commits.length === 1 ? "" : "s"}` : ""}`} style={{ left: `${pct(a)}%`, width: `${Math.max(pct(b) - pct(a), 0.6)}%`, background: color }}>
              {!s.ended_at && <b onClick={(e) => { e.stopPropagation(); onStop(t.id); }} title="stop this ticket">■</b>}
            </span>); })}
        </div>
        <div className="desk-lane-meta mono"><span>{t.segments.length} session{t.segments.length === 1 ? "" : "s"}</span><span>{fmtDur(total)}</span>{!live && (t.segments.length ? <span>stopped {fmtTime(t.segments.map((s) => s.ended_at!).filter(Boolean).sort().at(-1) ?? t.segments[0].started_at)}</span> : <span>not started</span>)}</div>
      </div>
      {/* One button, not a stat block: the counts it used to carry live in the sidebar footer. */}
      <button onClick={() => onGantt(!gantt)} className={`desk-gantt-tab ${gantt ? "on" : ""}`} title={gantt ? "Back to this ticket" : `Every ticket on one axis · ${tickets.filter(isRunning).length} live`}>▤ Gantt</button>
    </div>
  );
}

export function DeskGantt({ tickets, projectOf, now, onStop }: { tickets: Ticket[]; projectOf: Record<string, Project>; now: number; onStop: (id: string) => void }) {
  const router = useRouter();
  const [range, setRange] = useState<"day" | "week" | "month">("day");
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-side text-side-ink">
      <div className="flex shrink-0 items-center gap-3 border-b border-side-line px-6 py-2.5">
        <span className="lbl text-side-mut">Every ticket</span>
        <div className="seg desk-seg-ctl">{(["day", "week", "month"] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={range === r ? "on" : ""}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div>
        <span className="mono ml-auto text-[15px] text-side-mut">a bar is a session · the red line is now</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <Timeline tickets={tickets} projectOf={projectOf} range={range} now={now} onSelect={(id) => router.push(`/ticket/${id}`)} onStop={onStop} grouped showAll />
      </div>
    </div>
  );
}

// The story as a page, not a grid. Two ways in: a two-second skim (the violet
// phrases per field) and a one-minute read (the prose). The switch lives in the
// ticket header and drives the opened reply too, so it never folds away. One reading column,
// labels in the margin, each field the height of its own text. Task leads in
// headline weight because it is the sentence you would say in a meeting; Result
// follows; Situation and Action are the story so far. The amber band on top
// holds what is on you, the loop-step rail, and the facts, so the story ends
// on Result, not on numbers.
const STEPS: LoopStep[] = ["ticket", "branch", "work", "commit", "PR", "review", "merge"];
export const marks = (s: string) => [...new Set(Array.from(s.matchAll(/\*\*([^*]+)\*\*/g), (m) => m[1]))];

// `compact` is true while a bubble is open under the story. Then the band and
// the story fold to their header rows so the reply, which is why the bubble was
// opened, takes the height. Either header re-opens its section while the bubble
// stays; closing the bubble returns both to open. The choice is not remembered
// across bubbles: the default is what the moment calls for, not what you last did.
export function DeskStory({ t, skim, compact = false }: { t: Ticket; skim: boolean; compact?: boolean }) {
  const s = t.star; const where = t.where_we_are ?? "";
  const onYou = t.waiting_on[0] ?? null;
  // Open on the full desk, folded when a bubble is open; a click overrides for
  // this mount only. The page keys this component on the open bubble, so each
  // bubble starts with both folded again rather than remembering the last click.
  const [bandOpen, setBandOpen] = useState(!compact);
  const [storyOpen, setStoryOpen] = useState(!compact);
  const fields: { k: string; v: string | null; lead?: boolean; empty: string }[] = [
    { k: "Task", v: s?.task ?? null, lead: true, empty: `No story yet. Write it with ops star ${t.id}.` },
    { k: "Result", v: s?.result ?? (where ? firstSentence(where) : null), empty: "Not yet." },
    { k: "Situation", v: s?.situation ?? null, empty: "—" },
    { k: "Action", v: s?.action ?? null, empty: "—" },
  ];
  const bandText = onYou ?? (where ? firstSentence(where) : "Nothing on you right now, and the heartbeat has not written where we are yet.");
  const step = loopStep(t);
  const taskHint = s?.task ? marks(s.task) : [];
  return (
    <div className={`desk-story ${compact ? "compact" : ""}`}>
      <div className={`desk-band ${bandOpen ? "" : "folded"}`}>
        <div className="desk-band-main">
          <button onClick={() => setBandOpen(!bandOpen)} className="desk-fold-h" aria-expanded={bandOpen} title={bandOpen ? "Fold where we are" : "Show where we are"}>
            <span className="lbl">{onYou ? "On you" : "Where we are"}</span>
            {!bandOpen && <span className="desk-fold-hint"><Scannable text={bandText} /></span>}
            {!bandOpen && <span className="mono desk-fold-step">{t.status === "closed" ? "closed" : step}</span>}
            <span className="mono desk-fold-caret">{bandOpen ? "▾" : "▸"}</span>
          </button>
          <FoldOpen open={bandOpen} as="p"><Scannable text={bandText} /></FoldOpen>
        </div>
        <FoldOpen open={bandOpen} className="desk-band-side">
          <LoopRail t={t} />
          <DeskFacts t={t} />
        </FoldOpen>
      </div>
      <div className={`desk-page-head ${storyOpen ? "" : "folded"}`}>
        <button onClick={() => setStoryOpen(!storyOpen)} className="desk-fold-h" aria-expanded={storyOpen} title={storyOpen ? "Fold the story" : "Show the story"}>
          <span className="lbl">The story</span>
          {!storyOpen && (taskHint.length > 1
            ? <ul className="desk-skim desk-fold-hint">{taskHint.map((m, i) => <li key={i}>{m}</li>)}</ul>
            : s?.task && <span className="desk-fold-hint"><Scannable text={firstSentence(s.task)} /></span>)}
          <span className="mono desk-fold-caret">{storyOpen ? "▾" : "▸"}</span>
        </button>
      </div>
      {/* The story as four squares, in the order it happened: Situation, Task,
          Action, Result. Each a codec-style panel: a numbered header and the full
          text with its key phrases lit. Full width of the panel. The selector lands on each;
          View opens the whole story in the preview, one square per block. */}
      <FoldOpen open={storyOpen} className="desk-quad" role="list" aria-label="The story">
        {[fields[2], fields[0], fields[3], fields[1]].map(({ k, v, empty }, i) => { const ms = v ? marks(v) : []; return (
          <article key={k} role="listitem" className={`desk-sq ${v ? "" : "empty"}`} data-pad-sq={k} data-sq-label={k} data-sq-text={v ?? ""}>
            <header className="desk-sq-h"><span className="mono desk-sq-n">{String(i + 1).padStart(2, "0")}</span><span className="lbl desk-sq-k">{k}</span></header>
            <div className="desk-sq-b">
              {!v && <p className="desk-sq-empty">{empty}</p>}
              {v && skim && ms.length > 1 && <ul className="desk-skim">{ms.map((m, j) => <li key={j}>{m}</li>)}</ul>}
              {v && (!skim || ms.length < 2) && <p><Scannable text={v} /></p>}
            </div>
          </article>); })}
      </FoldOpen>
    </div>
  );
}

// ticket → branch → work → commit → PR → review → merge, current step lit.
// Derived from git and gh state through loopStep; never stored.
function LoopRail({ t }: { t: Ticket }) {
  // A closed ticket lights the whole rail green; "done" (closed without a merge) too, since the loop ended by decision.
  const step = loopStep(t); const closed = t.status === "closed";
  const at = STEPS.indexOf(step);
  return (
    <ol className={`desk-rail ${closed ? "done" : ""}`} aria-label={`loop step: ${step}`} title={closed ? `closed · ${step}` : `loop step: ${step}`}>
      {STEPS.map((x, i) => <li key={x} className={closed ? "past" : i < at ? "past" : i === at ? "now" : ""}><i /><span>{x}</span></li>)}
    </ol>
  );
}

// The few facts worth keeping, as one quiet line beside the rail: sessions,
// time, commits, PRs with their state, the source link.
function DeskFacts({ t }: { t: Ticket }) {
  const commits = t.segments.reduce((a, s) => a + s.commits.length, 0);
  const time = t.segments.reduce((a, s) => a + segDuration(s), 0);
  const src = sourceLink(t);
  return (
    <div className="desk-facts">
      <span><b>{t.segments.length}</b> session{t.segments.length === 1 ? "" : "s"}</span>
      <span><b>{fmtDur(time)}</b></span>
      <span><b>{commits}</b> commit{commits === 1 ? "" : "s"}</span>
      {t.prs.map((pr) => <a key={pr.number} href={pr.url} target="_blank" rel="noreferrer" title={pr.title}><b>PR #{pr.number}</b> {pr.state}{pr.ci ? ` · ci ${pr.ci}` : ""}</a>)}
      {src && <a href={src.url} target="_blank" rel="noreferrer" title={src.kind === "github" ? "Open the GitHub issue" : "Open the Jira task"}><b>{src.kind === "github" ? "issue" : "Jira"} {src.label}</b> ↗</a>}
    </div>
  );
}

// Last said, as a chat read top to bottom, newest at the end like any messages
// app. A divider names the day. Your message is a quiet grey line with its time;
// Claude's reply under it is its key phrase in the project's colour, set in
// behind a thin rule. Tap a reply to open that turn in full in the middle panel;
// the open one is marked with the project colour. Nothing is cut off. A ☆ on
// any line, yours or Claude's, saves it to the ticket; saved lines keep a ★.
type Said = { id: string; ts: string; role: "you" | "claude"; text: string };
const keyOf = (s: string) => s.match(/\*\*([^*]+)\*\*/)?.[1] ?? firstSentence(s.replace(/\*\*/g, ""));
const dayLabel = (ts: string) => {
  const d = new Date(ts); const t = new Date(); const y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" });
};

// One star, shared by the strip and the reply panel. Stops the click so starring never opens the line.
export function StarButton({ on, onToggle, className = "" }: { on: boolean; onToggle: () => void; className?: string }) {
  return <span role="button" tabIndex={0} aria-pressed={on} aria-label={on ? "Unsave" : "Save"} title={on ? "Saved · click to unsave" : "Save this"} onClick={(e) => { e.stopPropagation(); e.preventDefault(); onToggle(); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); e.preventDefault(); onToggle(); } }} className={`desk-star ${on ? "on" : ""} ${className}`}>{on ? "★" : "☆"}</span>;
}

// Saved: only the starred lines, in the order you set (the order the digest will
// follow). Drag a row by its handle to move it; ★ unsaves. Each row shows the
// line as the strip does, with its day and time, and opens in the middle panel.
function SavedList({ items, sel, onSave, onSelect, onOrder }: { items: SavedLine[]; sel: string | null; onSave: (turnId: string) => void; onSelect: (id: string) => void; onOrder: (ids: string[]) => void }) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const drop = (target: string) => {
    if (!drag || drag === target) return;
    const ids = items.map((x) => x.turn_id).filter((id) => id !== drag);
    ids.splice(ids.indexOf(target), 0, drag); onOrder(ids);
  };
  if (!items.length) return <span className="text-[15px] text-side-mut">Nothing saved yet. Hover a line and click ☆ to save it here.</span>;
  return <>{items.map((x, i) => (
    <div key={x.turn_id} draggable onDragStart={(e) => { setDrag(x.turn_id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDrag(null); setOver(null); }} onDragOver={(e) => { e.preventDefault(); setOver(x.turn_id); }} onDrop={(e) => { e.preventDefault(); drop(x.turn_id); setDrag(null); setOver(null); }} className={`desk-sv ${x.role} ${sel === x.turn_id ? "on" : ""} ${over === x.turn_id && drag !== x.turn_id ? "over" : ""} ${drag === x.turn_id ? "dragging" : ""}`}>
      <span className="mono desk-sv-n" title="Drag to reorder">{i + 1}</span>
      <button onClick={() => onSelect(x.turn_id)} className="desk-sv-body">
        <span className="mono desk-sv-when">{x.role === "you" ? "You" : "Claude"} · {dayLabel(x.ts)} {fmtTime(x.ts)}{x.images?.length ? ` · ${x.images.length} screenshot${x.images.length === 1 ? "" : "s"}` : ""}</span>
        <span className={`desk-sv-x ${x.role === "claude" && /\*\*/.test(x.text.split(/\n\s*\n/)[0]) ? "key" : ""}`}><Scannable text={openingOf(x)} plain={x.role === "you"} /></span>
      </button>
      <StarButton on onToggle={() => onSave(x.turn_id)} />
    </div>))}</>;
}
type SavedLine = { turn_id: string; role: "you" | "claude"; ts: string; text: string; images?: string[] };
// The line a saved row shows: the reply's opening paragraph, as the thread would
// show it (its key phrase if it has one), never a section title from further down.
const openingOf = (x: SavedLine) => {
  const para = x.text.replace(/\[Image #\d+\]\s*/g, "").split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^#{1,6}\s/.test(p) && !/^\*\*[^*]{1,40}:?\*\*:?\s*$/.test(p)) ?? x.text;
  const line = para.split("\n")[0];
  return x.role === "you" ? firstSentence(line.replace(/\*\*/g, "")) : (/\*\*/.test(line) ? `**${keyOf(line)}**` : firstSentence(line));
};

export function DeskLastSaid({ ticketId, sel, saved, savedItems, onSave, onOrder, onSelect, onOpenThread }: { ticketId: string; sel: string | null; saved: Set<string>; savedItems: SavedLine[]; onSave: (turnId: string) => void; onOrder: (ids: string[]) => void; onSelect: (id: string) => void; onOpenThread: () => void }) {
  const [view, setView] = useState<"all" | "saved">("all");
  const [lines, setLines] = useState<Said[] | null>(null);
  const [noTranscript, setNoTranscript] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  useEffect(() => { let on = true; const load = async () => { const r = await fetch(`/api/tickets/${ticketId}/recent?n=24`, { cache: "no-store" }); if (r.ok && on) { const j = await r.json(); setLines(j.lines); setNoTranscript(!!j.noTranscript); } }; load(); const iv = setInterval(load, 15000); return () => { on = false; clearInterval(iv); }; }, [ticketId]);
  // Newest at the bottom: open scrolled to the end.
  useEffect(() => { if (feed.current) feed.current.scrollTop = feed.current.scrollHeight; }, [lines, view]);
  return (
    <div className="desk-said">
      <div className="desk-said-h">
        <div className="seg desk-said-seg" role="group" aria-label="Which lines"><button onClick={() => setView("all")} className={view === "all" ? "on" : ""} aria-pressed={view === "all"}>Last said</button><button onClick={() => setView("saved")} className={view === "saved" ? "on" : ""} aria-pressed={view === "saved"}>★ Saved <span className="mono">{savedItems.length}</span></button></div>
        <button onClick={onOpenThread} className="mono text-[14px] text-side-mut hover:text-side-ink">full thread ▸</button>
      </div>
      {view === "saved" ? <div className="desk-said-feed saved"><SavedList items={savedItems} sel={sel} onSave={onSave} onSelect={onSelect} onOrder={onOrder} /></div> :
      <div ref={feed} className="desk-said-feed">
        {lines === null && <span className="text-[16px] text-side-mut">reading…</span>}
        {lines && lines.length === 0 && !noTranscript && <span className="text-[16px] text-side-mut">Nothing said yet in this ticket&apos;s sessions.</span>}
        {lines && lines.length === 0 && noTranscript && <span className="text-[16px] text-side-mut">This terminal isn&apos;t saving a transcript — it started as a Claude child session. Relaunch with <code className="mono">CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1 claude</code> to capture what&apos;s said here.</span>}
        {lines?.map((l, i) => { const prev = lines[i - 1]; const day = dayLabel(l.ts); const newDay = !prev || dayLabel(prev.ts) !== day; return (
          <Fragment key={l.id}>
            {newDay && <div className="mono desk-day">{day}</div>}
            {l.role === "you"
              ? <button data-pad={`ln-${l.id}`} onClick={() => onSelect(l.id)} className={`desk-ln you ${sel === l.id ? "on" : ""} ${saved.has(l.id) ? "saved" : ""} ${prev && prev.role === "claude" && !newDay ? "gap" : ""}`}><span className="desk-ln-x">{l.text.replace(/\*\*/g, "")}</span><span className="mono desk-ln-t">{fmtTime(l.ts)}</span><StarButton on={saved.has(l.id)} onToggle={() => onSave(l.id)} /></button>
              : <button data-pad={`ln-${l.id}`} onClick={() => onSelect(l.id)} className={`desk-ln claude ${sel === l.id ? "on" : ""} ${saved.has(l.id) ? "saved" : ""}`} title={l.text.replace(/\*\*/g, "")}><span className={`desk-ln-x ${/\*\*/.test(l.text) ? "key" : ""}`}>{keyOf(l.text)}</span><span className="mono desk-ln-t">{fmtTime(l.ts)}</span><StarButton on={saved.has(l.id)} onToggle={() => onSave(l.id)} /></button>}
          </Fragment>); })}
      </div>}
    </div>
  );
}
