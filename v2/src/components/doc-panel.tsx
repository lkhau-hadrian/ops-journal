"use client";
// The running doc beside the chat, in the flow map's drawer (#108): the doc of the seat that's
// selected (a project's own doc if it has one, else its department's; Legal's when nothing is),
// read, edited and drawn on exactly as on /docs. "Add to doc" from the chat lands here: a
// preview of the new section first, with the chapter it will go in (pre-picked, his to change),
// then Add, Edit first or Cancel. Nothing goes in without Add.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CHAPTERS, type ChapterId, type DocRef } from "@/lib/docs-types";
import { lookOf, withSkin, type Look } from "@/lib/doc-skin";
import { docFor, pickChapter, sectionFrom, titleFrom } from "@v2/lib/doc-add";
import { type Rail } from "./docs-tab";
import { DocReader } from "./docs-reader";
import { BEFORE_RELOAD, keep, take } from "@v2/lib/view-keep";
import { PreviewFrame } from "./preview-frame";

export type DocDraft = { text: string; images?: string[]; from: string };

// Memoised, with the seat as two plain values: the map redraws every frame while messages
// animate, and the doc must not redraw with it.
export const DocPanel = memo(function DocPanel({ dept, epic, draft, onDraftDone, onClose }: { dept: string | null; epic: string | null; draft: DocDraft | null; onDraftDone: () => void; onClose: () => void }) {
  const [rail, setRail] = useState<Rail | null>(null);
  // What he picked in the panel's picker, for the seat it was picked on: a new seat picked on the
  // map moves the panel to its doc, and the picker can override until then.
  // An update's reload (#210) hands it over, so the same doc is open after it.
  const [picked, setPicked] = useState<{ seat: string; doc: DocRef } | null>(() => (typeof window === "undefined" ? null : take("doc-panel", location.pathname)));
  const kept = useRef(picked);
  useEffect(() => { kept.current = picked; }, [picked]);
  useEffect(() => {
    const save = () => { if (kept.current) keep("doc-panel", location.pathname, kept.current); };
    window.addEventListener(BEFORE_RELOAD, save);
    return () => window.removeEventListener(BEFORE_RELOAD, save);
  }, []);
  const seat = `${dept ?? ""}/${epic ?? ""}`;
  const chosen = picked?.seat === seat ? picked.doc : null;
  const setChosen = useCallback((doc: DocRef | null) => setPicked(doc ? { seat, doc } : null), [seat]);
  const [added, setAdded] = useState(0);
  const loadRail = useCallback(() => fetch("/api/docs", { cache: "no-store" }).then((r) => r.json()).then(setRail).catch(() => {}), []);
  useEffect(() => { loadRail(); }, [loadRail]);
  const at = useMemo(() => chosen ?? (rail ? docFor(rail, dept ? { dept, epic } : null) : null), [chosen, rail, dept, epic]);

  if (!rail) return <div className="dx-panelwrap"><p className="dx-empty">Opening the doc…</p></div>;
  if (!at) {
    // The seat's department has no running doc: he can start one (his choice, never an agent's) or open another.
    const name = dept ? rail.names[dept] ?? dept : "";
    const start = async () => {
      if (!dept) return;
      const r = await fetch("/api/docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "new", dept }) });
      const j = await r.json();
      if (r.ok) { await loadRail(); setChosen({ dept, doc: j.doc.id }); }
    };
    return (
      <div className="dx-panelwrap dx-nodoc" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="dx-px" onClick={onClose} aria-label="Close the doc">×</button>
        <h3>{dept ? `${name} has no running doc yet` : "No docs yet"}</h3>
        <p>{dept ? "Start one and agents will add their reports to it, or open another doc." : "The first `ops doc append legal` makes one."}</p>
        {dept && <button type="button" className="dx-primary" onClick={start}>Start {name}&apos;s running doc</button>}
        {rail.docs.length > 0 && (
          <select value="" onChange={(e) => { const [d, doc] = e.target.value.split("/"); if (doc) setChosen({ dept: d, doc }); }} aria-label="Open another doc">
            <option value="">Open another doc…</option>
            {rail.docs.map((d) => <option key={`${d.dept}/${d.id}`} value={`${d.dept}/${d.id}`}>{rail.names[d.dept] ?? d.dept} · {d.title}{d.status === "archived" ? " (archived)" : ""}</option>)}
          </select>
        )}
      </div>
    );
  }
  return (
    <div className="dx-panelwrap" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <DocReader key={`${at.dept}/${at.doc}`} at={at} rail={rail} reloadRail={loadRail} panel onClose={onClose} onPick={setChosen} added={added} />
      {draft && <AddPreview at={at} title={rail.docs.find((d) => d.dept === at.dept && d.id === at.doc)?.title ?? at.doc} look={lookOf(rail.docs.find((d) => d.dept === at.dept && d.id === at.doc)?.look)} draft={draft} onDone={(ok) => { onDraftDone(); if (ok) { setAdded((n) => n + 1); loadRail(); } }} />}
    </div>
  );
});

// ---- Add to doc: the preview -------------------------------------------------------------

function AddPreview({ at, title: docTitle, look, draft, onDone }: { at: DocRef; title: string; look: Look; draft: DocDraft; onDone: (added: boolean) => void }) {
  const [title, setTitle] = useState(() => titleFrom(draft.text));
  const [text, setText] = useState(draft.text);
  const [chapter, setChapter] = useState<ChapterId>(() => pickChapter(draft.text, draft.from));
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const html = sectionFrom(title, text, draft.from, draft.images);
  const add = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch(`/api/docs/${at.dept}/${at.doc}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", title, html, chapter, note: `added from the chat (${draft.from})` }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      onDone(true);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <div className="dx-add" role="dialog" aria-label="Add to doc">
      <header>
        <div><em>Add to doc · a new section in</em><b>{docTitle}</b></div>
        <label className="dx-add-ch">Chapter
          <select value={chapter} onChange={(e) => setChapter(e.target.value as ChapterId)}>
            {CHAPTERS.map((c, k) => <option key={c.id} value={c.id}>{k + 1}. {c.title}</option>)}
          </select>
        </label>
        <button type="button" className="dx-px" onClick={() => onDone(false)} aria-label="Cancel">×</button>
      </header>
      {editing && (
        <div className="dx-add-edit">
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Section title" />
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} aria-label="Section text" />
        </div>
      )}
      <div className="dx-add-prev"><span className="dx-add-new">New section</span><PreviewFrame title="Preview" html={withSkin(html, look)} /></div>
      {err && <p className="dx-add-err">Not added: {err}</p>}
      <footer>
        <button type="button" className="dx-primary" disabled={busy || !title.trim() || !text.trim()} onClick={add}>{busy ? "Adding…" : "Add"}</button>
        <button type="button" onClick={() => setEditing((v) => !v)}>{editing ? "Done editing" : "Edit first"}</button>
        <button type="button" onClick={() => onDone(false)}>Cancel</button>
      </footer>
    </div>
  );
}
