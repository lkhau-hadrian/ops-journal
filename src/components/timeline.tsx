"use client";
// Every ticket's sessions on one clock, grouped by project. A bar is a
// session, the red line is now. Nothing else on the track: commit and entry
// ticks read as noise at this size, and the counts live on the ticket page.
// Graphite, so it sits on the desk and the Gantt page without a white frame.
import type { Project, Ticket } from "@/lib/types";
import { fmtDur, fmtTime, isRunning, segDuration } from "@/lib/format";
import { loopStep } from "@/lib/loop";
import { StagePill } from "./bits";
const RANGE_MS = { day: 24 * 3600e3, week: 7 * 24 * 3600e3, month: 30 * 24 * 3600e3 };
export function Timeline({ tickets, projectOf, range, now, onSelect, onStop, grouped = false, showAll = false }: { tickets: Ticket[]; projectOf: Record<string, Project>; range: "day" | "week" | "month"; now: number; onSelect: (id: string) => void; onStop: (id: string) => void; grouped?: boolean; showAll?: boolean }) {
  const span = RANGE_MS[range]; const end = now + span * 0.04, start = end - span;
  const pct = (t: number) => Math.max(0, Math.min(100, ((t - start) / span) * 100));
  const inWindow = (t: Ticket) => t.segments.some((s) => (s.ended_at ? +new Date(s.ended_at) : now) >= start);
  const rows = tickets.filter((t) => inWindow(t) || (showAll && t.status === "open")).sort((a, b) => (isRunning(b) ? 1 : 0) - (isRunning(a) ? 1 : 0) || a.id.localeCompare(b.id));
  const sections = grouped ? [...Object.values(projectOf).map((p) => ({ key: p.id, project: p as Project | null, items: rows.filter((t) => t.project_id === p.id) })), { key: "__none", project: null, items: rows.filter((t) => !t.project_id || !projectOf[t.project_id]) }].filter((s) => s.items.length > 0) : [{ key: "all", project: null, items: rows }];
  const ticks: number[] = []; const step = range === "day" ? 3600e3 * 3 : range === "week" ? 24 * 3600e3 : 5 * 24 * 3600e3;
  for (let t = Math.ceil(start / step) * step; t < end; t += step) ticks.push(t);
  const tickLabel = (t: number) => range === "day" ? new Date(t).toLocaleTimeString("en-US", { hour: "numeric" }) : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return (
    <div className="gantt">
      <div className={`gantt-axis ${grouped ? "grouped" : ""}`}>{ticks.map((t) => <span key={t} className="mono" style={{ left: `${pct(t)}%` }}>{tickLabel(t)}</span>)}</div>
      {rows.length === 0 && <div className="gantt-empty">No sessions in this window. <code>ops start &lt;id&gt;</code> in a terminal.</div>}
      {sections.map((sec) => (
        <div key={sec.key}>
          {grouped && <div className="gantt-group"><span className="gantt-sq" style={{ background: sec.project?.color ?? "transparent" }} />{sec.project ? <a href={`/project/${sec.project.id}`}>{sec.project.name}</a> : "Unassigned"}<span className="mono gantt-n">{sec.items.length}</span></div>}
          {sec.items.map((t) => {
            const color = projectOf[t.project_id ?? ""]?.color ?? "#6b7280"; const running = isRunning(t);
            return (
              <div key={t.id} className="gantt-row">
                <button onClick={() => onSelect(t.id)} className={`gantt-label ${grouped ? "grouped" : ""}`}>
                  <span className="gantt-sq" style={{ background: color }} /><span className="mono gantt-id">{t.id}</span><span className="gantt-title">{t.title}</span>{grouped && <StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} />}
                </button>
                <div className="gantt-track">
                  {ticks.map((x) => <i key={x} className="gantt-grid" style={{ left: `${pct(x)}%` }} />)}
                  <i className="gantt-now" style={{ left: `${pct(now)}%` }} />
                  {t.segments.map((s) => { const a = +new Date(s.started_at), b = s.ended_at ? +new Date(s.ended_at) : now; if (b < start) return null; const live = s.ended_at === null; return (
                    <div key={s.id} onClick={() => onSelect(t.id)} title={`${fmtTime(s.started_at)} → ${s.ended_at ? fmtTime(s.ended_at) : "now"} · ${fmtDur(segDuration(s, now))}${s.commits.length ? ` · ${s.commits.length} commit${s.commits.length === 1 ? "" : "s"}` : ""}`} className={`gantt-seg ${live ? "live" : ""}`} style={{ left: `${pct(a)}%`, width: `${Math.max(pct(b) - pct(a), 0.6)}%`, background: color }}>
                      {live && <button onClick={(e) => { e.stopPropagation(); onStop(t.id); }} title="stop this ticket" className="gantt-stop">■</button>}
                    </div>); })}
                </div>
                <div className="mono gantt-meta"><span className="num">{fmtDur(t.segments.reduce((x, s) => x + segDuration(s, now), 0))}</span>{running && <span className="live">LIVE</span>}</div>
              </div>);
          })}
        </div>
      ))}
    </div>
  );
}
