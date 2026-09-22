"use client";
import type { Project, Ticket } from "@/lib/types";
import { fmtDur, fmtK, fmtTime, isRunning, segDuration, sumUsage, weighted } from "@/lib/format";
import { loopStep } from "@/lib/loop";
import { StagePill } from "./bits";
const RANGE_MS = { day: 24 * 3600e3, week: 7 * 24 * 3600e3, month: 30 * 24 * 3600e3 };
export function Timeline({ tickets, projectOf, range, now, onSelect, onStop, grouped = false, showAll = false, entryTicks = true }: { tickets: Ticket[]; projectOf: Record<string, Project>; range: "day" | "week" | "month"; now: number; onSelect: (id: string) => void; onStop: (id: string) => void; grouped?: boolean; showAll?: boolean; entryTicks?: boolean }) {
  const span = RANGE_MS[range]; const end = now + span * 0.04, start = end - span;
  const pct = (t: number) => Math.max(0, Math.min(100, ((t - start) / span) * 100));
  const inWindow = (t: Ticket) => t.segments.some((s) => (s.ended_at ? +new Date(s.ended_at) : now) >= start);
  const rows = tickets.filter((t) => inWindow(t) || (showAll && t.status === "open")).sort((a, b) => (isRunning(b) ? 1 : 0) - (isRunning(a) ? 1 : 0) || a.id.localeCompare(b.id));
  const sections = grouped ? [...Object.values(projectOf).map((p) => ({ key: p.id, project: p as Project | null, items: rows.filter((t) => t.project_id === p.id) })), { key: "__none", project: null, items: rows.filter((t) => !t.project_id || !projectOf[t.project_id]) }].filter((s) => s.items.length > 0) : [{ key: "all", project: null, items: rows }];
  const ticks: number[] = []; const step = range === "day" ? 3600e3 * 3 : range === "week" ? 24 * 3600e3 : 5 * 24 * 3600e3;
  for (let t = Math.ceil(start / step) * step; t < end; t += step) ticks.push(t);
  const tickLabel = (t: number) => range === "day" ? new Date(t).toLocaleTimeString("en-US", { hour: "numeric" }) : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const labelW = grouped ? "w-[340px]" : "w-[280px]"; const labelML = grouped ? "ml-[340px]" : "ml-[280px]";
  return (
    <div className="border border-ink bg-bg">
      <div className={`relative h-[22px] border-b border-line md:mr-[150px] ${labelML}`}>{ticks.map((t) => <span key={t} className="mono absolute top-1 -translate-x-1/2 whitespace-nowrap text-[10px] text-mut" style={{ left: `${pct(t)}%` }}>{tickLabel(t)}</span>)}</div>
      {rows.length === 0 && <div className="p-4 text-mut">No segments in this window. <code>ops start &lt;id&gt;</code> in a terminal.</div>}
      {sections.map((sec) => (
        <div key={sec.key}>
          {grouped && <div className="lbl flex items-center gap-2 border-t border-line-soft bg-soft px-2.5 py-1"><span className="inline-block h-2.5 w-2.5 border border-ink" style={{ background: sec.project?.color ?? "var(--bg)" }} />{sec.project ? <a href={`/project/${sec.project.id}`} className="text-ink hover:underline">{sec.project.name}</a> : "Unassigned"}<span>· {sec.items.length}</span></div>}
          {sec.items.map((t) => {
            const color = projectOf[t.project_id ?? ""]?.color ?? "#6b7280"; const running = isRunning(t);
            return (
              <div key={t.id} className="flex items-stretch border-t border-line-soft">
                <button onClick={() => onSelect(t.id)} className={`flex ${labelW} shrink-0 items-center gap-2 border-r border-line px-2.5 py-1.5 text-left text-[12.5px]`}>
                  <span className="inline-block h-2.5 w-2.5 shrink-0 border border-ink" style={{ background: color }} /><span className="mono text-[11.5px] text-mut">{t.id}</span><span className="min-w-0 flex-1 truncate">{t.title}</span>{grouped && <StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} />}
                </button>
                <div className="relative h-[34px] flex-1">
                  {ticks.map((x) => <span key={x} className="absolute top-0 h-full border-l border-line-soft" style={{ left: `${pct(x)}%` }} />)}
                  <span className="absolute top-0 h-full border-l-2 border-red" style={{ left: `${pct(now)}%` }} />
                  {t.segments.map((s) => { const a = +new Date(s.started_at), b = s.ended_at ? +new Date(s.ended_at) : now; if (b < start) return null; const live = s.ended_at === null; return (
                    <div key={s.id} onClick={() => onSelect(t.id)} title={`${fmtTime(s.started_at)}–${s.ended_at ? fmtTime(s.ended_at) : "now"} · ${fmtDur(segDuration(s, now))} · ${fmtK(weighted(s.usage ?? {}))} weighted · ${s.commits.length} commits`} className={`absolute top-2 h-[18px] cursor-pointer border border-ink ${live ? "pulse" : ""}`} style={{ left: `${pct(a)}%`, width: `${Math.max(pct(b) - pct(a), 0.8)}%`, background: color }}>
                      {live && <button onClick={(e) => { e.stopPropagation(); onStop(t.id); }} title="stop this ticket" className="absolute -right-px -top-[4px] flex h-6 w-6 items-center justify-center border border-ink bg-bg text-[9px] text-ink hover:bg-red hover:text-white">■</button>}
                    </div>); })}
                  {t.changelog.filter((c) => +new Date(c.ts) >= start && !["entry", "start", "stop"].includes(c.kind)).map((c) => <span key={c.id} title={`${c.kind}: ${c.text}`} className="absolute top-0 h-2 -translate-x-1/2" style={{ left: `${pct(+new Date(c.ts))}%`, width: c.kind === "commit" ? 1 : 2, background: c.kind === "ci.fail" || c.kind === "pr.closed" ? "var(--red)" : c.kind.startsWith("pr") ? "var(--violet)" : "var(--ink)" }} />)}
                  {entryTicks && t.journal.filter((e) => +new Date(e.ts) >= start).map((e) => <span key={e.id} title={e.headline} className="absolute bottom-0.5 h-2 w-2 -translate-x-1/2 border border-ink bg-bg" style={{ left: `${pct(+new Date(e.ts))}%` }} />)}
                </div>
                <div className="mono hidden w-[150px] shrink-0 items-center justify-end gap-2.5 border-l border-line px-2.5 text-[11px] text-mut md:flex"><span className="num">{fmtDur(t.segments.reduce((x, s) => x + segDuration(s, now), 0))}</span><span className="num">{fmtK(weighted(sumUsage(t.segments)))}</span>{running && <span className="live">LIVE</span>}</div>
              </div>);
          })}
        </div>
      ))}
    </div>
  );
}
