"use client";
// "Report on…" (#126 d): a button on a department's Gantt, a project's panel and a person's
// circle on the flow map. It builds the report (Jira and gh for facts, the docs for notes, the
// model's lines; ~1 minute), shows the page that would go in, and waits. A department's or a
// project's updates its write-up (192-8): Update adds a version, the lines in Where it stands and
// the rest from the facts. A person's: Add files it under Meetings and notes in each doc listed.
// Cancel drops the draft and changes nothing. A pen draws on the preview (gh#217), and Add carries
// those marks onto the section it went into, on the same words.
import { useState } from "react";
import { createPortal } from "react-dom";
import { PreviewFrame, usePreviewInk } from "./preview-frame";

type Target = { dept: string; doc: string; title: string };
type Draft = { id: string; title: string; since: string; html: string; targets: Target[]; missing: string[]; warnings: string[]; into: "new" | "version" | null };
type Added = { added: { dept: string; doc: string; section: string }[]; kept?: string[]; suggested?: string[]; wrote?: boolean; inked?: number };
type State = { busy: "build" | "add" | ""; draft: Draft | null; err: string; added: Added["added"] | null; kept?: string[]; suggested?: string[]; wrote?: boolean; inked?: number };
const PART: Record<string, string> = { stands: "Where it stands", needs: "Needs you", plan: "The plan of action", design: "The system design", changes: "What changed", decisions: "Decisions", risks: "Risks and dates", score: "Scoreboard" };

const post = async (body: unknown) => {
  const r = await fetch("/api/report-on", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? r.statusText);
  return j;
};

/** The button and its preview. `on` is a department id, a project's Jira key or a person's name. */
export function ReportOn({ on, name, className, label = "Report on…" }: { on: string; name: string; className?: string; label?: string }) {
  const [st, setSt] = useState<State | null>(null);
  const ink = usePreviewInk();
  const build = async () => {
    ink.set([], false);
    setSt({ busy: "build", draft: null, err: "", added: null });
    try { const d = await post({ on }) as Draft; setSt({ busy: "", draft: d, err: "", added: null }); }
    catch (e) { setSt({ busy: "", draft: null, err: (e as Error).message, added: null }); }
  };
  const add = async () => {
    if (!st?.draft) return;
    setSt({ ...st, busy: "add", err: "" });
    try { const j = await post({ add: st.draft.id, ink: ink.shapes }) as Added; setSt({ ...st, busy: "", added: j.added, kept: j.kept, suggested: j.suggested, wrote: j.wrote, inked: j.inked }); }
    catch (e) { setSt({ ...st, busy: "", err: (e as Error).message }); }
  };
  const close = () => { if (st?.busy !== "add") setSt(null); };
  const d = st?.draft, wu = !!d?.into;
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
              <p className="mt-note">{!d.targets.length ? "No running doc to add it to: start one from the Docs tab first."
                : wu ? <>Update puts this in the write-up under <b>Where things stand</b> in {d.targets[0].title}: {d.into === "new" ? "its first version" : "a new version, the earlier ones kept in its History"}. Cancel changes nothing.</>
                : <>Add puts this page under <b>Meetings and notes</b> in {d.targets.map((t) => t.title).join(", ")}. Cancel changes nothing.</>}</p>
              {(d.missing.length > 0 || d.warnings.length > 0) && <div className="mt-warn"><ul>{[...new Set(d.warnings)].map((w) => <li key={w}>{w}</li>)}</ul></div>}
              <div className="dx-add-prev ro-prev"><span className="dx-add-new">{!wu ? "New section" : d.into === "new" ? "New write-up" : "The write-up's next version"}</span><PreviewFrame key={d.id} title={`Preview of ${d.title}`} html={d.html} ink={ink} /></div>
            </>
          )}
          {st.added && (
            <div className="ro-done" role="status">
              <b>{wu ? (st.wrote === false ? "Nothing new: the write-up is as it was." : "Updated the write-up.") : `Added to ${st.added.length === 1 ? "1 doc" : `${st.added.length} docs`}.`}</b>
              {!!st.inked && <p>Your {st.inked === 1 ? "mark is" : `${st.inked} marks are`} on it in the doc, on the same words.</p>}
              {!!st.kept?.length && <p>Your own words in {st.kept.map((k) => PART[k] ?? k).join(", ")} were kept.{st.suggested?.length ? <> The report&apos;s text for {st.suggested.map((k) => PART[k] ?? k).join(", ")} is suggested beside them: Accept or Dismiss it in the doc.</> : null}</p>}
              <ul>{st.added.map((a) => <li key={`${a.dept}/${a.doc}`}><a href={`/docs/${a.dept}/${a.doc}#s=${a.section}`} target="_blank" rel="noreferrer">{d?.targets.find((t) => t.dept === a.dept && t.doc === a.doc)?.title ?? `${a.dept}/${a.doc}`} ↗</a></li>)}</ul>
            </div>
          )}
        </div>
        {st.err && <p className="dx-add-err" role="alert">{st.err}</p>}
        <footer>
          {st.added ? <button type="button" className="dx-primary" onClick={() => setSt(null)}>Done</button> : <>
            <button type="button" className="dx-primary" onClick={() => void add()} disabled={!d?.targets.length || !!st.busy}>{st.busy === "add" ? (wu ? "Updating…" : "Adding…") : !d ? "Add" : wu ? "Update the write-up" : `Add to ${d.targets.length === 1 ? d.targets[0].title : `${d.targets.length} docs`}`}</button>
            <button type="button" onClick={close} disabled={st.busy === "add"}>Cancel</button>
          </>}
        </footer>
      </div>
    </div>
  );
  return (
    <>
      <button type="button" className={className} onClick={(e) => { e.stopPropagation(); void build(); }} disabled={st?.busy === "build"} title={`What moved for ${name} since the last triage, from Jira, GitHub and the running docs: a preview first, then it goes into the doc (a department's or project's write-up, a new version each time)`}>{label}</button>
      {dialog && createPortal(dialog, document.body)}
    </>
  );
}
