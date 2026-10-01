"use client";
// Standup. Today is the record; this is what you say about it. One Generate button
// turns the visible day into a few spoken lines per project, with what is blocked and
// what is next in a rail beside them. The project chips here are the same filter as
// Today's, same memory: hide a project, Regenerate, it is out. Saved per day; Copy puts
// plain text on the clipboard for Teams.
import { useState } from "react";
import { useOps } from "./ops-provider";
import { Scannable } from "./scannable";
import { useHiddenProjects } from "./use-hidden-projects";
import type { Standup } from "@/lib/standup-types";

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const fmtDay = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const plain = (s: string) => s.replace(/\*\*/g, "");

function asText(s: Standup): string {
  const out: string[] = [`Standup · ${fmtDay(s.date)}`, ""];
  for (const p of s.projects) { out.push(p.project); for (const l of p.said) out.push(`• ${plain(l)}`); out.push(""); }
  if (s.blocked.length) { out.push("Blocked / waiting on"); for (const l of s.blocked) out.push(`• ${plain(l)}`); out.push(""); }
  if (s.next.length) { out.push("Next"); for (const l of s.next) out.push(`• ${plain(l)}`); }
  return out.join("\n").trim();
}

export function StandupView({ initial }: { initial: Standup | null }) {
  const { state } = useOps();
  const [hidden, toggleHidden, showAll] = useHiddenProjects();
  const [s, setS] = useState<Standup | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const generate = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/standup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hidden: [...hidden] }) });
      const j = await r.json();
      if (!r.ok) setErr(j.error ?? "Could not generate."); else setS(j.standup);
    } catch { setErr("Could not reach the app."); } finally { setBusy(false); }
  };
  const copy = async () => { if (!s) return; try { await navigator.clipboard.writeText(asText(s)); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch {} };
  // The generated standup remembers which projects were hidden when it was written. If the
  // chips have changed since, say so, because the sheet on screen no longer matches the filter.
  const stale = s ? JSON.stringify([...s.hidden_projects].sort()) !== JSON.stringify([...hidden].sort()) : false;
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  return (
    <div className="desk-page flex h-full min-h-0 flex-col">
      <div className="desk-head">
        <div className="desk-head-row">
          <span className="desk-title">Standup</span>
          <span className="mono text-[15.5px] text-side-mut">{s ? `written ${fmtTime(s.generated_at)}` : today}</span>
          {s && <span className="mono text-[14px] text-side-mut">{s.built_from.entries} entries · {s.built_from.tickets} tickets{s.built_from.prs_merged ? ` · ${s.built_from.prs_merged} PRs merged` : ""}{s.built_from.closed ? ` · ${s.built_from.closed} closed` : ""}</span>}
          <span className="ml-auto flex items-center gap-2">
            {s && <button onClick={copy} className="btn desk-btn">{copied ? "Copied" : "Copy"}</button>}
            <button onClick={generate} disabled={busy} className={`btn desk-btn strong ${stale ? "su-pulse" : ""}`}>{busy ? "Writing…" : s ? "Regenerate" : "Generate"}</button>
          </span>
        </div>
        {/* Same chips, same memory as Today. Off means out of the standup on the next Generate. */}
        <div className="desk-head-row meta su-chips-row">
          <span className="lbl">In this standup</span>
          <div className="today-chips su-chips" role="group" aria-label="Projects included">
            {state.projects.map((p) => { const off = hidden.has(p.id); return (
              <button key={p.id} onClick={() => toggleHidden(p.id)} className={`today-chip ${off ? "off" : ""}`} aria-pressed={!off} title={off ? `Include ${p.name}` : `Leave ${p.name} out`}>
                <span className="today-dot" style={{ background: p.color }} />{p.name}
              </button>); })}
            {hidden.size > 0 && <button onClick={showAll} className="today-chip reset">all</button>}
          </div>
          {stale && <span className="mono su-stale">filter changed · regenerate</span>}
        </div>
      </div>
      <div className="su-body">
        {err && <p className="su-err" role="alert">{err}</p>}
        {!s && !busy && <p className="su-empty">Press Generate and this page becomes what you say tomorrow morning: a few lines per project, what is blocked, what is next. Projects turned off above stay out of it.</p>}
        {busy && !s && <p className="su-empty">Reading the day…</p>}
        {s && (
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
