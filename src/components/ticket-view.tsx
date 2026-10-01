"use client";
// One ticket. The stream on the left reads the day back to you; the margin on
// the right holds state: your move, where we are, four numbers. Everything else
// is folded shut with a count. Detail is one click away, never on screen uninvited.
import { useState } from "react";
import { useOps } from "./ops-provider";
import { StagePill } from "./bits";
import { Stream } from "./stream";
import { DeskGantt, DeskLane, DeskLastSaid, DeskStory } from "./desk";
import { TurnPanel } from "./turn-panel";
import { loopStep } from "@/lib/loop";
import { Scannable } from "./scannable";
import { sourceLink } from "@/lib/source";

import { fmtDur, isRunning, segDuration } from "@/lib/format";

export function Fold({ title, count, children, open: init = false }: { title: string; count?: number | string; children: React.ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(init);
  return (
    <div className="border-b border-line-soft">
      <button onClick={() => setOpen(!open)} className="fold-h">
        <span className="lbl">{title}{count !== undefined && count !== 0 && <span className="ml-1.5 font-normal text-faint">{count}</span>}</span>
        <span className="mono text-[12px] text-faint">{open ? "▾" : "▸"}</span>
      </button>
      {open && <div className="px-[18px] pb-3">{children}</div>}
    </div>
  );
}


export function TicketView({ id }: { id: string }) {
  const { state, now, act, projectOf } = useOps();
  const t = state.tickets.find((x) => x.id === id);
  const [gantt, setGantt] = useState(false);
  const [thread, setThread] = useState(false);
  const [sel, setSel] = useState<string | null>(null); // turn open in full under the story
  if (!t) return <div className="p-5 text-mut">No ticket {id}.</div>;
  const p = projectOf[t.project_id ?? ""]; const running = isRunning(t);
  const live = t.segments.find((s) => !s.ended_at);
  const src = sourceLink(t);
  // The desk wears its project's colour: every emphasised phrase and accent derives from --proj (see globals.css). No project → the default violet.
  const hue = p?.color ? ({ "--proj": p.color } as React.CSSProperties) : undefined;
  return (
    <div className="desk-page flex h-full min-h-0 flex-col" style={hue}>
      <div className="desk-head">
        <div className="desk-head-row">
          <span className="mono desk-id">{t.id}</span>
          <span className="desk-title truncate"><Scannable text={t.title} /></span>
          <StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} />
          {running && <span className="live">LIVE</span>}
          <span className="ml-auto flex items-center gap-2">
            {running && <button onClick={() => act(t.id, "stop")} className="btn desk-btn strong">■ Stop</button>}
            {t.status === "open" ? <button onClick={() => act(t.id, "close")} className="btn desk-btn">Close</button> : <button onClick={() => act(t.id, "reopen")} className="btn desk-btn">Reopen</button>}
          </span>
        </div>
        <div className="desk-head-row meta">
          {p ? <a href={`/project/${p.id}`} className="flex shrink-0 items-center gap-1.5 font-semibold text-side-ink hover:underline"><span className="inline-block h-[9px] w-[9px]" style={{ background: p.color }} />{p.name}</a> : <span className="shrink-0">no project</span>}
          {src
            ? <a href={src.url} target="_blank" rel="noreferrer" className="mono desk-src" title={src.kind === "github" ? "Open the GitHub issue" : "Open the Jira task"}><span>{src.kind === "github" ? "GitHub" : "Jira"}</span><span className="text-side-ink">{src.label}</span><span>↗</span></a>
            : <span className="mono shrink-0 text-[13px]">{t.source === "self" ? "created here" : t.source}</span>}
          {t.priority && <span className="pill desk-pill">{t.priority}</span>}
          <span className="mono shrink-0 text-[13px]">{(live ?? t.segments.at(-1))?.git_branch ?? "—"}</span>
          {live && <span className="mono shrink-0 text-[13px]">running {fmtDur(segDuration(live, now))}</span>}
          <span className="ml-auto min-w-0 max-w-[52ch] truncate" title={t.context.situation.replace(/\*\*/g, "")}><Scannable text={t.context.situation} /></span>
        </div>
      </div>
      {/* This ticket's sessions on a clock axis; the Gantt tab at the right edge opens every ticket. */}
      <DeskLane t={t} tickets={state.tickets} color={p?.color ?? "#6b7280"} now={now} gantt={gantt} onGantt={setGantt} onStop={(id) => act(id, "stop")} />

      {gantt ? <DeskGantt tickets={state.tickets} projectOf={projectOf} now={now} onStop={(id) => act(id, "stop")} /> :
      <div className="grid min-h-0 flex-1 grid-cols-1">
        <div className="flex min-h-0 flex-col">
          {thread
            ? <div className="desk-thread flex min-h-0 flex-1 flex-col"><div className="flex shrink-0 items-center gap-3 border-b border-side-line px-6 py-2"><button onClick={() => setThread(false)} className="mono text-[13px] text-side-mut hover:text-side-ink">◂ back to the desk</button><span className="lbl text-side-mut">Full thread</span></div><Stream ticket={t} /></div>
            : <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_380px]">
                {/* Story cells stay put; with a bubble open, the panel takes the rest and scrolls on its own. */}
                <div className={`flex min-h-0 flex-col bg-side ${sel ? "" : "overflow-y-auto"}`}>
                  <div className={sel ? "shrink-0" : ""}><DeskStory key={sel ?? "desk"} t={t} compact={!!sel} /></div>
                  {sel && <TurnPanel ticketId={t.id} sel={sel} onSelect={setSel} onClose={() => setSel(null)} />}
                </div>
                <DeskLastSaid ticketId={t.id} sel={sel} onSelect={(id) => setSel(id === sel ? null : id)} onOpenThread={() => setThread(true)} />
              </div>}
        </div>
      </div>}
    </div>
  );
}
