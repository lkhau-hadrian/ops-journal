import Link from "next/link";
import { notFound } from "next/navigation";
import { MC, deptById } from "@v2/lib/depts";
import { lifecycle } from "@v2/lib/lifecycle";
import { mapTicket } from "@v2/lib/map-ticket";
import { ticketView } from "@v2/lib/ticket-view";
import { LiveMap } from "@v2/components/live-map";
import { LoopWorkspace } from "@v2/components/loop-workspace";
import { readCrew } from "@/lib/crew";
import { readPlanFile } from "@/lib/plan-store";
import { Workshop } from "@v2/components/workshop";
import { KeyWorkshop, hasKeyPage, keyOfParam } from "@v2/components/key-workshop";
import { PmWorkshop } from "@v2/components/roadmap-gantt";
import { LiveNow } from "@v2/components/now-line";
import { service } from "@/lib/pm/service";
import { WriteupPane } from "@v2/components/writeup-pane";
import { findWriteup } from "@/lib/docs";
import { MC_REPO, openIssues } from "@/lib/gh-issues";
import { openPrsOf } from "@/lib/pr-groups";
import { readPrs } from "@/lib/prs";
import { progressParts, ticketProgress } from "@/lib/built";
import { crewPlanOf, floorMerged } from "@/lib/built-read";
import { expireVanished } from "@/lib/segment";
import { runningTickets } from "@/lib/store";

// One ticket, opened from the Gantt or the map. An epic is its PM's Workshop (gh#195): the roadmap's Gantt, under its Now line (gh#451). A planned one is its Workshop (gh#193): the agents,
// the steps and design, the inspector and the scoreboard, with Jira's stages behind ?view=stages.
// Any other: its build loop as a workspace (the first tab, when it's on the loop), and its stage map.
// Any ticket shows its living write-up (gh#232): in the Workshop's pane, or under ?tab=writeup.
// A key with a plan but no row on its board (a sub-task's, gh#404) opens that plan's Workshop, never a 404.
// The header names each open PR for it (its key or a sub-task's) and who that PR waits on, in the
// words its row on /prs uses (#77).
export default async function TicketPage({ params, searchParams }: { params: Promise<{ dept: string; key: string }>; searchParams: Promise<{ tab?: string; view?: string }> }) {
  const { dept, key } = await params;
  const { tab, view: shown } = await searchParams;
  if (dept === MC.id && /^\d+$/.test(key)) return <IssueWorkshop n={Number(key)} />;
  const d = deptById(dept);
  const orPlan = () => { const k = keyOfParam(key); if (hasKeyPage(k)) return <KeyWorkshop keyRef={k} />; notFound(); };
  if (!d?.source) return orPlan();
  expireVanished(runningTickets()); // a closed window shows as ended, not live
  const board = await service(d.source)?.board().catch(() => null);
  const epic = board?.epics.find((e) => e.key === key.toUpperCase()) ?? board?.tasks.find((t) => t.key === key.toUpperCase() && t.isEpic);
  if (epic) return (
    <div className="tc" style={{ "--dept": d.color } as React.CSSProperties}>
      <header className="tc-head">
        <Link href={d.id === "legal" ? "/" : `/d/${d.id}`} className="tc-back">← {d.name} Gantt</Link>
        <span className="tc-key">{epic.key}</span>
        <h1>{epic.title}</h1>
        <span className="tc-fact">{epic.planEnd ? `Due ${new Date(epic.planEnd + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : "No due date"}</span>
        <a href={epic.url} target="_blank" rel="noreferrer" className="tc-jira">Open in Jira ↗</a>
      </header>
      {/* The Now line (gh#451): which ticket is working right now, from the floor, not Jira. */}
      <LiveNow dept={d.id} epic={epic.key} />
      <PmWorkshop size="page" epicKey={epic.key} title={epic.title} color={d.color} />
    </div>
  );
  const lc = await lifecycle(d.source, key.toUpperCase(), { all: false }).catch(() => null);
  if (!lc) return orPlan();
  const { ticket, proposals, managerSession } = mapTicket(lc);
  const t = lc.task;
  const steps = lc.steps.filter((s) => s.key && !s.requirement);
  const crew = readCrew(t.key);
  const onLoop = !!crew.loop, hasCrew = onLoop || crew.workers.length > 0;
  // A planned ticket (gh#174) opens on its Workshop; its stage map is a link away.
  const planned = !!crew.plan && !crew.plan.skipped && !!readPlanFile(t.key);
  // An unplanned ticket can be kicked off from its page (gh#193 193-4), on the loop too (gh#311): the Workshop opens on the kick-off.
  const view = ticketView({ planned, hasCrew, tab, view: shown });
  const base = `/t/${d.id}/${t.key}`;
  const allPrs = readPrs(MC_REPO).prs, prs = openPrsOf(allPrs, [t.key, ...steps.map((s) => s.key)]);
  // What's built (gh#491): merged on GitHub or the floor counts first, Jira's Done after it in grey.
  const built = ticketProgress(steps.map((s) => ({ key: s.key, done: s.status === "done" })), floorMerged([t.key], allPrs, [t.epic ?? ""]), crewPlanOf(t.key));
  const bw = built && progressParts(built);
  const back = { href: d.id === "legal" ? "/" : `/d/${d.id}`, label: `${d.name} Gantt` };
  const prFacts = (cls: string) => prs.map((p) => (
    <span key={p.url} className={`${cls} tc-pr`} title={`${p.repo} #${p.number}: ${p.title}`}>
      <a href={p.url} target="_blank" rel="noreferrer">PR #{p.number}</a> <span className={`pr-why on-${p.waits.on}`}>{p.waits.why}</span>
    </span>
  ));
  // A planned ticket's Workshop is the page's header too, in one row as its template draws it (gh#346).
  if (planned && view === "workshop") return (
    <div className="tc" style={{ "--dept": d.color } as React.CSSProperties}>
      <Workshop size="page" ticketKey={t.key} title={t.title} href={base} due={t.planEnd || null} color={d.color}
        head={{ back, facts: <>{prFacts("wk-fact")}<a href={t.url} target="_blank" rel="noreferrer" className="wk-fact wk-link">Open in Jira ↗</a></> }} />
    </div>
  );
  return (
    <div className="tc" style={{ "--dept": d.color } as React.CSSProperties}>
      <header className="tc-head">
        <Link href={back.href} className="tc-back">← {back.label}</Link>
        <span className="tc-key">{t.key}</span>
        <h1>{t.title}</h1>
        {bw && <span className="tc-fact">{bw.built} {steps.length ? "sub-tasks" : "plan steps"}{bw.jira && <em className="tc-jira-n"> · {bw.jira}</em>}</span>}
        <span className="tc-fact">{t.planEnd ? `Due ${new Date(t.planEnd + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : "No due date"}</span>
        {prFacts("tc-fact")}
        <a href={t.url} target="_blank" rel="noreferrer" className="tc-jira">Open in Jira ↗</a>
      </header>
      {planned ? (
        view === "map" && <nav className="tc-tabs" aria-label="Views"><Link href={base}>← The Workshop</Link><span className="quiet">Jira&apos;s stages for {t.key}</span></nav>
      ) : (
        <nav className="tc-tabs" aria-label="Views">
          <Link href={`${base}?tab=loop`} className={view === "loop" ? "on" : ""}>Workspace</Link>
          <Link href={`${base}?tab=map`} className={view === "map" ? "on" : ""}>Stage map</Link>
          <Link href={`${base}?tab=writeup`} className={view === "writeup" ? "on" : ""}>Write-up</Link>
          <Link href={`${base}?view=kickoff`} className={view === "workshop" ? "on" : ""}>Kick off</Link>
          {!onLoop && <span className="quiet">{hasCrew ? "Old per-agent path, shown as its loop" : "No crew yet"}</span>}
        </nav>
      )}
      {view === "workshop"
        ? <Workshop size="page" ticketKey={t.key} title={t.title} href={base} due={t.planEnd || null} color={d.color} />
        : view === "writeup"
        ? <div className="tc-wu"><WriteupPane at={(() => { try { return findWriteup(`ticket:${t.key}`); } catch { return null; } })()} ticketKey={t.key} /></div>
        : view === "loop"
        ? <LoopWorkspace dept={d.id} ticketKey={t.key} subtasks={steps.map((s) => ({ key: s.key, title: s.title, status: s.status }))} />
        : <LiveMap ticket={ticket} dept={d.id} proposals={proposals} managerSession={managerSession} />}
    </div>
  );
}

// One of Mission Control's own issues with a plan (gh#191): its Workshop, from the plan file and the
// issue list gh already keeps, never Jira's lifecycle (there is none).
function IssueWorkshop({ n }: { n: number }) {
  const key = `gh#${n}`;
  if (!readPlanFile(key)) notFound();
  const issue = openIssues().issues.find((i) => i.number === n);
  return (
    <div className="tc" style={{ "--dept": MC.color } as React.CSSProperties}>
      <header className="tc-head">
        <Link href="/flow" className="tc-back">← Flow map</Link>
        <span className="tc-key">#{n}</span>
        <h1>{issue?.title ?? `Issue #${n}`}</h1>
        {issue && <a href={issue.url} target="_blank" rel="noreferrer" className="tc-jira">Open on GitHub ↗</a>}
      </header>
      <Workshop size="page" ticketKey={key} title={issue?.title} color={MC.color} />
    </div>
  );
}
