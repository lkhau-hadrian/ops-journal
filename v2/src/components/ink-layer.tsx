"use client";
// Ink on a running doc (#108): pen (pressure from pointer events, so an Apple Pencil draws thin
// to thick), highlighter, sticky notes, boxes, ovals and arrows, over the doc's column. Every
// mark is anchored to the section under it (lib/doc-ink.ts), so it moves with that section, and
// an arrow from one section to another links them. Saved about 400 ms after the pen lifts, merged
// by mark with what's drawn elsewhere (#204: the doc may be open in two places); a failed save
// says so and tries again, and leaving the page sends what's unsaved.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DOC_W, HEX, INKS, STICKY, addPt, arrowCurve, inkHit, linePath, newInkId, sectionAt, shifted, strokeOutline, takeMerged, withForeign, type Box, type Ink, type InkColor, type Layout, type Pt, type StrokePt } from "@/lib/doc-ink";
import { anchorEnd, anchorOn, boundsOf, fingerprint, inColumn, placeAll, putOn, refind, tickSpots, wantsWords, withWords, type BlockBox, type PageView, type Shown, type TickSpot } from "@/lib/ink-anchor";
import { inkKit, type Words, type WordsAsk } from "@/lib/ink-blocks";

export type Tool = "read" | "pen" | "hl" | "sticky" | "rect" | "ellipse" | "arrow" | "erase";
type Status = "saved" | "saving" | "unsaved" | "failed";

export type InkStore = {
  shapes: Ink[]; status: Status; ready: boolean;
  set: (next: Ink[] | ((cur: Ink[]) => Ink[]), record?: boolean) => void;
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean;
  color: InkColor; setColor: (c: InkColor) => void;
  flush: () => Promise<void>;
  /** The doc's ink drawn elsewhere since (#205): fetched when the doc's stamp says the ink's rev moved, and taken in the way a save's reply is. */
  pull: (rev: number) => Promise<void>;
  base: string;
};

// Which section a pen is down on, per doc (#205): a section's page waits for pen-up before it swaps to a newer version.
const penOn = new Map<string, string | null>(), penSubs = new Set<() => void>();
const setPen = (base: string, sid: string | null) => { if ((penOn.get(base) ?? null) === sid) return; penOn.set(base, sid); penSubs.forEach((f) => f()); };
const subPen = (f: () => void) => { penSubs.add(f); return () => { penSubs.delete(f); }; };
/** The section a pen is down on in this doc, or null. */
export const usePenOn = (base: string) => useSyncExternalStore(subPen, () => penOn.get(base) ?? null, () => null);

/**
 * A doc's ink, its undo stack, and the save: debounced, retried, and sent on the way out. Each
 * save says the rev it last had and what it erased since; the server merges it with marks drawn
 * elsewhere and sends the set back, which is taken in without touching what's been drawn since.
 * A mark from elsewhere can't be undone here, and one erased elsewhere doesn't come back on undo.
 */
/** `url`: where the ink is kept (a doc's is `${base}/ink`; another view's, /api/ink/<view>, gh#216). */
export function useInk(base: string, initial: { shapes: Ink[]; rev: number } | null, url = `${base}/ink`): InkStore {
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
    inflight.current = fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: body() })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as { rev?: number; shapes?: Ink[] };
        if (Array.isArray(j.shapes) && typeof j.rev === "number") take(j.shapes, j.rev, sent);
        setStatus(dirty.current ? "unsaved" : "saved");
      })
      .catch(() => { dirty.current = true; setStatus("failed"); clearTimeout(timer.current); timer.current = setTimeout(() => retry.current(), 2000); })
      .finally(() => { inflight.current = null; });
    await inflight.current;
  }, [url]);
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
  // Not while a save is due or out: its reply merges the other view's marks anyway.
  const pull = useCallback(async (at: number) => {
    if (!seeded.current || at === rev.current || dirty.current || inflight.current) return;
    const j = (await fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { shapes?: Ink[]; rev?: number } | null;
    if (!j || !Array.isArray(j.shapes) || typeof j.rev !== "number" || j.rev <= rev.current || dirty.current || inflight.current) return;
    take(j.shapes, j.rev, acked.current);
  }, [base, url]); // eslint-disable-line react-hooks/exhaustive-deps -- take reads only refs

  // Leaving or hiding the page: whatever is unsaved goes in one beacon.
  useEffect(() => {
    const out = () => { if (dirty.current) { navigator.sendBeacon(url, new Blob([body()], { type: "application/json" })); dirty.current = false; } };
    const vis = () => { if (document.visibilityState === "hidden") out(); };
    window.addEventListener("pagehide", out);
    document.addEventListener("visibilitychange", vis);
    return () => { window.removeEventListener("pagehide", out); document.removeEventListener("visibilitychange", vis); out(); };
  }, [base, url]);

  return { shapes, status, ready, set, undo, redo, canUndo: hist.undo, canRedo: hist.redo, color, setColor, flush, pull, base };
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

/** `hidden`: marks not drawn here, their words gone or no room beside them (gh#212): said, so none goes missing unseen. */
// Pen first (gh#215): a finger scrolls, only a pen or (until a pen has been seen) a mouse draws.
// "Pen only" switches on by itself the first time a pen touches the ink, and says so once; it's
// kept per machine, and a switch he turned off stays off. Every ink view on the page shares it.
const PEN_KEY = "mc-ink-pen-only", PEN_EV = "mc:pen-only";
const readPen = (): string | null => { try { return localStorage.getItem(PEN_KEY); } catch { return null; } };
export function usePenOnly(): [boolean, (on: boolean, auto?: boolean) => void] {
  const [on, setOn] = useState(() => readPen() === "1");
  useEffect(() => { const f = (e: Event) => setOn((e as CustomEvent<{ on: boolean }>).detail.on); window.addEventListener(PEN_EV, f); return () => window.removeEventListener(PEN_EV, f); }, []);
  const set = useCallback((v: boolean, auto = false) => {
    try { localStorage.setItem(PEN_KEY, v ? "1" : "0"); } catch { /* storage blocked: for this visit */ }
    window.dispatchEvent(new CustomEvent(PEN_EV, { detail: { on: v, auto } }));
  }, []);
  return [on, set];
}

/**
 * `keys`: whether its keys (P, H, ⌘Z…) are its own just now (a view's toolbar: while the pointer is
 * over that view, so two inked views on a page don't both pick up the pen). `folded`: in a narrow
 * view, only the pen and Show ink, the rest a tap away (gh#216).
 */
export function InkToolbar({ tool, setTool, inkOn, setInkOn, ink, hidden = 0, keys = true, folded = false }: { tool: Tool; setTool: (t: Tool) => void; inkOn: boolean; setInkOn: (v: boolean) => void; ink: InkStore; hidden?: number; keys?: boolean; folded?: boolean }) {
  const [unfolded, setUnfolded] = useState(false);
  useEffect(() => {
    if (!keys) return;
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
  }, [ink, setTool, keys]);
  const [penOnly, setPenOnly] = usePenOnly();
  // The one time Pen only switched itself on: said here for a few seconds.
  const [said, setSaid] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const f = (e: Event) => { if ((e as CustomEvent<{ auto: boolean }>).detail.auto) { setSaid(true); clearTimeout(t); t = setTimeout(() => setSaid(false), 7000); } };
    window.addEventListener(PEN_EV, f);
    return () => { window.removeEventListener(PEN_EV, f); clearTimeout(t); };
  }, []);
  const words: Record<Status, string> = { saved: "Saved", saving: "Saving…", unsaved: "Saving…", failed: "Not saved, retrying" };
  if (folded && !unfolded) {
    const pen = TOOLS.find((t) => t.id === "pen")!;
    return (
      <div className="dx-ink folded" role="toolbar" aria-label="Ink" data-mc-ink="">
        <button type="button" className={`dx-fpen${tool === "pen" ? " on" : ""}`} onClick={() => setTool(tool === "pen" ? "read" : "pen")} aria-pressed={tool === "pen"} title={tool === "pen" ? "Put the pen down (Esc)" : "Write on this (P)"}>
          <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">{pen.icon}</svg>Pen
        </button>
        <label className="dx-toggle"><input type="checkbox" checked={inkOn} onChange={(e) => setInkOn(e.target.checked)} /> Show ink</label>
        <button type="button" className="dx-fmore" onClick={() => setUnfolded(true)} aria-label="All the ink tools">More…</button>
        <span className={`dx-saved ${ink.status}`} role="status" aria-live="polite">{words[ink.status]}</span>
      </div>
    );
  }
  return (
    <div className="dx-ink" role="toolbar" aria-label="Ink" data-mc-ink="">
      {folded && <button type="button" className="dx-fmore" onClick={() => setUnfolded(false)} aria-label="Fewer ink tools">Fewer</button>}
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
      <label className="dx-toggle" title="Only a pen draws: a mouse or trackpad no longer leaves a line, and a finger always scrolls"><input type="checkbox" checked={penOnly} onChange={(e) => setPenOnly(e.target.checked)} /> Pen only</label>
      {said && <span className="dx-pentoast" role="status">Pen only is on: your mouse no longer draws. Untick it here to draw with the mouse again.</span>}
      {inkOn && hidden > 0 && <span className="dx-hidden" title="Their words have changed since, or there's no room beside them at this size. Open the full view to see them.">{hidden} mark{hidden === 1 ? "" : "s"} not shown here</span>}
      <span className={`dx-saved ${ink.status}`} role="status" aria-live="polite">{words[ink.status]}</span>
    </div>
  );
}

type Draft =
  | { kind: "pen" | "hl"; pts: StrokePt[]; pointer: number; u: number }
  | { kind: "rect" | "ellipse" | "arrow"; a: Pt; b: Pt; pointer: number }
  | { kind: "drag"; id: string; from: Pt; by: Pt; pointer: number }
  | { kind: "erase"; pointer: number };

const PEN = 3.2, HL = 18; // a pen's and a highlighter's width, in the page's own px

/**
 * The ink over the column, in doc units (the column is scaled, so this is too). A mark is drawn
 * in its section's own page px (`viewOf`: a page at the pane's width has more px to a doc unit)
 * and hooked on the block under it as the pen lifts (lib/ink-anchor.ts), so it stays on its words
 * however the page reflows. `words` asks a page for the words under a stroke.
 */
/**
 * `full`: where a mark opens in full view (in the middle panel, a tick opens it there, gh#214);
 * `reveal`: scrolls the pane to a column y, for an address naming a mark (#m=<id>), which pulses.
 */
/**
 * A view other than a doc (gh#216, <Inked>): `width` its own (else the doc column's), `dark` its
 * ground (the app's, §8.4: "ink" drawn light, a highlight a touch fainter), and `share` re-tags a
 * mark hooked on a key every view of it draws (step:S2), so it shows on each of them.
 */
export function InkLayer({ ink, layout, height, scale, tool, visible, navy, viewOf, shown, words, full, reveal, width = DOC_W, dark, share }: {
  ink: InkStore; layout: Layout; height: number; scale: number; tool: Tool; visible: boolean; navy?: string[];
  viewOf: (s: string) => PageView | null; shown: Shown; words?: (s: string, q: WordsAsk) => Promise<Words | null>;
  full?: (markId: string) => string; reveal?: (y: number) => void; width?: number; dark?: boolean; share?: (m: Ink) => Ink;
}) {
  // On a navy page the dark "ink" colour is drawn white, on the app's dark ground light, so a stroke reads on either.
  const hex = (c: InkColor, s?: string) => (c === "ink" && s && navy?.includes(s) ? "#ffffff" : c === "ink" && dark ? "#e9ecf1" : HEX[c]);
  const hlOp = dark ? 0.3 : 0.38;
  const tag = (m: Ink) => (share ? share(m) : m);
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [penOnly, setPenOnly] = usePenOnly();
  // While a pen is down the pane doesn't move under it, whatever a resting hand does.
  const held = useRef<(() => void) | null>(null);
  const hold = () => {
    const el = svg.current?.closest(".dx-pane") as HTMLElement | null;
    if (!el || held.current) return;
    const top = el.scrollTop, left = el.scrollLeft, keep = () => { el.scrollTop = top; el.scrollLeft = left; };
    el.addEventListener("scroll", keep);
    held.current = () => el.removeEventListener("scroll", keep);
  };
  const release = () => { held.current?.(); held.current = null; };
  useEffect(() => () => release(), []);
  // iPad: a Pencil's touch would scroll the page (the layer lets a finger pan); cancelled, so the Pencil draws.
  useEffect(() => {
    const el = svg.current;
    if (!el || !visible || tool === "read") return;
    const stylus = (e: TouchEvent) => { for (const t of Array.from(e.changedTouches)) if ((t as Touch & { touchType?: string }).touchType === "stylus") { e.preventDefault(); return; } };
    el.addEventListener("touchstart", stylus, { passive: false });
    el.addEventListener("touchmove", stylus, { passive: false });
    return () => { el.removeEventListener("touchstart", stylus); el.removeEventListener("touchmove", stylus); };
  }, [visible, tool]);
  const marks = shown.marks;
  // Ticks (gh#214): a mark too small to read here, or margin writing with no room beside its block,
  // is a solid tick on its block; one whose words are gone, a hollow one on the block before. A tick
  // opens full view from the middle panel; anywhere else, and always for a hollow one, a card.
  const spots = useMemo(() => tickSpots(shown.ticks, ink.shapes, viewOf), [shown.ticks, ink.shapes, viewOf]);
  const [card, setCard] = useState<string | null>(null);
  const open = card ? spots.find((x) => x.key === card) : undefined;
  const tap = (sp: TickSpot) => { if (!sp.hollow && full) window.open(full(sp.ids[0]), "_blank", "noopener"); else setCard(card === sp.key ? null : sp.key); };
  // An address naming a mark (#m=<id>): its section first (so its page loads), then the mark a third of the way down, pulsing once.
  const [pulse, setPulse] = useState<Box | null>(null);
  const wanted = useRef<string | null>(typeof window === "undefined" ? null : new URLSearchParams(location.hash.slice(1)).get("m")), sought = useRef(false);
  useEffect(() => {
    const id = wanted.current;
    if (!id || !reveal) return;
    const m = marks.find((x) => x.id === id);
    if (m) {
      wanted.current = null;
      const b = boundsOf(m), pad = 10 / scale;
      reveal(b.y);
      requestAnimationFrame(() => setPulse({ x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad }));
      setTimeout(() => setPulse(null), 2600);
      return;
    }
    const i = ink.shapes.find((x) => x.id === id), l = i && layout.find((x) => x.id === (i.kind === "arrow" ? i.from.s : i.s));
    if (l && !sought.current) { sought.current = true; reveal(l.top); }
  }, [marks, ink.shapes, layout, reveal, scale]);
  const topZ = () => ink.shapes.reduce((z, s) => Math.max(z, s.z), 0) + 1;

  const at = (e: { clientX: number; clientY: number }): Pt => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const pressure = (e: React.PointerEvent | PointerEvent) => (e.pointerType === "pen" ? e.pressure || 0.5 : 0.5);
  const unitAt = (y: number) => { const s = sectionAt(y, layout); return (s && viewOf(s)?.u) || 1; };
  /** A mark drawn in the column, onto the section under `ref`: in that page's own px, hooked on its block. */
  const onto = (m: Ink, ref: Pt): Ink | null => {
    const s = sectionAt(ref.y, layout), v = s ? viewOf(s) : null;
    if (!s || !v) return null;
    const own = inColumn({ ...m, s } as Ink, v, true);
    return anchorOn(own, { w: v.w, h: v.h, blocks: v.ready ? v.blocks : [] });
  };
  /** The words under a new stroke, asked of its page and written into it when they come (not an undo step). */
  const wordsFor = (m: Ink) => {
    if (!words || m.kind === "arrow" || !m.at) return;
    const v = viewOf(m.s), b = v?.blocks.find((x) => x.k === m.at!.k);
    if (!v || !b || !wantsWords(m, b)) return;
    const bb = boundsOf(m), x0 = v.x0 ?? 0;
    void words(m.s, { x1: bb.x - x0, x2: bb.x + bb.w - x0, y: bb.y + bb.h / 2, under: m.kind === "pen" }).then((w) => {
      if (!w || w.k !== m.at!.k) return;
      ink.set((c) => c.map((x) => (x.id === m.id ? withWords(x, w.r, w.w, { ...w.rect, x: w.rect.x + x0 }) : x)), false);
    });
  };
  const add = (m0: Ink | null) => { if (!m0) return; const m = tag(m0); ink.set((c) => [...c, m]); wordsFor(m); };

  const down = (e: React.PointerEvent) => {
    // The pen's eraser end erases, whatever tool is on; a finger scrolls (the browser has it); while
    // a stroke is down every other pointer (a palm, a second pen) is ignored; with Pen only, so is a mouse.
    const eraser = e.pointerType === "pen" && (e.button === 5 || (e.buttons & 32) !== 0);
    if (!visible || tool === "read" || (e.button > 0 && !eraser) || e.pointerType === "touch" || draft) return;
    if (e.pointerType === "pen" && readPen() === null) setPenOnly(true, true);
    if (penOnly && e.pointerType === "mouse") return;
    const p = at(e);
    e.preventDefault();
    try { svg.current!.setPointerCapture(e.pointerId); } catch { /* a pointer the browser doesn't track: the stroke still draws */ }
    if (e.pointerType === "pen") hold();
    if (eraser) { setPen(ink.base, sectionAt(p.y, layout)); setDraft({ kind: "erase", pointer: e.pointerId }); eraseAt(p); return; }
    setPen(ink.base, sectionAt(p.y, layout));
    if (tool === "pen" || tool === "hl") setDraft({ kind: tool, pts: [[p.x, p.y, pressure(e)]], pointer: e.pointerId, u: unitAt(p.y) });
    else if (tool === "rect" || tool === "ellipse" || tool === "arrow") setDraft({ kind: tool, a: p, b: p, pointer: e.pointerId });
    else if (tool === "erase") { setDraft({ kind: "erase", pointer: e.pointerId }); eraseAt(p); }
    else if (tool === "sticky") {
      const u = unitAt(p.y), corner = { x: Math.min(p.x - 20, width - 240 * u), y: p.y - 20 };
      const m = onto({ id: newInkId(), kind: "sticky", s: "", box: { ...corner, w: 240 * u, h: 170 * u }, text: "", color: ink.color === "ink" ? "yellow" : ink.color, z: topZ() }, corner);
      if (!m) return;
      const t = tag(m);
      ink.set((c) => [...c, t]);
      setEditing(t.id);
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
    if (draft && draft.pointer !== e.pointerId) return; // another pointer while a stroke is down: not this stroke's end
    setPen(ink.base, null);
    release();
    if (!draft) return;
    const d = draft;
    setDraft(null);
    if (d.kind === "pen" || d.kind === "hl") {
      const mid = d.pts[Math.floor(d.pts.length / 2)];
      add(onto({ id: newInkId(), kind: d.kind, s: "", pts: d.pts, color: d.kind === "hl" && ink.color === "ink" ? "yellow" : ink.color, w: (d.kind === "hl" ? HL : PEN) * d.u, z: topZ() }, { x: mid[0], y: mid[1] }));
    } else if (d.kind === "rect" || d.kind === "ellipse") {
      const x = Math.min(d.a.x, d.b.x), y = Math.min(d.a.y, d.b.y), w = Math.abs(d.b.x - d.a.x), h = Math.abs(d.b.y - d.a.y);
      if (w < 8 && h < 8) return;
      add(onto({ id: newInkId(), kind: d.kind, s: "", box: { x, y, w, h }, text: "", color: ink.color, z: topZ() }, { x, y }));
    } else if (d.kind === "arrow") {
      if (Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) < 12) return;
      // Each end on its own section's page, hooked on its own block: an arrow can link two sections.
      const end = (p: Pt) => {
        const s = sectionAt(p.y, layout), v = s ? viewOf(s) : null;
        if (!s || !v) return null;
        const own = inColumn({ id: "", kind: "arrow", from: { s, ...p }, to: { s, ...p }, text: "", color: "ink", z: 0 }, v, true) as Extract<Ink, { kind: "arrow" }>;
        return { end: anchorEnd(own.from, { w: v.w, h: v.h, blocks: v.ready ? v.blocks : [] }), lw: v.w };
      };
      const f = end(d.a), t = end(d.b);
      if (f && t) { const a = tag({ id: newInkId(), kind: "arrow", from: f.end, to: t.end, text: "", color: ink.color, z: topZ(), lw: f.lw }); ink.set((c) => [...c, a]); }
    } else if (d.kind === "drag") {
      if (!d.by.x && !d.by.y) return;
      // A note dragged is drawn again where it's dropped: onto the section under its corner, hooked on the block there.
      const col = marks.find((m) => m.id === d.id);
      if (!col || !("box" in col)) return;
      const moved = shifted(col, d.by.x, d.by.y) as Extract<Ink, { box: Box }>;
      const m = onto(moved, { x: moved.box.x, y: moved.box.y });
      if (m) { const t = tag(m); ink.set((c) => c.map((x) => (x.id === d.id ? t : x))); }
    }
  };
  // Dragging a note (any tool but the eraser): from its own pointerdown.
  const grab = (e: React.PointerEvent, id: string) => {
    if (e.pointerType === "touch") return; // a finger on a note scrolls, as anywhere else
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
    <svg ref={svg} data-mc-ink="" className={`dx-inksvg t-${tool}${visible ? "" : " off"}${draft ? " inking" : ""}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Your ink on this doc">
      {visible && [...marks].sort((a, b) => a.z - b.z).map((m0) => {
        const m = drag && drag.id === m0.id ? shifted(m0, drag.by.x, drag.by.y) : m0;
        if (m.kind === "pen" && m0.bands) return <g key={m.id} data-ink-id={m.id} className="dx-mark" fill={hex(m.color, m.s)}>{m0.bands.map((b, i) => <path key={i} d={strokeOutline(b, m.w)} />)}</g>;
        if (m.kind === "pen") return <path key={m.id} data-ink-id={m.id} d={strokeOutline(m.pts, m.w)} fill={hex(m.color, m.s)} className="dx-mark" />;
        // A highlight whose words now wrap: a band over each line's piece of them.
        if (m.kind === "hl") return <g key={m.id} data-ink-id={m.id} className="dx-mark hl" stroke={HEX[m.color]} strokeWidth={m.w} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={hlOp}>{(m0.bands ?? [m.pts]).map((b, i) => <path key={i} d={linePath(b)} />)}</g>;
        if (m.kind === "arrow") { const c = arrowCurve(m.from, m.to); return <g key={m.id} data-ink-id={m.id} className="dx-mark" stroke={hex(m.color, m.from.s)} strokeWidth={2.6} fill="none" strokeLinecap="round"><path d={c.d} /><path d={c.head} strokeLinejoin="round" /></g>; }
        if (m.kind === "rect") return <rect key={m.id} data-ink-id={m.id} x={m.box.x} y={m.box.y} width={m.box.w} height={m.box.h} stroke={hex(m.color, m.s)} strokeWidth={2.6} fill="none" className="dx-mark grab" onPointerDown={(e) => grab(e, m.id)} />;
        if (!("box" in m)) return null;
        if (m.kind === "ellipse") return <ellipse key={m.id} data-ink-id={m.id} cx={m.box.x + m.box.w / 2} cy={m.box.y + m.box.h / 2} rx={m.box.w / 2} ry={m.box.h / 2} stroke={hex(m.color, m.s)} strokeWidth={2.6} fill="none" className="dx-mark grab" onPointerDown={(e) => grab(e, m.id)} />;
        // A note is the same note at any size: its words scale with its box.
        const f = m.box.w / 240;
        return (
          <foreignObject key={m.id} data-ink-id={m.id} x={m.box.x} y={m.box.y} width={m.box.w} height={m.box.h} className="dx-sticky-fo">
            <div className={`dx-sticky${editing === m.id ? " edit" : ""}`} style={{ background: STICKY[m.color], fontSize: 15 * f, padding: `${12 * f}px ${14 * f}px` }} onPointerDown={(e) => grab(e, m.id)} onDoubleClick={() => setEditing(m.id)}>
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
      {pulse && <rect className="dx-pulse" x={pulse.x} y={pulse.y} width={pulse.w} height={pulse.h} fill="none" strokeWidth={3 / scale} />}
      {visible && spots.map((sp) => <TickMark key={sp.key} sp={sp} scale={scale} color={HEX[ink.shapes.find((i) => i.id === sp.ids[0])?.color ?? "ink"]} onTap={() => tap(sp)} />)}
      {visible && open && (
        <TickCard sp={open} scale={scale} marks={open.ids.flatMap((id) => { const m = ink.shapes.find((i) => i.id === id); return m ? [m] : []; })} full={full} onClose={() => setCard(null)}
          onDelete={(id) => ink.set((c) => c.filter((x) => x.id !== id))}
          onPut={(id) => { const b = open.block ? viewOf(open.s)?.blocks.find((x) => x.k === open.block) : undefined; if (b) ink.set((c) => c.map((x) => (x.id === id ? putOn(x, b) : x))); }} />
      )}
      {live && (live.kind === "pen"
        ? <path d={strokeOutline(live.pts, PEN * live.u)} fill={HEX[ink.color]} />
        : <path d={linePath(live.pts)} stroke={HEX[ink.color === "ink" ? "yellow" : ink.color]} strokeWidth={HL * live.u} strokeLinecap="round" fill="none" opacity={hlOp} />)}
      {box && (box.kind === "rect" ? <rect x={box.x} y={box.y} width={box.w} height={box.h} stroke={HEX[ink.color]} strokeWidth={2.6} fill="none" strokeDasharray="6 4" />
        : <ellipse cx={box.x + box.w / 2} cy={box.y + box.h / 2} rx={box.w / 2} ry={box.h / 2} stroke={HEX[ink.color]} strokeWidth={2.6} fill="none" strokeDasharray="6 4" />)}
      {arrow && (() => { const c = arrowCurve(arrow.a, arrow.b); return <g stroke={HEX[ink.color]} strokeWidth={2.6} fill="none" strokeDasharray="6 4"><path d={c.d} /><path d={c.head} strokeDasharray="none" /></g>; })()}
    </svg>
  );
}

/** A tick: an 18 px tag on screen at its block's right edge, "✎ 3" (solid) or "✎?" (hollow: the words it was on have changed). */
function TickMark({ sp, scale, color, onTap }: { sp: TickSpot; scale: number; color: string; onTap: () => void }) {
  // In the margin just past its block's edge, moved in only as far as the page's edge makes it (a ragged line's end is rarely there).
  const label = sp.hollow ? `✎?${sp.ids.length > 1 ? ` ${sp.ids.length}` : ""}` : `✎ ${sp.ids.length}`, w = 14 + label.length * 7;
  const room = (sp.max - sp.x) * scale, dx = Math.min(4, room - w - 2) + (sp.beside ? w + 4 : 0) - (sp.beside && room < 2 * w + 8 ? 2 * w + 8 : 0);
  const title = sp.hollow ? `${sp.ids.length === 1 ? "A mark" : `${sp.ids.length} marks`}: the text this was on has changed. Tap to see it.` : `${sp.ids.length === 1 ? "A mark" : `${sp.ids.length} marks`} too small to read here. Tap to open it.`;
  return (
    <g className={`dx-tick${sp.hollow ? " gone" : ""}`} transform={`translate(${sp.x} ${sp.y}) scale(${1 / scale})`} role="button" tabIndex={0} aria-label={title}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onTap(); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTap(); } }}>
      <title>{title}</title>
      <rect x={dx} y={-9} width={w} height={18} />
      <rect x={dx} y={-9} width={3} height={18} fill={color} stroke="none" />
      <text x={dx + w / 2 + 1} y={4}>{label}</text>
    </g>
  );
}

/** A mark on its own, fitted into a small box: what a tick stands for, at a glance. */
function Thumb({ m }: { m: Ink }) {
  const b = boundsOf(m), pad = 8 + ("w" in m ? m.w : 3), vb = `${b.x - pad} ${b.y - pad} ${Math.max(b.w, 1) + 2 * pad} ${Math.max(b.h, 1) + 2 * pad}`;
  return (
    <svg viewBox={vb} width={96} height={60} preserveAspectRatio="xMidYMid meet" aria-hidden="true" className="dx-thumb">
      {m.kind === "pen" && <path d={strokeOutline(m.pts, m.w)} fill={HEX[m.color]} />}
      {m.kind === "hl" && <path d={linePath(m.pts)} stroke={HEX[m.color]} strokeWidth={m.w} strokeLinecap="round" fill="none" opacity={0.38} />}
      {m.kind === "arrow" && (() => { const c = arrowCurve(m.from, m.to); return <g stroke={HEX[m.color]} strokeWidth={2.6} fill="none"><path d={c.d} /><path d={c.head} /></g>; })()}
      {(m.kind === "rect" || m.kind === "sticky") && <rect x={m.box.x} y={m.box.y} width={m.box.w} height={m.box.h} fill={m.kind === "sticky" ? STICKY[m.color] : "none"} stroke={HEX[m.color]} strokeWidth={2.6} />}
      {m.kind === "ellipse" && <ellipse cx={m.box.x + m.box.w / 2} cy={m.box.y + m.box.h / 2} rx={m.box.w / 2} ry={m.box.h / 2} fill="none" stroke={HEX[m.color]} strokeWidth={2.6} />}
    </svg>
  );
}

const KIND: Record<Ink["kind"], string> = { pen: "Pen", hl: "Highlight", sticky: "Note", rect: "Box", ellipse: "Oval", arrow: "Arrow" };
/** The card a tick opens: each mark on its own, the words it was on, and for one whose words are gone, Put it here or Delete. Nothing goes by itself. */
function TickCard({ sp, scale, marks, full, onClose, onDelete, onPut }: { sp: TickSpot; scale: number; marks: Ink[]; full?: (id: string) => string; onClose: () => void; onDelete: (id: string) => void; onPut: (id: string) => void }) {
  const h = 58 + marks.length * 84 + (full ? 30 : 0);
  return (
    <g transform={`translate(${Math.min(sp.x, sp.max)} ${sp.y}) scale(${1 / scale})`}>
      <foreignObject x={-312} y={14} width={312} height={h}>
        <div className="dx-tcard" role="dialog" aria-label="Marks at this spot" onPointerDown={(e) => e.stopPropagation()}>
          <header><b>{sp.hollow ? "The text these were on has changed" : `${marks.length} mark${marks.length === 1 ? "" : "s"} too small to read here`}</b><button type="button" onClick={onClose} aria-label="Close">×</button></header>
          <ul>
            {marks.map((m) => {
              const q = m.kind === "arrow" ? m.from.at?.q : m.at?.q;
              return (
                <li key={m.id}>
                  <Thumb m={m} />
                  <div>
                    <span>{KIND[m.kind]}{"text" in m && m.text ? `: ${m.text.slice(0, 40)}` : ""}</span>
                    {q && <em title={q}>was on “{q.slice(0, 48)}{q.length > 48 ? "…" : ""}”</em>}
                    {sp.hollow && <p>{sp.block && m.kind !== "arrow" && <button type="button" onClick={() => onPut(m.id)}>Put it here</button>}<button type="button" onClick={() => { if (confirm("Delete this mark? Undo brings it back.")) onDelete(m.id); }}>Delete</button></p>}
                  </div>
                </li>
              );
            })}
          </ul>
          {full && <a href={full(marks[0]?.id ?? "")} target="_blank" rel="noopener noreferrer">Open in full view ↗</a>}
        </div>
      </foreignObject>
    </g>
  );
}

// ---- one ink layer for any view (gh#216, docs/ink-at-every-size.md §8) ----------------------------

/** The app's own ground, light or dark (its tokens' rule: data-theme, else the system's). */
const darkNow = () => { const t = document.documentElement.dataset.theme; return t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches); };
const subDark = (f: () => void) => { const mq = matchMedia("(prefers-color-scheme: dark)"), mo = new MutationObserver(f); mq.addEventListener("change", f); mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] }); return () => { mq.removeEventListener("change", f); mo.disconnect(); }; };
const useDark = () => useSyncExternalStore(subDark, darkNow, () => false);

/** A view's ink file, by what it shows: a plan by its ticket (gh#123 is gh-123). */
export const planInk = (key: string) => `plan/${key.replace(/^GH#/i, "gh-").replace(/[^A-Za-z0-9_-]/g, "-")}`;
/** The keys every view of a thing draws the same way: a mark on one shows on each view that draws it. */
const SHARED = /^(step|part|state|score):/;
const SHARE = "shared"; // a mark's `s` when it's hooked on one of those

/**
 * The ink layer over any part of the app (gh#216): the part is one surface, its blocks read from
 * its own DOM (lib/ink-blocks.ts's kit, the same one a doc's page runs) and again whenever it
 * changes or resizes; its ink kept at /api/ink/<view>. `host` names this view of the thing: a mark
 * on a shared key (`draws`, e.g. step: and part: for a plan) shows on every view that draws that
 * key, and a mark on anything else only here. Its toolbar folds in a narrow view, and its keys are
 * its own only while the pointer is over it.
 */
export function Inked({ view, host, draws, className, children }: { view: string; host: string; draws: string[]; className?: string; children: React.ReactNode }) {
  const url = `/api/ink/${view}`;
  const [init, setInit] = useState<{ shapes: Ink[]; rev: number } | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j: { shapes?: Ink[]; rev?: number } | null) => { if (alive && j && Array.isArray(j.shapes)) setInit({ shapes: j.shapes, rev: j.rev ?? 0 }); }).catch(() => {});
    return () => { alive = false; };
  }, [url]);
  const ink = useInk(url, init, url);
  const [tool, setTool] = useState<Tool>("read");
  const [inkOn, setInkOn] = useState(true);
  const [over, setOver] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [blocks, setBlocks] = useState<BlockBox[] | null>(null);
  const dark = useDark();
  // Where its blocks are, from its own boxes, 120 ms after anything in it changes (not the ink's own).
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const kit = inkKit(fingerprint, refind);
    let t = 0, last = "";
    const read = () => {
      clearTimeout(t);
      t = window.setTimeout(() => {
        const r = el.getBoundingClientRect(), ox = r.left + window.scrollX, oy = r.top + window.scrollY;
        const list = kit.blocks(el).map((b) => ({ ...b, x: Math.round((b.x - ox) * 10) / 10, y: Math.round((b.y - oy) * 10) / 10 }));
        const w = Math.round(r.width), h = Math.round(el.scrollHeight), sig = `${w}|${h}|${JSON.stringify(list)}`;
        if (sig === last) return;
        last = sig;
        setSize({ w, h });
        setBlocks(list);
      }, 120);
    };
    const ro = new ResizeObserver(read), mo = new MutationObserver((rs) => { if (rs.some((x) => !(x.target as Element).closest?.("[data-mc-ink]"))) read(); });
    ro.observe(el);
    mo.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
    read();
    return () => { ro.disconnect(); mo.disconnect(); clearTimeout(t); };
  }, []);
  const layout = useMemo<Layout>(() => [{ id: host, top: 0, h: size.h }], [host, size.h]);
  const viewOf = useCallback((s: string): PageView | null => (s === host || s === SHARE ? { top: 0, w: size.w, h: size.h, u: 1, f: 1, x0: 0, ready: !!blocks, blocks: blocks ?? [] } : null), [host, size, blocks]);
  // This view's marks: its own, and the shared ones on keys it draws.
  const drawn = (e: { s: string; at?: { k: string } }) => e.s === host || (e.s === SHARE && !!e.at && draws.some((d) => e.at!.k.startsWith(d)));
  const mine = useMemo(() => ink.shapes.filter((i) => (i.kind === "arrow" ? drawn(i.from) && drawn(i.to) : drawn(i))), [ink.shapes, host, draws]); // eslint-disable-line react-hooks/exhaustive-deps -- drawn reads only these
  const shown = useMemo(() => placeAll(mine, viewOf), [mine, viewOf]);
  const share = useCallback((m: Ink): Ink => {
    const on = (e: { at?: { k: string } }) => !!e.at && SHARED.test(e.at.k) && draws.some((d) => e.at!.k.startsWith(d));
    if (m.kind === "arrow") return { ...m, from: on(m.from) ? { ...m.from, s: SHARE } : m.from, to: on(m.to) ? { ...m.to, s: SHARE } : m.to };
    return on(m) ? { ...m, s: SHARE } : m;
  }, [draws]);
  return (
    <div className={`ik${className ? ` ${className}` : ""}`} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <InkToolbar tool={tool} setTool={setTool} inkOn={inkOn} setInkOn={setInkOn} ink={ink} hidden={shown.hidden} keys={over} folded={size.w > 0 && size.w < 640} />
      <div ref={body} className={`ik-body${tool !== "read" ? " drawing" : ""}`}>
        {children}
        {size.w > 0 && <InkLayer ink={ink} layout={layout} height={size.h} scale={1} tool={tool} visible={inkOn} viewOf={viewOf} shown={shown} width={size.w} dark={dark} share={share} />}
      </div>
    </div>
  );
}
