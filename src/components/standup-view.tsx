"use client";
// Standup. Your notes are the record; this is what you say about them. Generate
// reads the notes you saved or edited in the last day (the journal for tickets you
// worked on without noting) and writes, per ticket, what you did, where it stands
// and what is next, each line linked to the notes it came from. Older standups
// keep their first layout: a few spoken lines per project, with what is blocked and
// what is next in a rail beside them. The project chips here are the same filter as
// Today's, same memory: hide a project, Regenerate, it is out. Saved per day; Copy puts
// plain text on the clipboard for Teams.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { NotesDoc, type DocApi } from "./notes-view";
import { useOps } from "./ops-provider";
import { Scannable } from "./scannable";
import { useHiddenProjects } from "./use-hidden-projects";
import type { Standup } from "@/lib/standup-types";

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const fmtDay = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const plain = (s: string) => s.replace(/\*\*/g, "");

function asText(s: Standup): string {
  const out: string[] = [`Standup · ${fmtDay(s.date)}`, ""];
  for (const b of s.tickets ?? []) {
    out.push(b.title);
    for (const l of b.did) out.push(`• ${plain(l.text)}`);
    if (b.where) out.push(`  Where: ${plain(b.where.text)}`);
    for (const l of b.next) out.push(`  Next: ${plain(l.text)}`);
    out.push("");
  }
  if (s.also?.length) { out.push("Also worked on"); for (const a of s.also) out.push(`• ${a.title}: ${plain(a.line)}`); out.push(""); }
  for (const p of s.projects) { out.push(p.project); for (const l of p.said) out.push(`• ${plain(l)}`); out.push(""); }
  if (s.blocked.length) { out.push("Blocked / waiting on"); for (const l of s.blocked) out.push(`• ${plain(l)}`); out.push(""); }
  if (s.next.length) { out.push("Next"); for (const l of s.next) out.push(`• ${plain(l)}`); }
  return out.join("\n").trim();
}


// A past day is a record: it opens as saved, its notes still edit in place, and only
// today's standup can be regenerated (Generate reads the last 24 hours, so it would
// write today's standup over that day's).
export function StandupView({ initial, day, older = null, newer = null }: { initial: Standup | null; day?: string; older?: string | null; newer?: string | null }) {
  const past = !!day;
  const q = day ? `?date=${day}` : "";
  const STANDUP_DOC: DocApi = useMemo(() => ({ act: `/api/standup/notes${q}`, upload: "/api/standup/upload" }), [q]);
  const { state } = useOps();
  const [hidden, toggleHidden, showAll] = useHiddenProjects();
  const [s, setS] = useState<Standup | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The standup as a notes document, so it edits like a ticket's notes.
  const [docRaw, setDocRaw] = useState(initial?.notes?.text ?? "");
  const reload = useCallback(async () => { const r = await fetch(`/api/standup/notes${q}`, { cache: "no-store" }); if (r.ok) { const j = await r.json(); if (j.notes) setDocRaw(j.notes.text); } }, [q]);
  useEffect(() => { const iv = setInterval(reload, 4000); return () => clearInterval(iv); }, [reload]);
  // Each ticket's block carries its project colour, from its source line ("009 · entapps · …").
  // Project name → colour, and "#<ticket>" → its project's colour, for notes sent from a ticket.
  const colourOf = useMemo(() => {
    const byName = Object.fromEntries(state.projects.map((p) => [p.name, p.color]));
    const byId = Object.fromEntries(state.projects.map((p) => [p.id, p.color]));
    for (const t of state.tickets) if (t.project_id && byId[t.project_id]) byName[`#${t.id}`] = byId[t.project_id];
    return byName;
  }, [state.projects, state.tickets]);
  const docText = docRaw;
  const [copied, setCopied] = useState(false);
  const generate = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/standup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hidden: [...hidden] }) });
      const j = await r.json();
      if (!r.ok) setErr(j.error ?? "Could not generate."); else { setS(j.standup); if (j.standup?.notes) setDocRaw(j.standup.notes.text); }
    } catch { setErr("Could not reach the app."); } finally { setBusy(false); }
  };
  const copy = async () => { if (!s) return; try { await navigator.clipboard.writeText(asText(s)); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch {} };
  // The generated standup remembers which projects were hidden when it was written. If the
  // chips have changed since, say so, because the sheet on screen no longer matches the filter.
  const stale = !past && s ? JSON.stringify([...s.hidden_projects].sort()) !== JSON.stringify([...hidden].sort()) : false;
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  return (
    <div className="desk-page flex h-full min-h-0 flex-col">
      <div className="desk-head" data-pad-zone="doc">
        <div className="desk-head-row">
          <span className="desk-title">Standup</span>
          {/* Day by day: ← the day before, → the day after, History for every day. */}
          <span className="su-nav">
            {older ? <Link href={`/standup/${older}`} data-pad="su-older" className="btn desk-btn" title={`Standup for ${fmtDay(older)}`}>←</Link> : <span className="btn desk-btn su-nav-off" aria-hidden="true">←</span>}
            {past ? <Link href={newer ? `/standup/${newer}` : "/standup"} data-pad="su-newer" className="btn desk-btn" title={newer ? `Standup for ${fmtDay(newer)}` : "Today's standup"}>→</Link> : <span className="btn desk-btn su-nav-off" aria-hidden="true">→</span>}
            <Link href="/standup/history" data-pad="su-history" className="btn desk-btn">History</Link>
            {past && <Link href="/standup" data-pad="su-today" className="btn desk-btn">Today</Link>}
          </span>
          <span className="mono text-[15.5px] text-side-mut">{s ? (past ? `${fmtDay(s.date)} · written ${fmtTime(s.generated_at)}` : `written ${fmtTime(s.generated_at)}`) : today}</span>
          {s && <span className="mono text-[14px] text-side-mut">{s.built_from.notes !== undefined ? `${s.built_from.notes} notes · ` : ""}{s.built_from.entries} entries · {s.built_from.tickets} tickets{s.built_from.prs_merged ? ` · ${s.built_from.prs_merged} PRs merged` : ""}{s.built_from.closed ? ` · ${s.built_from.closed} closed` : ""}</span>}
          <span className="ml-auto flex items-center gap-2">
            {s && <button onClick={copy} data-pad="su-copy" className="btn desk-btn">{copied ? "Copied" : "Copy"}</button>}
            {!past && <button onClick={generate} disabled={busy} data-pad="su-generate" className={`btn desk-btn strong ${stale ? "su-pulse" : ""}`}>{busy ? "Writing…" : s ? "Regenerate" : "Generate"}</button>}
          </span>
        </div>
        {/* Same chips, same memory as Today. Off means out of the standup on the next Generate. */}
        {!past && <div className="desk-head-row meta su-chips-row">
          <span className="lbl">In this standup</span>
          <div className="today-chips su-chips" role="group" aria-label="Projects included">
            {state.projects.map((p) => { const off = hidden.has(p.id); return (
              <button key={p.id} onClick={() => toggleHidden(p.id)} className={`today-chip ${off ? "off" : ""}`} aria-pressed={!off} title={off ? `Include ${p.name}` : `Leave ${p.name} out`}>
                <span className="today-dot" style={{ background: p.color }} />{p.name}
              </button>); })}
            {hidden.size > 0 && <button onClick={showAll} className="today-chip reset">all</button>}
          </div>
          {stale && <span className="mono su-stale">filter changed · regenerate</span>}
        </div>}
      </div>
      <div className="su-body">
        {err && <p className="su-err" role="alert">{err}</p>}
        {!s && !busy && <p className="su-empty">Press Generate and this page becomes what you say tomorrow morning, built from the notes you saved today: per ticket, what you did, where it stands and what is next. Tickets you worked on without noting get a line each. Projects turned off above stay out of it.</p>}
        {busy && !s && <p className="su-empty">Reading today&apos;s notes…</p>}
        {s && s.tickets && <div className={`su-doc ${busy ? "stale" : ""}`} style={{ "--proj": "#e5e7eb", "--proj-key": "#f3f4f6" } as React.CSSProperties}>
          <h1 className="su-day">{fmtDay(s.date)}<span className="mono su-day-k">{s.built_from.notes ?? 0} notes · {s.tickets.length} ticket{s.tickets.length === 1 ? "" : "s"}{s.also?.length ? ` · ${s.also.length} more without notes` : ""}</span></h1>
          <NotesDoc api={STANDUP_DOC} remote={docText} onChanged={reload} colourOf={colourOf} empty={<p className="su-empty">This standup has no entries.</p>} />
        </div>}
        {s && !s.tickets && (
          <div className={`su-grid ${busy ? "stale" : ""}`}>
            <div className="su-sheet">
              <h1 className="su-day">{fmtDay(s.date)}</h1>
              {s.projects.map((p) => (
                <section key={p.project} className="su-proj" style={{ "--proj": p.color ?? "var(--side-mut)" } as React.CSSProperties}>
                  <h2 className="su-proj-h"><span className="su-sq" />{p.project}</h2>
                  <ul className="su-list">{p.said.map((l, i) => <li key={i}><Scannable text={l} /></li>)}</ul>
                </section>))}
            </div>
            <aside className="su-rail">
              <section className="su-proj plain">
                <h2 className="su-proj-h">Blocked · waiting on</h2>
                {s.blocked.length ? <ul className="su-list">{s.blocked.map((l, i) => <li key={i}><Scannable text={l} /></li>)}</ul> : <p className="su-none">Nothing.</p>}
              </section>
              <section className="su-proj plain">
                <h2 className="su-proj-h">Next</h2>
                {s.next.length ? <ol className="su-list">{s.next.map((l, i) => <li key={i}><Scannable text={l} /></li>)}</ol> : <p className="su-none">Nothing queued.</p>}
              </section>
            </aside>
          </div>)}
      </div>
    </div>
  );
}
