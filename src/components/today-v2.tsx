"use client";
// Today v2. The day as it went: where the hours went (a heat map per project, brighter
// = more of that hour in its terminals), the day's biggest moments, then one card per
// ticket with its steps on a line of diamonds from before to after, who it touched, and
// what's waiting. Clicking a project row, a moment, a ticket chip or a box on the people
// map narrows everything to it. Built from the Figma Make design (Oct 2026). The day is
// generated on demand and saved per day (lib/day.ts); this page only reads it.
import Link from "next/link";
import { useMemo, useState } from "react";
import { People3D } from "./people-3d";
import { Scannable } from "./scannable";
import type { Day, DayTicket } from "@/lib/day-types";

type Filter = { type: "project"; value: string } | { type: "ticket"; value: string } | null;
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : m ? `${m}m` : "—");
const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const hourLabel = (h: number, first: boolean) => (h === 12 ? "12 PM" : first || h === 13 ? `${((h + 11) % 12) + 1} ${h < 12 ? "AM" : "PM"}` : String(((h + 11) % 12) + 1));
const level = (m: number) => (m <= 0 ? 0 : m < 15 ? 1 : m < 30 ? 2 : m < 45 ? 3 : 4);
const toMin = (s: string) => { const m = s.match(/(\d+):(\d+)\s*(AM|PM)/i); return m ? ((+m[1] % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0)) * 60 + +m[2] : 0; };
const P = (color: string | null) => ({ "--p": color ?? "#9ca3af" }) as React.CSSProperties;

function Mark({ t }: { t: DayTicket }) { return <span className="t2-mark" style={P(t.color)}><i />{t.id} · {t.project ?? "no project"}</span>; }

function Heatmap({ day, filter, onFilter }: { day: Day; filter: Filter; onFilter: (f: Filter) => void }) {
  const hours = Array.from({ length: day.lastHour - day.firstHour + 1 }, (_, i) => day.firstHour + i);
  const projOf = filter?.type === "ticket" ? day.tickets.find((t) => t.id === filter.value)?.project : filter?.type === "project" ? filter.value : null;
  const cols = { gridTemplateColumns: `150px repeat(${hours.length}, minmax(0, 1fr)) 64px` };
  return (
    <section className="t2-sec">
      <div className="t2-sh"><span>Where the hours went</span><small>Select a project row to narrow the day</small></div>
      <div className="t2-heat">
        <div className="t2-hours" style={cols}><span />{hours.map((h, i) => <span key={h}>{hourLabel(h, i === 0)}</span>)}<span>Total</span></div>
        <div className="t2-hrow whole" style={cols}><strong><i />Whole day</strong>{day.hours.map((m, i) => <i key={i} className={`t2-cell l${level(m)}`} title={`${hourLabel(hours[i], true)} · ${m}m`} />)}<time>{dur(day.minutes)}</time></div>
        {day.projects.map((p) => {
          const on = projOf === p.name, dim = !!projOf && !on;
          return (
            <button key={p.id} type="button" className={`t2-hrow ${on ? "on" : ""} ${dim ? "dim" : ""}`} style={{ ...cols, ...P(p.color) }} onClick={() => onFilter(on && filter?.type === "project" ? null : { type: "project", value: p.name })}>
              <strong><i />{p.name}</strong>{p.hours.map((m, i) => <i key={i} className={`t2-cell l${level(m)}`} title={`${hourLabel(hours[i], true)} · ${p.name} · ${m}m`} />)}<time>{dur(p.minutes)}</time>
            </button>
          );
        })}
        <div className="t2-legend"><span>Less</span>{[0, 1, 2, 3, 4].map((l) => <i key={l} className={`l${l}`} />)}<span>More of that hour in the project&apos;s terminals</span></div>
      </div>
    </section>
  );
}

function Moments({ day, shown, onFilter }: { day: Day; shown: Set<string>; onFilter: (f: Filter) => void }) {
  const list = day.tickets.flatMap((t) => t.steps.filter((s) => s.big).map((s) => ({ t, s }))).sort((a, b) => toMin(a.s.time) - toMin(b.s.time));
  if (!list.length) return null;
  return (
    <section className="t2-sec">
      <div className="t2-sh"><span>The day&apos;s biggest moments</span><small>Select a moment to show its ticket</small></div>
      <div className="t2-moments">
        {list.map(({ t, s }, i) => (
          <button key={i} type="button" className={shown.has(t.id) ? "" : "off"} style={P(t.color)} onClick={() => onFilter({ type: "ticket", value: t.id })}>
            <time>{s.time}</time><span><i />{t.name}</span><p>{s.text.replace(/\*\*/g, "")}</p>
          </button>
        ))}
      </div>
    </section>
  );
}

function Card({ t, compact }: { t: DayTicket; compact: boolean }) {
  return (
    <article className={`t2-card ${compact ? "compact" : ""}`} style={P(t.color)} id={`t2-${t.id}`}>
      <header className="t2-ch">
        <div className="t2-id">
          <div className="t2-titlerow"><Mark t={t} /><h2>{t.name}</h2></div>
          <p>{t.what}</p>
        </div>
        <div className="t2-time"><strong>{dur(t.minutes)}</strong><time>{t.span}</time></div>
      </header>
      <div className="t2-result">
        {t.status && <span className="t2-status">{t.status}</span>}
        <p><Scannable text={t.result} /></p>
      </div>
      <div className={`t2-kept ${t.starred.length ? "has" : ""}`}>
        <span>You kept</span>
        {t.starred.length ? t.starred.map((s, i) => <blockquote key={i}><b>★ You starred · {s.at}</b>&ldquo;{s.text}&rdquo;</blockquote>) : <small>Nothing starred or noted on this ticket.</small>}
      </div>
      <div className="t2-jh"><span>How it went</span><small>{t.entries} journal entr{t.entries === 1 ? "y" : "ies"} · {t.messages} message{t.messages === 1 ? "" : "s"} from you</small></div>
      <ol className="t2-line">
        <li className="before"><i className="t2-dia" /><time>Before</time><div><p>{t.before}</p></div></li>
        {t.steps.map((s, i) => (
          <li key={i} className={`${s.dead ? "dead" : ""} ${s.big ? "big" : ""} ${s.star ? "star" : ""}`}>
            <i className="t2-dia" /><time>{s.time}</time>
            <div><p>{s.tag && <b>{s.tag}</b>}<Scannable text={s.text} /></p>{s.why && <small>{s.why}</small>}</div>
          </li>
        ))}
        <li className="after"><i className="t2-dia" /><time>After</time><div><p><Scannable text={t.after} /></p></div></li>
      </ol>
      <footer className="t2-foot">
        {t.next && <span>Next <strong>{t.next}</strong></span>}
        {t.waiting && <span>Waiting on <strong>{t.waiting}</strong></span>}
        {t.people.length > 0 && <span>People <strong>{t.people.join(" · ")}</strong></span>}
      </footer>
    </article>
  );
}

export function TodayV2({ initial, date, today }: { initial: Day | null; date: string; today: string }) {
  const [day, setDay] = useState<Day | null>(initial);
  const [filter, setFilter] = useState<Filter>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const generate = async () => {
    setBusy(true); setErr(null);
    try { const r = await fetch("/api/day", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date }) }); const j = await r.json(); if (!r.ok) setErr(j.error ?? "Could not build the day."); else { setDay(j.day); setFilter(null); } }
    catch { setErr("Could not reach the app."); } finally { setBusy(false); }
  };
  const shownTickets = useMemo(() => (!day ? [] : !filter ? day.tickets : filter.type === "ticket" ? day.tickets.filter((t) => t.id === filter.value) : day.tickets.filter((t) => t.project === filter.value)), [day, filter]);
  const shown = useMemo(() => new Set(shownTickets.map((t) => t.id)), [shownTickets]);
  // The arrows step one calendar day, built or not, so any past day can be opened and
  // built (or rebuilt). A day that isn't built yet shows the Build button.
  const shift = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
  const older = shift(date, -1), newer = date < today ? shift(date, 1) : null;
  const isToday = date === today;
  const filterName = !filter ? "" : filter.type === "project" ? filter.value : day?.tickets.find((t) => t.id === filter.value)?.name ?? "";
  const pick = (f: Filter) => { setFilter(f); if (f?.type === "ticket") requestAnimationFrame(() => document.getElementById(`t2-${f.value}`)?.scrollIntoView({ behavior: "smooth", block: "start" })); };
  return (
    <div className="desk-page t2 flex min-h-full flex-col">
      <div className="desk-head" data-pad-zone="doc">
        <div className="desk-head-row">
          <span className="desk-title">Today</span>
          <span className="su-nav">
            <Link href={`/?date=${older}`} data-pad="t2-older" className="btn desk-btn" title={fmtDay(older)}>←</Link>
            {newer ? <Link href={newer === today ? "/" : `/?date=${newer}`} data-pad="t2-newer" className="btn desk-btn" title={fmtDay(newer)}>→</Link> : <span className="btn desk-btn su-nav-off" aria-hidden="true">→</span>}
            <Link href="/days" data-pad="t2-history" className="btn desk-btn">History</Link>
            {!isToday && <Link href="/" data-pad="t2-today" className="btn desk-btn">Today</Link>}
          </span>
          <span className="mono text-[14px] text-side-mut">{day ? `built ${new Date(day.generated_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "not built yet"}</span>
          <span className="ml-auto flex items-center gap-2"><button type="button" onClick={generate} disabled={busy} data-pad="t2-generate" className="btn desk-btn strong">{busy ? "Reading the terminals…" : day ? (isToday ? "Rebuild" : "Rebuild this day") : "Build the day"}</button></span>
        </div>
      </div>
      <div className="t2-content">
        <section className="t2-dayhead">
          <div><span>{new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" })}</span><h1>{new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" })}</h1></div>
          {day && <p><strong>{dur(day.minutes)}</strong> in the terminals · {day.tickets.length} ticket{day.tickets.length === 1 ? "" : "s"}{day.prsMerged ? ` · ${day.prsMerged} PR${day.prsMerged === 1 ? "" : "s"} merged` : ""}{day.closed ? ` · ${day.closed} closed` : ""}</p>}
        </section>
        {err && <p className="t2-empty" role="alert">{err}</p>}
        {!day && !busy && <p className="t2-empty">Press <b>Build the day</b> and this page reads every terminal that worked on {isToday ? "today" : fmtDay(date)}: where the hours went, the biggest moments, and each ticket from before to after. It takes a minute or two, and the day is saved once it&apos;s built.</p>}
        {busy && !day && <p className="t2-empty">Reading the terminals…</p>}
        {day && <div className={busy ? "t2-stale" : ""}>
          {filter && <div className="t2-filter"><span>Showing</span><strong>{filterName}</strong><small>{filter.type === "ticket" ? "One ticket across the whole day" : "One project across the whole day"}</small><button type="button" className="btn desk-btn" onClick={() => setFilter(null)}>Show all work</button></div>}
          <Heatmap day={day} filter={filter} onFilter={pick} />
          <Moments day={day} shown={shown} onFilter={pick} />
          <section className="t2-sec">
            <div className="t2-sh"><span>Each ticket</span><small>Select a ticket to show only its work</small></div>
            <div className="t2-chips">
              <button type="button" className={!filter ? "on" : ""} onClick={() => setFilter(null)}>All tickets <small>{day.tickets.length}</small></button>
              {day.tickets.map((t) => <button key={t.id} type="button" style={P(t.color)} className={filter?.type === "ticket" && filter.value === t.id ? "on" : ""} onClick={() => pick({ type: "ticket", value: t.id })}>{t.name}<small>{dur(t.minutes)}</small></button>)}
            </div>
            <div className={`t2-cards ${shownTickets.length === 1 ? "single" : ""}`}>
              {shownTickets.map((t) => <Card key={t.id} t={t} compact={shownTickets.length > 1 && t.minutes < 90} />)}
            </div>
            {!filter && day.around && <div className="t2-around"><b>Happened around you, not your time:</b> {day.around}</div>}
          </section>
          <People3D day={day} shown={shown} onPick={(id) => pick({ type: "ticket", value: id })} />
          {day.waiting.length > 0 && <section className="t2-sec">
            <div className="t2-sh"><span>Waiting on</span></div>
            <div className="t2-wait">
              {day.waiting.filter((w) => !filter || !w.ticket || shown.has(w.ticket)).map((w, k) => <div key={k}><strong>{w.owe ? `You owe ${w.who}` : w.who}</strong><p>{w.what}<small>{day.tickets.find((t) => t.id === w.ticket)?.name ?? "Not on today's tickets"}</small></p></div>)}
            </div>
          </section>}
        </div>}
      </div>
    </div>
  );
}
