"use client";
// One level of the reporting chain (gh#427): the same seven sections in the same order on the VP's,
// a director's, a project manager's and a task lead's page, every line one level down. Opening it
// moves this level's read marker, so Since you last looked is only what's new to him next time.
// "Seen as" is the page that level's agent reads when it writes its report.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { LevelPage, Line } from "@/lib/chain-view";
import type { Report } from "@/lib/chain";
import { ApproveList } from "./approve-list";

const HW: Record<Report["health"], string> = { blocked: "Blocked", "at-risk": "At risk", "on-track": "On track", done: "Done" };
const pt = (iso: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
const ago = (iso: string, now: string) => {
  const m = Math.max(0, Math.round((Date.parse(now) - Date.parse(iso)) / 60_000));
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const dueOf = (ymd: string, now: string) => {
  const n = Math.round((Date.parse(`${ymd}T12:00:00`) - Date.parse(`${new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })}T12:00:00`)) / 86_400_000);
  const d = new Date(`${ymd}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${d}, ${n < 0 ? `${-n} day${n === -1 ? "" : "s"} late` : n === 0 ? "due today" : n === 1 ? "due tomorrow" : `due in ${n} days`}`;
};

export function ChainPage({ page: pg, seenAs }: { page: LevelPage; seenAs: { cmd: string; text: string; error?: string } | null }) {
  const router = useRouter();
  // He opened this level: what was new as of this read is no longer new (the page view, not Seen as).
  useEffect(() => {
    if (seenAs) return;
    void fetch("/api/chain/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ level: pg.slug, scope: pg.scope, at: pg.at }) }).catch(() => null);
  }, [seenAs, pg.slug, pg.scope, pg.at]);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 60_000);
    return () => window.clearInterval(t);
  }, [router]);
  const a = pg.approve;
  const health = pg.report?.health ?? pg.shown.health;
  return (
    <div className="ch">
      <header className="ch-head">
        <nav className="ch-up" aria-label="Up the chain">
          {pg.up.map((u) => <Link key={u.href} href={u.href}>{u.title}</Link>)}
          {pg.up.length > 0 && <span aria-current="page">{levelName(pg)}</span>}
        </nav>
        <div className="ch-title">
          <h1>{pg.title}</h1>
          {pg.report || pg.level !== "manager" ? <span className={`ch-health h-${health}`}>{HW[health]}</span> : <span className="ch-health">No report yet</span>}
          {pg.fresh.stale && <span className="ch-stale">Stale</span>}
        </div>
        <div className="bp-tabs ch-tabs" role="tablist">
          <Link href={pg.href} role="tab" aria-selected={!seenAs} className={seenAs ? "" : "on"}>The page</Link>
          <Link href={`${pg.href}?view=seen-as`} role="tab" aria-selected={!!seenAs} className={seenAs ? "on" : ""} title={`What this level's agent reads when it writes its report: ${pg.seenAs}`}>Seen as {levelName(pg).toLowerCase()}</Link>
        </div>
      </header>
      {seenAs ? (
        <section className="bp-sec ch-seen" aria-label="Seen as">
          <div className="bp-sec-h"><h4>What it reads</h4><span className="bp-note bp-mono">{seenAs.cmd}</span></div>
          <p className="bp-note">The exact page this agent reads before it writes its report. A bad report with good input here is a bad roll-up; bad input here is the level below.</p>
          {seenAs.error ? <p className="ch-err">Couldn&apos;t read it: {seenAs.error}</p> : <pre className="ch-pre">{seenAs.text}</pre>}
        </section>
      ) : (
        <div className="bp-body ch-body">
          <Sec n={1} title="Needs you" count={pg.needs.length} note={pg.level === "vp" ? "every decision waiting on you" : "only this level's decisions"}>
            <Lines items={pg.needs} now={pg.at} none="" />
            <ApproveList bare match={(r) => (a.dept ? r.dept === a.dept : a.epic ? r.epic === a.epic || r.key === a.epic : a.keys ? a.keys.includes(r.key) : true)}
              empty={pg.needs.length ? null : <p className="ch-none">Nothing waits on you here.</p>} />
          </Sec>
          <Sec n={2} title="Since you last looked" count={pg.since.lines.length} note={pg.since.marker ? `since ${pt(pg.since.marker)} PT` : "the past day; from your next visit, only what's new since"}>
            <Lines items={pg.since.lines} now={pg.at} none="Nothing new at this level or below." />
          </Sec>
          <Sec n={3} title="At risk" count={pg.risk.lines.length} note={pg.risk.lines.length ? `worst: ${HW[pg.risk.worst].toLowerCase()}` : undefined}>
            <Lines items={pg.risk.lines} now={pg.at} none="Nothing at risk at this level or below." />
          </Sec>
          <Sec n={4} title="Where things stand" note={pg.report ? undefined : pg.level === "manager" ? "no report yet" : "no report of its own: rolled up here from below"}>
            <p className="ch-headline">{pg.stand.headline}</p>
            {pg.stand.progress.map((p) => <p key={p} className="ch-progress bp-mono">{p}</p>)}
            {pg.stand.below.length > 0 && <h5 className="ch-sub">{pg.level === "manager" ? "Its PRs and windows" : "Below"}</h5>}
            <Lines items={pg.stand.below} now={pg.at} none="" />
          </Sec>
          <Sec n={5} title="What's next, with who" count={pg.next.length}>
            <Lines items={pg.next} now={pg.at} none="Nothing next in its report." />
          </Sec>
          <Sec n={6} title="Blocked, and on whom" count={pg.blocked.length}>
            <Lines items={pg.blocked} now={pg.at} none="Nothing blocked." />
          </Sec>
          <Sec n={7} title="Freshness">
            <Fresh pg={pg} />
          </Sec>
        </div>
      )}
    </div>
  );
}

const levelName = (pg: LevelPage) => (pg.level === "vp" ? "VP" : pg.level === "director" ? "Director" : pg.level === "pm" ? "Project manager" : "Task lead");

function Sec({ n, title, count, note, children }: { n: number; title: string; count?: number; note?: string; children: React.ReactNode }) {
  return (
    <section className="bp-sec ch-sec" aria-label={title}>
      <div className="bp-sec-h"><h4><span className="ch-n">{n}</span>{title}{count ? <em className="ch-count">{count}</em> : null}</h4>{note && <span className="bp-note">{note}</span>}</div>
      {children}
    </section>
  );
}

function Lines({ items, now, none }: { items: Line[]; now: string; none: string }) {
  if (!items.length) return none ? <p className="ch-none">{none}</p> : null;
  return (
    <ul className="ch-lines">
      {items.map((l, i) => {
        const body = (
          <>
            <span className="ch-t">{l.text}</span>
            <span className="ch-s">
              {l.due && <b className="ch-due">{dueOf(l.due, now)}</b>}
              {l.sub && <span>{l.sub}</span>}
              {l.when && <span suppressHydrationWarning>{ago(l.when, now)}</span>}
            </span>
          </>
        );
        const cls = `ch-line${l.tone ? ` t-${l.tone}` : ""}`;
        return (
          <li key={`${i}-${l.text}`} className={cls}>
            {!l.href ? <span className="ch-a">{body}</span>
              : /^https?:/.test(l.href) ? <a className="ch-a" href={l.href} target="_blank" rel="noreferrer">{body}</a>
              : <Link className="ch-a" href={l.href}>{body}</Link>}
          </li>
        );
      })}
    </ul>
  );
}

function Fresh({ pg }: { pg: LevelPage }) {
  const f = pg.fresh;
  return (
    <dl className="ch-fresh">
      <dt>Last reported</dt>
      <dd suppressHydrationWarning>{f.at ? <>{pt(f.at)} PT · {ago(f.at, pg.at)} · {f.by === "rollup" ? "rolled up by the heartbeat" : "written by its agent"}</> : "Never: no report yet"}</dd>
      <dt>Newest below</dt>
      <dd suppressHydrationWarning>{f.newestBelow ? <>{pt(f.newestBelow)} PT · {ago(f.newestBelow, pg.at)}</> : "Nothing below has reported"}</dd>
      <dt>Cadence</dt>
      <dd>Reports every {f.cadenceMin < 120 ? `${f.cadenceMin} min` : `${f.cadenceMin / 60} h`}, and as soon as something below it moves; stale once the newest below is 90 min newer than its own</dd>
      <dt>State</dt>
      <dd className={f.stale ? "ch-stale-line" : ""}>{f.line ? <>{f.line[0].toUpperCase()}{f.line.slice(1)}{f.nudged && f.nudged === f.at ? " · the beat nudged it once for this stretch" : ""}</> : f.notAbsorbed ? `Fresh: ${f.notAbsorbed} newer below, inside the 90 min` : "Fresh: it has absorbed everything below"}</dd>
    </dl>
  );
}
