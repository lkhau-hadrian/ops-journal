"use client";
// The desk. Built for one moment: you alt-tab into a terminal and think
// "which one was this?". Every running ticket is a tab with its next action
// under the name and a small time bar; the selected tab shows its story as
// cells and the last few lines said. A Gantt tab at the end shows every
// ticket's segments on one axis. Graphite, like the sidebar, because this is
// the part of the page that behaves like a console.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Project, Ticket } from "@/lib/types";
import { fmtDur, fmtTime, isRunning, segDuration } from "@/lib/format";
import { Timeline } from "./timeline";
import { Scannable } from "./scannable";
import { sourceLink } from "@/lib/source";

const firstSentence = (s: string) => { const m = s.match(/^(?:[^.!?]|\*\*[^*]*\*\*)*?[.!?](?=\s|$)/); return m ? m[0].trim() : s; };
const DAY = 24 * 3600e3;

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
      <button onClick={() => onGantt(false)} className={`desk-lane ${gantt ? "" : "on"}`}>
        <div className="desk-lane-axis">{ticks.map((x) => <span key={x} className="mono" style={{ left: `${pct(x)}%` }}>{label(x)}</span>)}</div>
        <div className="desk-lane-track">
          {ticks.map((x) => <i key={x} className="desk-grid" style={{ left: `${pct(x)}%` }} />)}
          <i className="desk-now" style={{ left: `${pct(now)}%` }} />
          {t.segments.map((s) => { const a = +new Date(s.started_at), b = s.ended_at ? +new Date(s.ended_at) : now; if (b < start) return null; return (
            <span key={s.id} className={`desk-seg ${s.ended_at ? "" : "live"}`} title={`${fmtTime(s.started_at)} → ${s.ended_at ? fmtTime(s.ended_at) : "now"} · ${fmtDur(segDuration(s, now))}${s.commits.length ? ` · ${s.commits.length} commit${s.commits.length === 1 ? "" : "s"}` : ""}`} style={{ left: `${pct(a)}%`, width: `${Math.max(pct(b) - pct(a), 0.6)}%`, background: color }}>
              {!s.ended_at && <b onClick={(e) => { e.stopPropagation(); onStop(t.id); }} title="stop this ticket">■</b>}
            </span>); })}
        </div>
        <div className="desk-lane-meta mono"><span>{t.segments.length} session{t.segments.length === 1 ? "" : "s"}</span><span>{fmtDur(total)}</span>{live ? <span className="desk-live-word">live</span> : t.segments.length ? <span>stopped {fmtTime(t.segments.map((s) => s.ended_at!).filter(Boolean).sort().at(-1) ?? t.segments[0].started_at)}</span> : <span>not started</span>}</div>
      </button>
      <button onClick={() => onGantt(true)} className={`desk-gantt-tab ${gantt ? "on" : ""}`}>
        <span className="desk-gantt-name">▤ Gantt</span>
        <span className="desk-gantt-sub">every ticket</span>
        <span className="mono desk-gantt-n">{tickets.filter(isRunning).length} live · {tickets.filter((x) => x.status === "open").length} open</span>
      </button>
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
        <span className="mono ml-auto text-[13px] text-side-mut">a bar is a session · the red line is now</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <Timeline tickets={tickets} projectOf={projectOf} range={range} now={now} onSelect={(id) => router.push(`/ticket/${id}`)} onStop={onStop} grouped showAll />
      </div>
    </div>
  );
}

export function DeskStory({ t }: { t: Ticket }) {
  const s = t.star; const where = t.where_we_are ?? "";
  const onYou = t.waiting_on[0] ?? null;
  const cells: [string, string | null][] = [["Situation", s?.situation ?? null], ["Task", s?.task ?? null], ["Action", s?.action ?? null], ["Result", s?.result ?? (where ? firstSentence(where) : null)]];
  return (
    <div className="desk-story">
      <div className="desk-cell wide">
        <span className="lbl">{onYou ? "On you" : "Where we are"}</span>
        <p><Scannable text={onYou ?? (where ? firstSentence(where) : "Nothing on you right now, and the heartbeat has not written where we are yet.")} /></p>
      </div>
      {cells.map(([k, v]) => (
        <div key={k} className={`desk-cell ${k === "Result" ? "result" : ""}`}>
          <span className="lbl">{k}</span>
          <p className={v ? "" : "empty"}>{v ? <Scannable text={v} /> : (k === "Result" ? "Not yet." : `No story yet. Write it with ops star ${t.id}.`)}</p>
        </div>
      ))}
      <DeskFacts t={t} />
    </div>
  );
}

// The few facts worth keeping from the old rail, as one quiet line: sessions,
// time, commits, PRs with their state. Everything else is in the store and
// the Gantt.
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

// Tap a bubble and that one turn opens in full under the story cells; the bubble
// stays outlined while it is open. `sel` is the turn id, shared with the panel.
export function DeskLastSaid({ ticketId, sel, onSelect, onOpenThread }: { ticketId: string; sel: string | null; onSelect: (id: string) => void; onOpenThread: () => void }) {
  const [lines, setLines] = useState<{ id: string; ts: string; role: "you" | "claude"; text: string }[] | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  useEffect(() => { let on = true; const load = async () => { const r = await fetch(`/api/tickets/${ticketId}/recent?n=14`, { cache: "no-store" }); if (r.ok && on) setLines((await r.json()).lines); }; load(); const iv = setInterval(load, 15000); return () => { on = false; clearInterval(iv); }; }, [ticketId]);
  // Newest at the bottom, like any messages app: open scrolled to the end.
  useEffect(() => { if (feed.current) feed.current.scrollTop = feed.current.scrollHeight; }, [lines]);
  return (
    <div className="desk-said">
      <div className="flex items-center justify-between"><span className="lbl">Last said</span><button onClick={onOpenThread} className="mono text-[13px] text-side-mut hover:text-side-ink">full thread ▸</button></div>
      <div ref={feed} className="desk-said-feed">
        {lines === null && <span className="text-[14px] text-side-mut">reading…</span>}
        {lines && lines.length === 0 && <span className="text-[14px] text-side-mut">Nothing said yet in this ticket&apos;s sessions.</span>}
        {lines?.map((l, i) => { const prev = lines[i - 1]; const gap = !prev || +new Date(l.ts) - +new Date(prev.ts) > 10 * 60e3; return (
          <div key={`${l.ts}-${i}`} className={`desk-row ${l.role}`}>
            {gap && l.role === "you" && <span className="mono desk-when">{fmtTime(l.ts)}</span>}
            <button onClick={() => onSelect(l.id)} className={`desk-bub ${l.role} ${sel === l.id ? "on" : ""}`} aria-label="open in full"><Scannable text={l.text} plain={l.role === "you"} /></button>
          </div>); })}
      </div>
    </div>
  );
}
