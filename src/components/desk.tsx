"use client";
// The desk. Built for one moment: you alt-tab into a terminal and think
// "which one was this?". Every running ticket is a tab with its next action
// under the name and a small time bar; the selected tab shows its story as
// cells and the last few lines said. A Gantt tab at the end shows every
// ticket's segments on one axis. Graphite, like the sidebar, because this is
// the part of the page that behaves like a console.
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Project, Ticket } from "@/lib/types";
import { fmtDur, fmtTime, isRunning, segDuration } from "@/lib/format";
import { Timeline } from "./timeline";

const firstSentence = (s: string) => { const m = s.match(/^[^.!?]*[.!?]/); return m ? m[0].trim() : s; };
const nextAction = (t: Ticket) => t.waiting_on[0] ?? (t.where_we_are ? firstSentence(t.where_we_are) : "No next action recorded yet.");
const DAY = 24 * 3600e3;

export function DeskTabs({ tickets, current, projectOf, now, gantt, onGantt }: { tickets: Ticket[]; current: Ticket; projectOf: Record<string, Project>; now: number; gantt: boolean; onGantt: (v: boolean) => void }) {
  const router = useRouter();
  // Running tickets, plus the one being viewed if it is stopped, in id order.
  const tabs = useMemo(() => { const set = new Map<string, Ticket>(); for (const t of tickets) if (isRunning(t)) set.set(t.id, t); set.set(current.id, current); return [...set.values()].sort((a, b) => a.id.localeCompare(b.id)); }, [tickets, current]);
  return (
    <div className="desk-tabs">
      {tabs.map((t) => {
        const p = projectOf[t.project_id ?? ""]; const color = p?.color ?? "#6b7280";
        const live = t.segments.find((s) => !s.ended_at); const last = live ?? [...t.segments].sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
        const today = t.segments.filter((s) => +new Date(s.ended_at ?? now) >= now - DAY).reduce((a, s) => a + segDuration(s, now), 0);
        const pct = Math.max(4, Math.min(100, (today / (8 * 3600e3)) * 100)); // an 8h workday fills the bar
        const on = !gantt && t.id === current.id;
        return (
          <button key={t.id} onClick={() => { onGantt(false); if (t.id !== current.id) router.push(`/ticket/${t.id}`); }} className={`desk-tab ${on ? "on" : ""}`} style={{ "--tab-color": color } as React.CSSProperties}>
            <div className="desk-tab-title"><span className="desk-dot" style={{ background: color }} /><span className="mono desk-id">{t.id}</span><span className="truncate">{t.title}</span>{live && <span className="desk-live" title="a terminal is on this ticket" />}</div>
            <div className="desk-tab-next">{nextAction(t)}</div>
            <div className="desk-tab-time">
              <span className="desk-bar"><span style={{ width: `${pct}%`, background: color }} /></span>
              <span className="mono">{today > 0 ? fmtDur(today) : "—"}{live ? "" : last ? ` · stopped ${fmtTime(last.ended_at ?? last.started_at)}` : ""}</span>
            </div>
          </button>
        );
      })}
      <button onClick={() => onGantt(true)} className={`desk-tab desk-tab-gantt ${gantt ? "on" : ""}`} style={{ "--tab-color": "var(--side-ink)" } as React.CSSProperties}>
        <div className="desk-tab-title"><span className="mono desk-id">▤</span><span>Gantt</span></div>
        <div className="desk-tab-next">Every ticket&apos;s sessions on one axis.</div>
        <div className="desk-tab-time"><span className="mono">{tickets.filter(isRunning).length} live · {tickets.filter((t) => t.status === "open").length} open</span></div>
      </button>
    </div>
  );
}

export function DeskGantt({ tickets, projectOf, now, onStop }: { tickets: Ticket[]; projectOf: Record<string, Project>; now: number; onStop: (id: string) => void }) {
  const router = useRouter();
  const [range, setRange] = useState<"day" | "week" | "month">("day");
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg">
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-6 py-2.5">
        <span className="lbl">Sessions</span>
        <div className="seg">{(["day", "week", "month"] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={range === r ? "on" : ""}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div>
        <span className="mono ml-auto text-[11px] text-mut">bar = a session · | commit · | PR · red line = now</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <Timeline tickets={tickets} projectOf={projectOf} range={range} now={now} onSelect={(id) => router.push(`/ticket/${id}`)} onStop={onStop} grouped showAll entryTicks={false} />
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
        <p>{onYou ?? (where ? firstSentence(where) : "Nothing on you right now, and the heartbeat has not written where we are yet.")}</p>
      </div>
      {cells.map(([k, v]) => (
        <div key={k} className={`desk-cell ${k === "Result" ? "result" : ""}`}>
          <span className="lbl">{k}</span>
          <p className={v ? "" : "empty"}>{v ?? (k === "Result" ? "Not yet." : `No story yet. Write it with ops star ${t.id}.`)}</p>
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
  return (
    <div className="desk-facts">
      <span><b>{t.segments.length}</b> session{t.segments.length === 1 ? "" : "s"}</span>
      <span><b>{fmtDur(time)}</b></span>
      <span><b>{commits}</b> commit{commits === 1 ? "" : "s"}</span>
      {t.prs.map((pr) => <a key={pr.number} href={pr.url} target="_blank" rel="noreferrer"><b>#{pr.number}</b> {pr.state}{pr.ci ? ` · ci ${pr.ci}` : ""}</a>)}
      {t.aliases.length > 0 && <span className="mono">{t.aliases.join(" · ")}</span>}
    </div>
  );
}

export function DeskLastSaid({ ticketId, onOpenThread }: { ticketId: string; onOpenThread: () => void }) {
  const [lines, setLines] = useState<{ ts: string; role: "you" | "claude"; text: string }[] | null>(null);
  useEffect(() => { let on = true; const load = async () => { const r = await fetch(`/api/tickets/${ticketId}/recent?n=12`, { cache: "no-store" }); if (r.ok && on) setLines((await r.json()).lines); }; load(); const iv = setInterval(load, 15000); return () => { on = false; clearInterval(iv); }; }, [ticketId]);
  return (
    <div className="desk-said">
      <div className="flex items-center justify-between"><span className="lbl">Last said</span><button onClick={onOpenThread} className="mono text-[11px] text-side-mut hover:text-side-ink">full thread ▸</button></div>
      <div className="mt-2 flex flex-col">
        {lines === null && <span className="text-[12.5px] text-side-mut">reading…</span>}
        {lines && lines.length === 0 && <span className="text-[12.5px] text-side-mut">Nothing said yet in this ticket&apos;s sessions.</span>}
        {lines?.map((l, i) => <div key={`${l.ts}-${i}`} className={`desk-msg ${l.role}`}><span className="mono desk-who">{l.role}{l.role === "you" ? ` ${fmtTime(l.ts)}` : ""}</span>{l.text}</div>)}
      </div>
    </div>
  );
}
