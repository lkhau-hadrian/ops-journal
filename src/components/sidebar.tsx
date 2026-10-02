"use client";
// The sidebar answers one question: which ticket do I want? Tickets sit in two
// sections: Live (a terminal is on it) and Stopped. The project
// is the row's coloured edge and its key, never a heading. Colour means project
// and nothing else: live is the edge and the running time, on you is bright
// ink with →, waiting is grey with ⧗. The legend under the filter names the colours
// and takes a dragged row to move it. Closed tickets live on Today.
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useOps } from "./ops-provider";
import type { Project, Ticket } from "@/lib/types";
import { fmtDur, isRunning, segDuration } from "@/lib/format";
import { sourceLink } from "@/lib/source";

// waiting_on mixes your moves with other people's. "Christen to send…",
// "Alec: confirm…" are someone else's; "Lannon: merge…", "Ask Alec…" are yours.
const OTHER = /^([A-Z][a-z]+(?: [A-Z][a-z]+)?)(?::\s+|\s+to\s+)/;
const mine = (w: string) => { const m = w.match(OTHER); return !m || m[1] === "Lannon"; };
function nextOf(t: Ticket): { text: string; mine: boolean } | null {
  const w = t.waiting_on.find(mine) ?? t.waiting_on[0]; if (!w) return null;
  if (!mine(w)) return { text: w, mine: false };
  return { text: w.replace(/^Lannon(?::\s+|\s+to\s+)/, "").replace(/^./, (c) => c.toUpperCase()), mine: true };
}
// Two buckets only: a terminal is on it, or not. Who owes the next move is the row's
// second line, not a bucket, so a ticket never jumps sections because a note changed.
type Section = "live" | "stopped";
const SECTIONS: { k: Section; label: string }[] = [{ k: "live", label: "Live" }, { k: "stopped", label: "Stopped" }];

// The title's name reads first: the part before " — ", or before the first
// ": " when what follows is a description (lower case). The rest stays, quieter.
function Lead({ text }: { text: string }) {
  const dash = text.indexOf(" — "); const colon = text.search(/: (?=[a-z])/);
  const k = dash >= 0 ? dash : colon >= 0 ? colon + 1 : -1;
  if (k < 0) return <span className="sb-lead">{text}</span>;
  return <><span className="sb-lead">{text.slice(0, k)}</span><span className="sb-rest">{text.slice(k)}</span></>;
}

function Row({ t, p, current, now }: { t: Ticket; p: Project | undefined; current: boolean; now: number }) {
  const src = sourceLink(t);
  const live = t.segments.find((s) => !s.ended_at);
  const [miss, setMiss] = useState(false);
  const next = nextOf(t);
  // Clicking any row goes to its terminal — the whole row, not a target you have to
  // aim at. A stopped ticket pans to the window it last ran in, if that window is still
  // open. Navigation to the ticket page still happens, so one click both opens the
  // ticket and puts the screen where the work is.
  const focus = () => {
    fetch(`/api/tickets/${t.id}/focus`, { method: "POST" })
      .then((r) => r.json())
      .then((j) => { if (!j.ok) { setMiss(true); setTimeout(() => setMiss(false), 1400); } })
      .catch(() => { setMiss(true); setTimeout(() => setMiss(false), 1400); });
  };
  return (
    <Link
      href={`/ticket/${t.id}`}
      draggable
      onDragStart={(e) => e.dataTransfer.setData("text/ticket", t.id)}
      onClick={focus}
      title={`${t.id} ${t.title} · open the ticket and go to its terminal`}
      className={`sb-row findable ${current ? "on" : ""} ${miss ? "miss" : ""} ${!live && next && !next.mine ? "dim" : ""}`}
      style={{ "--proj": p?.color ?? "#6b7280" } as React.CSSProperties}
    >
      <span className="sb-body">
        <span className="sb-title"><Lead text={t.title.replace(/\*\*/g, "")} /></span>
        {next && <span className={`sb-next ${next.mine ? "mine" : ""}`}><span className="mono">{next.mine ? "→" : "⧗"}</span><span className="sb-next-t">{next.text}</span></span>}
        <span className="mono sb-key">{src ? src.label : t.id}</span>
      </span>
      {live && <span className="mono sb-run">{fmtDur(segDuration(live, now))}</span>}
    </Link>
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
  // Live: longest-running first. Stopped: most recently worked first, since those
  // are the ones whose terminal is most likely still open.
  const runStart = (t: Ticket) => +new Date(t.segments.find((s) => !s.ended_at)?.started_at ?? 0);
  const lastEnd = (t: Ticket) => Math.max(0, ...t.segments.map((s) => +new Date(s.ended_at ?? s.started_at)));
  const bySection = (k: Section) => open.filter((t) => (isRunning(t) ? "live" : "stopped") === k).sort((a, b) => k === "live" ? runStart(a) - runStart(b) : lastEnd(b) - lastEnd(a) || a.id.localeCompare(b.id));
  const [shut, setShut] = useState<Record<Section, boolean>>({ live: false, stopped: false });
  const live = state.tickets.filter(isRunning);
  const closedToday = state.tickets.filter((t) => t.status === "closed" && t.closed_at && now - +new Date(t.closed_at) < 864e5).length;
  const drop = (pid: string | null) => (e: React.DragEvent) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/ticket"); if (id) act(id, "move", { project: pid }); };
  // Five destinations as a row of words, the current one underlined.
  const nav = (h: string, label: string) => { const on = h === "/" ? path === "/" : path.startsWith(h); return <Link href={h} className={`sb-nav ${on ? "on" : ""}`}>{label}</Link>; };

  if (collapsed) return (
    <aside className="sb sb-collapsed">
      <button onClick={() => setCollapsed(false)} aria-label="Expand sidebar" className="sb-toggle">›</button>
      {live.map((t) => <Link key={t.id} href={`/ticket/${t.id}`} title={`${t.id} ${t.title}`} className="sb-live" style={{ background: projectOf[t.project_id ?? ""]?.color ?? "var(--side-ink)" }} />)}
      <span className="mono sb-vert">{open.length} open</span>
    </aside>
  );
  return (
    <aside className="sb">
      <div className="sb-head">
        <Link href="/" className="sb-brand">Mission Control</Link>
        <button onClick={() => setCollapsed(true)} aria-label="Collapse sidebar" className="sb-toggle">‹</button>
      </div>
      <nav className="sb-navs">{nav("/", "Today")}{nav("/standup", "Standup")}{nav("/timeline", "Gantt")}{nav("/library", "Library")}{nav("/project", "Projects")}</nav>
      <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter tickets" placeholder="Filter" className="sb-filter" />
      {/* The colour key. Drop a dragged row on a project to move it there. */}
      <div className="sb-legend">{state.projects.map((p) => (
        <Link key={p.id} href={`/project/${p.id}`} onDragOver={(e) => { e.preventDefault(); setOver(p.id); }} onDragLeave={() => setOver(null)} onDrop={drop(p.id)} className={`sb-leg ${over === p.id ? "over" : ""}`} title={`${p.name} · drop a ticket here to move it`}><i style={{ background: p.color }} />{p.name}</Link>))}</div>
      <div className="sb-list">
        {SECTIONS.map(({ k, label }) => { const items = bySection(k); if (!items.length) return null; return (
          <div key={k} className={`sb-sec sb-sec-${k}`}>
            <button onClick={() => setShut({ ...shut, [k]: !shut[k] })} className="sb-sec-h" aria-expanded={!shut[k]}>
              <span>{label}</span>
              <span className="mono sb-sec-n">{items.length} {shut[k] ? "▸" : "▾"}</span>
            </button>
            {!shut[k] && items.map((t) => <Row key={t.id} t={t} p={projectOf[t.project_id ?? ""]} current={t.id === currentId} now={now} />)}
          </div>); })}
        {open.length === 0 && <div className="sb-empty">{q ? "nothing matches" : "nothing open"}</div>}
      </div>
      <div className="sb-foot mono" title={closedToday ? `${closedToday} closed today, on the Today page` : undefined}>
        <span>{live.length} live · {open.length} open</span>
        <Link href="/project" title="Projects: add, rename, repoint">+ project</Link>
      </div>
    </aside>
  );
}
