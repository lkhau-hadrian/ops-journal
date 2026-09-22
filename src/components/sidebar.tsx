"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useOps } from "./ops-provider";
import type { Ticket } from "@/lib/types";
import { fmtDur, fmtK, isRunning, segDuration, sumUsage, ticketDuration, weighted } from "@/lib/format";
import { loopStep } from "@/lib/loop";
import { sourceLink } from "@/lib/source";

function TicketBox({ t, color, now, dim }: { t: Ticket; color: string; now: number; dim?: boolean }) {
  const running = isRunning(t);
  const seg = t.segments.find((s) => !s.ended_at);
  const src = sourceLink(t);
  const meta = running && seg ? `${fmtDur(segDuration(seg, now))} · ${fmtK(weighted(seg.usage ?? {}))} · ${seg.git_branch ?? "—"}`
    : t.segments.length ? `${fmtDur(ticketDuration(t))} · ${fmtK(weighted(sumUsage(t.segments)))}${t.prs[0] ? ` · PR #${t.prs[0].number}` : ""}`
    : [t.priority, t.urgency].filter(Boolean).join(" · ") || "not started";
  return (
    <Link href={`/ticket/${t.id}`} draggable onDragStart={(e) => e.dataTransfer.setData("text/ticket", t.id)}
      className={`flex flex-col gap-1 border border-side-card-line bg-side-card px-2.5 py-2 text-side-ink hover:border-side-mut ${dim ? "opacity-55" : ""}`} style={{ borderLeft: `3px solid ${color}` }}>
      <div className="flex items-center gap-2 text-[12.5px]">
        <span className={`h-2 w-2 shrink-0 rounded-full ${running ? "bg-red pulse" : "border border-side-mut"}`} />
        <span className="mono text-[11.5px] text-side-mut">{t.id}</span>
        <span className="truncate font-semibold">{t.title}</span>
      </div>
      <div className="flex items-center gap-2 text-[11px] text-side-mut">
        <span className="border border-side-card-line px-1.5 text-[10px] font-semibold uppercase tracking-wider">{loopStep(t)}</span>
        {src && <span className="mono shrink-0 text-side-ink/80">{src.label}</span>}
        <span className="mono truncate">{meta}</span>
      </div>
    </Link>
  );
}

export function Sidebar() {
  const { state, now, projectOf, act, project, collapsed, setCollapsed } = useOps();
  const path = usePathname();
  const [q, setQ] = useState("");
  const [over, setOver] = useState<string | null>(null);
  const [newP, setNewP] = useState("");
  const match = (t: Ticket) => !q || `${t.id} ${t.title} ${projectOf[t.project_id ?? ""]?.name ?? ""} ${t.aliases.join(" ")}`.toLowerCase().includes(q.toLowerCase());
  const tickets = state.tickets.filter(match);
  const dayAgo = now - 864e5;
  const groups = [
    { name: "Running", items: tickets.filter(isRunning) },
    { name: "Open", items: tickets.filter((t) => t.status === "open" && !isRunning(t)) },
    { name: "Closed today", items: tickets.filter((t) => t.status === "closed" && t.closed_at && +new Date(t.closed_at) > dayAgo), dim: true },
  ];
  const color = (t: Ticket) => projectOf[t.project_id ?? ""]?.color ?? "#6b7280";
  const nav = (h: string, label: string) => { const on = h === "/" ? path === "/" : path.startsWith(h); return <Link href={h} className={`flex-1 py-1 text-center ${on ? "bg-side-ink font-semibold text-side" : "border border-side-card-line text-side-ink/80 hover:text-side-ink"}`}>{label}</Link>; };
  const drop = (pid: string | null) => (e: React.DragEvent) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/ticket"); if (id) act(id, "move", { project: pid }); };

  if (collapsed) return (
    <aside className="flex w-11 shrink-0 flex-col items-center gap-3 border-r border-side-line bg-side py-3 text-side-ink">
      <button onClick={() => setCollapsed(false)} aria-label="Expand sidebar" className="flex h-6 w-6 items-center justify-center border border-side-card-line bg-side-card text-[11px] text-side-mut">›</button>
      {groups[0].items.map((t) => <Link key={t.id} href={`/ticket/${t.id}`} title={`${t.id} ${t.title}`} className="h-2.5 w-2.5 rounded-full bg-red pulse" />)}
      <span className="mono text-[10px] text-side-mut" style={{ writingMode: "vertical-rl" }}>{state.tickets.filter((t) => t.status === "open").length} open</span>
    </aside>
  );
  return (
    <aside className="flex w-[280px] shrink-0 flex-col border-r border-side-line bg-side text-side-ink">
      <div className="flex h-11 items-center justify-between border-b border-side-line px-3.5">
        <Link href="/" className="text-[13.5px] font-bold">Ops Journal</Link>
        <button onClick={() => setCollapsed(true)} aria-label="Collapse sidebar" className="flex h-6 w-6 items-center justify-center border border-side-card-line bg-side-card text-[11px] text-side-mut hover:text-side-ink">‹</button>
      </div>
      <nav className="flex gap-1 border-b border-side-line px-3.5 py-2 text-[12px]">{nav("/", "Today")}{nav("/timeline", "Timeline")}{nav("/project", "Projects")}</nav>
      <div className="px-3.5 pt-2.5"><input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter tickets" placeholder="Filter · id, title, project" className="h-[26px] w-full border border-side-card-line bg-side-card px-2 text-[12px] text-side-ink placeholder:text-side-mut/70 focus:border-side-mut focus:outline-none" /></div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3.5 pb-3">
        {groups.map((g) => (g.items.length > 0 || g.name === "Open") && (
          <div key={g.name} className="flex flex-col gap-1">
            <div className="lbl flex justify-between pt-2.5 pb-0.5 text-side-mut"><span>{g.name}</span><span>{g.items.length}</span></div>
            {g.items.map((t) => <TicketBox key={t.id} t={t} color={color(t)} now={now} dim={g.dim} />)}
            {g.items.length === 0 && <div className="border border-dashed border-side-card-line px-2.5 py-1.5 text-[11px] text-side-mut">none · <code className="bg-transparent text-side-mut">ops create</code></div>}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1 border-t border-side-line px-3.5 py-2.5 text-[11px] text-side-mut">
        <div className="lbl pb-0.5 text-side-mut">Projects · drop a ticket to move it</div>
        {state.projects.map((p) => (
          <div key={p.id} onDragOver={(e) => { e.preventDefault(); setOver(p.id); }} onDragLeave={() => setOver(null)} onDrop={drop(p.id)} className={`flex items-center justify-between border px-1.5 py-0.5 ${over === p.id ? "border-side-ink bg-side-card" : "border-transparent"}`}>
            <Link href={`/project/${p.id}`} className="mono flex items-center gap-1.5 hover:text-side-ink"><span className="inline-block h-2 w-2" style={{ background: p.color }} />{p.name}</Link>
            <span className="mono">{state.tickets.filter((t) => t.project_id === p.id && t.status === "open").length}</span>
          </div>
        ))}
        <div onDragOver={(e) => { e.preventDefault(); setOver("__none"); }} onDragLeave={() => setOver(null)} onDrop={drop(null)} className={`mono border border-dashed px-1.5 py-0.5 ${over === "__none" ? "border-side-ink" : "border-side-card-line"}`}>unassigned · {state.tickets.filter((t) => !t.project_id).length}</div>
        <form onSubmit={(e) => { e.preventDefault(); if (newP.trim()) { project({ name: newP.trim() }); setNewP(""); } }} className="mt-1 flex gap-1">
          <input value={newP} onChange={(e) => setNewP(e.target.value)} placeholder="new project" className="h-[22px] min-w-0 flex-1 border border-side-card-line bg-side-card px-1.5 text-[11px] text-side-ink placeholder:text-side-mut/70 focus:outline-none" /><button className="h-[22px] border border-side-card-line px-2 text-[11px] hover:text-side-ink">+</button>
        </form>
        <div className="mono pt-1 text-faint">{groups[0].items.length} live · ~/.ops</div>
      </div>
    </aside>
  );
}
