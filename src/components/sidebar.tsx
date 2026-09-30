"use client";
// The sidebar answers one question: which ticket do I want to look at?
// Thin rows grouped under the project they belong to, the way the work is
// talked about ("the nexus stuff", "the Rippling one"). A live ticket pulses
// wherever it sits. One fact beside the name: the issue key, if there is one.
// Closed tickets live on Today; project management lives on Projects.
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useOps } from "./ops-provider";
import type { Project, Ticket } from "@/lib/types";
import { isRunning } from "@/lib/format";
import { Scannable } from "./scannable";
import { sourceLink } from "@/lib/source";

function Row({ t, current }: { t: Ticket; current: boolean }) {
  const src = sourceLink(t);
  const live = isRunning(t);
  // The live dot is the way back to the terminal: click it and the screen goes there,
  // across Spaces. A ticket that has ever run in a directory can be found again, so the
  // dot is clickable whenever there is a cwd to aim at.
  const findable = live || t.segments.some((s) => s.cwd);
  return (
    <Link href={`/ticket/${t.id}`} draggable onDragStart={(e) => e.dataTransfer.setData("text/ticket", t.id)} className={`sb-row ${current ? "on" : ""}`}>
      <span className="mono sb-id">{t.id}</span>
      <span className="sb-body">
        <span className="sb-title"><Scannable text={t.title} /></span>
        {src && <span className="mono sb-key">{src.label}</span>}
      </span>
      {findable && <FocusDot id={t.id} live={live} />}
    </Link>
  );
}

// A button, not a link: it drives the desktop rather than navigating.
function FocusDot({ id, live }: { id: string; live: boolean }) {
  const [miss, setMiss] = useState(false);
  return (
    <button
      type="button"
      className={`sb-live ${live ? "" : "cold"} ${miss ? "miss" : ""}`}
      title={live ? "go to this ticket's terminal" : "go to where this ticket last ran"}
      aria-label="Go to this ticket's terminal"
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          const r = await fetch(`/api/tickets/${id}/focus`, { method: "POST" });
          const j = await r.json();
          if (!j.ok) { setMiss(true); setTimeout(() => setMiss(false), 1200); }
        } catch { setMiss(true); setTimeout(() => setMiss(false), 1200); }
      }}
    />
  );
}

export function Sidebar() {
  const { state, now, projectOf, act, collapsed, setCollapsed } = useOps();
  const path = usePathname();
  const [q, setQ] = useState("");
  const [over, setOver] = useState<string | null>(null);
  const currentId = path.startsWith("/ticket/") ? path.split("/")[2] : null;
  const match = (t: Ticket) => !q || `${t.id} ${t.title} ${projectOf[t.project_id ?? ""]?.name ?? ""} ${t.aliases.join(" ")}`.toLowerCase().includes(q.toLowerCase());
  const open = state.tickets.filter((t) => t.status === "open" && match(t));
  // Running first inside each project, then by id.
  const order = (a: Ticket, b: Ticket) => (isRunning(b) ? 1 : 0) - (isRunning(a) ? 1 : 0) || a.id.localeCompare(b.id);
  const groups: { project: Project | null; items: Ticket[] }[] = [
    ...state.projects.map((p) => ({ project: p as Project | null, items: open.filter((t) => t.project_id === p.id).sort(order) })),
    { project: null, items: open.filter((t) => !t.project_id || !projectOf[t.project_id]).sort(order) },
  ].filter((g) => g.items.length > 0 || (g.project && !q));
  const live = state.tickets.filter(isRunning);
  const closedToday = state.tickets.filter((t) => t.status === "closed" && t.closed_at && now - +new Date(t.closed_at) < 864e5).length;
  const drop = (pid: string | null) => (e: React.DragEvent) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/ticket"); if (id) act(id, "move", { project: pid }); };
  const nav = (h: string, label: string) => { const on = h === "/" ? path === "/" : path.startsWith(h); return <Link href={h} className={`sb-nav ${on ? "on" : ""}`}>{label}</Link>; };

  if (collapsed) return (
    <aside className="sb sb-collapsed">
      <button onClick={() => setCollapsed(false)} aria-label="Expand sidebar" className="sb-toggle">›</button>
      {live.map((t) => <Link key={t.id} href={`/ticket/${t.id}`} title={`${t.id} ${t.title}`} className="sb-live" style={{ background: projectOf[t.project_id ?? ""]?.color ?? "var(--red)" }} />)}
      <span className="mono sb-vert">{open.length} open</span>
    </aside>
  );
  return (
    <aside className="sb">
      <div className="sb-head">
        <Link href="/" className="sb-brand">Ops Journal</Link>
        <button onClick={() => setCollapsed(true)} aria-label="Collapse sidebar" className="sb-toggle">‹</button>
      </div>
      <nav className="sb-navs">{nav("/", "Today")}{nav("/timeline", "Gantt")}{nav("/project", "Projects")}</nav>
      <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter tickets" placeholder="Filter" className="sb-filter" />
      <div className="sb-list">
        {groups.map((g) => {
          const key = g.project?.id ?? "__none";
          return (
            <div key={key} onDragOver={(e) => { e.preventDefault(); setOver(key); }} onDragLeave={() => setOver(null)} onDrop={drop(g.project?.id ?? null)} className={`sb-group ${over === key ? "over" : ""}`} style={g.project?.color ? ({ "--proj": g.project.color } as React.CSSProperties) : undefined}>
              <div className="sb-group-head">
                <span className="sb-sq" style={{ background: g.project?.color ?? "transparent", borderColor: g.project ? g.project.color : "var(--side-mut)" }} />
                {g.project ? <Link href={`/project/${g.project.id}`} className="sb-group-name">{g.project.name}</Link> : <span className="sb-group-name">unassigned</span>}
                <span className="mono sb-group-n">{g.items.length}</span>
              </div>
              {g.items.map((t) => <Row key={t.id} t={t} current={t.id === currentId} />)}
              {g.items.length === 0 && <div className="sb-empty">nothing open</div>}
            </div>
          );
        })}
      </div>
      <div className="sb-foot mono" title={closedToday ? `${closedToday} closed today, on the Today page` : undefined}>
        <span>{live.length} live · {open.length} open</span>
        <Link href="/project" title="Projects: add, rename, repoint">+ project</Link>
      </div>
    </aside>
  );
}
