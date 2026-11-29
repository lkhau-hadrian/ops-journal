// Ink on a running doc (#108): Lannon's pen, highlighter, sticky notes, boxes and arrows, drawn
// over the doc's sections. Every mark is anchored to a section, in that section's own space
// (x from the column's left, y from the top of the section's page, below its header band, in
// doc units: the column is DOC_W wide). So a
// section added above moves the section and its ink together, and an arrow whose ends sit on
// two sections links them. Pure and client-safe: the reader draws it, the store saves it.
// Since gh#190 a mark also hooks on the block it was drawn over (`at`, lib/ink-anchor.ts), so it
// follows its words when the page reflows; the section anchor stays, as the fallback.

export const DOC_W = 1040; // the doc column's width in doc units; narrower screens scale it

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
/** A point on a section: which one, and where on it. */
export type Anchor = { s: string; x: number; y: number };
/** Where a mark hooks on (gh#190): a block on its section's page as drawn, its box in the mark's own space, and the words under it. */
export type BlockAt = {
  k: string; t: string; q: string;
  bx: number; by: number; bw: number; bh: number;
  r?: [number, number]; w?: string; rx?: Box;
};

export const INKS = ["ink", "blue", "red", "green", "orange", "yellow", "pink"] as const;
export type InkColor = (typeof INKS)[number];
/** Fixed colours: the ink sits on the sections' own pages, which are white whatever the app's theme. */
export const HEX: Record<InkColor, string> = { ink: "#1b2333", blue: "#2457d6", red: "#d43a2f", green: "#1f8a4c", orange: "#e07a10", yellow: "#ffd400", pink: "#ff5fa8" };
export const STICKY: Record<InkColor, string> = { ink: "#e9ecf1", blue: "#d7e6ff", red: "#ffd9d4", green: "#d6f5e0", orange: "#ffe2c2", yellow: "#fff3a6", pink: "#ffd6ea" };

/** [x, y, pressure 0..1] relative to the stroke's section. */
export type StrokePt = [number, number, number];
/** `at`: its block; `end`: the last block it spans (a bracket, a box round several); `lw`: the page's width when drawn (absent: PAGE_W). */
type Hooked = { at?: BlockAt; end?: BlockAt; lw?: number };
export type Ink =
  | ({ id: string; kind: "pen" | "hl"; s: string; pts: StrokePt[]; color: InkColor; w: number; z: number } & Hooked)
  | ({ id: string; kind: "sticky" | "rect" | "ellipse"; s: string; box: Box; text: string; color: InkColor; z: number } & Hooked)
  | { id: string; kind: "arrow"; from: Anchor & { at?: BlockAt }; to: Anchor & { at?: BlockAt }; text: string; color: InkColor; z: number; lw?: number };

export const newInkId = () => `i_${Math.random().toString(36).slice(2, 10)}`;

/** Where each section's page sits in the column right now, top to bottom. */
export type Layout = { id: string; top: number; h: number }[];

/** The section under a column y: the one it falls in, else the nearest (a mark in a gap still belongs somewhere). */
export function sectionAt(y: number, layout: Layout): string | null {
  if (!layout.length) return null;
  const inside = layout.find((l) => y >= l.top && y < l.top + l.h);
  if (inside) return inside.id;
  return [...layout].sort((a, b) => dist(y, a) - dist(y, b))[0].id;
}
const dist = (y: number, l: Layout[number]) => (y < l.top ? l.top - y : Math.max(0, y - (l.top + l.h)));

/** A column point as an anchor on the section under it. */
export function anchorAt(p: Pt, layout: Layout): Anchor | null {
  const s = sectionAt(p.y, layout);
  if (!s) return null;
  const top = layout.find((l) => l.id === s)!.top;
  return { s, x: p.x, y: p.y - top };
}

/** An anchor back in column space, or null when its section isn't showing (deleted, or hidden). */
export function toColumn(a: { s: string; x: number; y: number }, layout: Layout): Pt | null {
  const l = layout.find((x) => x.id === a.s);
  return l ? { x: a.x, y: l.top + a.y } : null;
}

/** A mark moved into column space, for drawing. A mark whose section isn't showing is null. */
export function placed(i: Ink, layout: Layout): Ink | null {
  if (i.kind === "arrow") {
    const p = toColumn(i.from, layout), q = toColumn(i.to, layout);
    return p && q ? { ...i, from: { ...i.from, ...p }, to: { ...i.to, ...q } } : null;
  }
  const l = layout.find((x) => x.id === i.s);
  if (!l) return null;
  if (i.kind === "pen" || i.kind === "hl") return { ...i, pts: i.pts.map(([x, y, p]) => [x, y + l.top, p] as StrokePt) };
  return "box" in i ? { ...i, box: { ...i.box, y: i.box.y + l.top } } : i;
}

/**
 * A pressure-shaped stroke as a filled outline: wider where the pencil pressed harder. A mouse
 * reports 0.5 throughout, so its line is even. The ends are rounded by their own caps.
 */
export function strokeOutline(pts: StrokePt[], w: number): string {
  if (!pts.length) return "";
  const r = (p: number) => (w / 2) * (0.35 + 0.65 * Math.min(1, Math.max(0, p || 0.5)));
  if (pts.length === 1) { const [x, y, p] = pts[0]; const rr = r(p); return `M${x - rr},${y} a${rr},${rr} 0 1,0 ${rr * 2},0 a${rr},${rr} 0 1,0 ${-rr * 2},0`; }
  const left: Pt[] = [], right: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len, rr = r(pts[i][2]);
    left.push({ x: pts[i][0] + nx * rr, y: pts[i][1] + ny * rr });
    right.push({ x: pts[i][0] - nx * rr, y: pts[i][1] - ny * rr });
  }
  const f = (n: number) => Math.round(n * 10) / 10;
  const smooth = (ps: Pt[]) => ps.slice(1).map((p, i) => { const m = { x: (ps[i].x + p.x) / 2, y: (ps[i].y + p.y) / 2 }; return `Q${f(ps[i].x)},${f(ps[i].y)} ${f(m.x)},${f(m.y)}`; }).join(" ");
  const end = pts.at(-1)!, start = pts[0], re = r(end[2]), rs = r(start[2]);
  const back = [...right].reverse();
  return `M${f(left[0].x)},${f(left[0].y)} ${smooth(left)} L${f(left.at(-1)!.x)},${f(left.at(-1)!.y)} A${f(re)},${f(re)} 0 0,1 ${f(back[0].x)},${f(back[0].y)} ${smooth(back)} L${f(back.at(-1)!.x)},${f(back.at(-1)!.y)} A${f(rs)},${f(rs)} 0 0,1 ${f(left[0].x)},${f(left[0].y)} Z`;
}
/** A highlighter's even line through its points. */
export function linePath(pts: StrokePt[]): string {
  if (!pts.length) return "";
  if (pts.length < 3) return `M${pts[0][0]},${pts[0][1]} ${pts.slice(1).map((p) => `L${p[0]},${p[1]}`).join(" ")}`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) d += ` Q${pts[i][0]},${pts[i][1]} ${(pts[i][0] + pts[i + 1][0]) / 2},${(pts[i][1] + pts[i + 1][1]) / 2}`;
  const l = pts.at(-1)!;
  return `${d} L${l[0]},${l[1]}`;
}
/** A gentle curve between an arrow's ends, and its head. */
export function arrowCurve(p: Pt, q: Pt): { d: string; head: string } {
  const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2, dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(60, len * 0.15), cx = mx - (dy / len) * bend, cy = my + (dx / len) * bend;
  const a = Math.atan2(q.y - cy, q.x - cx), s = 16;
  const l = { x: q.x - s * Math.cos(a - 0.45), y: q.y - s * Math.sin(a - 0.45) }, r = { x: q.x - s * Math.cos(a + 0.45), y: q.y - s * Math.sin(a + 0.45) };
  return { d: `M${p.x},${p.y} Q${cx},${cy} ${q.x},${q.y}`, head: `M${l.x},${l.y} L${q.x},${q.y} L${r.x},${r.y}` };
}
/** Keeps a stroke light as it's drawn: a point closer than `min` to the last one is dropped. */
export const addPt = (pts: StrokePt[], p: StrokePt, min = 1.5): StrokePt[] => { const l = pts.at(-1); return l && Math.hypot(p[0] - l[0], p[1] - l[1]) < min ? pts : [...pts, p]; };

const segDist = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
/** The topmost placed mark under a column point (for the eraser and for picking a note). */
export function inkHit(marks: Ink[], p: Pt, tol = 10): Ink | null {
  for (const m of [...marks].sort((a, b) => b.z - a.z)) {
    if ("box" in m && p.x >= m.box.x && p.x <= m.box.x + m.box.w && p.y >= m.box.y && p.y <= m.box.y + m.box.h) return m;
    if ((m.kind === "pen" || m.kind === "hl") && m.pts.some((q, i) => i > 0 && segDist(p, { x: m.pts[i - 1][0], y: m.pts[i - 1][1] }, { x: q[0], y: q[1] }) <= tol + m.w / 2)) return m;
    if (m.kind === "arrow" && segDist(p, m.from, m.to) <= tol + 4) return m;
  }
  return null;
}

/** Moves a mark (in its own section's space) by dx, dy. */
export function shifted(i: Ink, dx: number, dy: number): Ink {
  if (i.kind === "pen" || i.kind === "hl") return { ...i, pts: i.pts.map(([x, y, p]) => [x + dx, y + dy, p] as StrokePt) };
  if (i.kind === "arrow") return { ...i, from: { ...i.from, x: i.from.x + dx, y: i.from.y + dy }, to: { ...i.to, x: i.to.x + dx, y: i.to.y + dy } };
  return "box" in i ? { ...i, box: { ...i.box, x: i.box.x + dx, y: i.box.y + dy } } : i;
}

/** What changed between two saves, for the ink's history log. */
export function inkDiff(before: Ink[], after: Ink[]): { added: Ink[]; changed: Ink[]; removed: string[] } {
  const was = new Map(before.map((i) => [i.id, JSON.stringify(i)])), now = new Set(after.map((i) => i.id));
  return {
    added: after.filter((i) => !was.has(i.id)),
    changed: after.filter((i) => was.has(i.id) && was.get(i.id) !== JSON.stringify(i)),
    removed: before.filter((i) => !now.has(i.id)).map((i) => i.id),
  };
}

/** What the history says about a save's base (#204): the ids removed after it, and whether a copy of a mark is one the view loaded rather than made. */
export type SinceBase = { removed: Set<string>; loaded: (m: Ink) => boolean };
/**
 * A view's save merged into the file, by mark (#204): the doc can be open in two places, and
 * neither may lose the other's ink. A mark in the file the view didn't send was drawn elsewhere:
 * kept. One the view erased goes. One removed since the view's base stays removed, however stale
 * the view. Changed on both sides, the view's wins; but a view sending back the copy it loaded
 * (it didn't touch it) never undoes an edit made elsewhere. With no base (a page from before this
 * change) a save can only add: it erases nothing and brings back nothing ever removed.
 */
export function mergeInk(file: Ink[], sent: Ink[], base: number | null, since: SinceBase, erased: string[] = []): Ink[] {
  const out = new Map(file.map((m) => [m.id, m]));
  const gone = new Set(base === null ? [] : erased);
  for (const id of gone) out.delete(id);
  for (const m of sent) {
    if (gone.has(m.id) || since.removed.has(m.id)) continue;
    const had = out.get(m.id);
    if (!had || (JSON.stringify(had) !== JSON.stringify(m) && !since.loaded(m))) out.set(m.id, m);
  }
  return [...out.values()];
}
/**
 * What a view holds once its save comes back merged: the merged set, with what it did since it
 * sent (drawn, changed or erased while the save was out) on top, so nothing it did is undone.
 */
export function takeMerged(merged: Ink[], sent: Ink[], now: Ink[]): Ink[] {
  const d = inkDiff(sent, now), mine = new Map([...d.added, ...d.changed].map((m) => [m.id, m])), out = new Set(d.removed);
  const kept = merged.filter((m) => !out.has(m.id)).map((m) => mine.get(m.id) ?? m);
  return [...kept, ...d.added.filter((m) => !kept.some((k) => k.id === m.id))];
}
/** An undo or redo step in a view that took marks from elsewhere: those it can't undo (they stay), those erased elsewhere stay gone. */
export function withForeign(step: Ink[], now: Ink[], foreign: Set<string>, gone: Set<string>): Ink[] {
  const has = new Set(step.map((m) => m.id));
  return [...step.filter((m) => !gone.has(m.id)), ...now.filter((m) => foreign.has(m.id) && !has.has(m.id))];
}

/** What a block's key may be (lib/ink-blocks.ts): its data-ink, its #id, or its path as tag:index steps. */
export const INK_KEY = /^[\w#:>./@-]{1,200}$/;
/** A mark's block, checked: a bad one is dropped (the mark keeps its section anchor), never the mark. */
export function cleanAt(raw: unknown): BlockAt | undefined {
  const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const a = raw as Record<string, unknown> | null;
  if (!a || typeof a !== "object") return undefined;
  if (typeof a.k !== "string" || !INK_KEY.test(a.k) || typeof a.t !== "string" || !/^[0-9a-f]{8}$/.test(a.t)) return undefined;
  if (!num(a.bx) || !num(a.by) || !num(a.bw) || !num(a.bh) || a.bw <= 0 || a.bh <= 0) return undefined;
  const out: BlockAt = { k: a.k, t: a.t, q: typeof a.q === "string" ? a.q.slice(0, 80) : "", bx: r1(a.bx), by: r1(a.by), bw: r1(a.bw), bh: r1(a.bh) };
  const r = a.r as unknown[], rx = a.rx as Box;
  if (Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && (r[0] as number) >= 0 && (r[0] as number) < (r[1] as number)
    && rx && num(rx.x) && num(rx.y) && num(rx.w) && num(rx.h) && rx.w > 0 && rx.h > 0) {
    out.r = [r[0] as number, r[1] as number];
    out.w = typeof a.w === "string" ? a.w.slice(0, 60) : "";
    out.rx = { x: r1(rx.x), y: r1(rx.y), w: r1(rx.w), h: r1(rx.h) };
  }
  return out;
}

/** A doc's ink as the store keeps it, checked so a bad file or request never breaks the reader. */
export function cleanInk(raw: unknown): Ink[] {
  if (!Array.isArray(raw)) return [];
  const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  const sid = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(s);
  const anchor = (a: unknown): a is Anchor => !!a && sid((a as Anchor).s) && num((a as Anchor).x) && num((a as Anchor).y);
  const color = (c: unknown): InkColor => (INKS.includes(c as InkColor) ? (c as InkColor) : "ink");
  return raw.flatMap((r): Ink[] => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.slice(0, 40) : newInkId(), z = num(o.z) ? o.z : 0, text = typeof o.text === "string" ? o.text.slice(0, 8000) : "";
    // Its block, the last block it spans and the page's width when drawn: each only when it checks out.
    const at = cleanAt(o.at), end = at && cleanAt(o.end), lw = num(o.lw) && o.lw > 0 ? Math.round(o.lw) : undefined;
    const hooked = { ...(at ? { at } : {}), ...(end ? { end } : {}), ...(lw ? { lw } : {}) };
    if ((o.kind === "pen" || o.kind === "hl") && sid(o.s) && Array.isArray(o.pts)) {
      const pts = (o.pts as unknown[]).filter((p): p is StrokePt => Array.isArray(p) && num(p[0]) && num(p[1])).map(([x, y, p]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10, num(p) ? Math.round(p * 100) / 100 : 0.5] as StrokePt).slice(0, 6000);
      return pts.length ? [{ id, kind: o.kind, s: o.s, pts, color: color(o.color), w: num(o.w) ? Math.min(60, Math.max(1, o.w)) : 3, z, ...hooked }] : [];
    }
    if ((o.kind === "sticky" || o.kind === "rect" || o.kind === "ellipse") && sid(o.s)) {
      const b = o.box as Box;
      if (!b || !num(b.x) || !num(b.y) || !num(b.w) || !num(b.h)) return [];
      return [{ id, kind: o.kind, s: o.s, box: { x: b.x, y: b.y, w: Math.max(24, b.w), h: Math.max(24, b.h) }, text, color: color(o.color), z, ...hooked }];
    }
    if (o.kind === "arrow" && anchor(o.from) && anchor(o.to)) {
      const end = (a: Anchor & { at?: unknown }) => { const ba = cleanAt(a.at); return { s: a.s, x: a.x, y: a.y, ...(ba ? { at: ba } : {}) }; };
      return [{ id, kind: "arrow", from: end(o.from), to: end(o.to), text, color: color(o.color), z, ...(lw ? { lw } : {}) }];
    }
    return [];
  }).slice(0, 5000);
}
