"use client";
// Ink on a running doc (#108): pen (pressure from pointer events, so an Apple Pencil draws thin
// to thick), highlighter, sticky notes, boxes, ovals and arrows, over the doc's column. Every
// mark is anchored to the section under it (lib/doc-ink.ts), so it moves with that section, and
// an arrow from one section to another links them. Saved about 400 ms after the pen lifts, merged
// by mark with what's drawn elsewhere (#204: the doc may be open in two places); a failed save
// says so and tries again, and leaving the page sends what's unsaved.
import { useCallback, useEffect, useRef, useState } from "react";
import { DOC_W, HEX, INKS, STICKY, addPt, anchorAt, arrowCurve, inkHit, linePath, newInkId, placed, sectionAt, shifted, strokeOutline, takeMerged, withForeign, type Ink, type InkColor, type Layout, type Pt, type StrokePt } from "@/lib/doc-ink";

export type Tool = "read" | "pen" | "hl" | "sticky" | "rect" | "ellipse" | "arrow" | "erase";
type Status = "saved" | "saving" | "unsaved" | "failed";

export type InkStore = {
  shapes: Ink[]; status: Status; ready: boolean;
  set: (next: Ink[] | ((cur: Ink[]) => Ink[]), record?: boolean) => void;
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean;
  color: InkColor; setColor: (c: InkColor) => void;
  flush: () => Promise<void>;
};

/**
 * A doc's ink, its undo stack, and the save: debounced, retried, and sent on the way out. Each
 * save says the rev it last had and what it erased since; the server merges it with marks drawn
 * elsewhere and sends the set back, which is taken in without touching what's been drawn since.
 * A mark from elsewhere can't be undone here, and one erased elsewhere doesn't come back on undo.
 */
export function useInk(base: string, initial: { shapes: Ink[]; rev: number } | null): InkStore {
  const [shapes, setShapes] = useState<Ink[]>([]);
  const [ready, setReady] = useState(false);
  // The doc's ink arrives once, after the doc loads: taken in as it arrives, then the reader's own.
  if (initial && !ready) { setShapes(initial.shapes); setReady(true); }
  const [status, setStatus] = useState<Status>("saved");
  const [color, setColor] = useState<InkColor>("ink");
  const past = useRef<Ink[][]>([]), future = useRef<Ink[][]>([]);
  const cur = useRef<Ink[]>([]), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), inflight = useRef<Promise<void> | null>(null);
  // Whether undo and redo have anything: state, so the toolbar redraws when they change.
  const [hist, setHist] = useState({ undo: false, redo: false });
  const stacks = () => setHist({ undo: past.current.length > 0, redo: future.current.length > 0 });
  // What the server last said the file holds, and its rev; marks taken from elsewhere, and those erased elsewhere.
  const acked = useRef<Ink[]>([]), rev = useRef(0), foreign = useRef(new Set<string>()), gone = useRef(new Set<string>());
  const seeded = useRef(false);
  useEffect(() => { if (ready && !seeded.current && initial) { seeded.current = true; cur.current = shapes; acked.current = initial.shapes; rev.current = initial.rev; } }, [ready, shapes, initial]);
  const body = () => { const now = new Set(cur.current.map((i) => i.id)); return JSON.stringify({ shapes: cur.current, base: rev.current, removed: acked.current.filter((i) => !now.has(i.id)).map((i) => i.id) }); };
  // The merged set, taken in: what was drawn here since the save went out stays on top.
  const take = (merged: Ink[], r: number, sent: Ink[]) => {
    rev.current = r; acked.current = merged;
    const was = new Set(sent.map((i) => i.id)), now = new Set(merged.map((i) => i.id));
    for (const i of merged) if (!was.has(i.id)) foreign.current.add(i.id);
    for (const i of sent) if (!now.has(i.id)) gone.current.add(i.id);
    const next = takeMerged(merged, sent, cur.current);
    if (JSON.stringify(next) !== JSON.stringify(cur.current)) { cur.current = next; setShapes(next); }
  };

  const retry = useRef<() => void>(() => {});
  const save = useCallback(async (): Promise<void> => {
    if (inflight.current) { await inflight.current; if (!dirty.current) return; }
    dirty.current = false;
    setStatus("saving");
    const sent = cur.current;
    inflight.current = fetch(`${base}/ink`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: body() })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as { rev?: number; shapes?: Ink[] };
        if (Array.isArray(j.shapes) && typeof j.rev === "number") take(j.shapes, j.rev, sent);
        setStatus(dirty.current ? "unsaved" : "saved");
      })
      .catch(() => { dirty.current = true; setStatus("failed"); clearTimeout(timer.current); timer.current = setTimeout(() => retry.current(), 2000); })
      .finally(() => { inflight.current = null; });
    await inflight.current;
  }, [base]);
  useEffect(() => { retry.current = () => { void save(); }; }, [save]);

  const set = useCallback((next: Ink[] | ((c: Ink[]) => Ink[]), record = true) => {
    const prev = cur.current, val = typeof next === "function" ? next(prev) : next;
    if (val === prev) return;
    if (record) { past.current = [...past.current.slice(-99), prev]; future.current = []; stacks(); }
    cur.current = val; setShapes(val); dirty.current = true; setStatus("unsaved");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void save(); }, 400);
  }, [save]);
  const undo = useCallback(() => { const p = past.current.pop(); if (!p) return; future.current.push(cur.current); set(withForeign(p, cur.current, foreign.current, gone.current), false); stacks(); }, [set]);
  const redo = useCallback(() => { const f = future.current.pop(); if (!f) return; past.current.push(cur.current); set(withForeign(f, cur.current, foreign.current, gone.current), false); stacks(); }, [set]);
  const flush = useCallback(async () => { clearTimeout(timer.current); if (dirty.current) await save(); else if (inflight.current) await inflight.current; }, [save]);

  // Leaving or hiding the page: whatever is unsaved goes in one beacon.
  useEffect(() => {
    const out = () => { if (dirty.current) { navigator.sendBeacon(`${base}/ink`, new Blob([body()], { type: "application/json" })); dirty.current = false; } };
    const vis = () => { if (document.visibilityState === "hidden") out(); };
    window.addEventListener("pagehide", out);
    document.addEventListener("visibilitychange", vis);
    return () => { window.removeEventListener("pagehide", out); document.removeEventListener("visibilitychange", vis); out(); };
  }, [base]);

  return { shapes, status, ready, set, undo, redo, canUndo: hist.undo, canRedo: hist.redo, color, setColor, flush };
}

const TOOLS: { id: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  { id: "read", label: "Read (scroll, move notes)", key: "v", icon: <path d="M6 3l9 9-4 1 2.5 5-2 1-2.5-5L6 17z" /> },
  { id: "pen", label: "Pen", key: "p", icon: <path d="M4 16l1-4 8-8 3 3-8 8zM12 5l3 3" /> },
  { id: "hl", label: "Highlighter", key: "h", icon: <path d="M5 17h10M7 13l6-9 3 2-6 9H7z" /> },
  { id: "sticky", label: "Sticky note", key: "n", icon: <path d="M4 4h12v8l-4 4H4zM12 16v-4h4" /> },
  { id: "rect", label: "Box", key: "r", icon: <rect x="4" y="5" width="12" height="10" /> },
  { id: "ellipse", label: "Oval", key: "o", icon: <ellipse cx="10" cy="10" rx="7" ry="5" /> },
  { id: "arrow", label: "Arrow (link two sections)", key: "a", icon: <path d="M4 15C8 7 12 6 16 5M12 4l4 1-2 4" /> },
  { id: "erase", label: "Eraser", key: "e", icon: <path d="M8 16h8M4 12l6-7 6 6-5 5H8z" /> },
];

export function InkToolbar({ tool, setTool, inkOn, setInkOn, ink }: { tool: Tool; setTool: (t: Tool) => void; inkOn: boolean; setInkOn: (v: boolean) => void; ink: InkStore }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) ink.redo(); else ink.undo(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
      if (t) setTool(t.id);
      if (e.key === "Escape") setTool("read");
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [ink, setTool]);
  const words: Record<Status, string> = { saved: "Saved", saving: "Saving…", unsaved: "Saving…", failed: "Not saved, retrying" };
  return (
    <div className="dx-ink" role="toolbar" aria-label="Ink">
      <div className="dx-tools">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" className={tool === t.id ? "on" : ""} onClick={() => setTool(t.id)} title={`${t.label} (${t.key.toUpperCase()})`} aria-label={t.label} aria-pressed={tool === t.id}>
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">{t.icon}</svg>
          </button>
        ))}
      </div>
      <div className="dx-colors">
        {INKS.map((c) => (
          <button key={c} type="button" className={ink.color === c ? "on" : ""} onClick={() => ink.setColor(c)} aria-label={`Colour ${c}`} aria-pressed={ink.color === c} style={{ "--c": HEX[c] } as React.CSSProperties}><i /></button>
        ))}
      </div>
      <div className="dx-tools">
        <button type="button" onClick={ink.undo} disabled={!ink.canUndo} title="Undo (⌘Z)" aria-label="Undo"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M7 5L3 9l4 4M3 9h9a5 5 0 010 10h-2" /></svg></button>
        <button type="button" onClick={ink.redo} disabled={!ink.canRedo} title="Redo (⇧⌘Z)" aria-label="Redo"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M13 5l4 4-4 4M17 9H8a5 5 0 000 10h2" /></svg></button>
      </div>
      <label className="dx-toggle"><input type="checkbox" checked={inkOn} onChange={(e) => setInkOn(e.target.checked)} /> Show ink</label>
      <span className={`dx-saved ${ink.status}`} role="status" aria-live="polite">{words[ink.status]}</span>
    </div>
  );
}

type Draft =
  | { kind: "pen" | "hl"; pts: StrokePt[]; pointer: number }
  | { kind: "rect" | "ellipse" | "arrow"; a: Pt; b: Pt; pointer: number }
  | { kind: "drag"; id: string; from: Pt; by: Pt; pointer: number }
  | { kind: "erase"; pointer: number };

/** The ink over the column, in doc units (the column is scaled, so this is too). */
/** `fixed`: the pages laid out at the ink's width (in Read the others may reflow, #150); a note moved there is anchored only to one of these. */
export function InkLayer({ ink, layout, height, scale, tool, visible, navy, fixed }: { ink: InkStore; layout: Layout; height: number; scale: number; tool: Tool; visible: boolean; navy?: string[]; fixed?: (id: string) => boolean }) {
  // On a navy page the dark "ink" colour is drawn white, so a stroke reads on either ground.
  const hex = (c: InkColor, s?: string) => (c === "ink" && s && navy?.includes(s) ? "#ffffff" : HEX[c]);
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const marks = ink.shapes.flatMap((i) => { const p = placed(i, layout); return p ? [p] : []; });
  const topZ = () => ink.shapes.reduce((z, s) => Math.max(z, s.z), 0) + 1;

  const at = (e: { clientX: number; clientY: number }): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const pressure = (e: React.PointerEvent | PointerEvent) => (e.pointerType === "pen" ? e.pressure || 0.5 : 0.5);
  const toStroke = (pts: StrokePt[]): { s: string; pts: StrokePt[] } | null => {
    const mid = pts[Math.floor(pts.length / 2)], s = sectionAt(mid[1], layout);
    if (!s) return null;
    const top = layout.find((l) => l.id === s)!.top;
    return { s, pts: pts.map(([x, y, p]) => [x, y - top, p] as StrokePt) };
  };

  const down = (e: React.PointerEvent) => {
    if (!visible || tool === "read" || e.button > 0) return;
    const p = at(e);
    e.preventDefault();
    svg.current!.setPointerCapture(e.pointerId);
    if (tool === "pen" || tool === "hl") setDraft({ kind: tool, pts: [[p.x, p.y, pressure(e)]], pointer: e.pointerId });
    else if (tool === "rect" || tool === "ellipse" || tool === "arrow") setDraft({ kind: tool, a: p, b: p, pointer: e.pointerId });
    else if (tool === "erase") { setDraft({ kind: "erase", pointer: e.pointerId }); eraseAt(p); }
    else if (tool === "sticky") {
      const a = anchorAt({ x: p.x - 20, y: p.y - 20 }, layout);
      if (!a) return;
      const id = newInkId();
      ink.set((c) => [...c, { id, kind: "sticky", s: a.s, box: { x: Math.min(a.x, DOC_W - 240), y: a.y, w: 240, h: 170 }, text: "", color: ink.color === "ink" ? "yellow" : ink.color, z: topZ() }]);
      setEditing(id);
    }
  };
  const eraseAt = (p: Pt) => { const h = inkHit(marks, p); if (h) ink.set((c) => c.filter((x) => x.id !== h.id)); };
  const move = (e: React.PointerEvent) => {
    if (!draft || draft.pointer !== e.pointerId) return;
    if (draft.kind === "pen" || draft.kind === "hl") {
      // A pencil reports more points than frames: take them all, for a smooth line.
      const evs = typeof e.nativeEvent.getCoalescedEvents === "function" ? e.nativeEvent.getCoalescedEvents() : [];
      let pts = draft.pts;
      for (const ev of evs.length ? evs : [e.nativeEvent]) { const q = at(ev); pts = addPt(pts, [q.x, q.y, pressure(ev)]); }
      if (pts !== draft.pts) setDraft({ ...draft, pts });
    } else if (draft.kind === "erase") eraseAt(at(e));
    else if (draft.kind === "drag") setDraft({ ...draft, by: { x: at(e).x - draft.from.x, y: at(e).y - draft.from.y } });
    else setDraft({ ...draft, b: at(e) } as Draft);
  };
  const up = (e: React.PointerEvent) => {
    if (!draft || draft.pointer !== e.pointerId) return;
    const d = draft;
    setDraft(null);
    if (d.kind === "pen" || d.kind === "hl") {
      const st = toStroke(d.pts);
      if (st) ink.set((c) => [...c, { id: newInkId(), kind: d.kind, s: st.s, pts: st.pts, color: d.kind === "hl" && ink.color === "ink" ? "yellow" : ink.color, w: d.kind === "hl" ? 18 : 3.2, z: topZ() }]);
    } else if (d.kind === "rect" || d.kind === "ellipse") {
      const x = Math.min(d.a.x, d.b.x), y = Math.min(d.a.y, d.b.y), w = Math.abs(d.b.x - d.a.x), h = Math.abs(d.b.y - d.a.y);
      if (w < 8 && h < 8) return;
      const a = anchorAt({ x, y }, layout);
      const k = d.kind;
      if (a) ink.set((c) => [...c, { id: newInkId(), kind: k, s: a.s, box: { x: a.x, y: a.y, w, h }, text: "", color: ink.color, z: topZ() }]);
    } else if (d.kind === "arrow") {
      if (Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) < 12) return;
      const f = anchorAt(d.a, layout), t = anchorAt(d.b, layout);
      if (f && t) ink.set((c) => [...c, { id: newInkId(), kind: "arrow", from: f, to: t, text: "", color: ink.color, z: topZ() }]);
    } else if (d.kind === "drag") {
      if (!d.by.x && !d.by.y) return;
      ink.set((c) => c.map((x) => {
        if (x.id !== d.id) return x;
        const m = shifted(x, d.by.x, d.by.y);
        if (!("box" in m)) return m;
        // A note dragged onto another section belongs to that one now.
        const col = placed(m, layout);
        const a = col && "box" in col ? anchorAt({ x: col.box.x, y: col.box.y }, fixed ? layout.filter((l) => fixed(l.id)) : layout) : null;
        return a ? ({ ...m, s: a.s, box: { ...m.box, x: a.x, y: a.y } } as Ink) : m;
      }));
    }
  };
  // Dragging a note (any tool but the eraser): from its own pointerdown.
  const grab = (e: React.PointerEvent, id: string) => {
    if (tool === "erase") { e.stopPropagation(); ink.set((c) => c.filter((x) => x.id !== id)); return; }
    if (tool !== "read" && tool !== "sticky") return;
    e.stopPropagation();
    if (editing === id) return;
    svg.current!.setPointerCapture(e.pointerId);
    setDraft({ kind: "drag", id, from: at(e), by: { x: 0, y: 0 }, pointer: e.pointerId });
  };

  // An in-progress pen stroke: drawn as it goes.
  const live = draft && (draft.kind === "pen" || draft.kind === "hl") ? draft : null;
  const box = draft && (draft.kind === "rect" || draft.kind === "ellipse") ? { x: Math.min(draft.a.x, draft.b.x), y: Math.min(draft.a.y, draft.b.y), w: Math.abs(draft.b.x - draft.a.x), h: Math.abs(draft.b.y - draft.a.y), kind: draft.kind } : null;
  const arrow = draft?.kind === "arrow" ? draft : null;
  const drag = draft?.kind === "drag" ? draft : null;


  return (
    <svg ref={svg} className={`dx-inksvg t-${tool}${visible ? "" : " off"}`} width={DOC_W} height={height} viewBox={`0 0 ${DOC_W} ${height}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Your ink on this doc">
      {visible && [...marks].sort((a, b) => a.z - b.z).map((m0) => {
        const m = drag && drag.id === m0.id ? shifted(m0, drag.by.x, drag.by.y) : m0;
        if (m.kind === "pen") return <path key={m.id} d={strokeOutline(m.pts, m.w)} fill={hex(m.color, m.s)} className="dx-mark" />;
        if (m.kind === "hl") return <path key={m.id} d={linePath(m.pts)} stroke={HEX[m.color]} strokeWidth={m.w} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={0.38} className="dx-mark hl" />;
        if (m.kind === "arrow") { const c = arrowCurve(m.from, m.to); return <g key={m.id} className="dx-mark" stroke={hex(m.color, m.from.s)} strokeWidth={2.6} fill="none" strokeLinecap="round"><path d={c.d} /><path d={c.head} strokeLinejoin="round" /></g>; }
        if (m.kind === "rect") return <rect key={m.id} x={m.box.x} y={m.box.y} width={m.box.w} height={m.box.h} stroke={hex(m.color, m.s)} strokeWidth={2.6} fill="none" className="dx-mark grab" onPointerDown={(e) => grab(e, m.id)} />;
        if (!("box" in m)) return null;
        if (m.kind === "ellipse") return <ellipse key={m.id} cx={m.box.x + m.box.w / 2} cy={m.box.y + m.box.h / 2} rx={m.box.w / 2} ry={m.box.h / 2} stroke={hex(m.color, m.s)} strokeWidth={2.6} fill="none" className="dx-mark grab" onPointerDown={(e) => grab(e, m.id)} />;
        return (
          <foreignObject key={m.id} x={m.box.x} y={m.box.y} width={m.box.w} height={m.box.h} className="dx-sticky-fo">
            <div className={`dx-sticky${editing === m.id ? " edit" : ""}`} style={{ background: STICKY[m.color] }} onPointerDown={(e) => grab(e, m.id)} onDoubleClick={() => setEditing(m.id)}>
              {editing === m.id ? (
                <textarea autoFocus defaultValue={m.text} placeholder="Your note" aria-label="Sticky note"
                  onPointerDown={(e) => e.stopPropagation()}
                  onBlur={(e) => { const text = e.target.value; setEditing(null); if (!text.trim() && !m.text) ink.set((c) => c.filter((x) => x.id !== m.id)); else if (text !== m.text) ink.set((c) => c.map((x) => (x.id === m.id && x.kind === "sticky" ? { ...x, text } : x))); }}
                  onKeyDown={(e) => { if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur(); }} />
              ) : (
                <p>{m.text || <span className="dx-quiet">Double-click to write</span>}</p>
              )}
            </div>
          </foreignObject>
        );
      })}
      {live && (live.kind === "pen"
        ? <path d={strokeOutline(live.pts, 3.2)} fill={HEX[ink.color]} />
        : <path d={linePath(live.pts)} stroke={HEX[ink.color === "ink" ? "yellow" : ink.color]} strokeWidth={18} strokeLinecap="round" fill="none" opacity={0.38} />)}
      {box && (box.kind === "rect" ? <rect x={box.x} y={box.y} width={box.w} height={box.h} stroke={HEX[ink.color]} strokeWidth={2.6} fill="none" strokeDasharray="6 4" />
        : <ellipse cx={box.x + box.w / 2} cy={box.y + box.h / 2} rx={box.w / 2} ry={box.h / 2} stroke={HEX[ink.color]} strokeWidth={2.6} fill="none" strokeDasharray="6 4" />)}
      {arrow && (() => { const c = arrowCurve(arrow.a, arrow.b); return <g stroke={HEX[ink.color]} strokeWidth={2.6} fill="none" strokeDasharray="6 4"><path d={c.d} /><path d={c.head} strokeDasharray="none" /></g>; })()}
    </svg>
  );
}
