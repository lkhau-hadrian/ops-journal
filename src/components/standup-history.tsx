"use client";
// Standup history: every day a standup was saved, newest first, grouped by week. Each
// row says how big the day was and which projects it touched, and opens that day's
// standup as it was saved.
import Link from "next/link";
import type { StandupDay } from "@/lib/standup-types";

const fmtDay = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const weekOf = (d: string) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
const fmtWeek = (d: string) => `Week of ${new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" })}`;
const plain = (s: string) => s.replace(/\*\*/g, "");

export function StandupHistory({ days, today }: { days: StandupDay[]; today: string }) {
  const weeks: { week: string; days: StandupDay[] }[] = [];
  for (const d of days) { const w = weekOf(d.date); const last = weeks.at(-1); if (last?.week === w) last.days.push(d); else weeks.push({ week: w, days: [d] }); }
  return (
    <div className="desk-page flex h-full min-h-0 flex-col">
      <div className="desk-head" data-pad-zone="doc">
        <div className="desk-head-row">
          <span className="desk-title">Standup history</span>
          <span className="mono text-[15.5px] text-side-mut">{days.length} day{days.length === 1 ? "" : "s"}</span>
          <span className="ml-auto flex items-center gap-2"><Link href="/standup" data-pad="su-today" className="btn desk-btn strong">Today</Link></span>
        </div>
      </div>
      <div className="su-body">
        {!days.length && <p className="su-empty">No standups saved yet. Generate one on the Standup page and it shows up here, one row per day.</p>}
        {weeks.map((w) => (
          <section key={w.week} className="su-hist-week">
            <h2 className="su-hist-wk mono">{fmtWeek(w.week)}</h2>
            {w.days.map((d) => (
              <Link key={d.date} href={d.date === today ? "/standup" : `/standup/${d.date}`} data-pad={`su-day-${d.date}`} className="su-hist-row">
                <span className="su-hist-day">{fmtDay(d.date)}{d.date === today && <span className="mono su-hist-today">today</span>}</span>
                <span className="mono su-hist-n">{d.tickets} ticket{d.tickets === 1 ? "" : "s"}{d.notes ? ` · ${d.notes} notes` : ""}</span>
                <span className="su-hist-proj">{d.projects.map((p) => <span key={p.name} className="su-hist-chip" style={{ "--proj": p.color ?? "var(--side-mut)" } as React.CSSProperties}><span className="su-sq" />{p.name}</span>)}</span>
                {d.first && <span className="su-hist-first">{plain(d.first)}</span>}
              </Link>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
