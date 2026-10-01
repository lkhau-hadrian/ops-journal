"use client";
// The Library. Every learning brief the agents have written, read straight from the
// reMarkable folder: departments as sections, topics as groups, one row per document
// with its date, a link to read it here, the PDF for the device, and the ticket it
// came from when we can tell. Read-only; publishing stays with the skill. Graphite
// like the desk, because this is a reading room, not a worksheet.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useOps } from "./ops-provider";
import type { LibraryDepartment, LibraryDoc } from "@/lib/library-types";

const fmt = (iso: string) => iso ? new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
const nice = (slug: string) => slug.replace(/-/g, " ");

export function LibraryView({ initial, root }: { initial: LibraryDepartment[]; root: string }) {
  const { projectOf, state } = useOps();
  const [depts, setDepts] = useState(initial);
  const [open, setOpen] = useState<LibraryDoc | null>(null);
  // Re-read every 30s so a brief published from a terminal shows up without a reload.
  useEffect(() => { const iv = setInterval(async () => { const r = await fetch("/api/library", { cache: "no-store" }); if (r.ok) setDepts((await r.json()).departments); }, 30000); return () => clearInterval(iv); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  const total = depts.reduce((a, d) => a + d.count, 0);
  // Department folders are named after projects where one exists; borrow its colour for the section edge.
  const colourOf = (dept: string) => state.projects.find((p) => p.name.toLowerCase() === dept.toLowerCase().replace(/apps$/, "apps"))?.color ?? Object.values(projectOf).find((p) => dept.toLowerCase().startsWith(p.name.toLowerCase().slice(0, 5)))?.color ?? "var(--side-mut)";
  return (
    <div className="desk-page flex h-full min-h-0 flex-col">
      <div className="desk-head">
        <div className="desk-head-row">
          <span className="desk-title">Library</span>
          <span className="mono text-[15.5px] text-side-mut">{total} document{total === 1 ? "" : "s"} · {depts.filter((d) => d.count).length} departments</span>
          <span className="mono ml-auto text-[14px] text-side-mut" title="Drag a PDF from here onto the reMarkable app">{root.replace(/^\/Users\/[^/]+/, "~")}</span>
        </div>
      </div>
      <div className={`lib-body ${open ? "reading" : ""}`}>
        <div className="lib-list">
          {total === 0 && <p className="lib-empty">Nothing published yet. Ask for a primer or a brief in any ticket and it lands here.</p>}
          {depts.filter((d) => d.count > 0).map((d) => (
            <section key={d.name} className="lib-dept" style={{ "--proj": colourOf(d.name) } as React.CSSProperties}>
              <h2 className="lib-dept-h"><span className="lib-sq" />{d.name}<span className="mono lib-n">{d.count}</span></h2>
              {d.topics.map((t) => (
                <div key={t.name} className="lib-topic">
                  <div className="lbl lib-topic-h">{nice(t.name)}</div>
                  {t.docs.map((doc) => (
                    <div key={doc.html} className={`lib-row ${open?.html === doc.html ? "on" : ""}`}>
                      <span className="mono lib-date">{fmt(doc.date)}</span>
                      <button onClick={() => setOpen(open?.html === doc.html ? null : doc)} className="lib-title">{doc.title}</button>
                      <span className="lib-links mono">
                        {doc.ticket_id && <Link href={`/ticket/${doc.ticket_id}`} title="The ticket this came from">{doc.ticket_id}</Link>}
                        {doc.pdf && <a href={`/api/library/file/${doc.pdf}`} target="_blank" rel="noreferrer" title="Open the PDF (the file to drag onto the reMarkable)">pdf</a>}
                      </span>
                    </div>))}
                </div>))}
            </section>))}
        </div>
        {open && (
          <div className="lib-reader">
            <div className="lib-reader-bar">
              <span className="lbl">{open.department} · {nice(open.topic)}</span>
              <span className="lib-reader-title">{open.title}</span>
              <span className="mono lib-reader-links">
                <a href={`/api/library/file/${open.html}`} target="_blank" rel="noreferrer" title="Open in its own tab">open ↗</a>
                {open.pdf && <a href={`/api/library/file/${open.pdf}`} target="_blank" rel="noreferrer">pdf</a>}
                <button onClick={() => setOpen(null)} aria-label="close" title="close (Esc)">×</button>
              </span>
            </div>
            <iframe title={open.title} src={`/api/library/file/${open.html}`} className="lib-frame" />
          </div>)}
      </div>
    </div>
  );
}
