"use client";
// The sidebar answers one question: which ticket do I want? Tickets sit in
// project folders (ops-journal, nexus, entapps, legal; LITT lives under legal), live ones on top of their
// folder with their running time. Colour means project and nothing else: the
// folder square, the row's edge, the key and the running time. Whose move it is
// rides on the row's second line: → yours, ⧗ someone else's. Drag a row onto a
// folder to move it there. Closed tickets live on the board (/board).
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useOps } from "./ops-provider";
import type { Project, Ticket } from "@/lib/types";
import { fmtDur, isRunning, segDuration } from "@/lib/format";
import { sourceLink } from "@/lib/source";
import { FoldOpen } from "./fold-open";

// waiting_on mixes your moves with other people's. "Christen to send…",
// "Alec: confirm…" are someone else's; "Lannon: merge…", "Ask Alec…" are yours.
const OTHER = /^([A-Z][a-z]+(?: [A-Z][a-z]+)?)(?::\s+|\s+to\s+)/;
const mine = (w: string) => { const m = w.match(OTHER); return !m || m[1] === "Lannon"; };
function nextOf(t: Ticket): { text: string; mine: boolean } | null {
  const w = t.waiting_on.find(mine) ?? t.waiting_on[0]; if (!w) return null;
  if (!mine(w)) return { text: w, mine: false };
  return { text: w.replace(/^Lannon(?::\s+|\s+to\s+)/, "").replace(/^./, (c) => c.toUpperCase()), mine: true };
}
// Project folders, in the order the work is talked about. Projects not named
// here follow in the order they were created.
const ORDER = ["ops-journal", "nexus", "entapps", "legal"];
const rank = (p: Project) => { const i = ORDER.indexOf(p.name); return i < 0 ? ORDER.length : i; };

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
        {/* The ticket number always shows, so a row reads as the ticket you start and stop
            by number; a linked Jira or GitHub issue follows it. */}
        <span className="mono sb-key"><b className="sb-id">{t.id}</b>{src && <span className="sb-src"> · {src.label}</span>}</span>
      </span>
      {live && <span className="mono sb-run">{fmtDur(segDuration(live, now))}</span>}
    </Link>
  );
}

export function Sidebar() {
  const { state, now, projectOf, act, collapsed, setCollapsed } = useOps();
  const path = usePathname();
  const [q, setQ] = useState("");
  // Live / Stopped / All. Remembered per browser; the first render is "all" so
  // server and client agree, then the saved choice applies.
  const [show, setShowState] = useState<"live" | "stopped" | "all">("all");
  useEffect(() => { const id = setTimeout(() => { try { const v = localStorage.getItem("ops.rail"); if (v === "live" || v === "stopped" || v === "all") setShowState(v); } catch {} }, 0); return () => clearTimeout(id); }, []);
  const setShow = (v: "live" | "stopped" | "all") => { setShowState(v); try { localStorage.setItem("ops.rail", v); } catch {} };
  const [over, setOver] = useState<string | null>(null);
  const currentId = path.startsWith("/ticket/") ? path.split("/")[2] : null;
  const match = (t: Ticket) => !q || `${t.id} ${t.title} ${projectOf[t.project_id ?? ""]?.name ?? ""} ${t.aliases.join(" ")}`.toLowerCase().includes(q.toLowerCase());
  const open = state.tickets.filter((t) => t.status === "open" && match(t));
  const shown = open.filter((t) => show === "all" || (show === "live") === isRunning(t));
  // Inside a folder: live first, then most recently worked, since those are the
  // ones whose terminal is most likely still open. Who owes the next move is the
  // row's second line, never a reason to move a ticket.
  const lastWorked = (t: Ticket) => Math.max(0, ...t.segments.map((s) => s.ended_at ? +new Date(s.ended_at) : now));
  const order = (a: Ticket, b: Ticket) => Number(isRunning(b)) - Number(isRunning(a)) || lastWorked(b) - lastWorked(a) || a.id.localeCompare(b.id);
  const groups: { project: Project | null; items: Ticket[] }[] = [
    ...[...state.projects].sort((a, b) => rank(a) - rank(b)).map((p) => ({ project: p as Project | null, items: open.filter((t) => t.project_id === p.id).sort(order) })),
    { project: null, items: open.filter((t) => !t.project_id || !projectOf[t.project_id]).sort(order) },
  ].map((g) => ({ ...g, items: g.items.filter((t) => shown.includes(t)) })).filter((g) => g.items.length > 0 || (g.project && !q && show === "all"));
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const live = state.tickets.filter(isRunning);
  const closedToday = state.tickets.filter((t) => t.status === "closed" && t.closed_at && now - +new Date(t.closed_at) < 864e5).length;
  const drop = (pid: string | null) => (e: React.DragEvent) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/ticket"); if (id) act(id, "move", { project: pid }); };
  // Six destinations, two rows of three, the current one underlined.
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
      <nav className="sb-navs">{nav("/", "Today")}{nav("/standup", "Standup")}{nav("/timeline", "Gantt")}{nav("/library", "Library")}{nav("/project", "Projects")}{nav("/notes", "Notes")}</nav>
      <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter tickets" placeholder="Filter" className="sb-filter" />
      <div className="seg sb-show" role="group" aria-label="Which tickets to show">{([["live", "Live"], ["stopped", "Stopped"], ["all", "All"]] as const).map(([k, label]) => { const n = k === "all" ? open.length : open.filter((t) => (k === "live") === isRunning(t)).length; return <button key={k} onClick={() => setShow(k)} className={show === k ? "on" : ""} aria-pressed={show === k}>{label} <span className="mono">{n}</span></button>; })}</div>
      <div className="sb-list">
        {groups.map((g) => { const key = g.project?.id ?? "__none"; const n = g.items.filter(isRunning).length; return (
          <div key={key} onDragOver={(e) => { e.preventDefault(); setOver(key); }} onDragLeave={() => setOver(null)} onDrop={drop(g.project?.id ?? null)} className={`sb-sec ${over === key ? "over" : ""}`} style={{ "--proj": g.project?.color ?? "#6b7280" } as React.CSSProperties}>
            <div className="sb-sec-h">
              <button onClick={() => setShut({ ...shut, [key]: !shut[key] })} aria-expanded={!shut[key]} className="sb-sec-fold" title={shut[key] ? "Show" : "Fold"}>{shut[key] ? "▸" : "▾"}</button>
              <i className="sb-sq" />
              {g.project ? <Link href={`/project/${g.project.id}`} className="sb-sec-name">{g.project.name}</Link> : <span className="sb-sec-name">unassigned</span>}
              <span className="mono sb-sec-n">{n > 0 && <b>{n} live · </b>}{g.items.length}</span>
            </div>
            <FoldOpen open={!shut[key]} className="sb-sec-body">
              {g.items.map((t) => <Row key={t.id} t={t} p={projectOf[t.project_id ?? ""]} current={t.id === currentId} now={now} />)}
              {g.items.length === 0 && <div className="sb-empty">nothing open</div>}
            </FoldOpen>
          </div>); })}
        {shown.length === 0 && <div className="sb-empty">{q ? "nothing matches" : show === "live" ? "nothing live" : "nothing open"}</div>}
      </div>
      <div className="sb-foot mono" title={closedToday ? `${closedToday} closed today, on the board at /board` : undefined}>
        <span>{live.length} live · {open.length} open</span>
        <Link href="/project" title="Projects: add, rename, repoint">+ project</Link>
      </div>
    </aside>
  );
}
