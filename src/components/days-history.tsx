"use client";
// Today's history: every day that has been built, newest first, grouped by week. Each
// row opens that day; the day before the newest one is offered too, so a day that was
// never built is one click from being built.
import Link from "next/link";
import type { DaySummary } from "@/lib/day";

const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const weekOf = (d: string) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toLocaleDateString("en-CA"); };
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
const back = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() - n); return x.toLocaleDateString("en-CA"); };

export function DaysHistory({ days, today }: { days: DaySummary[]; today: string }) {
  const built = new Set(days.map((d) => d.date));
  // The last seven calendar days that have not been built, so they can be.
  const missing = Array.from({ length: 7 }, (_, i) => back(today, i)).filter((d) => !built.has(d));
  const weeks: { week: string; days: DaySummary[] }[] = [];
  for (const d of days) { const w = weekOf(d.date); const last = weeks.at(-1); if (last?.week === w) last.days.push(d); else weeks.push({ week: w, days: [d] }); }
  return (
    <div className="desk-page flex min-h-full flex-col">
      <div className="desk-head" data-pad-zone="doc">
        <div className="desk-head-row">
          <span className="desk-title">Day history</span>
          <span className="mono text-[15.5px] text-side-mut">{days.length} day{days.length === 1 ? "" : "s"} built</span>
          <span className="ml-auto flex items-center gap-2"><Link href="/" data-pad="t2-today" className="btn desk-btn strong">Today</Link></span>
        </div>
      </div>
      <div className="su-body">
        {missing.length > 0 && <section className="su-hist-week">
          <h2 className="su-hist-wk mono">Not built yet · last 7 days</h2>
          <div className="t2-missing">{missing.map((d) => <Link key={d} href={d === today ? "/" : `/?date=${d}`} data-pad={`t2-day-${d}`} className="btn desk-btn">{d === today ? "Today" : fmtDay(d)}</Link>)}</div>
        </section>}
        {!days.length && <p className="su-empty">No days built yet. Open a day and press Build the day.</p>}
        {weeks.map((w) => (
          <section key={w.week} className="su-hist-week">
            <h2 className="su-hist-wk mono">Week of {new Date(`${w.week}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" })}</h2>
            {w.days.map((d) => (
              <Link key={d.date} href={d.date === today ? "/" : `/?date=${d.date}`} data-pad={`t2-day-${d.date}`} className="su-hist-row">
                <span className="su-hist-day">{fmtDay(d.date)}{d.date === today && <span className="mono su-hist-today">today</span>}</span>
                <span className="mono su-hist-n">{dur(d.minutes)} · {d.tickets} ticket{d.tickets === 1 ? "" : "s"}{d.closed ? ` · ${d.closed} closed` : ""}</span>
                <span className="su-hist-proj">{d.projects.map((p) => <span key={p.name} className="su-hist-chip" style={{ "--proj": p.color } as React.CSSProperties}><span className="su-sq" />{p.name} {dur(p.minutes)}</span>)}</span>
                {d.lead && <span className="su-hist-first">{d.lead}</span>}
              </Link>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
