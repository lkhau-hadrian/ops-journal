"use client";
// The Now line (gh#451): which ticket in a project is working right now, and what's next, drawn from
// now-line.ts's parts, so the floor card, the project page, the department page and `ops chain pm`
// say the same words. The key opens its task lead's Workshop; the PR opens on GitHub.
import Link from "next/link";
import { useSyncExternalStore } from "react";
import type { Report } from "@/lib/chain";
import { alsoParts, nextParts, nowParts, partsText, type NowLine, type Part } from "@/lib/now-line";
import type { DeptNow, EpicNow } from "@v2/lib/now-live";
import { useCachedPoll } from "./cached-poll";

const EVERY = 15_000;
const HW: Record<Report["health"], string> = { blocked: "Blocked", "at-risk": "At risk", "on-track": "On track", done: "Done" };
const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** A clock for the ages and the "since" day, in whole minutes (null on the server): once a minute is enough. */
const minute = () => Math.floor(Date.now() / 60_000) * 60_000;
const tick = (on: () => void) => { const t = window.setInterval(on, 15_000); return () => window.clearInterval(t); };
const useNow = () => useSyncExternalStore(tick, minute, () => null);

function Parts({ parts }: { parts: Part[] }) {
  return <>{parts.map((p, i) => {
    const cls = p.key ? "nw-key" : undefined;
    if (!p.href) return <span key={i} className={cls}>{p.t}</span>;
    // A key opens its task lead's Workshop in the app; a PR opens on GitHub.
    return /^https?:/.test(p.href) ? <a key={i} className={cls} href={p.href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{p.t}</a>
      : <Link key={i} className={cls} href={p.href} onClick={(e) => e.stopPropagation()}>{p.t}</Link>;
  })}</>;
}

/** The lines: Now, Also in flight when there is any, Next. `compact`: the floor card's size. */
export function NowLines({ line, compact }: { line: NowLine; compact?: boolean }) {
  const now = useNow(), at = now ? new Date(now).toISOString() : undefined, also = alsoParts(line), np = nowParts(line, at), xp = nextParts(line);
  return (
    <div className={`nw${compact ? " nw-compact" : ""}${line.now ? "" : " nw-idle"}`} data-epic={line.epic}>
      <p className="nw-l nw-now" title={compact ? `Now: ${partsText(np)}` : undefined} suppressHydrationWarning><b>Now:</b> <Parts parts={np} /></p>
      {also.length > 0 && <p className="nw-l nw-also" title={compact ? `Also in flight: ${partsText(also)}` : undefined}><b>Also in flight:</b> <Parts parts={also} /></p>}
      <p className="nw-l nw-next" title={compact ? `Next: ${partsText(xp)}` : undefined}><b>Next:</b> <Parts parts={xp} /></p>
    </div>
  );
}

/** One epic's lines on its project page, polled under the ETag like the Workshop. */
export function LiveNow({ dept, epic }: { dept: string; epic: string }) {
  const { data, fail } = useCachedPoll<DeptNow>(`/api/now/${dept}?epic=${encodeURIComponent(epic)}`, () => EVERY);
  const row = data?.epics[0];
  if (!row) return fail && !data ? <p className="nw-wait">The Now line couldn&apos;t be read{fail.body?.error ? `: ${fail.body.error}` : ""}.</p> : null;
  return <div className="nw-bar"><NowLines line={row.now} /></div>;
}

/** The department page (/t/<dept>): one row per epic, its five fields, live. */
export function DeptNowPage({ dept, name }: { dept: string; name: string }) {
  const { data, fail } = useCachedPoll<DeptNow>(`/api/now/${dept}`, () => EVERY);
  const now = useNow();
  return (
    <div className="ch nw-page">
      <header className="ch-head">
        <nav className="ch-up" aria-label="Up the chain"><Link href={dept === "legal" ? "/" : `/d/${dept}`}>{name} Gantt</Link><Link href={`/chain/director/${dept}`}>Director · {name}</Link><span aria-current="page">Now</span></nav>
        <div className="ch-title"><h1>{name}: what&apos;s running now</h1></div>
        <p className="bp-note">One row per project, read live from the floor and each project manager&apos;s latest report; it updates by itself.</p>
      </header>
      {!data ? <p className="ch-none">{fail ? `Couldn't read the floor${fail.body?.error ? `: ${fail.body.error}` : ""}.` : "Reading the floor…"}</p>
        : !data.epics.length ? <p className="ch-none">No project on the {name} board has tickets under it.</p>
        : <div className="bp-body ch-body">{data.epics.map((e) => <EpicRowView key={e.epic} e={e} now={now} />)}</div>}
    </div>
  );
}

function EpicRowView({ e, now }: { e: EpicNow; now: number | null }) {
  return (
    <section className="bp-sec nw-row" aria-label={`${e.epic} ${e.title}`}>
      <div className="bp-sec-h nw-row-h">
        <h4><Link href={e.href} className="nw-epic">{e.epic}</Link> <span className="nw-title">{e.title}</span></h4>
        <span className="nw-tags">
          <span className={`ch-health h-${e.health}`}>{HW[e.health]}</span>
          {e.stale && <span className="ch-stale" title={e.stale}>Stale</span>}
        </span>
      </div>
      <NowLines line={e.now} />
      <dl className="nw-facts">
        <dt>Waits on you</dt>
        <dd>{e.needs.length ? <ul className="nw-needs">{e.needs.map((n, i) => <li key={`${i}-${n.text}`}><Link href={n.href}>{n.text}</Link></li>)}</ul> : <span className="quiet">Nothing. <Link href="/approve">/approve</Link></span>}</dd>
        <dt>Report</dt>
        <dd suppressHydrationWarning>
          {e.report ? <>Its project manager&apos;s, {now ? ago(e.report.at, now) : ""}{e.report.by === "rollup" ? " (rolled up)" : ""}</> : "No report of its own: rolled up from its task leads"}
          {e.stale && <b className="ch-stale-line"> · {e.stale}</b>}
          {" · "}<Link href={`/chain/pm/${e.epic}`}>its chain page</Link>
        </dd>
      </dl>
    </section>
  );
}
