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
    <span className="mono ml-grip-drag" draggable title="Drag to move" onDragStart={(e) => {
      e.dataTransfer.setData("text/x-note-entry", String(k)); e.dataTransfer.effectAllowed = "move";
      const entry = e.currentTarget.closest(".ml-entry"); entry?.classList.add("moving");
      // The drop line shows in the colour of what's moving: its project's, or white for your own note.
      const log = entry?.closest(".ml-log") as HTMLElement | null; const c = entry ? getComputedStyle(entry).getPropertyValue("--proj-key").trim() : "";
      if (log && c) { log.dataset.dragColour = c; log.style.setProperty("--drag-colour", c); }
    }} onDragEnd={(e) => { const entry = e.currentTarget.closest(".ml-entry"); entry?.classList.remove("moving"); const log = entry?.closest(".ml-log") as HTMLElement | null; if (log) { delete log.dataset.dragColour; log.style.removeProperty("--drag-colour"); } }}>⠿</span>
    <button type="button" className="mono ml-grip-x" title="Remove this entry" onClick={(e) => { e.stopPropagation(); dispatchEvent(new CustomEvent("notes:delete", { detail: k })); }}>✕</button>
  </span>;
}

// Where a notes document lives: a ticket's notes, or the day's standup. `act`
// posts one edit; `upload` stores a dropped file next to it.
export type DocApi = { act: string; upload: string };
export const ticketDoc = (id: string): DocApi => ({ act: `/api/tickets/${id}`, upload: `/api/tickets/${id}/upload` });
const post = (api: DocApi, body: Record<string, unknown>) => fetch(api.act, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({}));
// Upload one file (a screenshot, a PDF, anything); answers the markdown that
// shows it: an image inline, any other file as a chip.
async function uploadImage(api: DocApi, f: File): Promise<string | null> {
  const r = await fetch(`${api.upload}?name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "content-type": f.type || "application/octet-stream" }, body: f });
  const j = await r.json().catch(() => ({})); return j.markdown ?? null;
}
// A drag that carries files.
const hasImage = (dt: DataTransfer | null) => !!dt && [...dt.types].includes("Files");

// A cell of your own, like a notebook's markdown cell, numbered on the log at
// the same level as the pieces. It reads as rendered text and opens into an
// editor (a toolbar for headings, bold, lists, code, links; paste or drop a
// screenshot) on OK or a click. It holds its own draft and saves only itself,
// so typing is never overwritten by the page's refresh.
// The editor for an entry, opened in place: a toolbar (heading, bold, italic,
// lists, code, link, file) over the markdown, autosaving as you type, saved and
// closed by OK, Esc or Save. Your own notes and Claude's pieces both use it.
function EntryEditor({ md, api, save, onDone, label }: { md: string; api: DocApi; save: (text: string) => Promise<void>; onDone: () => void; label: React.ReactNode }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState(md);
  const [saving, setSaving] = useState<"saved" | "typing" | "saving">("saved");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(async (text: string) => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } setSaving("saving"); await save(text); setSaving("saved"); }, [save]);
  const change = (nv: string) => { setV(nv); setSaving("typing"); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => flush(nv), 500); };
  const done = useCallback(() => { const text = ta.current?.value; if (text !== undefined && text !== md) void flush(text); onDone(); }, [flush, onDone, md]);
  // OK on the deck saves and closes.
  useEffect(() => { addEventListener("pad:cell-save", done); return () => removeEventListener("pad:cell-save", done); }, [done]);
  useEffect(() => { const id = requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; } }); return () => cancelAnimationFrame(id); }, []);
  const wrap = (a: string, b = a, ph = "text") => { const el = ta.current; if (!el) return; const { selectionStart: s0, selectionEnd: s1, value } = el; const mid = value.slice(s0, s1) || ph; change(value.slice(0, s0) + a + mid + b + value.slice(s1)); requestAnimationFrame(() => { el.focus(); el.selectionStart = s0 + a.length; el.selectionEnd = s0 + a.length + mid.length; }); };
  const lines = (pre: string | ((i: number) => string)) => { const el = ta.current; if (!el) return; const { selectionStart: s0, selectionEnd: s1, value } = el; const ls = value.lastIndexOf("\n", s0 - 1) + 1; const le = value.indexOf("\n", s1); const end = le < 0 ? value.length : le; const block = value.slice(ls, end).split("\n").map((x, i) => (typeof pre === "string" ? pre : pre(i)) + x).join("\n"); change(value.slice(0, ls) + block + value.slice(end)); requestAnimationFrame(() => el.focus()); };
  const insert = (m: string) => { const el = ta.current; const value = el?.value ?? v; const at = el ? el.selectionStart : value.length; const pre = value.slice(0, at), post = value.slice(at); change(`${pre}${pre && !pre.endsWith("\n") ? "\n" : ""}${m}\n${post}`); };
  const upload = async (f: File) => { setBusy(true); try { const m = await uploadImage(api, f); if (m) insert(m); } finally { setBusy(false); } };
  const files = (dt: DataTransfer | null) => [...(dt?.files ?? [])];
  const tools: [string, string][] = [["H", "Heading"], ["B", "Bold"], ["I", "Italic"], ["▌", "Highlight"], ["•", "Bullets"], ["1.", "Numbered"], ["</>", "Code"], ["↗", "Link"]];
  const run = (name: string) => {
    if (name === "Heading") lines("## "); else if (name === "Bold") wrap("**"); else if (name === "Italic") wrap("*"); else if (name === "Highlight") wrap("==");
    else if (name === "Bullets") lines("- "); else if (name === "Numbered") lines((i) => `${i + 1}. `);
    else if (name === "Code") wrap("`"); else if (name === "Link") wrap("[", "](https://)", "link text");
  };
  return <>
    <div className="ml-chiprow ml-ed-row">{label}<span className="mono ml-chip-t ml-ed-state">{busy ? "adding file" : saving === "saved" ? "saved" : saving === "saving" ? "saving" : "typing"}</span></div>
    <div className="ml-cell editing">
      <div className="ml-cell-bar">
        {tools.map(([g, l]) => <button key={l} type="button" title={l} onMouseDown={(e) => e.preventDefault()} onClick={() => run(l)} className="mono">{g}</button>)}
        <label className="mono ml-cell-img" title="Add a screenshot or any file (or paste / drop one)">▣ File<input type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} /></label>
        <span className="mono ml-cell-hint">drop screenshots or files · OK or Esc to save</span>
        <button type="button" className="mono ml-cell-done" onClick={done}>Save</button>
      </div>
      <textarea ref={ta} value={v} placeholder="Write in markdown: ## heading, **bold**, ==highlight==, - bullets" onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); done(); } if ((e.metaKey || e.ctrlKey) && e.key === "b") { e.preventDefault(); wrap("**"); } if ((e.metaKey || e.ctrlKey) && e.key === "i") { e.preventDefault(); wrap("*"); } }}
        onPaste={(e) => { const fs = files(e.clipboardData); if (fs.length) { e.preventDefault(); fs.forEach(upload); } }}
        onDragOver={(e) => { if (hasImage(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; } }}
        onDrop={(e) => { const fs = files(e.dataTransfer); if (fs.length) { e.preventDefault(); e.stopPropagation(); fs.forEach(upload); } }}
        rows={Math.max(4, v.split("\n").length + 1)} spellCheck className="ml-cell-ta" />
    </div>
  </>;
}

function Cell({ c, k, editing, onEdit, onDone, api, onSaved }: { c: Card; k: number; editing: boolean; onEdit: () => void; onDone: () => void; api: DocApi; onSaved: () => void }) {
  const stored = c.body.replace(/^\n+|\n+$/g, "");
  const v = stored;
  const flush = useCallback(async (text: string) => { await post(api, { action: "note_cell_set", cell: c.cell, text }); onSaved(); }, [api, c.cell, onSaved]);
  const files = (dt: DataTransfer | null) => [...(dt?.files ?? [])];
  const [over, setOver] = useState(false);
  // Dropped on a closed cell: upload, add each file at the end, save. The cell stays closed.
  const appendImages = async (fs: File[]) => {
    let next = stored;
    for (const f of fs) { const md = await uploadImage(api, f); if (md) next = `${next}${next ? "\n\n" : ""}${md}`; }
    if (next !== stored) await flush(next);
  };
  return <section className="ml-entry ml-entry-cell">
    <Grip k={k} />
    <span className="mono ml-n">{String(k).padStart(2, "0")}</span>
    <i className="ml-dia" />
    <div className="ml-main">
      {!editing && <div className="ml-chiprow"><span className="mono ml-chip ml-chip-you"><span className="ml-chip-src">Your note</span></span></div>}
      {!editing ? <div className={`ml-cell ${v ? "" : "empty"} ${over ? "drop" : ""}`} data-cell={c.cell} data-md={v} onClick={onEdit} role="button" tabIndex={-1}
        onDragOver={(e) => { if (hasImage(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { const fs = files(e.dataTransfer); setOver(false); if (!fs.length) return; e.preventDefault(); e.stopPropagation(); void appendImages(fs); }}>
        {v ? <div className="ml-cell-x"><Markdown text={v} /></div> : <div className="ml-cell-ph">Empty note. OK or click to write.</div>}
      </div> : <EntryEditor md={stored} api={api} label={<span className="mono ml-chip ml-chip-you"><span className="ml-chip-src">Your note</span></span>} save={flush} onDone={onDone} />}
    </div>
  </section>;
}

// "How it works · 03:22 PM" from a source line "How it works · Oct 4 03:22 PM".
const chipOf = (src: string) => { const [name, ...rest] = src.split(" · "); const when = rest.join(" · ").match(/\d{1,2}:\d{2}\s?[AP]M/i)?.[0] ?? rest.join(" · "); return { name: name || "Noted", when }; };

// A notes document on the page: the numbered mission log of pieces and your own
// cells, with drops, moves, removals, Note ↑ / ↓ cells and View-to-edit. The
// ticket notes page and the standup both render it; only `api` differs.
// `colourOf` (project name → colour) tints a piece whose source line names a
// project, as the standup's ticket blocks do ("009 · entapps · from 4 notes").
export function NotesDoc({ api, remote, onChanged, empty, colourOf, ticket }: { api: DocApi; remote: string; onChanged: () => void; empty?: React.ReactNode; colourOf?: Record<string, string>; ticket?: string }) {
  const [text, setText] = useState(remote);
  const [editing, setEditing] = useState<string | null>(null); // the cell open for typing
  const [editPiece, setEditPiece] = useState<number | null>(null); // the piece (entry number) open for editing
  const [gap, setGap] = useState<number | null>(null); // a file or entry dragged between entries lands below entry n
  const cards = useMemo(() => cardsOf(text), [text]);
  const mine = useRef(remote); // the last text this page saved or adopted
  // Take the stored text when it changed elsewhere (a Note press, another window).
  useEffect(() => {
    if (remote === mine.current) return;
    const id = setTimeout(() => { mine.current = remote; setText(remote); }, 0);
    return () => clearTimeout(id);
  }, [remote]);
  const adopt = useCallback((j: { notes?: { text: string }; ticket?: { notes?: { text: string } } }) => { const t = j.notes?.text ?? j.ticket?.notes?.text; if (t === undefined) return false; mine.current = t; setText(t); return true; }, []);
  const act = useCallback(async (body: Record<string, unknown>) => { const j = await post(api, body); if (j.ok) { adopt(j); setEditing(null); onChanged(); } return j; }, [api, adopt, onChanged]);
  // The deck's Note ↑ / ↓ and Delete keys, and the preview's saves, arrive as window events from pad.tsx.
  useEffect(() => {
    const onCell = async (e: Event) => {
      const d = (e as CustomEvent<{ at: number; where: "above" | "below"; press: string }>).detail;
      const j = await post(api, { action: "note_cell", at: d.at, where: d.where, press: d.press }); if (!j.ok || !j.cell) return;
      adopt(j); setEditing(j.cell); onChanged();
      setTimeout(() => { const el = document.querySelector(`[data-cell="${j.cell}"]`); el?.scrollIntoView({ block: "center", behavior: "smooth" }); if (el) dispatchEvent(new CustomEvent("pad:frame", { detail: el })); }, 80);
    };
    const onOpen = (e: Event) => { setEditPiece(null); setEditing((e as CustomEvent<string>).detail); };
    const onPiece = (e: Event) => { const n = (e as CustomEvent<number>).detail; if (n) { setEditing(null); setEditPiece(n); } };
    const onDelete = async (e: Event) => {
      const d = (e as CustomEvent<number | { at: number; press: string }>).detail;
      const at = typeof d === "number" ? d : d.at; if (!at) return;
      if (typeof d === "number" && !confirm(`Remove entry ${String(at).padStart(2, "0")}? It goes to the trash.`)) return;
      const j = await post(api, { action: "note_entry_delete", at, press: typeof d === "number" ? undefined : d.press });
      if (adopt(j)) { setEditing(null); onChanged(); }
    };
    // An entry edited in the preview: save it here, through this document's api.
    const onSet = async (e: Event) => { const d = (e as CustomEvent<{ at: number; text: string }>).detail; await act({ action: "note_entry_set", at: d.at, text: d.text }); };
    const onRefresh = () => onChanged();
    addEventListener("pad:cell", onCell); addEventListener("pad:cell-open", onOpen); addEventListener("pad:piece-open", onPiece); addEventListener("notes:delete", onDelete); addEventListener("notes:set", onSet); addEventListener("notes:refresh", onRefresh);
    return () => { removeEventListener("pad:cell", onCell); removeEventListener("pad:cell-open", onOpen); removeEventListener("pad:piece-open", onPiece); removeEventListener("notes:delete", onDelete); removeEventListener("notes:set", onSet); removeEventListener("notes:refresh", onRefresh); };
  }, [api, adopt, act, onChanged]);
  // Where a drag between entries would land, as "below entry n" (0 = above the first).
  const gapAt = (y: number) => {
    const es = [...document.querySelectorAll(".ml-log > .ml-entry")];
    let g = 0; es.forEach((e, i) => { const r = e.getBoundingClientRect(); if (y > r.top + r.height / 2) g = i + 1; });
    return g;
  };
  const dropBetween = async (fs: File[], g: number) => {
    const md: string[] = [];
    for (const f of fs) { const m = await uploadImage(api, f); if (m) md.push(m); }
    if (!md.length) return;
    const j = await post(api, { action: "note_cell", at: g === 0 ? 1 : g, where: g === 0 ? "above" : "below", text: md.join("\n\n") }); if (!j.ok) return;
    adopt(j); onChanged();
    setTimeout(() => document.querySelector(`[data-cell="${j.cell}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 120);
  };
  if (!cards.length) return <>{empty}</>;
  let n = 0;
  return <div className="notes-read" data-notes-doc="" data-pad-zone="doc" data-ticket={ticket}>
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
        if (c.kind === "cell") { const k = ++n; return <Fragment key={c.cell}><Cell c={c} k={k} api={api} editing={editing === c.cell} onEdit={() => { setEditPiece(null); setEditing(c.cell!); }} onDone={() => { const cid = c.cell; setEditing(null); requestAnimationFrame(() => { const el = document.querySelector(`[data-cell="${cid}"]`); if (el) dispatchEvent(new CustomEvent("pad:frame", { detail: el })); }); }} onSaved={onChanged} />{line(k)}</Fragment>; }
        if (c.kind === "you") return <div key={i} className="ml-you note-you"><div className="mono ml-you-k">you</div><div className="ml-you-x"><Markdown text={c.body.trim()} /></div></div>;
        const k = ++n; const chip = colourOf ? { name: c.src ?? "", when: "" } : chipOf(c.src ?? ""); if (c.trail?.title) chip.name = c.trail.title;
        // A ticket block names its project ("009 · entapps · …"); a sent note names its ticket ("→ from 009 · …").
        const sentFrom = (c.src ?? "").match(/^→ from (\d{3})/)?.[1];
        const tint = colourOf?.[(c.src ?? "").split(" · ")[1]?.trim() ?? ""] ?? (sentFrom ? colourOf?.[`#${sentFrom}`] : undefined);
        return <Fragment key={i}><section className={`ml-entry ${tint ? "tinted" : ""}`} style={tint ? ({ "--proj": tint } as React.CSSProperties) : undefined}>
          <Grip k={k} />
          <span className="mono ml-n">{String(k).padStart(2, "0")}</span>
          <i className="ml-dia" />
          <div className="ml-main">
            <div className="ml-chiprow"><span className="mono ml-chip"><span className="ml-chip-src">{chip.name}</span>{chip.when && <><span className="ml-chip-dot">·</span><span className="ml-chip-t">{chip.when}</span></>}</span></div>
            {c.trail && <Trail tr={c.trail} />}
            {editPiece === k
              ? <EntryEditor md={c.body.trim()} api={api} label={null} save={async (text) => { const j = await post(api, { action: "note_entry_set", at: k, text }); if (j.ok) { adopt(j); onChanged(); } }} onDone={() => { setEditPiece(null); requestAnimationFrame(() => { const el = document.querySelector(`.ml-log .note-card[data-n="${k}"]`); if (el) dispatchEvent(new CustomEvent("pad:frame", { detail: el })); }); }} />
              : <article className="note-card" data-n={k} data-src={chip.name} data-when={chip.when} data-md={c.body.trim()} onClick={() => { setEditing(null); setEditPiece(k); }}>
                  {c.body.trim() ? <div className="note-body"><Markdown text={c.body.trim()} /></div> : <div className="note-body ml-empty">Empty piece</div>}
                </article>}
          </div>
        </section>{line(k)}</Fragment>;
      })}
    </div>
  </div>;
}

export function NotesView({ id }: { id: string }) {
  const { state, projectOf, refresh } = useOps();
  const t = state.tickets.find((x) => x.id === id);
  const remote = t?.notes?.text ?? "";
  const [edit, setEdit] = useState(false);
  const [raw, setRaw] = useState(remote);
  const [status, setStatus] = useState<"saved" | "saving" | "typing">("saved");
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const api = useMemo(() => ticketDoc(id), [id]);
  // Faster than the app's 8s refresh while the page is open, so a noted piece lands quickly.
  useEffect(() => { const iv = setInterval(refresh, 2500); return () => clearInterval(iv); }, [refresh]);
  useEffect(() => { if (pending.current) return; const x = setTimeout(() => setRaw(remote), 0); return () => clearTimeout(x); }, [remote]);
  // Edit mode: the whole text as plain markdown, saved as you type.
  const save = (v: string) => {
    setRaw(v); setStatus("typing");
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(async () => { pending.current = null; setStatus("saving"); await post(api, { action: "note_set", text: v }); setStatus("saved"); refresh(); }, 600);
  };
  useKeyboardColour(projectOf[t?.project_id ?? ""]?.color);
  if (!t) return <div className="p-5 text-mut">No ticket {id}.</div>;
  const p = projectOf[t.project_id ?? ""];
  const hue = p?.color ? ({ "--proj": p.color } as React.CSSProperties) : undefined;
  const pieces = (remote.match(/^> /gm) ?? []).length + (remote.match(/^<!--cell /gm) ?? []).length;
  const area = <textarea autoFocus={edit} value={raw} onChange={(e) => save(e.target.value)} spellCheck aria-label={`Notes for ticket ${t.id}`}
    placeholder={"Nothing here yet.\n\nOn a ticket, put the selector on part of a Claude reply and press Note on the Stream Deck. It lands here, under a line saying where it came from. Type anything around it."} className="notes-area" />;
  return (
    <div className="desk-page flex h-full min-h-0 flex-col" style={hue}>
      {/* The header shares the log's column, so ▼ from "◂ Ticket" goes straight into the notes. */}
      <div className="ml-head" data-pad-zone="doc">
        <Link href={`/ticket/${t.id}`} data-pad="notes-back" className="ml-back">◂ Ticket</Link>
        <i className="ml-rule" />
        <span className="mono ml-id">{t.id}</span>
        <span className="ml-title truncate"><Scannable text={t.title} /></span>
        <span className="mono ml-meta ml-auto">Notes · {pieces} piece{pieces === 1 ? "" : "s"}</span>
        <i className="ml-rule" />
        <span className="ml-seg" role="group" aria-label="Read or edit the notes"><button onClick={() => setEdit(false)} className={edit ? "" : "on"} aria-pressed={!edit}>Read</button><button onClick={() => setEdit(true)} className={edit ? "on" : ""} aria-pressed={edit}>Edit</button></span>
        <span className="mono ml-meta">{status === "saved" ? (t.notes?.updated_at ? `saved ${fmtTime(t.notes.updated_at)}` : "nothing yet") : status === "saving" ? "saving…" : "typing"}</span>
      </div>
      {edit ? area : <NotesDoc api={api} remote={remote} onChanged={refresh} empty={area} ticket={t.id} />}
    </div>
  );
}
