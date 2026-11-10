"use client";
// PRs in flight, the CTO's view: every pull request the work has open across every repo, in
// three lanes by who it waits on (you, the agent, CI), then what merged this week. Each row
// names its ticket and links to it, so a PR is never far from the work it ships. Facts from
// gh (lib/prs.ts); re-reads every 30 seconds.
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Pr } from "@/lib/prs";

const LOC_BUDGET = 600; // lib/prs.ts's (that module reads gh, so it stays on the server)

const ago = (iso: string, now: number) => { const h = (now - Date.parse(iso)) / 3_600_000; return h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`; };
const LANES: { on: Pr["waits"]["on"]; title: string; blurb: string }[] = [
  { on: "you", title: "Waiting on you", blurb: "Green and ready: review and merge" },
  { on: "agent", title: "With the agent", blurb: "Draft, conflicts, red checks or changes requested" },
  { on: "ci", title: "Checks running", blurb: "Back in a few minutes" },
];
type Row = Pr & { href: string | null }; // href: the ticket's page in the app, its Jira issue, or its GitHub issue

export function PrsBoard() {
  const [d, setD] = useState<{ prs: Row[]; at: number; errors: string[] } | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => fetch("/api/prs", { cache: "no-store" }).then((r) => r.json()).then((b) => { if (alive) { setD(b); setNow(Date.now()); } }).catch(() => {});
    load();
    // gh is read behind the page: look again soon after the first (empty) answer, then every 30s.
    const t = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, d?.at ? 30_000 : 4000);
    return () => { alive = false; window.clearInterval(t); };
  }, [d?.at]);

  if (!d || !d.at) return <div className="pr"><p className="quiet">Reading every repo&apos;s pull requests from GitHub…</p></div>;
  const open = d.prs.filter((p) => p.state === "open");
  const merged = d.prs.filter((p) => p.state === "merged").sort((a, b) => (b.merged ?? "").localeCompare(a.merged ?? ""));
  const yours = open.filter((p) => p.waits.on === "you").length;
  return (
    <div className="pr">
      <header className="pr-sum">
        <p><b>{open.length} open</b> across {new Set(open.map((p) => p.repo)).size || 0} repo{new Set(open.map((p) => p.repo)).size === 1 ? "" : "s"}{yours ? <>, <span className="you">{yours} waiting on you</span></> : ""}. <span className="go">{merged.length} merged</span> in the last 7 days.</p>
        <p className="quiet">From GitHub, {ago(new Date(d.at).toISOString(), now)} ago.{d.errors.length ? ` Couldn't read: ${d.errors.join("; ")}.` : ""}</p>
      </header>
      <div className="pr-lanes">
        {LANES.map((l) => {
          const rows = open.filter((p) => p.waits.on === l.on);
          return (
            <section key={l.title} className={`pr-lane on-${l.on}`}>
              <h2>{l.title} <em>{rows.length}</em></h2>
              <p className="quiet">{l.blurb}</p>
              {rows.length ? <ul>{rows.map((p) => <Row key={`${p.repo}#${p.number}`} p={p} now={now} />)}</ul> : <p className="pr-none">Nothing here.</p>}
            </section>
          );
        })}
      </div>
      <section className="pr-merged">
        <h2>Merged this week <em>{merged.length}</em></h2>
        {merged.length ? <ul>{merged.map((p) => <Row key={`${p.repo}#${p.number}`} p={p} now={now} />)}</ul> : <p className="pr-none">Nothing merged in the last 7 days.</p>}
      </section>
    </div>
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
      {p.state !== "open" && <div className="pr-facts"><Size s={p.size} /></div>}
      {p.state === "open" && (
        <div className="pr-facts">
          <span className={`pr-why on-${p.waits.on}`}>{p.waits.why}</span>
          {ci && <span className={`pr-ci ${p.ci}`}>{ci}</span>}
          {p.review === "approved" && <span className="pr-ci success">approved</span>}
          {p.base !== "main" && p.base !== "master" && <span className="pr-ci failure">base {p.base}</span>}
          <Size s={p.size} />
          <span className="mono quiet">{p.branch}</span>
        </div>
      )}
    </li>
  );
}
