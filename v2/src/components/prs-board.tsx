"use client";
// PRs in flight, the CTO's view: every pull request the work has open across every repo, in
// three lanes by who it waits on (you, the agent, CI), then what merged in the last 7 or 30
// days. A department filter sits over the lanes, and inside each lane and the merged list a
// PR sits under its ticket's department (#77, lib/pr-groups.ts), with the merged count per
// department beside the list. Each row names its ticket and links to it, so a PR is never far
// from the work it ships. Facts from gh (lib/prs.ts); re-reads every 30 seconds.
import Link from "next/link";
import { useEffect, useState } from "react";
import { groupByDept, mergedIn } from "@/lib/pr-groups";
import type { Pr } from "@/lib/prs";
import { FLAG_LABEL, hrs, line, n, type Score } from "@/lib/scoreboard";

const LOC_BUDGET = 600; // lib/prs.ts's (that module reads gh, so it stays on the server)

const ago = (iso: string, now: number) => { const h = (now - Date.parse(iso)) / 3_600_000; return h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`; };
const LANES: { on: Pr["waits"]["on"]; title: string; blurb: string }[] = [
  { on: "you", title: "Waiting on you", blurb: "Green and ready: review and merge" },
  { on: "agent", title: "With the agent", blurb: "Draft, conflicts, red checks or changes requested" },
  { on: "ci", title: "Checks running", blurb: "Back in a few minutes" },
];
type Row = Pr & { href: string | null; dept: string }; // href: the ticket's page in the app, its Jira issue, or its GitHub issue
type DeptRef = { id: string; name: string; color: string | null };
const WINDOWS = [7, 30] as const;
type Scored = Score & { href: string };

export function PrsBoard() {
  const [d, setD] = useState<{ prs: Row[]; at: number; errors: string[]; depts?: DeptRef[]; scores?: Scored[] } | null>(null);
  const [now, setNow] = useState(0);
  const [only, setOnly] = useState<string | null>(null); // one department, or all
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(7);
  useEffect(() => {
    let alive = true;
    const load = () => fetch("/api/prs", { cache: "no-store" }).then((r) => r.json()).then((b) => { if (alive) { setD(b); setNow(Date.now()); } }).catch(() => {});
    load();
    // gh is read behind the page: look again soon after the first (empty) answer, then every 30s.
    const t = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, d?.at ? 30_000 : 4000);
    return () => { alive = false; window.clearInterval(t); };
  }, [d?.at]);

  if (!d || !d.at) return <div className="pr"><p className="quiet">Reading every repo&apos;s pull requests from GitHub…</p></div>;
  const depts = d.depts ?? [];
  const order = depts.map((x) => x.id);
  const mine = (p: Row) => !only || p.dept === only;
  const openAll = d.prs.filter((p) => p.state === "open");
  const mergedAll = mergedIn(d.prs, days, now);
  const open = openAll.filter(mine);
  const merged = mergedAll.filter(mine);
  const yours = open.filter((p) => p.waits.on === "you").length;
  const repos = new Set(open.map((p) => p.repo)).size;
  const byDept = groupByDept(merged, order);
  const shown = only ? depts.filter((x) => x.id === only) : depts;
  return (
    <div className="pr">
      <header className="pr-sum">
        <p><b>{open.length} open</b> across {repos} repo{repos === 1 ? "" : "s"}{yours ? <>, <span className="you">{yours} waiting on you</span></> : ""}. <span className="go">{merged.length} merged</span> in the last {days} days{only ? <> in {depts.find((x) => x.id === only)?.name ?? only}</> : ""}.</p>
        <p className="quiet">From GitHub, {ago(new Date(d.at).toISOString(), now)} ago.{d.errors.length ? ` Couldn't read: ${d.errors.join("; ")}.` : ""}</p>
      </header>
      <nav className="pr-depts" aria-label="Department">
        <button type="button" className={only ? "" : "on"} aria-pressed={!only} onClick={() => setOnly(null)}>All <em>{openAll.length}</em></button>
        {depts.map((x) => (
          <button key={x.id} type="button" className={only === x.id ? "on" : ""} aria-pressed={only === x.id} onClick={() => setOnly(only === x.id ? null : x.id)} style={x.color ? { "--dept": x.color } as React.CSSProperties : undefined}>
            {x.name} <em title="Open now">{openAll.filter((p) => p.dept === x.id).length}</em>
          </button>
        ))}
      </nav>
      <div className="pr-lanes">
        {LANES.map((l) => {
          const rows = open.filter((p) => p.waits.on === l.on);
          return (
            <section key={l.title} className={`pr-lane on-${l.on}`}>
              <h2>{l.title} <em>{rows.length}</em></h2>
              <p className="quiet">{l.blurb}</p>
              {rows.length ? <ByDept rows={rows} depts={depts} order={order} now={now} /> : <p className="pr-none">Nothing here.</p>}
            </section>
          );
        })}
      </div>
      <section className="pr-merged">
        <div className="pr-merged-h">
          <h2>Merged in the last {days} days <em>{merged.length}</em></h2>
          <div className="pr-window" role="group" aria-label="Window">
            {WINDOWS.map((w) => <button key={w} type="button" className={days === w ? "on" : ""} aria-pressed={days === w} onClick={() => setDays(w)}>{w} days</button>)}
          </div>
        </div>
        <p className="pr-counts" aria-label="Merged per department">
          {shown.map((x) => { const c = byDept.find((g) => g.dept === x.id)?.rows.length ?? 0; return <span key={x.id} className={c ? "" : "none"}><Dot c={x.color} />{x.name} <b>{c}</b></span>; })}
        </p>
        {merged.length ? <ByDept rows={merged} depts={depts} order={order} now={now} /> : <p className="pr-none">Nothing merged in the last {days} days.</p>}
      </section>
      <Scoreboard scores={d.scores ?? []} />
    </div>
  );
}

const Dot = ({ c }: { c: string | null }) => <i className="pr-dot" style={c ? { background: c } : undefined} aria-hidden />;

// Rows under their department's heading, in the departments' order; "No ticket" last.
function ByDept({ rows, depts, order, now }: { rows: Row[]; depts: DeptRef[]; order: string[]; now: number }) {
  return (
    <>
      {groupByDept(rows, order).map((g) => {
        const x = depts.find((y) => y.id === g.dept);
        return (
          <div key={g.dept} className="pr-dept">
            <h3><Dot c={x?.color ?? null} />{x?.name ?? g.dept} <em>{g.rows.length}</em></h3>
            <ul>{g.rows.map((p) => <Row key={`${p.repo}#${p.number}`} p={p} now={now} />)}</ul>
          </div>
        );
      })}
    </>
  );
}

// Its size against the 600-line budget (Trailboss BR-5): net lines, generated files left out.
function Size({ s }: { s: Pr["size"] }) {
  if (!s) return null;
  const tip = `${s.add} added, ${s.del} deleted across ${s.files - s.generated} file${s.files - s.generated === 1 ? "" : "s"}${s.generated ? ` (${s.generated} generated, not counted)` : ""} · budget ${LOC_BUDGET} each way`;
  return <span className={`pr-size${s.over ? " over" : ""}`} title={tip}>+{s.add} −{s.del}{s.over ? " · over budget" : ""}</span>;
}

function Row({ p, now }: { p: Row; now: number }) {
  const href = p.href;
  const ci = p.ci === "success" ? "✓ checks" : p.ci === "failure" ? "✕ checks" : p.ci === "pending" ? "● checks" : null;
  return (
    <li className="pr-row">
      <div className="pr-top">
        <a href={p.url} target="_blank" rel="noreferrer" className="pr-n">{p.repo.split("/")[1]} #{p.number}</a>
        {p.ticket && (href?.startsWith("/") ? <Link href={href} className="pr-t">{p.ticket}</Link> : href ? <a href={href} target="_blank" rel="noreferrer" className="pr-t">{p.ticket}</a> : <span className="pr-t">{p.ticket}</span>)}
        <time title={p.state === "merged" ? `Merged ${p.merged}` : `Opened ${p.created}`}>{p.state === "merged" && p.merged ? `merged ${ago(p.merged, now)} ago` : `open ${ago(p.created, now)}`}</time>
      </div>
      <a href={p.url} target="_blank" rel="noreferrer" className="pr-title">{p.title}</a>
      {p.state !== "open" && <div className="pr-facts">{p.auto && <span className="pr-ci success" title={`Mission Control squash-merged it at ${p.auto.sha.slice(0, 7)} on your approved label: checks green, no open review threads, auto-merge on for ${p.repo}. Logged on ${p.auto.item}.`}>merged on your label · {p.auto.sha.slice(0, 7)}</span>}<Size s={p.size} /></div>}
      {p.state === "open" && (
        <div className="pr-facts">
          <span className={`pr-why on-${p.waits.on}`}>{p.waits.why}</span>
          {ci && <span className={`pr-ci ${p.ci}`}>{ci}</span>}
          {p.review === "approved" && <span className="pr-ci success">approved</span>}
          {p.labels?.includes("approved") && <span className="pr-ci success" title="Your approved label. The heartbeat merges at this head only where you turned auto-merge on; a push makes it stale and it comes off.">your label: approved</span>}
          {p.base !== "main" && p.base !== "master" && <span className="pr-ci failure">base {p.base}</span>}
          {p.merge && p.merge !== "clean" && <span className={`pr-ci ${p.merge === "unknown" ? "pending" : "failure"}`} title="GitHub's merge state. Mission Control squash-merges only at clean, and sends a branch behind main back for a rebase once per head and main tip.">merge: {p.merge}</span>}
          <Size s={p.size} />
          <span className="mono quiet">{p.branch}</span>
        </div>
      )}
    </li>
  );
}

// The retro scoreboard (lib/scoreboard.ts): a line per ticket, opening to a row per item.
// "–" is a number nobody measured, never a zero.
function Scoreboard({ scores }: { scores: Scored[] }) {
  if (!scores.length) return null;
  return (
    <section className="pr-score">
      <h2>Scoreboard <em>{scores.length}</em></h2>
      <p className="quiet">Per ticket on the build loop: review rounds, CI cycles (failing head commits), lines against the {LOC_BUDGET} budget, hours to ready and to merge.</p>
      <ul>{scores.map((s) => (
        <li key={s.key}>
          <details>
            <summary>
              {s.href.startsWith("/") ? <Link href={s.href} className="pr-t">{s.key}</Link> : <a href={s.href} target="_blank" rel="noreferrer" className="pr-t">{s.key}</a>}
              <span>{line(s)}</span>
              {s.flags.map((f) => <span key={f} className={`pr-ci ${f === "reworked" ? "" : "failure"}`}>{FLAG_LABEL[f]}</span>)}
            </summary>
            <div className="pr-score-t"><table>
              <thead><tr><th>Item</th><th>State</th><th title="The Reviewer's send-backs · your changes-requested label">Rounds</th><th title="Head commits whose checks failed">CI</th><th>Lines</th><th title="Building · in review · waiting on you">Build · review · you</th><th>To ready</th><th>To merge</th><th /></tr></thead>
              <tbody>{s.rows.map((r) => (
                <tr key={r.key}>
                  <td className="mono">{r.pr ? <a href={r.pr.url} target="_blank" rel="noreferrer">{r.key} #{r.pr.number}</a> : r.key}</td>
                  <td>{r.state}</td>
                  <td>{r.sentBack} · {n(r.yours)}</td>
                  <td>{n(r.ci)}</td>
                  <td className={r.size?.over ? "pr-size over" : "pr-size"}>{r.size ? `+${r.size.add} −${r.size.del}` : "–"}</td>
                  <td>{hrs(r.hours.building)} · {hrs(r.hours.review)} · {hrs(r.hours.lannon)}</td>
                  <td>{hrs(r.hours.ready)}</td>
                  <td>{hrs(r.hours.merge)}</td>
                  <td>{r.flags.map((f) => FLAG_LABEL[f]).join(", ")}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </details>
        </li>
      ))}</ul>
    </section>
  );
}
