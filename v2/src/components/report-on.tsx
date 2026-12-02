"use client";
// "Report on…" (#126 d): a button on a department's Gantt, a project's panel and a person's
// circle on the flow map. It builds the report (Jira and gh for facts, the docs for notes, the
// model's lines; ~1 minute), shows the page that would go in, and waits: Add files it under
// Meetings and notes in each doc listed; Cancel drops the draft and changes nothing.
import { useState } from "react";
import { createPortal } from "react-dom";

type Target = { dept: string; doc: string; title: string };
type Draft = { id: string; title: string; since: string; html: string; targets: Target[]; missing: string[]; warnings: string[] };
type State = { busy: "build" | "add" | ""; draft: Draft | null; err: string; added: { dept: string; doc: string; section: string }[] | null };

const post = async (body: unknown) => {
  const r = await fetch("/api/report-on", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? r.statusText);
  return j;
};

/** The button and its preview. `on` is a department id, a project's Jira key or a person's name. */
export function ReportOn({ on, name, className, label = "Report on…" }: { on: string; name: string; className?: string; label?: string }) {
  const [st, setSt] = useState<State | null>(null);
  const build = async () => {
    setSt({ busy: "build", draft: null, err: "", added: null });
    try { const d = await post({ on }) as Draft; setSt({ busy: "", draft: d, err: "", added: null }); }
    catch (e) { setSt({ busy: "", draft: null, err: (e as Error).message, added: null }); }
  };
  const add = async () => {
    if (!st?.draft) return;
    setSt({ ...st, busy: "add", err: "" });
    try { const j = await post({ add: st.draft.id }) as { added: State["added"] }; setSt({ ...st, busy: "", added: j.added }); }
    catch (e) { setSt({ ...st, busy: "", err: (e as Error).message }); }
  };
  const close = () => { if (st?.busy !== "add") setSt(null); };
  const d = st?.draft;
  const dialog = st && (
    <div className="ro-scrim" onPointerDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) close(); }} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <div className="mt-end ro-end" role="dialog" aria-modal="true" aria-label={`Report on ${name}`} onWheel={(e) => e.stopPropagation()}>
        <header>
          <div><em>Report on… · {d ? `since ${d.since}` : "building"}</em><b>{d?.title ?? `Report on ${name}`}</b></div>
          <button type="button" className="dx-px" onClick={close} aria-label="Cancel" disabled={st.busy === "add"} autoFocus>×</button>
        </header>
        <div className="mt-body">
          {st.busy === "build" && <p className="mt-note">Reading Jira, GitHub and the running docs, then writing the lines. About a minute…</p>}
          {d && !st.added && (
            <>
              <p className="mt-note">{d.targets.length ? <>Add puts this page under <b>Meetings and notes</b> in {d.targets.map((t) => t.title).join(", ")}. Cancel changes nothing.</> : "No running doc to add it to: start one from the Docs tab first."}</p>
              {(d.missing.length > 0 || d.warnings.length > 0) && <div className="mt-warn"><ul>{[...new Set(d.warnings)].map((w) => <li key={w}>{w}</li>)}</ul></div>}
              <div className="dx-add-prev ro-prev"><span className="dx-add-new">New section</span><iframe title={`Preview of ${d.title}`} srcDoc={d.html} sandbox="" /></div>
            </>
          )}
          {st.added && (
            <div className="ro-done" role="status">
              <b>Added to {st.added.length === 1 ? "1 doc" : `${st.added.length} docs`}.</b>
              <ul>{st.added.map((a) => <li key={`${a.dept}/${a.doc}`}><a href={`/docs/${a.dept}/${a.doc}#s=${a.section}`} target="_blank" rel="noreferrer">{d?.targets.find((t) => t.dept === a.dept && t.doc === a.doc)?.title ?? `${a.dept}/${a.doc}`} ↗</a></li>)}</ul>
            </div>
          )}
        </div>
        {st.err && <p className="dx-add-err" role="alert">{st.err}</p>}
        <footer>
          {st.added ? <button type="button" className="dx-primary" onClick={() => setSt(null)}>Done</button> : <>
            <button type="button" className="dx-primary" onClick={() => void add()} disabled={!d?.targets.length || !!st.busy}>{st.busy === "add" ? "Adding…" : d ? `Add to ${d.targets.length === 1 ? d.targets[0].title : `${d.targets.length} docs`}` : "Add"}</button>
            <button type="button" onClick={close} disabled={st.busy === "add"}>Cancel</button>
          </>}
        </footer>
      </div>
    </div>
  );
  return (
    <>
      <button type="button" className={className} onClick={(e) => { e.stopPropagation(); void build(); }} disabled={st?.busy === "build"} title={`What moved for ${name} since the last triage, from Jira, GitHub and the running docs: a preview first, then Add puts it in the doc`}>{label}</button>
      {dialog && createPortal(dialog, document.body)}
    </>
  );
}
