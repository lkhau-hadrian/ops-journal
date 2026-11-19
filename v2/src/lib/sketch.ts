// The workshop: Lannon's own sticky notes, shapes, text, pen strokes and arrows, drawn on the
// flow map's grid in the map's own space, so they pan and zoom with the tree. An arrow's end
// can be pinned to a card (an agent seat) or to another note: it then follows that card as it
// moves. The geometry is here, pure and client-safe; the map draws it and the store saves it.

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number }; // top-left and size, map units

export type Kind = "sticky" | "rect" | "ellipse" | "diamond" | "text" | "pen" | "arrow";
/** The colours a note can take: Excalidraw's sticky set, readable in light and dark. */
export const COLORS = ["yellow", "pink", "blue", "green", "violet", "orange", "grey"] as const;
export type Color = (typeof COLORS)[number];

/** Where an arrow's end is: a free point, or pinned to a seat or a note (it follows them). */
export type End = { at: Pt } | { to: string };
/** A note tied to a director (its department) or a project manager (its epic): where "Add to its doc" sends it. */
export type Tag = { dept: string; project: string | null; topic?: string; /** the card its connector lands on (a chain: the card at its end) */ seat?: string };
/** The running-doc section a note became once sent: when, and the text it had then (an edit since is "Send update"). */
export type DocLink = { dept: string; doc: string; section: string; at?: string; text?: string };
export type Shape =
  | { id: string; kind: "sticky" | "rect" | "ellipse" | "diamond" | "text"; box: Box; text: string; color: Color; z: number; tag?: Tag; doc?: DocLink }
  | { id: string; kind: "pen"; pts: Pt[]; color: Color; z: number }
  | { id: string; kind: "arrow"; from: End; to: End; text: string; color: Color; z: number };

export const isBoxed = (s: Shape): s is Extract<Shape, { box: Box }> => "box" in s;

export const tagKey = (t: Tag) => `${t.dept}/${t.project ?? ""}`;
/** The gap between two boxes: 0 when they touch or overlap. */
export const gapOf = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));
/** A card a note can be tied to (a director or a project manager), where it sits on the map. */
export type TieCard = { id: string; box: Box; tag: Tag };
/** The card a note dropped at `box` ties to: of the cards within one card-width of it, the one nearest the note's centre (a project manager over its director when level). */
export function tieAt(box: Box, cards: TieCard[]): TieCard | null {
  const mid = centre(box);
  let best: TieCard | null = null, near = Infinity;
  for (const c of cards) {
    if (gapOf(box, c.box) > c.box.w) continue;
    const d = gapOf({ ...mid, w: 0, h: 0 }, c.box);
    if (d < near || (d === near && c.tag.project && !best?.tag.project)) { best = c; near = d; }
  }
  return best;
}

/**
 * Ties from connectors (#128): a sticky with an arrow pinned between it and a director or project
 * manager card is tied to that card (the newest arrow wins); one with an arrow to a tied sticky
 * belongs to the same card (a chain). A sticky whose last such arrow went is untied. A sticky
 * with no connector keeps whatever tie it has. `tagOf` knows every card, hidden ones too.
 * Returns the same array when nothing changed.
 */
export function tiedByArrows(shapes: Shape[], tagOf: (id: string) => Tag | null, prev: Shape[] | null = null): Shape[] {
  const derive = (list: Shape[]) => {
    const sticky = new Map(list.flatMap((s) => (s.kind === "sticky" ? [[s.id, s] as const] : [])));
    const near = new Map<string, string[]>();
    for (const a of [...list].sort((x, y) => y.z - x.z)) {
      if (a.kind !== "arrow" || !("to" in a.from) || !("to" in a.to)) continue;
      const p = a.from.to, q = a.to.to;
      for (const [x, y] of [[p, q], [q, p]]) if (sticky.has(x)) near.set(x, [...(near.get(x) ?? []), y]);
    }
    const tie = new Map<string, Tag>();
    for (const [id, ns] of near) { const seat = ns.find((x) => tagOf(x)); if (seat) tie.set(id, { ...tagOf(seat)!, seat }); }
    for (let pass = 0; pass < 6; pass++) {
      let grew = false;
      for (const [id, ns] of near) if (!tie.has(id)) { const n = ns.find((x) => tie.has(x)); if (n) { tie.set(id, tie.get(n)!); grew = true; } }
      if (!grew) break;
    }
    return tie;
  };
  const now = derive(shapes), was = prev ? derive(prev) : new Map<string, Tag>();
  let changed = false;
  const out = shapes.map((s) => {
    if (s.kind !== "sticky") return s;
    const t = now.get(s.id);
    if (t) { if (s.tag && tagKey(s.tag) === tagKey(t)) { if (s.tag.seat === t.seat) return s; changed = true; return { ...s, tag: t }; } changed = true; return { ...s, tag: t, doc: undefined }; }
    if (was.has(s.id) && s.tag) { changed = true; const { tag: _t, ...rest } = s; return rest as Shape; }
    return s;
  });
  return changed ? out : shapes;
}

/** A new note's default size by kind. */
export const SIZE: Record<"sticky" | "rect" | "ellipse" | "diamond" | "text", { w: number; h: number }> = {
  sticky: { w: 200, h: 160 }, rect: { w: 220, h: 120 }, ellipse: { w: 200, h: 130 }, diamond: { w: 200, h: 140 }, text: { w: 240, h: 44 },
};

/** Where a note added beside a card goes: just right of it, moved down past any note already there. */
export function besideCard(card: Box, shapes: Shape[], size = SIZE.sticky): Box {
  const boxes = shapes.filter(isBoxed).map((s) => s.box);
  let b: Box = { x: card.x + card.w + 24, y: card.y, ...size };
  for (let i = 0; i < 12 && boxes.some((o) => gapOf(b, o) === 0); i++) b = { ...b, y: b.y + size.h + 16 };
  return b;
}

export const newId = () => `k_${Math.random().toString(36).slice(2, 10)}`;
export const normBox = (a: Pt, b: Pt): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
export const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const inBox = (p: Pt, b: Box, pad = 0) => p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;

/**
 * Where a line from `toward` into a box first meets the box's edge, so an arrow pinned to a
 * card or a note stops at its border, not its middle. Ellipses and diamonds meet their own
 * outline; everything else (cards, stickies, rectangles) its rectangle. `gap` keeps the head
 * just off the border.
 */
export function edgePoint(b: Box, toward: Pt, shape: "rect" | "ellipse" | "diamond" = "rect", gap = 6): Pt {
  const c = centre(b), dx = toward.x - c.x, dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const hw = b.w / 2 + gap, hh = b.h / 2 + gap;
  let t: number;
  if (shape === "ellipse") t = 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh));
  else if (shape === "diamond") t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** The box a pinned end points at: a note's own box, else a seat's (from the map). */
export type Resolve = (id: string) => { box: Box; shape: "rect" | "ellipse" | "diamond" } | null;

/** An arrow's two drawn ends: a free end where it is; a pinned end on its target's border,
 *  aimed at the other end. A pin whose target is gone (a card that left the map) is null. */
export function arrowEnds(a: Extract<Shape, { kind: "arrow" }>, resolve: Resolve): [Pt, Pt] | null {
  const raw = (e: End): Pt | null => ("at" in e ? e.at : (() => { const r = resolve(e.to); return r ? centre(r.box) : null; })());
  const p = raw(a.from), q = raw(a.to);
  if (!p || !q) return null;
  const snap = (e: End, self: Pt, other: Pt): Pt => {
    if ("at" in e) return self;
    const r = resolve(e.to)!;
    return edgePoint(r.box, other, r.shape);
  };
  return [snap(a.from, p, q), snap(a.to, q, p)];
}

/** An arrow's path between its ends: a gentle curve, the way Excalidraw draws its arrows. */
export function arrowPath(p: Pt, q: Pt): string {
  const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(40, len * 0.12);
  return `M${p.x},${p.y} Q${mx - (dy / len) * bend},${my + (dx / len) * bend} ${q.x},${q.y}`;
}
/** The arrowhead at `q`, coming from the curve's control point. */
export function headPath(p: Pt, q: Pt, size = 14): string {
  const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(40, len * 0.12);
  const cx = mx - (dy / len) * bend, cy = my + (dx / len) * bend;
  const a = Math.atan2(q.y - cy, q.x - cx);
  const l = { x: q.x - size * Math.cos(a - 0.45), y: q.y - size * Math.sin(a - 0.45) };
  const r = { x: q.x - size * Math.cos(a + 0.45), y: q.y - size * Math.sin(a + 0.45) };
  return `M${l.x},${l.y} L${q.x},${q.y} L${r.x},${r.y}`;
}

/** A pen stroke as one smooth path through its points. */
export function penPath(pts: Pt[]): string {
  if (!pts.length) return "";
  if (pts.length < 3) return `M${pts[0].x},${pts[0].y} ${pts.slice(1).map((p) => `L${p.x},${p.y}`).join(" ")}`;
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) { const m = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 }; d += ` Q${pts[i].x},${pts[i].y} ${m.x},${m.y}`; }
  const l = pts.at(-1)!;
  return `${d} L${l.x},${l.y}`;
}
/** Drops points closer than `min` to the last kept one: a stroke stays light as it's drawn. */
export const thin = (pts: Pt[], p: Pt, min = 2) => { const l = pts.at(-1); return l && Math.hypot(p.x - l.x, p.y - l.y) < min ? pts : [...pts, p]; };

const distToSeg = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/** The topmost note under a point, or null: boxes by their box, strokes and arrows within `tol`. */
export function hit(shapes: Shape[], p: Pt, resolve: Resolve, tol = 8): Shape | null {
  for (const s of [...shapes].sort((a, b) => b.z - a.z)) {
    if (isBoxed(s) && inBox(p, s.box)) return s;
    if (s.kind === "pen" && s.pts.some((q, i) => i > 0 && distToSeg(p, s.pts[i - 1], q) <= tol)) return s;
    if (s.kind === "arrow") { const e = arrowEnds(s, resolve); if (e && distToSeg(p, e[0], e[1]) <= tol + 6) return s; }
  }
  return null;
}

/** A note's bounds (a stroke's or an arrow's too), for a marquee or for fitting. */
export function bounds(s: Shape, resolve: Resolve): Box | null {
  if (isBoxed(s)) return s.box;
  const pts = s.kind === "pen" ? s.pts : arrowEnds(s, resolve) ?? [];
  if (!pts.length) return null;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Moves a note by (dx, dy). A pinned arrow end stays pinned; a free one moves with it. */
export function moved(s: Shape, dx: number, dy: number): Shape {
  const by = (p: Pt) => ({ x: p.x + dx, y: p.y + dy });
  if (isBoxed(s)) return { ...s, box: { ...s.box, x: s.box.x + dx, y: s.box.y + dy } };
  if (s.kind === "pen") return { ...s, pts: s.pts.map(by) };
  const end = (e: End): End => ("at" in e ? { at: by(e.at) } : e);
  return { ...s, from: end(s.from), to: end(s.to) };
}

/** Removes notes, and unpins any arrow end that pointed at one of them (it stays where it was). */
export function removed(shapes: Shape[], ids: Set<string>, resolve: Resolve): Shape[] {
  return shapes.filter((s) => !ids.has(s.id)).map((s) => {
    if (s.kind !== "arrow") return s;
    const free = (e: End): End => { if ("at" in e || !ids.has(e.to)) return e; const r = resolve(e.to); return { at: r ? centre(r.box) : { x: 0, y: 0 } }; };
    return { ...s, from: free(s.from), to: free(s.to) };
  });
}

/** What the store keeps: a board's notes, checked so a bad file never breaks the map. */
export function clean(raw: unknown): Shape[] {
  if (!Array.isArray(raw)) return [];
  const num = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  const pt = (p: unknown): p is Pt => !!p && num((p as Pt).x) && num((p as Pt).y);
  const end = (e: unknown): e is End => !!e && (pt((e as { at: Pt }).at) || (typeof (e as { to: string }).to === "string" && (e as { to: string }).to.length < 200));
  const color = (c: unknown): Color => (COLORS.includes(c as Color) ? (c as Color) : "yellow");
  const slug = (v: unknown, n = 80): v is string => typeof v === "string" && v.length > 0 && v.length <= n && /^[A-Za-z0-9-]+$/.test(v);
  const seatId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 120 && /^[A-Za-z0-9:_-]+$/.test(v);
  const tag = (t: unknown): Tag | undefined => { const o = t as Tag; return o && slug(o.dept, 40) && (o.project == null || slug(o.project, 40)) ? { dept: o.dept, project: o.project ?? null, ...(typeof o.topic === "string" && o.topic ? { topic: o.topic.slice(0, 120) } : {}), ...(seatId(o.seat) ? { seat: o.seat } : {}) } : undefined; };
  const doc = (d: unknown): DocLink | undefined => { const o = d as DocLink; return o && slug(o.dept, 40) && slug(o.doc) && slug(o.section, 120) ? { dept: o.dept, doc: o.doc, section: o.section, ...(typeof o.at === "string" && !Number.isNaN(Date.parse(o.at)) ? { at: o.at } : {}), ...(typeof o.text === "string" ? { text: o.text.slice(0, 4000) } : {}) } : undefined; };
  return raw.flatMap((s): Shape[] => {
    if (!s || typeof s !== "object") return [];
    const o = s as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.slice(0, 40) : newId(), z = num(o.z) ? (o.z as number) : 0, text = typeof o.text === "string" ? o.text.slice(0, 4000) : "";
    if (["sticky", "rect", "ellipse", "diamond", "text"].includes(o.kind as string)) {
      const b = o.box as Box;
      if (!b || !num(b.x) || !num(b.y) || !num(b.w) || !num(b.h)) return [];
      const t = tag(o.tag), d = doc(o.doc);
      return [{ id, kind: o.kind as "sticky", box: { x: b.x, y: b.y, w: Math.max(20, b.w), h: Math.max(20, b.h) }, text, color: color(o.color), z, ...(t ? { tag: t } : {}), ...(d ? { doc: d } : {}) }];
    }
    if (o.kind === "pen" && Array.isArray(o.pts)) { const pts = (o.pts as unknown[]).filter(pt).slice(0, 4000); return pts.length > 1 ? [{ id, kind: "pen", pts, color: color(o.color), z }] : []; }
    if (o.kind === "arrow" && end(o.from) && end(o.to)) return [{ id, kind: "arrow", from: o.from, to: o.to, text, color: color(o.color), z }];
    return [];
  }).slice(0, 2000);
}
