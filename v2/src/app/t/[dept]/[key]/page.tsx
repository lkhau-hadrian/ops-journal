import Link from "next/link";
import { notFound } from "next/navigation";
import { deptById } from "@v2/lib/depts";
import { lifecycle } from "@v2/lib/lifecycle";
import { mapTicket } from "@v2/lib/map-ticket";
import { LiveMap } from "@v2/components/live-map";
import { LoopWorkspace } from "@v2/components/loop-workspace";
import { readCrew } from "@/lib/crew";
import { expireVanished } from "@/lib/segment";
import { runningTickets } from "@/lib/store";

// One ticket, opened from the Gantt or the map: its build loop as a workspace (the first tab,
// when the ticket is on the loop), and its stage map.
export default async function TicketPage({ params, searchParams }: { params: Promise<{ dept: string; key: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { dept, key } = await params;
  const { tab } = await searchParams;
  const d = deptById(dept);
  if (!d?.source) notFound();
  expireVanished(runningTickets()); // a closed window shows as ended, not live
  const lc = await lifecycle(d.source, key.toUpperCase(), { all: false }).catch(() => null);
  if (!lc) notFound();
  const { ticket, proposals, managerSession } = mapTicket(lc);
  const t = lc.task;
  const steps = lc.steps.filter((s) => s.key && !s.requirement);
  const crew = readCrew(t.key);
  const onLoop = !!crew.loop, hasCrew = onLoop || crew.workers.length > 0;
  const view = tab === "map" || (!hasCrew && tab !== "loop") ? "map" : "loop";
  const base = `/t/${d.id}/${t.key}`;
  return (
    <div className="tc" style={{ "--dept": d.color } as React.CSSProperties}>
      <header className="tc-head">
        <Link href={d.id === "legal" ? "/" : `/d/${d.id}`} className="tc-back">← {d.name} Gantt</Link>
        <span className="tc-key">{t.key}</span>
        <h1>{t.title}</h1>
        <span className="tc-fact">{steps.filter((s) => s.status === "done").length}/{steps.length} sub-tasks</span>
        <span className="tc-fact">{t.planEnd ? `Due ${new Date(t.planEnd + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : "No due date"}</span>
        <a href={t.url} target="_blank" rel="noreferrer" className="tc-jira">Open in Jira ↗</a>
      </header>
      <nav className="tc-tabs" aria-label="Views">
        <Link href={`${base}?tab=loop`} className={view === "loop" ? "on" : ""}>Workspace</Link>
        <Link href={`${base}?tab=map`} className={view === "map" ? "on" : ""}>Stage map</Link>
        {!onLoop && <span className="quiet">{hasCrew ? "Old per-agent path, shown as its loop" : "No crew yet"}</span>}
      </nav>
      {view === "loop"
        ? <LoopWorkspace dept={d.id} ticketKey={t.key} subtasks={steps.map((s) => ({ key: s.key, title: s.title, status: s.status }))} />
        : <LiveMap ticket={ticket} dept={d.id} proposals={proposals} managerSession={managerSession} />}
    </div>
  );
}
