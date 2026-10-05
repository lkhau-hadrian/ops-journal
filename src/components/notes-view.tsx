"use client";
// A ticket's notes: one page of plain text you type in, and where the Stream
// Deck's Note key drops pieces of Claude's replies, each under a quoted line
// saying where it came from. Saves as you type. A piece added while the page
// is open shows up here unless you are mid-edit, so typing is never overwritten.
//
// Read is a mission log (the Figma Make option A design): a numbered timeline,
// each piece under a source chip with its trail, your own lines between them in
// a quieter voice, and the deck moves over the cards and
// steps into their parts the way it does in the middle panel. Edit is the
// plain text underneath, to type in. Drop a screenshot or any file (a PDF, a
// doc) on one of your cells to add it there, or between entries to make it a
// cell of its own; a line in the project colour shows where it will land.
// Each entry has a handle: drag ⠿ to move it (the same line shows where), ✕ to
// remove it; the deck's Delete key removes the one under the selector.
import Link from "next/link";
import { Markdown } from "./markdown";
import { useKeyboardColour } from "./ticket-view";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOps } from "./ops-provider";
import { Scannable } from "./scannable";
import { fmtTime } from "@/lib/format";
import type { NoteTrail } from "@/lib/types";

// The notes split into cards: text you typed before the first piece, then each
// piece under its "> where · when" line, with anything typed after it.
type Card = { kind: "piece" | "you" | "cell"; src: string | null; body: string; trail: NoteTrail | null; cell?: string };
const CELL = /^<!--cell (\S+)-->$/;
const TRAIL = /^<!--trail (.*)-->$/;
const END = "<!--/piece-->";
function cardsOf(text: string): Card[] {
  const out: Card[] = []; let cur: Card = { kind: "you", src: null, body: "", trail: null };
  const push = () => { if (cur.kind === "piece" || cur.kind === "cell" || cur.body.trim()) out.push(cur); };
  const lines = text.split("\n");
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]; const l = line.trim();
    // A piece starts at a "> source" line, but only where a piece can start (not
    // inside one) or when its trail follows. A quote inside a piece (Claude's
    // own "> ..." lines) stays part of that piece.
    const startsPiece = /^> /.test(line) && (cur.kind !== "piece" || TRAIL.test((lines[li + 1] ?? "").trim()));
    if (CELL.test(l)) { push(); cur = { kind: "cell", src: null, body: "", trail: null, cell: l.match(CELL)![1] }; }
    else if (l === "<!--/cell-->") { if (cur.kind === "cell") out.push(cur); cur = { kind: "you", src: null, body: "", trail: null }; }
    else if (startsPiece && cur.kind !== "cell") { push(); cur = { kind: "piece", src: line.slice(2).trim(), body: "", trail: null }; }
    else if (l === END) { push(); cur = { kind: "you", src: null, body: "", trail: null }; }
    else if (TRAIL.test(l)) { try { cur.trail = JSON.parse(l.match(TRAIL)![1]); } catch {} }
    else cur.body += line + "\n";
  }
  push();
  return out;
}

// The breadcrumb from the piece back to the goal, hidden on the page and read
// by the preview, which shows it in two boxes: what the ticket set out to do,
// then the question that led to this reply. Each one line, the full text on hover.
function Trail({ tr }: { tr: NoteTrail }) {
  const one = (x: string) => x.replace(/\[Image #\d+\]\s*/g, "").replace(/\s+/g, " ").trim();
  return <div className="note-trail">
    {tr.goal && <div className="note-crumb" data-crumb="goal" title={tr.goal}><span className="mono note-crumb-k">Goal</span><span className="note-crumb-v">{one(tr.goal)}</span></div>}
    {tr.asked && <div className="note-crumb" data-crumb="asked" title={tr.asked.text}><span className="mono note-crumb-k">You asked</span><span className="note-crumb-v asked">&ldquo;{one(tr.asked.text)}&rdquo;</span><span className="mono note-crumb-t">{fmtTime(tr.asked.ts)}</span></div>}
  </div>;
}


// The handle on an entry: ⠿ to drag it somewhere else, ✕ to remove it. Shown on hover.
function Grip({ k }: { k: number }) {
  return <span className="ml-grip">
    <span className="mono ml-grip-drag" draggable title="Drag to move" onDragStart={(e) => { e.dataTransfer.setData("text/x-note-entry", String(k)); e.dataTransfer.effectAllowed = "move"; e.currentTarget.closest(".ml-entry")?.classList.add("moving"); }} onDragEnd={(e) => e.currentTarget.closest(".ml-entry")?.classList.remove("moving")}>⠿</span>
    <button type="button" className="mono ml-grip-x" title="Remove this entry" onClick={(e) => { e.stopPropagation(); dispatchEvent(new CustomEvent("notes:delete", { detail: k })); }}>✕</button>
  </span>;
}

// Upload one file to the ticket's files (a screenshot, a PDF, anything); answers
// the markdown that shows it: an image inline, any other file as a chip.
async function uploadImage(ticketId: string, f: File): Promise<string | null> {
  const r = await fetch(`/api/tickets/${ticketId}/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "content-type": f.type || "application/octet-stream" }, body: f });
  const j = await r.json().catch(() => ({})); return j.markdown ?? null;
}
// A drag that carries files.
const hasImage = (dt: DataTransfer | null) => !!dt && [...dt.types].includes("Files");

// A cell of your own, like a notebook's markdown cell, numbered on the log at
// the same level as the pieces. It reads as rendered text and opens into an
// editor (a toolbar for headings, bold, lists, code, links; paste or drop a
// screenshot) on OK or a click. It holds its own draft and saves only itself,
// so typing is never overwritten by the page's refresh.
function Cell({ c, k, editing, onEdit, onDone, ticketId, onSaved }: { c: Card; k: number; editing: boolean; onEdit: () => void; onDone: () => void; ticketId: string; onSaved: () => void }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const stored = c.body.replace(/^\n+|\n+$/g, "");
  const [draft, setDraft] = useState<string | null>(null); // non-null while editing
  const [saving, setSaving] = useState<"saved" | "typing" | "saving">("saved");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const v = draft ?? stored;
  const flush = useCallback(async (text: string) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    setSaving("saving");
    await fetch(`/api/tickets/${ticketId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "note_cell_set", cell: c.cell, text }) });
    setSaving("saved"); onSaved();
  }, [ticketId, c.cell, onSaved]);
  const change = (nv: string) => { setDraft(nv); setSaving("typing"); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => flush(nv), 500); };
  const done = () => { if (draft !== null) flush(draft); setDraft(null); onDone(); };
  // OK on the deck while this note is open saves it, like Save. The latest draft is
  // read from the box itself, so the listener never holds a stale copy.
  useEffect(() => {
    if (!editing) return;
    const f = () => { const text = ta.current?.value; if (text !== undefined) flush(text); setDraft(null); onDone(); };
    addEventListener("pad:cell-save", f); return () => removeEventListener("pad:cell-save", f);
  }, [editing, flush, onDone]);
  // Opening starts the draft from what is stored, caret at the end.
  useEffect(() => { if (!editing) return; const id = requestAnimationFrame(() => { setDraft((d) => d ?? stored); const el = ta.current; if (el) { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; } }); return () => cancelAnimationFrame(id); }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const wrap = (a: string, b = a, ph = "text") => { const el = ta.current; if (!el) return; const { selectionStart: s0, selectionEnd: s1, value } = el; const mid = value.slice(s0, s1) || ph; change(value.slice(0, s0) + a + mid + b + value.slice(s1)); requestAnimationFrame(() => { el.focus(); el.selectionStart = s0 + a.length; el.selectionEnd = s0 + a.length + mid.length; }); };
  const lines = (pre: string | ((i: number) => string)) => { const el = ta.current; if (!el) return; const { selectionStart: s0, selectionEnd: s1, value } = el; const ls = value.lastIndexOf("\n", s0 - 1) + 1; const le = value.indexOf("\n", s1); const end = le < 0 ? value.length : le; const block = value.slice(ls, end).split("\n").map((x, i) => (typeof pre === "string" ? pre : pre(i)) + x).join("\n"); change(value.slice(0, ls) + block + value.slice(end)); requestAnimationFrame(() => el.focus()); };
  const insert = (md: string) => { const el = ta.current; const value = el?.value ?? v; const at = el ? el.selectionStart : value.length; const pre = value.slice(0, at), post = value.slice(at); change(`${pre}${pre && !pre.endsWith("\n") ? "\n" : ""}${md}\n${post}`); };
  const upload = async (f: File) => { setBusy(true); try { const md = await uploadImage(ticketId, f); if (md) insert(md); } finally { setBusy(false); } };
  const files = (dt: DataTransfer | null) => [...(dt?.files ?? [])];
  const [over, setOver] = useState(false);
  // Dropped on a closed cell: upload, add each image at the end, save. The cell stays closed.
  const appendImages = async (fs: File[]) => {
    setBusy(true);
    try {
      let next = stored;
      for (const f of fs) { const md = await uploadImage(ticketId, f); if (md) next = `${next}${next ? "\n\n" : ""}${md}`; }
      if (next !== stored) await flush(next);
    } finally { setBusy(false); }
  };
  const tools: [string, string][] = [["H", "Heading"], ["B", "Bold"], ["I", "Italic"], ["•", "Bullets"], ["1.", "Numbered"], ["</>", "Code"], ["↗", "Link"]];
  const run = (name: string) => {
    if (name === "Heading") lines("## "); else if (name === "Bold") wrap("**"); else if (name === "Italic") wrap("*");
    else if (name === "Bullets") lines("- "); else if (name === "Numbered") lines((i) => `${i + 1}. `);
    else if (name === "Code") wrap("`"); else if (name === "Link") wrap("[", "](https://)", "link text");
  };
  return <section className="ml-entry ml-entry-cell">
    <Grip k={k} />
    <span className="mono ml-n">{String(k).padStart(2, "0")}</span>
    <i className="ml-dia" />
    <div className="ml-main">
      <div className="ml-chiprow"><span className="mono ml-chip ml-chip-you"><span className="ml-chip-src">Your note</span>{editing && <><span className="ml-chip-dot">·</span><span className="ml-chip-t">{busy ? "adding image" : saving === "saved" ? "saved" : saving === "saving" ? "saving" : "typing"}</span></>}</span></div>
      {!editing ? <div className={`ml-cell ${v ? "" : "empty"} ${over ? "drop" : ""}`} data-cell={c.cell} data-md={v} onClick={onEdit} role="button" tabIndex={-1}
        onDragOver={(e) => { if (hasImage(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { const fs = files(e.dataTransfer); setOver(false); if (!fs.length) return; e.preventDefault(); e.stopPropagation(); void appendImages(fs); }}>
        {v ? <div className="ml-cell-x"><Markdown text={v} /></div> : <div className="ml-cell-ph">Empty note. OK or click to write.</div>}
      </div> : <div className="ml-cell editing" data-cell={c.cell}>
        <div className="ml-cell-bar">
          {tools.map(([g, label]) => <button key={label} type="button" title={label} onMouseDown={(e) => e.preventDefault()} onClick={() => run(label)} className="mono">{g}</button>)}
          <label className="mono ml-cell-img" title="Add a screenshot or any file (or paste / drop one)">▣ File<input type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} /></label>
          <span className="mono ml-cell-hint">drop screenshots or files · OK or Esc to save</span>
          <button type="button" className="mono ml-cell-done" onClick={done}>Save</button>
        </div>
        <textarea ref={ta} value={v} placeholder="Write in markdown: ## heading, **bold**, - bullets" onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); done(); } if ((e.metaKey || e.ctrlKey) && e.key === "b") { e.preventDefault(); wrap("**"); } if ((e.metaKey || e.ctrlKey) && e.key === "i") { e.preventDefault(); wrap("*"); } }}
          onPaste={(e) => { const fs = files(e.clipboardData); if (fs.length) { e.preventDefault(); fs.forEach(upload); } }}
          onDragOver={(e) => { if (hasImage(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; } }}
          onDrop={(e) => { const fs = files(e.dataTransfer); if (fs.length) { e.preventDefault(); e.stopPropagation(); fs.forEach(upload); } }}
          rows={Math.max(4, v.split("\n").length + 1)} spellCheck className="ml-cell-ta" />
      </div>}
    </div>
  </section>;
}

// "How it works · 03:22 PM" from a source line "How it works · Oct 4 03:22 PM".
const chipOf = (src: string) => { const [name, ...rest] = src.split(" · "); const when = rest.join(" · ").match(/\d{1,2}:\d{2}\s?[AP]M/i)?.[0] ?? rest.join(" · "); return { name: name || "Noted", when }; };

export function NotesView({ id }: { id: string }) {
  const { state, projectOf, refresh } = useOps();
  const t = state.tickets.find((x) => x.id === id);
  const remote = t?.notes?.text ?? "";
  const [text, setText] = useState(remote);
  const [status, setStatus] = useState<"saved" | "saving" | "typing">("saved");
  const [edit, setEdit] = useState(false);
  const [editing, setEditing] = useState<string | null>(null); // the cell open for typing
  const [gap, setGap] = useState<number | null>(null); // a screenshot dragged between entries lands below entry n
  const cards = useMemo(() => cardsOf(text), [text]);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mine = useRef(remote); // the last text this page saved or adopted
  // Faster than the app's 8s refresh while the page is open, so a noted piece lands quickly.
  useEffect(() => { const iv = setInterval(refresh, 2500); return () => clearInterval(iv); }, [refresh]);
  // Take the stored text when it changed elsewhere (a Note press) and nothing is waiting to save.
  useEffect(() => {
    if (pending.current || remote === mine.current) return;
    // A cell being typed in holds its own draft, so taking new text here is safe.
    const id = setTimeout(() => { mine.current = remote; setText(remote); }, 0);
    return () => clearTimeout(id);
  }, [remote]);
  const save = useCallback((v: string) => {
    setText(v); setStatus("typing");
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(async () => {
      pending.current = null; setStatus("saving"); mine.current = v;
      await fetch(`/api/tickets/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "note_set", text: v }) });
      setStatus("saved"); refresh();
    }, 600);
  }, [id, refresh]);
  // The deck's Note-above / Note-below keys and OK on a cell arrive as window events from pad.tsx.
  useEffect(() => {
    const onCell = async (e: Event) => {
      const d = (e as CustomEvent<{ at: number; where: "above" | "below"; press: string }>).detail;
      const r = await fetch(`/api/tickets/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "note_cell", at: d.at, where: d.where, press: d.press }) });
      const j = await r.json(); if (!j.ok || !j.cell) return;
      if (!pending.current) { mine.current = j.ticket.notes.text; setText(j.ticket.notes.text); }
      setEditing(j.cell); refresh();
      // Bring the new note into view; a window in the background won't scroll to a focused box by itself.
      setTimeout(() => document.querySelector(`[data-cell="${j.cell}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 80);
    };
    const onOpen = (e: Event) => setEditing((e as CustomEvent<string>).detail);
    // ✕ on an entry, or the deck's Delete key on the one under the selector.
    const onDelete = async (e: Event) => {
      const d = (e as CustomEvent<number | { at: number; press: string }>).detail;
      const at = typeof d === "number" ? d : d.at; if (!at) return;
      if (typeof d === "number" && !confirm(`Remove entry ${String(at).padStart(2, "0")}? It goes to the notes trash.`)) return;
      const r = await fetch(`/api/tickets/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "note_entry_delete", at, press: typeof d === "number" ? undefined : d.press }) });
      const j = await r.json().catch(() => ({})); if (!j.ticket) return;
      mine.current = j.ticket.notes?.text ?? ""; setText(mine.current); setEditing(null); refresh();
    };
    // A note edited in the preview was saved: take the new text.
    const onRefresh = () => refresh();
    addEventListener("pad:cell", onCell); addEventListener("pad:cell-open", onOpen); addEventListener("notes:delete", onDelete); addEventListener("notes:refresh", onRefresh);
    return () => { removeEventListener("pad:cell", onCell); removeEventListener("pad:cell-open", onOpen); removeEventListener("notes:delete", onDelete); removeEventListener("notes:refresh", onRefresh); };
  }, [id, refresh]);
  useKeyboardColour(projectOf[t?.project_id ?? ""]?.color);
  if (!t) return <div className="p-5 text-mut">No ticket {id}.</div>;
  const p = projectOf[t.project_id ?? ""];
  const hue = p?.color ? ({ "--proj": p.color } as React.CSSProperties) : undefined;
  const pieces = (text.match(/^> /gm) ?? []).length + (text.match(/^<!--cell /gm) ?? []).length;
  // Dropping a screenshot between entries: where it would land, as "below entry n"
  // (0 = above the first). Worked out from the pointer against each entry's middle.
  const gapAt = (y: number) => {
    const es = [...document.querySelectorAll(".ml-log > .ml-entry")];
    let g = 0; es.forEach((e, i) => { const r = e.getBoundingClientRect(); if (y > r.top + r.height / 2) g = i + 1; });
    return g;
  };
  const act = async (body: Record<string, unknown>) => {
    const r = await fetch(`/api/tickets/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({})); if (!j.ok || !j.ticket) return;
    if (pending.current) { clearTimeout(pending.current); pending.current = null; }
    mine.current = j.ticket.notes?.text ?? ""; setText(mine.current); setEditing(null); refresh();
  };
  const dropBetween = async (fs: File[], g: number) => {
    const md: string[] = [];
    for (const f of fs) { const m = await uploadImage(id, f); if (m) md.push(m); }
    if (!md.length) return;
    const r = await fetch(`/api/tickets/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "note_cell", at: g === 0 ? 1 : g, where: g === 0 ? "above" : "below", text: md.join("\n\n") }) });
    const j = await r.json(); if (!j.ok) return;
    if (!pending.current) { mine.current = j.ticket.notes.text; setText(j.ticket.notes.text); }
    refresh();
    setTimeout(() => document.querySelector(`[data-cell="${j.cell}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 120);
  };
  let n = 0;
  return (
    <div className="desk-page flex h-full min-h-0 flex-col" style={hue}>
      <div className="ml-head">
        <Link href={`/ticket/${t.id}`} data-pad="notes-back" className="ml-back">◂ Ticket</Link>
        <i className="ml-rule" />
        <span className="mono ml-id">{t.id}</span>
        <span className="ml-title truncate"><Scannable text={t.title} /></span>
        <span className="mono ml-meta ml-auto">Notes · {pieces} piece{pieces === 1 ? "" : "s"}</span>
        <i className="ml-rule" />
        <span className="ml-seg" role="group" aria-label="Read or edit the notes"><button onClick={() => setEdit(false)} className={edit ? "" : "on"} aria-pressed={!edit}>Read</button><button onClick={() => setEdit(true)} className={edit ? "on" : ""} aria-pressed={edit}>Edit</button></span>
        <span className="mono ml-meta">{status === "saved" ? (t.notes?.updated_at ? `saved ${fmtTime(t.notes.updated_at)}` : "nothing yet") : status === "saving" ? "saving…" : "typing"}</span>
      </div>
      {!edit && cards.length > 0 && <div className="notes-read">
        <div className="ml-log desk-x-turn claude"
          onDragOver={(e) => { const moving = e.dataTransfer.types.includes("text/x-note-entry"); if (!moving && !hasImage(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = moving ? "move" : "copy"; const g = gapAt(e.clientY); if (g !== gap) setGap(g); }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGap(null); }}
          onDrop={(e) => {
            const g = gap ?? gapAt(e.clientY); setGap(null);
            const from = Number(e.dataTransfer.getData("text/x-note-entry"));
            if (from) { e.preventDefault(); void act({ action: "note_entry_move", from, to: g }); return; }
            const fs = [...e.dataTransfer.files]; if (!fs.length) return; e.preventDefault(); void dropBetween(fs, g);
          }}>
          {gap === 0 && <i className="ml-drop-line" />}
          {cards.map((c, i) => {
            const line = (k: number) => gap === k ? <i className="ml-drop-line" /> : null;
            if (c.kind === "cell") { const k = ++n; return <Fragment key={c.cell}><Cell c={c} k={k} ticketId={t.id} editing={editing === c.cell} onEdit={() => setEditing(c.cell!)} onDone={() => setEditing(null)} onSaved={refresh} />{line(k)}</Fragment>; }
            if (c.kind === "you") return <div key={i} className="ml-you note-you"><div className="mono ml-you-k">you</div><div className="ml-you-x"><Markdown text={c.body.trim()} /></div></div>;
            const k = ++n; const chip = chipOf(c.src ?? ""); if (c.trail?.title) chip.name = c.trail.title;
            return <Fragment key={i}><section className="ml-entry">
              <Grip k={k} />
              <span className="mono ml-n">{String(k).padStart(2, "0")}</span>
              <i className="ml-dia" />
              <div className="ml-main">
                <div className="ml-chiprow"><span className="mono ml-chip"><span className="ml-chip-src">{chip.name}</span><span className="ml-chip-dot">·</span><span className="ml-chip-t">{chip.when}</span></span></div>
                {c.trail && <Trail tr={c.trail} />}
                <article className="note-card" data-n={k} data-src={chip.name} data-when={chip.when} data-md={c.body.trim()}>
                  {c.body.trim() ? <div className="note-body"><Markdown text={c.body.trim()} /></div> : <div className="note-body ml-empty">Empty piece</div>}
                </article>
              </div>
            </section>{line(k)}</Fragment>;
          })}
        </div>
      </div>}
      {(edit || cards.length === 0) && <textarea
        autoFocus={edit}
        value={text}
        onChange={(e) => save(e.target.value)}
        spellCheck
        aria-label={`Notes for ticket ${t.id}`}
        placeholder={"Nothing here yet.\n\nOn a ticket, put the selector on part of a Claude reply and press Note on the Stream Deck. It lands here, under a line saying where it came from. Type anything around it."}
        className="notes-area"
      />}
    </div>
  );
}
