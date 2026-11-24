"use client";
// The workshop on the flow map, Excalidraw-style: sticky notes, rectangles, ellipses,
// diamonds, text, a pen, and arrows, drawn on the map's grid in its own space so they pan and
// zoom with the tree. An arrow dropped on a card (an agent seat) or a note is pinned to it and
// follows it when it moves. Saved to ~/.ops/sketch.json a moment after each change.
//
// Two layers: the drawing, just above the cards so an arrow pointing at one stays visible
// (it takes no clicks), and the controls over that (the selection, handles, the note being
// typed in). With no tool picked only a note's own outline or line takes a click: every card
// and the grid around them work as before.
//
// Keys, as in Excalidraw: V select · S sticky · R rectangle · O ellipse · D diamond · T text
// · P pen · A arrow · Esc back to select · Delete removes · ⌘Z / ⇧⌘Z undo / redo · ⌘D
// duplicate · ⌘C / ⌘V copy and paste · double-click a note to write in it.
//
// The board as a whole: "Put away" saves every note to ~/.ops/sketch-archive and clears the
// map, "Saved" brings one of those boards back, "Hide" takes the layer off the map for a
// meeting without changing anything. Meeting mode (#126, meeting-end.tsx) marks each sticky
// written while it's on; ending it files them in their docs and puts the board away under its name.
//
// A sticky is tied to a card by its connector (#128): dragged from a dot on its side (or drawn
// with the arrow tool) onto any card, or onto a sticky that is tied; "Add note" on a card draws
// one for him. One small icon above the sticky's top-right corner sends it to that card's
// running doc under Meetings and notes; the sticky stays, and an edit since sends an update.
// Its face holds only his words. A hidden card leaves the connector a small labelled home.
import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cleanMeeting, type Meeting } from "@v2/lib/meeting";
import { COLORS, SIZE, arrowEnds, arrowPath, bounds, centre, clean, headPath, hit, inBox, isBoxed, moved, newId, normBox, penPath, removed, tagKey, thin, tiedByArrows, besideCard, type Box, type Color, type Kind, type Pt, type Resolve, type Shape, type Tag, type TieCard } from "@v2/lib/sketch";

export type Tool = "select" | Kind;
type View = { x: number; y: number; k: number };
type Boxed = Extract<Shape, { box: Box }>;
type Arrow = Extract<Shape, { kind: "arrow" }>;

const TOOLS: { id: Tool; key: string; label: string; icon: React.ReactNode }[] = [
  { id: "select", key: "v", label: "Select", icon: <path d="M5 3l14 8-6 1.5L10 19z" /> },
  { id: "sticky", key: "s", label: "Sticky note", icon: <path d="M4 4h16v11l-5 5H4zM15 20v-5h5" /> },
  { id: "rect", key: "r", label: "Rectangle", icon: <rect x="4" y="6" width="16" height="12" rx="1.5" /> },
  { id: "ellipse", key: "o", label: "Ellipse", icon: <ellipse cx="12" cy="12" rx="8.5" ry="6.5" /> },
  { id: "diamond", key: "d", label: "Diamond", icon: <path d="M12 3l9 9-9 9-9-9z" /> },
  { id: "arrow", key: "a", label: "Arrow (drop it on a card to point at it)", icon: <path d="M4 20L20 4M11 4h9v9" /> },
  { id: "pen", key: "p", label: "Pen", icon: <path d="M4 20c4-1 6-4 8-8s5-7 8-8M14 4l6 6" /> },
  { id: "text", key: "t", label: "Text", icon: <path d="M5 5h14M12 5v14M9 19h6" /> },
];
const KEY_TOOL = Object.fromEntries(TOOLS.map((t) => [t.key, t.id]));
const STORE_TOOL = "mc-v3-sketch-tool";
type SavedBoard = { name: string; at: string; count: number; notes: number; first: string; title?: string };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const boardWhen = (at: string) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function useSketch() {
  const [shapes, setShapesRaw] = useState<Shape[]>([]);
  const [loaded, setLoaded] = useState(false);
  // Hidden for now (a meeting): nothing changes on the board, and a reload shows it again.
  const [hidden, setHidden] = useState(false);
  // The meeting on now (#126): every sticky written while it's on carries its mark. Kept in sketch.json with the board.
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const meetRef = useRef<Meeting | null>(null); meetRef.current = meeting;
  const undo = useRef<Shape[][]>([]), redo = useRef<Shape[][]>([]);
  useEffect(() => { fetch("/api/sketch", { cache: "no-store" }).then((r) => r.json()).then((b: { shapes: unknown; meeting?: unknown }) => { setShapesRaw(clean(b.shapes)); setMeeting(cleanMeeting(b.meeting)); setLoaded(true); }).catch(() => setLoaded(true)); }, []);
  // Save a moment after the last change, so a drag is one write, not hundreds; and at once
  // when the tab hides or closes, so a note drawn just before leaving is never lost.
  const timer = useRef(0), pending = useRef<{ shapes: Shape[]; meeting: Meeting | null } | null>(null);
  const flush = useCallback((keepalive = false) => {
    const body = pending.current; if (!body) return;
    pending.current = null; window.clearTimeout(timer.current);
    void fetch("/api/sketch", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!loaded) return;
    pending.current = { shapes, meeting };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush(), 400);
  }, [shapes, meeting, loaded, flush]);
  useEffect(() => {
    const hide = () => { if (document.visibilityState === "hidden") flush(true); };
    const leave = () => flush(true);
    document.addEventListener("visibilitychange", hide); window.addEventListener("pagehide", leave);
    return () => { document.removeEventListener("visibilitychange", hide); window.removeEventListener("pagehide", leave); flush(true); };
  }, [flush]);
  /** Change the board. `mark` records an undo step (false while a drag is still going). */
  const setShapes = useCallback((fn: (s: Shape[]) => Shape[], mark = true) => {
    setShapesRaw((cur) => { const next = fn(cur); if (mark && next !== cur) { undo.current = [...undo.current.slice(-80), cur]; redo.current = []; } return next; });
  }, []);
  // A sticky added from a card: beside it, connected to it, open to write in.
  const [focusNote, setFocusNote] = useState<string | null>(null);
  const addBeside = useCallback((card: TieCard) => {
    const id = newId();
    const meet = meetRef.current?.started;
    setShapes((cur) => { const z = Math.max(0, ...cur.map((s) => s.z)) + 1; return [...cur, { id, kind: "sticky", box: besideCard(card.box, cur), text: "", color: "yellow", z, tag: { ...card.tag, seat: card.id }, ...(meet ? { meet } : {}) }, { id: newId(), kind: "arrow", from: { to: id }, to: { to: card.id }, text: "", color: "grey", z: z + 1 }]; });
    setHidden(false); setFocusNote(id);
  }, [setShapes]);
  const checkpoint = useCallback((before: Shape[]) => { undo.current = [...undo.current.slice(-80), before]; redo.current = []; }, []);
  const doUndo = useCallback(() => setShapesRaw((cur) => { const p = undo.current.pop(); if (!p) return cur; redo.current.push(cur); return p; }), []);
  const doRedo = useCallback(() => setShapesRaw((cur) => { const n = redo.current.pop(); if (!n) return cur; undo.current.push(cur); return n; }), []);
  return { shapes, setShapes, checkpoint, undo: doUndo, redo: doRedo, setShapesRaw, hidden, setHidden, addBeside, focusNote, setFocusNote, meeting, setMeeting };
}

type Drag =
  | { kind: "create"; tool: "sticky" | "rect" | "ellipse" | "diamond" | "text"; start: Pt; id: string }
  | { kind: "pen"; id: string }
  | { kind: "arrow"; id: string }
  | { kind: "move"; start: Pt; from: Shape[]; ids: string[]; dup: boolean }
  | { kind: "resize"; id: string; start: Pt; box: Box; corner: "nw" | "ne" | "sw" | "se" }
  | { kind: "end"; id: string; which: "from" | "to"; before: Shape[] }
  | { kind: "marquee"; start: Pt; at: Pt };

/** The cards a sticky can be tied to, what each tie is called, and the card picked on the map. */
export type Ties = {
  /** Any card's tie by seat id (its doc's department and project), shown or hidden. */
  tagOf: (id: string) => Tag | null;
  /** The tie's name for a hidden card's home: "Legal · NDA lifecycle". */
  nameOf: (t: Tag) => string;
  /** What the send icon names: the card the connector lands on. */
  sendName: (t: Tag) => string;
  /** The director or project manager card selected on the map, for "Add note". */
  selCard: TieCard | null;
};

export function SketchLayer({ view, wrap, tool, setTool, seatBox, seatAt, sketch, part, ties, controls = true }: {
  view: View; wrap: React.RefObject<HTMLDivElement | null>; tool: Tool; setTool: (t: Tool) => void;
  /** A card's box on the map, by seat id, for pinned arrows. */
  seatBox: (id: string) => Box | null;
  /** The card under a map point, if any (for dropping an arrow's end on it). */
  seatAt: (p: Pt) => string | null;
  sketch: ReturnType<typeof useSketch>;
  part: "under" | "over";
  ties?: Ties;
  /** The drawing layer draws each connected sticky's send icon (off while the controls layer is up and draws it). */
  controls?: boolean;
}) {
  const { shapes, setShapes, checkpoint } = sketch;
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [color, setColor] = useState<Color>("yellow");
  const drag = useRef<Drag | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [hoverPin, setHoverPin] = useState<string | null>(null);

  const byId = useMemo(() => new Map(shapes.map((s) => [s.id, s])), [shapes]);
  // A connector whose card is hidden (its branch filtered, folded, or Active only) ends in a small
  // labelled home beside its sticky instead, so the sticky still shows where it belongs.
  const homes = useMemo(() => {
    const m = new Map<string, Box & { label: string }>();
    if (!ties) return m;
    for (const a of [...shapes].sort((x, y) => x.z - y.z)) {
      if (a.kind !== "arrow" || !("to" in a.from) || !("to" in a.to)) continue;
      for (const [card, note] of [[a.to.to, a.from.to], [a.from.to, a.to.to]]) {
        const t = ties.tagOf(card), n = byId.get(note);
        if (m.has(card) || !t || seatBox(card) || !n || !isBoxed(n)) continue;
        m.set(card, { x: n.box.x + n.box.w + 56, y: n.box.y + 6, w: 200, h: 30, label: ties.nameOf(t) });
      }
    }
    return m;
  }, [shapes, ties, byId, seatBox]);
  const resolve: Resolve = useCallback((id) => {
    const s = byId.get(id);
    if (s && isBoxed(s)) return { box: s.box, shape: s.kind === "ellipse" ? "ellipse" : s.kind === "diamond" ? "diamond" : "rect" };
    const b = seatBox(id) ?? homes.get(id);
    return b ? { box: b, shape: "rect" } : null;
  }, [byId, seatBox, homes]);
  const top = useCallback(() => Math.max(0, ...shapes.map((s) => s.z)) + 1, [shapes]);
  // A screen point (the board's own coordinates) as a map point.
  const toMap = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k };
  }, [wrap, view]);
  // What an arrow's end lands on: a note (not the arrow itself), else a card.
  const pinAt = useCallback((p: Pt, self: string) => {
    const n = hit(shapes.filter((s) => s.id !== self && isBoxed(s)), p, resolve);
    return n ? n.id : seatAt(p);
  }, [shapes, resolve, seatAt]);

  // The connectors are the ties: worked out a moment after the board settles, so a drag in flight never unties a sticky.
  const derived = useRef<Shape[] | null>(null);
  useEffect(() => {
    if (part !== "under" || !ties) return;
    const t = window.setTimeout(() => sketch.setShapesRaw((cur) => { const next = tiedByArrows(cur, ties.tagOf, derived.current); derived.current = next; return next; }), 250);
    return () => window.clearTimeout(t);
  }, [part, shapes, ties, sketch]);
  // A sticky added from a card: select it and write in it, once.
  const [took, setTook] = useState<string | null>(null);
  if (part === "over" && sketch.focusNote && took !== sketch.focusNote) { setTook(sketch.focusNote); setSel(new Set([sketch.focusNote])); setEditing(sketch.focusNote); }
  // Sending: the stickies asked for, connected and not yet sent, one section per card. A sent
  // sticky edited since sends again as an update: a new version of the same section.
  const [sending, setSending] = useState<Set<string>>(new Set());
  const post = async (body: Record<string, unknown>) => {
    const r = await fetch("/api/docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "note", ...body }) });
    const b = (await r.json().catch(() => ({}))) as { dept?: string; doc?: string; section?: string; at?: string; error?: string };
    if (!r.ok || !b.dept || !b.doc || !b.section) throw new Error(b.error ?? "the doc didn't answer");
    return b as { dept: string; doc: string; section: string; at?: string };
  };
  const send = async (ids: string[]) => {
    const want = new Set(ids), fresh = new Map<string, Boxed[]>(), updates: Boxed[] = [];
    for (const s of [...shapes].sort((a, b) => (isBoxed(a) && isBoxed(b) ? a.box.y - b.box.y || a.box.x - b.box.x : 0))) {
      if (!want.has(s.id) || s.kind !== "sticky" || !s.tag || !s.text.trim()) continue;
      if (s.doc) { if (s.doc.text !== s.text) updates.push(s); continue; }
      fresh.set(tagKey(s.tag), [...(fresh.get(tagKey(s.tag)) ?? []), s]);
    }
    const jobs: [Boxed[], () => ReturnType<typeof post>][] = [
      ...[...fresh.values()].map((g): [Boxed[], () => ReturnType<typeof post>] => [g, () => post({ dept: g[0].tag!.dept, project: g[0].tag!.project, texts: g.map((n) => n.text), from: g.length > 1 ? "Sticky notes on the flow map" : "A sticky note on the flow map" })]),
      ...updates.map((n): [Boxed[], () => ReturnType<typeof post>] => [[n], () => post({ dept: n.doc!.dept, doc: n.doc!.doc, section: n.doc!.section, texts: [n.text], from: "A sticky note on the flow map, updated" })]),
    ];
    for (const [g, run] of jobs) {
      const gi = new Set(g.map((n) => n.id)), text = new Map(g.map((n) => [n.id, n.text]));
      setSending((x) => new Set([...x, ...gi]));
      try {
        const b = await run(), at = b.at ?? new Date().toISOString();
        setShapes((cur) => cur.map((s) => (gi.has(s.id) && s.kind === "sticky" ? { ...s, doc: { dept: b.dept, doc: b.doc, section: b.section, at, text: text.get(s.id) } } : s)));
      } catch (e) { setBoardErr(`Couldn't send it to ${g[0].tag && ties ? ties.sendName(g[0].tag) : "its doc"}: ${(e as Error).message}`); }
      setSending((x) => { const n = new Set(x); for (const i of gi) n.delete(i); return n; });
    }
  };
  // Dragging from one of a selected sticky's side dots draws a connector, no tool needed: let go
  // on a card or a note and it's pinned there; on empty map, or back on its own sticky, no line.
  const startDot = (e: React.PointerEvent, s: Boxed) => {
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement; el.setPointerCapture(e.pointerId);
    checkpoint(shapes);
    const id = newId();
    setShapes((cur) => [...cur, { id, kind: "arrow", from: { to: s.id }, to: { at: toMap(e) }, text: "", color: "grey", z: Math.max(0, ...cur.map((x) => x.z)) + 1 }], false);
    const follow = (ev: PointerEvent) => { const p = toMap(ev); setHoverPin(pinAt(p, id)); setShapes((cur) => cur.map((x) => (x.id === id && x.kind === "arrow" ? { ...x, to: { at: p } } : x)), false); };
    const done = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", follow); el.removeEventListener("pointerup", done); el.removeEventListener("pointercancel", done);
      setHoverPin(null);
      const pin = ev.type === "pointerup" ? pinAt(toMap(ev), id) : null;
      setShapes((cur) => (pin && pin !== s.id ? cur.map((x) => (x.id === id && x.kind === "arrow" ? { ...x, to: { to: pin } } : x)) : cur.filter((x) => x.id !== id)), false);
    };
    el.addEventListener("pointermove", follow); el.addEventListener("pointerup", done); el.addEventListener("pointercancel", done);
  };

  // ── keys ───────────────────────────────────────────────────────────────────
  const clip = useRef<Shape[]>([]);
  useEffect(() => {
    if (part !== "over") return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true]") || sketch.hidden) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) sketch.redo(); else sketch.undo(); return; }
      if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); sketch.redo(); return; }
      if (mod && e.key.toLowerCase() === "c" && sel.size) { clip.current = shapes.filter((s) => sel.has(s.id)); return; }
      if (mod && (e.key.toLowerCase() === "v" || e.key.toLowerCase() === "d") && (e.key.toLowerCase() === "d" ? sel.size : clip.current.length)) {
        e.preventDefault();
        const src = e.key.toLowerCase() === "d" ? shapes.filter((s) => sel.has(s.id)) : clip.current;
        const z = top(), ids = new Map(src.map((s) => [s.id, newId()]));
        const meet = sketch.meeting ? { meet: sketch.meeting.started } : {};
        const copies = src.map((s, i) => { const c = moved(s, 24, 24); return { ...c, id: ids.get(s.id)!, z: z + i, ...(c.kind === "sticky" ? meet : {}), ...(c.kind === "arrow" ? { from: "to" in c.from && ids.has(c.from.to) ? { to: ids.get(c.from.to)! } : c.from, to: "to" in c.to && ids.has(c.to.to) ? { to: ids.get(c.to.to)! } : c.to } : {}) } as Shape; });
        setShapes((cur) => [...cur, ...copies]);
        setSel(new Set(copies.map((c) => c.id)));
        return;
      }
      if (mod && e.key.toLowerCase() === "a" && tool === "select" && shapes.length) { e.preventDefault(); setSel(new Set(shapes.map((s) => s.id))); return; }
      if (mod || e.altKey) return;
      if ((e.key === "Delete" || e.key === "Backspace") && sel.size) { e.preventDefault(); setShapes((cur) => removed(cur, sel, resolve)); setSel(new Set()); return; }
      if (e.key === "Escape") { setTool("select"); setSel(new Set()); setEditing(null); return; }
      if (e.key === "Enter" && sel.size === 1) { const s = byId.get([...sel][0]); if (s && (isBoxed(s) || s.kind === "arrow")) { e.preventDefault(); setEditing(s.id); } return; }
      const k = KEY_TOOL[e.key.toLowerCase()];
      if (k) { setTool(k as Tool); if (k !== "select") setSel(new Set()); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [part, sel, shapes, byId, tool, setTool, setShapes, resolve, sketch, top]);

  // ── pointer ────────────────────────────────────────────────────────────────
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const p = toMap(e);
    if (tool === "select") {
      const h = hit(shapes, p, resolve);
      if (!h) {
        // Empty grid with the select tool: a marquee when ⇧ is held, else the map pans as usual.
        if (!e.shiftKey) { setSel(new Set()); setEditing(null); return; }
        e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
        drag.current = { kind: "marquee", start: p, at: p }; return;
      }
      e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
      const ids = sel.has(h.id) ? [...sel] : e.shiftKey ? [...sel, h.id] : [h.id];
      setSel(new Set(ids));
      if (editing && editing !== h.id) setEditing(null);
      // ⌥-drag copies, as in Excalidraw.
      drag.current = { kind: "move", start: p, from: shapes, ids, dup: e.altKey };
      return;
    }
    e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const id = newId(), z = top();
    checkpoint(shapes);
    if (tool === "pen") { setShapes((cur) => [...cur, { id, kind: "pen", pts: [p], color: color === "yellow" ? "grey" : color, z }], false); drag.current = { kind: "pen", id }; return; }
    if (tool === "arrow") {
      const pin = pinAt(p, id);
      setShapes((cur) => [...cur, { id, kind: "arrow", from: pin ? { to: pin } : { at: p }, to: { at: p }, text: "", color: color === "yellow" ? "grey" : color, z }], false);
      drag.current = { kind: "arrow", id }; return;
    }
    const kind = tool as "sticky" | "rect" | "ellipse" | "diamond" | "text";
    const meet = kind === "sticky" && sketch.meeting ? { meet: sketch.meeting.started } : {};
    setShapes((cur) => [...cur, { id, kind, box: { x: p.x, y: p.y, w: 1, h: 1 }, text: "", color: kind === "rect" || kind === "ellipse" || kind === "diamond" ? (color === "yellow" ? "blue" : color) : color, z, ...meet }], false);
    drag.current = { kind: "create", tool: kind, start: p, id };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) { if (tool === "arrow") setHoverPin(pinAt(toMap(e), "")); return; }
    const p = toMap(e);
    if (d.kind === "create") setShapes((cur) => cur.map((s) => (s.id === d.id && isBoxed(s) ? { ...s, box: normBox(d.start, p) } : s)), false);
    else if (d.kind === "pen") setShapes((cur) => cur.map((s) => (s.id === d.id && s.kind === "pen" ? { ...s, pts: thin(s.pts, p, 2 / view.k) } : s)), false);
    else if (d.kind === "arrow" || d.kind === "end") {
      const which = d.kind === "end" ? d.which : "to";
      const pin = pinAt(p, d.id); setHoverPin(pin);
      setShapes((cur) => cur.map((s) => (s.id === d.id && s.kind === "arrow" ? { ...s, [which]: { at: p } } : s)), false);
    }
    else if (d.kind === "move") {
      const dx = p.x - d.start.x, dy = p.y - d.start.y, ids = new Set(d.ids);
      if (d.dup && Math.hypot(dx, dy) > 3) {
        // First move of an ⌥-drag: the originals stay, the copies move.
        const z = Math.max(0, ...d.from.map((s) => s.z)) + 1, map = new Map(d.ids.map((i) => [i, newId()]));
        const copies = d.from.filter((s) => ids.has(s.id)).map((s, i) => ({ ...s, id: map.get(s.id)!, z: z + i } as Shape));
        drag.current = { kind: "move", start: d.start, from: [...d.from, ...copies], ids: copies.map((c) => c.id), dup: false };
        setSel(new Set(copies.map((c) => c.id)));
        setShapes(() => [...d.from, ...copies.map((c) => moved(c, dx, dy))], false);
        return;
      }
      setShapes(() => d.from.map((s) => (ids.has(s.id) ? moved(s, dx, dy) : s)), false);
    }
    else if (d.kind === "resize") {
      const b = d.box, dx = p.x - d.start.x, dy = p.y - d.start.y;
      const x1 = d.corner.includes("w") ? b.x + dx : b.x, x2 = d.corner.includes("e") ? b.x + b.w + dx : b.x + b.w;
      const y1 = d.corner.includes("n") ? b.y + dy : b.y, y2 = d.corner.includes("s") ? b.y + b.h + dy : b.y + b.h;
      setShapes((cur) => cur.map((s) => (s.id === d.id && isBoxed(s) ? { ...s, box: normBox({ x: x1, y: y1 }, { x: x2, y: y2 }) } : s)), false);
    }
    else if (d.kind === "marquee") { d.at = p; setMarquee(normBox(d.start, p)); }
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current; drag.current = null; setHoverPin(null);
    if (!d) return;
    const p = toMap(e);
    if (d.kind === "create") {
      // A click (no drag) drops the note at its default size, centred on the click.
      setShapes((cur) => cur.map((s) => {
        if (s.id !== d.id || !isBoxed(s)) return s;
        const z = SIZE[d.tool];
        return s.box.w < 12 && s.box.h < 12 ? { ...s, box: { x: d.start.x - z.w / 2, y: d.start.y - z.h / 2, w: z.w, h: z.h } } : { ...s, box: { ...s.box, w: Math.max(30, s.box.w), h: Math.max(24, s.box.h) } };
      }), false);
      setSel(new Set([d.id]));
      if (d.tool === "sticky" || d.tool === "text") setEditing(d.id);
      setTool("select");
    }
    else if (d.kind === "pen") setShapes((cur) => cur.filter((s) => !(s.id === d.id && s.kind === "pen" && s.pts.length < 2)), false);
    else if (d.kind === "arrow" || d.kind === "end") {
      const which = d.kind === "end" ? d.which : "to";
      const pin = pinAt(p, d.id);
      setShapes((cur) => cur.flatMap((s) => {
        if (s.id !== d.id || s.kind !== "arrow") return [s];
        const next = { ...s, [which]: pin ? { to: pin } : { at: p } } as Arrow;
        const ends = arrowEnds(next, resolve);
        // A click with the arrow tool and no drag isn't an arrow.
        return d.kind === "arrow" && ends && Math.hypot(ends[1].x - ends[0].x, ends[1].y - ends[0].y) < 8 && !pin ? [] : [next];
      }), false);
      if (d.kind === "arrow") { setSel(new Set([d.id])); setTool("select"); }
    }
    else if (d.kind === "move") { if (d.from !== shapes) checkpoint(d.from); }
    else if (d.kind === "resize") checkpoint(shapes);
    else if (d.kind === "marquee") {
      const m = normBox(d.start, d.at);
      setSel(new Set(shapes.filter((s) => { const b = bounds(s, resolve); return b && inBox({ x: b.x, y: b.y }, m) && inBox({ x: b.x + b.w, y: b.y + b.h }, m); }).map((s) => s.id)));
      setMarquee(null);
    }
  };
  const onDouble = (e: React.MouseEvent) => {
    const p = toMap(e);
    const h = hit(shapes, p, resolve);
    if (h && (isBoxed(h) || h.kind === "arrow")) { e.stopPropagation(); setSel(new Set([h.id])); setEditing(h.id); }
  };
  const startResize = (e: React.PointerEvent, s: Boxed, corner: "nw" | "ne" | "sw" | "se") => {
    e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    checkpoint(shapes);
    drag.current = { kind: "resize", id: s.id, start: toMap(e), box: s.box, corner };
  };
  const startEnd = (e: React.PointerEvent, a: Arrow, which: "from" | "to") => {
    e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    checkpoint(shapes);
    drag.current = { kind: "end", id: a.id, which, before: shapes };
  };
  const recolor = (c: Color) => { setColor(c); if (sel.size) setShapes((cur) => cur.map((s) => (sel.has(s.id) ? { ...s, color: c } : s))); };
  const order = (front: boolean) => setShapes((cur) => { const zs = cur.map((s) => s.z); const z = front ? Math.max(...zs) + 1 : Math.min(...zs) - 1; return cur.map((s) => (sel.has(s.id) ? { ...s, z } : s)); });
  const setText = (id: string, text: string) => setShapes((cur) => cur.map((s) => (s.id === id && (isBoxed(s) || s.kind === "arrow") ? { ...s, text } : s)), false);

  // ── the board as a whole ───────────────────────────────────────────────────
  const [boards, setBoards] = useState<SavedBoard[] | null>(null);
  const [boardErr, setBoardErr] = useState("");
  const loadBoards = useCallback(() => fetch("/api/sketch/archive", { cache: "no-store" }).then((r) => r.json()).then((b: { boards: SavedBoard[] }) => setBoards(b.boards)).catch(() => setBoardErr("Couldn't read the saved boards.")), []);
  const archive = async (list: Shape[]) => {
    const r = await fetch("/api/sketch/archive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shapes: list }) });
    if (!r.ok) throw new Error("save failed");
  };
  // Saved first, cleared only once the file is written: a failed save leaves the board as it was.
  const putAway = async () => {
    if (!shapes.length || !confirm(`Put ${plural(shapes.length, "note")} away? You can bring them back from Saved.`)) return;
    try { await archive(shapes); } catch { setBoardErr("Couldn't save the board, so nothing was cleared."); return; }
    setBoardErr(""); setSel(new Set()); setEditing(null); setShapes(() => []);
    if (boards) void loadBoards();
  };
  // Bringing a board back replaces the map; what's on it now is put away first, so nothing is lost.
  const bringBack = async (b: SavedBoard) => {
    const now = shapes.length ? ` The ${plural(shapes.length, "note")} on the map now are put away first.` : "";
    if (!confirm(`Bring back the board from ${boardWhen(b.at)} (${plural(b.count, "note")})?${now}`)) return;
    try {
      const r = await fetch(`/api/sketch/archive?name=${encodeURIComponent(b.name)}`, { cache: "no-store" });
      if (!r.ok) throw new Error("read failed");
      const back = clean(((await r.json()) as { shapes: unknown }).shapes);
      if (shapes.length) await archive(shapes);
      setBoardErr(""); setSel(new Set()); setEditing(null); setShapes(() => back); sketch.setHidden(false); setBoards(null);
    } catch { setBoardErr("Couldn't bring that board back; the map is as it was."); }
  };
  const hide = (h: boolean) => { sketch.setHidden(h); if (h) { setSel(new Set()); setEditing(null); setTool("select"); } };

  const sorted = useMemo(() => [...shapes].sort((a, b) => a.z - b.z), [shapes]);
  const t = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  const drawing = tool !== "select";

  if (part === "under") {
    if (sketch.hidden) return null;
    return (
      <svg className="sk-under" width="100%" height="100%">
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {[...homes].map(([id, h]) => (
            <foreignObject key={`home:${id}`} x={h.x} y={h.y} width={h.w} height={h.h}>
              <div className="sk-home" title={`${h.label} is hidden on the map right now; show its branch and the connector goes back to its card`}><span>{h.label}</span></div>
            </foreignObject>
          ))}
          {sorted.map((s) => <ShapeView key={s.id} s={s} resolve={resolve} editing={editing === s.id} />)}
          {controls && sorted.map((s) => {
            if (s.kind !== "sticky" || !s.tag || editing === s.id) return null;
            const z = sendSize(view.k);
            return <foreignObject key={`send:${s.id}`} x={s.box.x + s.box.w - z} y={s.box.y - z - 16 / view.k} width={z} height={z}><SendIcon s={s} to={ties?.sendName(s.tag) ?? s.tag.dept} sending={sending.has(s.id)} onSend={() => void send([s.id])} /></foreignObject>;
          })}
        </g>
      </svg>
    );
  }
  const one = sel.size === 1 ? byId.get([...sel][0]) ?? null : null;
  const selBox = sel.size ? (() => { const bs = [...sel].map((i) => byId.get(i)).filter((s): s is Shape => !!s).map((s) => bounds(s, resolve)).filter((b): b is Box => !!b); if (!bs.length) return null; const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y)); return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }; })() : null;
  const pinBox = hoverPin ? resolve(hoverPin)?.box ?? null : null;
  const edit = editing ? byId.get(editing) ?? null : null;
  const board = { count: shapes.length, hidden: sketch.hidden, onHide: hide, onPutAway: () => void putAway(), boards, onBoards: () => { if (boards) setBoards(null); else void loadBoards(); }, onBringBack: (b: SavedBoard) => void bringBack(b), err: boardErr, onErr: () => setBoardErr("") };
  const pick = (x: Tool) => { if (sketch.hidden && x !== "select") sketch.setHidden(false); setTool(x); if (x !== "select") setSel(new Set()); };
  if (sketch.hidden) return <Toolbar tool={tool} setTool={pick} color={color} onColor={setColor} sel={0} onDelete={() => {}} onFront={() => {}} onBack={() => {}} onUndo={() => {}} onRedo={() => {}} board={board} />;
  return (
    <>
      {/* The catch layer: takes the grid while a tool is picked; with Select, only its notes. */}
      <div className={`sk-over${drawing ? " drawing" : ""}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setMarquee(null); }} onDoubleClick={onDouble}
        style={{ cursor: drawing ? (tool === "text" ? "text" : "crosshair") : undefined }}>
      </div>
      {!drawing && (
        <svg className="sk-hits" width="100%" height="100%">
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {sorted.map((s) => {
              const on = { onPointerDown: down, onPointerMove: move, onPointerUp: up, onDoubleClick: onDouble, className: "sk-hit" };
              if (isBoxed(s)) return <rect key={s.id} x={s.box.x} y={s.box.y} width={s.box.w} height={s.box.h} fill="transparent" pointerEvents="all" {...on} />;
              const d = s.kind === "pen" ? penPath(s.pts) : (() => { const e = arrowEnds(s, resolve); return e ? arrowPath(e[0], e[1]) : ""; })();
              return d ? <path key={s.id} d={d} fill="none" stroke="transparent" strokeWidth={16 / view.k} pointerEvents="stroke" {...on} /> : null;
            })}
          </g>
        </svg>
      )}
      <svg className="sk-top" width="100%" height="100%">
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {pinBox && <rect x={pinBox.x - 6} y={pinBox.y - 6} width={pinBox.w + 12} height={pinBox.h + 12} rx={14} className="sk-pin" />}
          {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} className="sk-marquee" />}
          {selBox && <rect x={selBox.x - 6} y={selBox.y - 6} width={selBox.w + 12} height={selBox.h + 12} className="sk-sel" style={{ strokeWidth: 1.5 / view.k }} />}
        </g>
      </svg>
      {/* Handles: corners on a boxed note, both ends on an arrow. */}
      <div className="sk-handles" style={{ transform: t }}>
        {one && isBoxed(one) && one.kind === "sticky" && ([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]] as const).map(([fx, fy]) => {
          // A selected sticky's connector dots, just outside each side: drag one onto a card.
          const dot = 14 / view.k;
          return <span key={`${fx}${fy}`} className="sk-dot" title="Drag to a card to connect this note to it" style={{ left: one.box.x + one.box.w * fx - dot / 2 + (fx === 1 ? dot : fx === 0 ? -dot : 0), top: one.box.y + one.box.h * fy - dot / 2 + (fy === 1 ? dot : fy === 0 ? -dot : 0), width: dot, height: dot }}
            onPointerDown={(e) => startDot(e, one)} />;
        })}
        {one && isBoxed(one) && (["nw", "ne", "sw", "se"] as const).map((c) => (
          <span key={c} className={`sk-h ${c}`} style={{ left: (c.includes("w") ? one.box.x : one.box.x + one.box.w) - 6 / view.k - 6, top: (c.includes("n") ? one.box.y : one.box.y + one.box.h) - 6 / view.k - 6, width: 12 / view.k, height: 12 / view.k }} onPointerDown={(e) => startResize(e, one, c)} onPointerMove={move} onPointerUp={up} />
        ))}
        {one && one.kind === "arrow" && (() => { const ends = arrowEnds(one, resolve); if (!ends) return null; return (["from", "to"] as const).map((w, i) => (
          <span key={w} className={`sk-h end${"to" in one[w] ? " pinned" : ""}`} style={{ left: ends[i].x - 7 / view.k, top: ends[i].y - 7 / view.k, width: 14 / view.k, height: 14 / view.k }} title={"to" in one[w] ? "Pinned: it follows what it points at. Drag to move it." : "Drag onto a card or a note to pin it"} onPointerDown={(e) => startEnd(e, one, w)} onPointerMove={move} onPointerUp={up} />
        )); })()}
        {sorted.map((s) => {
          if (s.kind !== "sticky" || !s.tag || editing === s.id) return null;
          // Several selected stickies on the same card, none sent yet: one press sends them as one section.
          const mates = sel.has(s.id) && !s.doc ? shapes.filter((x) => sel.has(x.id) && x.kind === "sticky" && x.tag && tagKey(x.tag) === tagKey(s.tag!) && !x.doc && x.text.trim()).map((x) => x.id) : [s.id];
          const z = sendSize(view.k);
          return (
            <div key={`send:${s.id}`} className="sk-sendat" style={{ left: s.box.x + s.box.w - z, top: s.box.y - z - 16 / view.k, width: z, height: z }}>
              <SendIcon s={s} to={ties?.sendName(s.tag) ?? s.tag.dept} sending={sending.has(s.id)} onSend={() => void send(mates)} n={mates.length} />
            </div>
          );
        })}
        {edit && (isBoxed(edit) || edit.kind === "arrow") && <Editor s={edit} resolve={resolve} onText={(v) => setText(edit.id, v)} onDone={() => { setEditing(null); checkpoint(shapes); if (edit.kind === "text" && !edit.text.trim()) setShapes((cur) => cur.filter((x) => x.id !== edit.id)); }} />}
      </div>
      <Toolbar tool={tool} setTool={pick} color={(one?.color as Color) ?? color} onColor={recolor} sel={sel.size} note={ties?.selCard ? { name: ties.sendName({ ...ties.selCard.tag, seat: ties.selCard.id }), add: () => { setTool("select"); sketch.addBeside(ties.selCard!); } } : null}
        onDelete={() => { setShapes((cur) => removed(cur, sel, resolve)); setSel(new Set()); }} onFront={() => order(true)} onBack={() => order(false)} onUndo={sketch.undo} onRedo={sketch.redo} board={board} />
    </>
  );
}

// ── drawing one note ─────────────────────────────────────────────────────────
function ShapeView({ s, resolve, editing }: { s: Shape; resolve: Resolve; editing: boolean }) {
  if (s.kind === "pen") return <path d={penPath(s.pts)} className={`sk-pen c-${s.color}`} />;
  if (s.kind === "arrow") {
    const e = arrowEnds(s, resolve); if (!e) return null;
    const mid = { x: (e[0].x + e[1].x) / 2, y: (e[0].y + e[1].y) / 2 };
    return (
      <g className={`sk-arrow c-${s.color}`}>
        <path d={arrowPath(e[0], e[1])} /><path d={headPath(e[0], e[1])} />
        {s.text && !editing && <foreignObject x={mid.x - 110} y={mid.y - 18} width={220} height={36}><div className="sk-alabel"><span>{s.text}</span></div></foreignObject>}
      </g>
    );
  }
  const b = s.box;
  const outline = s.kind === "ellipse" ? <ellipse cx={b.x + b.w / 2} cy={b.y + b.h / 2} rx={b.w / 2} ry={b.h / 2} />
    : s.kind === "diamond" ? <path d={`M${b.x + b.w / 2},${b.y} L${b.x + b.w},${b.y + b.h / 2} L${b.x + b.w / 2},${b.y + b.h} L${b.x},${b.y + b.h / 2}Z`} />
    : s.kind === "sticky" ? <><rect x={b.x + 3} y={b.y + 5} width={b.w} height={b.h} rx={4} className="sk-shadow" /><rect x={b.x} y={b.y} width={b.w} height={b.h} rx={4} /></>
    : s.kind === "rect" ? <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={10} /> : null;
  return (
    <g className={`sk-${s.kind} c-${s.color}`}>
      {outline}
      {!editing && s.text && (
        <foreignObject x={b.x} y={b.y} width={b.w} height={b.h}>
          <div className={`sk-text k-${s.kind}`}><span>{s.text}</span></div>
        </foreignObject>
      )}
      {!editing && !s.text && s.kind === "sticky" && <foreignObject x={b.x} y={b.y} width={b.w} height={b.h}><div className="sk-text k-sticky ph"><span>Double-click to write</span></div></foreignObject>}
    </g>
  );
}

function Editor({ s, resolve, onText, onDone }: { s: Boxed | Arrow; resolve: Resolve; onText: (v: string) => void; onDone: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  const box: Box | null = isBoxed(s) ? s.box : (() => { const e = arrowEnds(s, resolve); if (!e) return null; const c = { x: (e[0].x + e[1].x) / 2, y: (e[0].y + e[1].y) / 2 }; return { x: c.x - 110, y: c.y - 18, w: 220, h: 36 }; })();
  if (!box) return null;
  return (
    <textarea ref={ref} className={`sk-edit k-${s.kind} c-${s.color}`} value={s.text} placeholder={s.kind === "arrow" ? "Label" : s.kind === "sticky" ? "A reminder, a note…" : "Text"}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onChange={(e) => onText(e.target.value)} onBlur={onDone} onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} />
  );
}

// ── a connected sticky's send icon, just above its top-right corner, off its face ──
/** The icon's size in map units: 22 px on screen at full zoom, never under 17 px zoomed out, never over 22. */
const sendSize = (k: number) => Math.min(22, Math.max(17, 22 * k)) / k;
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toLowerCase();
const PLANE = <path d="M21 3L3 10.5l7 2.5M21 3l-7.5 18-3.5-8M21 3L10 13" />;
const CHECK = <path d="M5 12.5l4.5 4.5L19 7.5" />;
/** Three states in one spot: send (accent), sent (a muted check that opens the entry), edited since (send with a dot: an update). */
function SendIcon({ s, to, onSend, sending, n = 1 }: { s: Boxed; to: string; onSend: () => void; sending?: boolean; n?: number }) {
  const stop = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() };
  const glyph = (d: React.ReactNode) => <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
  if (!s.text.trim()) return null;
  const edited = !!s.doc && s.doc.text !== undefined && s.doc.text !== s.text;
  if (s.doc && !edited) {
    const label = `Sent${s.doc.at ? ` ${timeOf(s.doc.at)}` : ""} · open in the doc`;
    return <a className="sk-send sent" {...stop} href={`/docs/${s.doc.dept}/${s.doc.doc}#s=${s.doc.section}`} target="_blank" rel="noreferrer" title={label} aria-label={label}>{glyph(CHECK)}</a>;
  }
  const label = edited ? `Send update to ${to}` : n > 1 ? `Send ${n} notes to ${to}` : `Send to ${to}`;
  return (
    <button type="button" className={`sk-send${edited ? " update" : ""}`} {...stop} onClick={onSend} disabled={sending} title={sending ? "Sending…" : label} aria-label={label}>
      {glyph(PLANE)}{n > 1 && !edited && <b>{n}</b>}
    </button>
  );
}

// ── the toolbar ─────────────────────────────────────────────────────────────
type BoardCtl = { count: number; hidden: boolean; onHide: (h: boolean) => void; onPutAway: () => void; boards: SavedBoard[] | null; onBoards: () => void; onBringBack: (b: SavedBoard) => void; err: string; onErr: () => void };
function Toolbar({ tool, setTool, color, onColor, sel, onDelete, onFront, onBack, onUndo, onRedo, board, note = null }: { tool: Tool; setTool: (t: Tool) => void; color: Color; onColor: (c: Color) => void; sel: number; onDelete: () => void; onFront: () => void; onBack: () => void; onUndo: () => void; onRedo: () => void; board: BoardCtl; note?: { name: string; add: () => void } | null }) {
  const { count, hidden } = board;
  return (
    <>
    <div className="sk-bar" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} role="toolbar" aria-label="Draw on the map">
      <div className="sk-tools">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" className={tool === t.id ? "on" : ""} onClick={() => setTool(t.id)} title={`${t.label} · ${t.key.toUpperCase()}`} aria-label={t.label} aria-pressed={tool === t.id}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg>
            <kbd>{t.key.toUpperCase()}</kbd>
          </button>
        ))}
      </div>
      <span className="sk-sep" />
      <div className="sk-colors" role="radiogroup" aria-label="Colour">
        {COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={color === c} className={`sk-sw c-${c}${color === c ? " on" : ""}`} onClick={() => onColor(c)} title={c} aria-label={c} />)}
      </div>
      <span className="sk-sep" />
      <button type="button" className="sk-act" onClick={onUndo} title="Undo · ⌘Z" aria-label="Undo"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" /></svg></button>
      <button type="button" className="sk-act" onClick={onRedo} title="Redo · ⇧⌘Z" aria-label="Redo"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" /></svg></button>
      {sel > 0 && <>
        <button type="button" className="sk-act" onClick={onFront} title="Bring to front" aria-label="Bring to front"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="8" y="8" width="12" height="12" rx="2" fill="currentColor" fillOpacity=".25" /><path d="M4 16V5a1 1 0 0 1 1-1h11" /></svg></button>
        <button type="button" className="sk-act" onClick={onBack} title="Send to back" aria-label="Send to back"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="4" y="4" width="12" height="12" rx="2" /><path d="M20 8v11a1 1 0 0 1-1 1H8" /></svg></button>
        <button type="button" className="sk-act del" onClick={onDelete} title="Delete · ⌫" aria-label="Delete"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg></button>
      </>}
      {note && <><span className="sk-sep" /><button type="button" className="sk-act sk-wide sk-note-b" onClick={note.add} title={`A sticky beside ${note.name}, connected to it`} aria-label={`Add a note connected to ${note.name}`}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h16v11l-5 5H4zM15 20v-5h5M12 8v6M9 11h6" /></svg><span>Add note</span>
      </button></>}
      <span className="sk-sep" />
      <button type="button" className="sk-act sk-wide" onClick={board.onPutAway} disabled={!count} title={count ? `Put the board away: save all ${plural(count, "note")} and clear the map` : "Nothing on the map to put away"} aria-label="Put the board away">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 4h18v4H3zM5 8v12h14V8M10 12h4" /></svg><span className="@max-5xl:hidden">Put away</span>
      </button>
      <button type="button" className={`sk-act sk-wide${board.boards ? " on" : ""}`} onClick={board.onBoards} title="Saved boards: bring one back onto the map" aria-label="Saved boards" aria-expanded={!!board.boards}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4M12 8v4l3 2" /></svg><span className="@max-5xl:hidden">Saved</span>
      </button>
      <button type="button" className={`sk-act sk-wide${hidden ? " on" : ""}`} onClick={() => board.onHide(!hidden)} title={hidden ? "Show the notes again" : "Hide every note for now: nothing is removed"} aria-label="Hide notes" aria-pressed={hidden}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{hidden ? <path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 8.5 4 9.5 6a13 13 0 0 1-2.6 3.4M6.5 7.6A13 13 0 0 0 2.5 12c1 2 4.5 6 9.5 6a9.6 9.6 0 0 0 4.4-1.1M9.9 9.9a3 3 0 0 0 4.2 4.2" /> : <><path d="M2.5 12c1-2 4.5-6 9.5-6s8.5 4 9.5 6c-1 2-4.5 6-9.5 6s-8.5-4-9.5-6z" /><circle cx="12" cy="12" r="3" /></>}</svg><span className="@max-5xl:hidden">{hidden ? "Show" : "Hide"}</span>
      </button>
      {count > 0 && <span className="sk-count" title={hidden ? "Notes hidden from the map" : "Notes on the map"}>{hidden ? `${count} hidden` : count}</span>}
    </div>
    {(board.boards || board.err) && (
      <div className="sk-boards" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
        {board.err && <p className="sk-boards-err" role="alert">{board.err} <button type="button" onClick={board.onErr} aria-label="Dismiss">×</button></p>}
        {board.boards && <>
          <div className="sk-boards-h"><b>Saved boards</b><span>Newest first · bringing one back replaces the map</span></div>
          {board.boards.length ? (
            <ul>
              {board.boards.map((b) => (
                <li key={b.name}>
                  <button type="button" onClick={() => board.onBringBack(b)} title={`Bring this board back (${b.name})`}>
                    <span className="sk-b-when">{b.title ? <>{b.title} <span className="quiet">· {boardWhen(b.at)}</span></> : boardWhen(b.at)}</span>
                    <span className="sk-b-n">{plural(b.count, "note")}{b.notes > 0 && b.notes !== b.count ? ` · ${b.notes} stickies` : ""}</span>
                    {b.first && <span className="sk-b-first">{b.first}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="sk-boards-none">No saved boards yet. Put the board away and it shows up here.</p>}
        </>}
      </div>
    )}
    </>
  );
}

export { centre };
