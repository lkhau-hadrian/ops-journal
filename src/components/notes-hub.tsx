"use client";
// Notes, across tickets. Left: every ticket that has notes, newest first, in its
// project colour, with how many entries it has and how many from today. Right:
// the chosen ticket's notes in the mission-log layout, read-only here. The
// selector walks both; View opens an entry in the preview. ◀ ▶ on the ticket
// list step between tickets' notes.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Markdown } from "./markdown";
import { useKeyboardColour } from "./ticket-view";
import type { NotesTicket } from "@/lib/notes-index";

const fmt = (iso: string) => { if (!iso) return ""; const d = new Date(iso); const today = new Date().toDateString() === d.toDateString(); return today ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
const DAY = 864e5;

export function NotesHub({ initial }: { initial: NotesTicket[] }) {
  const [tickets, setTickets] = useState(initial);
  const [open, setOpen] = useState<string | null>(initial[0]?.id ?? null);
  useEffect(() => { const iv = setInterval(async () => { const r = await fetch("/api/notes", { cache: "no-store" }); if (r.ok) setTickets((await r.json()).tickets); }, 8000); return () => clearInterval(iv); }, []);
  const t = tickets.find((x) => x.id === open) ?? tickets[0];
  useKeyboardColour(t?.color ?? undefined);
  const [now] = useState(() => Date.now());
  const total = tickets.reduce((a, x) => a + x.entries.length, 0);
  const todayN = tickets.reduce((a, x) => a + x.entries.filter((e) => now - +new Date(e.at) < DAY).length, 0);
  return (
    <div className="desk-page nh flex h-full min-h-0 flex-col" style={t?.color ? ({ "--proj": t.color } as React.CSSProperties) : undefined}>
      <div className="ml-head">
        <span className="lbl notes-lbl">Notes</span>
        <span className="mono ml-meta">{tickets.length} ticket{tickets.length === 1 ? "" : "s"} · {total} entries · {todayN} today</span>
        <span className="mono ml-meta ml-auto">newest first</span>
      </div>
      {!tickets.length ? <p className="nh-empty">No notes yet. On a ticket, put the selector on part of a reply and press Note.</p> :
      <div className="nh-body">
        <nav className="nh-list" data-pad-zone="notes-list" aria-label="Tickets with notes">
          {tickets.map((x) => { const today = x.entries.filter((e) => now - +new Date(e.at) < DAY).length; return (
            <button key={x.id} type="button" data-pad={`nh-${x.id}`} onClick={() => setOpen(x.id)} className={`nh-row ${x.id === t?.id ? "on" : ""}`} style={x.color ? ({ "--proj": x.color } as React.CSSProperties) : undefined}>
              <span className="nh-row-h"><span className="mono nh-id">{x.id}</span><span className="mono nh-proj">{x.project ?? "no project"}</span><span className="mono nh-when">{fmt(x.last)}</span></span>
              <span className="nh-title">{x.title}</span>
              <span className="mono nh-count">{x.entries.length} entr{x.entries.length === 1 ? "y" : "ies"}{today ? <b> · {today} today</b> : null}</span>
            </button>); })}
        </nav>
        {t && <div className="notes-read nh-read" data-pad-zone="notes-log">
          <div className="nh-read-h"><span className="mono ml-id">{t.id}</span><span className="ml-title">{t.title}</span><Link href={`/ticket/${t.id}/notes`} data-pad={`nh-open-${t.id}`} className="ml-back ml-auto">Open notes ▸</Link></div>
          <div key={t.id} className="ml-log desk-x-turn claude fold-in">
            {t.entries.map((e) => (
              <section key={e.n} className={`ml-entry ${e.kind === "cell" ? "ml-entry-cell" : ""}`}>
                <span className="mono ml-n">{String(e.n).padStart(2, "0")}</span>
                <i className="ml-dia" />
                <div className="ml-main">
                  <div className="ml-chiprow"><span className={`mono ml-chip ${e.kind === "cell" ? "ml-chip-you" : ""}`}><span className="ml-chip-src">{e.title}</span><span className="ml-chip-dot">·</span><span className="ml-chip-t">{fmt(e.at)}</span></span></div>
                  {e.trail && <div className="note-trail">
                    {e.trail.goal && <div className="note-crumb" data-crumb="goal" title={e.trail.goal}><span className="mono note-crumb-k">Goal</span><span className="note-crumb-v">{e.trail.goal}</span></div>}
                    {e.trail.asked && <div className="note-crumb" data-crumb="asked" title={e.trail.asked.text}><span className="mono note-crumb-k">You asked</span><span className="note-crumb-v asked">&ldquo;{e.trail.asked.text}&rdquo;</span><span className="mono note-crumb-t">{fmt(e.trail.asked.ts)}</span></div>}
                  </div>}
                  {e.kind === "cell"
                    ? <div className="ml-cell" data-src={e.title} data-md={e.body} data-ticket={t.id}><div className="ml-cell-x">{e.body ? <Markdown text={e.body} /> : <div className="ml-cell-ph">Empty note</div>}</div></div>
                    : <article className="note-card" data-n={e.n} data-src={e.title} data-md={e.body} data-ticket={t.id}><div className="note-body">{e.body ? <Markdown text={e.body} /> : <div className="ml-empty">Empty piece</div>}</div></article>}
                </div>
              </section>))}
          </div>
        </div>}
      </div>}
    </div>
  );
}
