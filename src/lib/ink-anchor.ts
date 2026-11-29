// Ink that stays on its words (gh#190, docs/ink-at-every-size.md): a mark hooks on the block it
// was drawn over (a paragraph, a row, a card, a plan box), with where it sits on that block, and
// is placed by that block's box on the page as it is now. So a page with ink reflows like a page
// without, and a stroke over a sentence stays over that sentence. Pure and client-safe: the frame
// reports each page's blocks (lib/ink-blocks.ts), the reader places the marks.
// Spaces: a mark and its BlockAt are in its section's own space as drawn; a View's blocks are in
// that section's space as it is now (doc units, from the page's top-left). placeOn returns column
// space, as placed() does.
import { placed, type BlockAt, type Box, type Ink, type Layout, type Pt, type StrokePt } from "./doc-ink.ts";

/** A block on a page as it is now: its key, fingerprint, opening words and box (§2.1). */
export type BlockBox = { k: string; t: string; q: string; x: number; y: number; w: number; h: number; pic?: 1; lh?: number };
/**
 * A section's page as it is now: where it sits in the column, its size, its blocks, each
 * word-mark's boxes now, and its size on screen against when drawn. Marks are placed in the
 * page's own px (so a mark keeps its size against its words); `u` is column units per page px
 * (1 on a page laid out at the column's width, 1/scale on one laid out at the pane's, gh#212),
 * and `x0` the page's left edge, which the column and the page share.
 */
export type View = { top: number; w: number; h: number; blocks: BlockBox[]; rects?: Record<string, Box[]>; f?: number; u?: number; x0?: number };

/** A mark from a page's own px into the column, or back (`back`): points, boxes and widths, by the page's unit. */
export function inColumn(i: Ink, v: View, back = false): Ink {
  const u = back ? 1 / (v.u ?? 1) : v.u ?? 1, x0 = v.x0 ?? 0;
  const pt = (x: number, y: number) => (back ? { x: x0 + (x - x0) * u, y: (y - v.top) * u } : { x: x0 + (x - x0) * u, y: v.top + y * u });
  if (i.kind === "pen" || i.kind === "hl") return { ...i, w: i.w * u, pts: i.pts.map(([x, y, p]) => { const q = pt(x, y); return [q.x, q.y, p] as StrokePt; }) };
  if (i.kind === "arrow") { const a = pt(i.from.x, i.from.y), b = pt(i.to.x, i.to.y); return { ...i, from: { ...i.from, ...a }, to: { ...i.to, ...b } }; }
  if (!("box" in i)) return i;
  const a = pt(i.box.x, i.box.y);
  return { ...i, box: { x: a.x, y: a.y, w: i.box.w * u, h: i.box.h * u } };
}
/** A mark placed in the column (`bands`: a highlight whose words now wrap, one line per piece), or a tick in its block's margin. */
export type Placed =
  | { at: "mark"; mark: Ink; k: number; bands?: StrokePt[][] }
  | { at: "tick"; id: string; s: string; block: string | null; why: "gone" | "tiny" | "margin" };

export const TINY = 0.4; // a mark shown smaller than this against how it was drawn is a tick (§6.2)
export const PAGE = ":page"; // the page itself: what a mark hooks on when the page has no blocks

/** A block's fingerprint: FNV-1a of its text, whitespace collapsed, lowercased. Self-contained, so the frame's helper can carry it. */
export function fingerprint(text: string): string {
  const s = text.replace(/\s+/g, " ").trim().toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return ("0000000" + h.toString(16)).slice(-8);
}
/** Where words are in a block's (collapsed) text now: the match nearest where they were, or null. Self-contained, as above. */
export function refind(text: string, w: string, near: number): [number, number] | null {
  const s = text.toLowerCase(), q = w.toLowerCase();
  if (!q) return null;
  let best = -1;
  for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + 1)) if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i;
  return best < 0 ? null : [best, best + q.length];
}

const words = (s: string) => new Set(s.toLowerCase().replace(/[!-/:-@[-`{-~“”‘’–—·…]/g, " ").split(/\s+/).filter(Boolean));
/** How alike two blocks' opening words are: the share of words they have in common (Jaccard), 1 when both have none. */
export function alike(a: string, b: string): number {
  const x = words(a), y = words(b);
  if (!x.size && !y.size) return 1;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / (x.size + y.size - n);
}
/** How far apart two block keys are in the page's order: by index at the first step where they part, then by depth. */
export function keyDist(a: string, b: string): number {
  const x = a.split(">"), y = b.split(">");
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  if (i === x.length && i === y.length) return 0;
  const [ta, na] = (x[i] ?? "").split(":"), [tb, nb] = (y[i] ?? "").split(":");
  const step = ta === tb ? Math.abs(Number(na) - Number(nb)) : NaN;
  return (Number.isFinite(step) ? step : 1000) * 100 + (x.length + y.length - 2 * i);
}
const nearestKey = (k: string, list: BlockBox[]) => list.reduce<BlockBox | null>((best, b) => (!best || keyDist(k, b.k) < keyDist(k, best.k) ? b : best), null);
/**
 * Where a mark whose block is gone shows its tick (§6.3): the nearest block before it, so a tick
 * never reads as a note on what follows. Its own kind before it under the same parent (the row
 * above it) when there is one; else the last block above where it was (its y as drawn, grown as
 * the page narrowed); else the first block.
 */
export function goneNear(a: BlockAt, lw: number, v: View): string | null {
  if (!v.blocks.length) return null;
  const cut = (k: string) => { const i = k.lastIndexOf(">"), [tag, n] = k.slice(i + 1).split(":"); return { up: k.slice(0, i + 1), tag, n: Number(n) }; };
  const me = cut(a.k);
  const before = v.blocks.map((b) => ({ b, c: cut(b.k) })).filter(({ c }) => c.up === me.up && c.tag === me.tag && c.n < me.n).sort((x, y) => y.c.n - x.c.n)[0];
  if (before) return before.b.k;
  const y = a.by * (lw / (v.w || lw));
  return (v.blocks.filter((b) => b.y <= y).at(-1) ?? v.blocks[0]).k;
}
const PAGE_W = 1038; // the width a mark with no `lw` was drawn at

export type Found = { b: BlockBox; how: "same" | "moved" | "edited" | "moved, edited" };
/** A mark's block on the page now (§5.1): unchanged, moved, edited, moved and edited, or gone (null). */
export function findBlock(at: BlockAt, blocks: BlockBox[]): Found | null {
  const same = blocks.find((b) => b.k === at.k);
  if (same && same.t === at.t) return { b: same, how: "same" };
  const twins = blocks.filter((b) => b.t === at.t);
  if (twins.length) return { b: nearestKey(at.k, twins)!, how: "moved" };
  if (same && alike(same.q, at.q) >= 0.5) return { b: same, how: "edited" };
  if (!words(at.q).size) return null;
  let best: BlockBox | null = null, score = 0;
  for (const b of blocks) {
    const s = b === same ? 0 : alike(b.q, at.q);
    if (s >= 0.6 && (s > score || (s === score && best && keyDist(at.k, b.k) < keyDist(at.k, best.k)))) { best = b; score = s; }
  }
  return best ? { b: best, how: "moved, edited" } : null;
}

// ---- anchoring, at pen-up -------------------------------------------------------------------

const inside = (p: Pt, b: Box) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const holds = (a: Box, b: Box) => a !== b && b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
const area = (b: Box) => b.w * b.h;
const gapX = (p: Pt, b: Box) => (p.x < b.x ? b.x - p.x : Math.max(0, p.x - b.x - b.w));
const gap = (p: Pt, b: Box) => Math.hypot(gapX(p, b), p.y < b.y ? b.y - p.y : Math.max(0, p.y - b.y - b.h));
/** The blocks that hold no other block of the list: the paragraphs in a card, not the card. */
const leaves = (list: BlockBox[]) => list.filter((b) => !list.some((c) => holds(b, c)));

/** The block a point hooks on: the innermost one it's in, else the one beside it (its rows hold the point's y), else the nearest. */
export function blockAt(p: Pt, blocks: BlockBox[]): BlockBox | null {
  const inn = blocks.filter((b) => inside(p, b)).sort((a, b) => area(a) - area(b))[0];
  if (inn) return inn;
  const beside = leaves(blocks.filter((b) => p.y >= b.y && p.y <= b.y + b.h)).sort((a, b) => gapX(p, a) - gapX(p, b))[0];
  return beside ?? leaves(blocks).sort((a, b) => gap(p, a) - gap(p, b))[0] ?? null;
}

/** A mark's bounding box, in its own space. */
export function boundsOf(i: Ink): Box {
  if ("box" in i) return i.box;
  const ps = i.kind === "arrow" ? [i.from, i.to] : i.pts.map(([x, y]) => ({ x, y }));
  const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
/** The point a mark hooks on by: a sticky's top-left corner, else its box's centre. */
const refOf = (i: Ink, b: Box): Pt => (i.kind === "sticky" ? { x: b.x, y: b.y } : { x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** The first and last block a mark spans (§3.2): a bracket down the margin, a box round several blocks; else null. */
export function spanOf(i: Ink, blocks: BlockBox[]): [BlockBox, BlockBox] | null {
  const b = boundsOf(i);
  const over = (i.kind === "pen" || i.kind === "hl") && b.h >= 2.5 * b.w
    ? leaves(blocks).filter((x) => x.y + x.h / 2 >= b.y && x.y + x.h / 2 <= b.y + b.h)
    : i.kind === "rect" || i.kind === "ellipse" ? leaves(blocks).filter((x) => inside({ x: x.x + x.w / 2, y: x.y + x.h / 2 }, b)) : [];
  return over.length >= 2 ? [over[0], over.at(-1)!] : null;
}
/** Whether the frame is asked for the words under a mark: a highlight, or a pen mark at most 1.6 lines tall (an underline, a ring round a word). */
export function wantsWords(i: Ink, b: BlockBox): boolean {
  if (i.kind === "hl") return true;
  return i.kind === "pen" && !!b.lh && boundsOf(i).h <= 1.6 * b.lh;
}

const hookOn = (b: BlockBox): BlockAt => ({ k: b.k, t: b.t, q: b.q.slice(0, 80), bx: b.x, by: b.y, bw: b.w, bh: b.h });
/** A mark as drawn, hooked on its block (and the last it spans) of the page as it is: `lw` is that page's width. With no blocks, on the page itself. */
export function anchorOn(i: Ink, page: { w: number; h: number; blocks: BlockBox[] }): Ink {
  const blocks = page.blocks.length ? page.blocks : [{ k: PAGE, t: "00000000", q: "", x: 0, y: 0, w: page.w, h: page.h }];
  const hook = (p: Pt) => { const b = blockAt(p, blocks); return b ? { at: hookOn(b) } : {}; };
  if (i.kind === "arrow") return { ...i, lw: page.w, from: { ...i.from, ...hook(i.from) }, to: { ...i.to, ...hook(i.to) } };
  const span = spanOf(i, blocks);
  if (span) return { ...i, lw: page.w, at: hookOn(span[0]), end: hookOn(span[1]) };
  return { ...i, lw: page.w, ...hook(refOf(i, boundsOf(i))) };
}
/** One end of an arrow hooked on the block under it, on its own section's page (the ends can be on two). */
export function anchorEnd<A extends { s: string; x: number; y: number }>(a: A, page: { w: number; h: number; blocks: BlockBox[] }): A & { at?: BlockAt } {
  const blocks = page.blocks.length ? page.blocks : [{ k: PAGE, t: "00000000", q: "", x: 0, y: 0, w: page.w, h: page.h }];
  const b = blockAt(a, blocks);
  return b ? { ...a, at: hookOn(b) } : a;
}
/** The words under a mark, as the frame found them: characters [a, b) of its block's text, and their box. */
export function withWords(i: Ink, r: [number, number], w: string, rx: Box): Ink {
  return i.kind === "arrow" || !i.at ? i : { ...i, at: { ...i.at, r, w: w.slice(0, 60), rx } };
}

// ---- placing, on the page as it is now ------------------------------------------------------

/** One axis from a block as drawn to as now: inside, by fraction of the box; outside, its distance from the edge, scaled by k. */
const axis = (v: number, a: number, l: number, a2: number, l2: number, k: number) =>
  v < a ? a2 - k * (a - v) : v > a + l ? a2 + l2 + k * (v - a - l) : a2 + ((v - a) / (l || 1)) * l2;
const mapPt = (p: Pt, A: BlockAt, B: Box, k: number): Pt => ({ x: axis(p.x, A.bx, A.bw, B.x, B.w, k), y: axis(p.y, A.by, A.bh, B.y, B.h, k) });
/** How much a mark is scaled on its block: never larger than drawn, except on a picture, which scales the same both ways. */
const kOf = (A: BlockAt, B: BlockBox) => (B.pic ? B.w / A.bw : Math.min(1, B.w / A.bw));
const blockNow = (a: BlockAt, v: View): BlockBox | null => (a.k === PAGE ? { k: PAGE, t: a.t, q: "", x: 0, y: 0, w: v.w, h: v.h } : findBlock(a, v.blocks)?.b ?? null);

/** Whether a mark shown at `s` of the size it was drawn is a tick: only handwriting (40 px or more) and stickies, below TINY. */
export function isTiny(i: Ink, s: number): boolean {
  if (s >= TINY) return false;
  if (i.kind === "sticky") return true;
  if (i.kind !== "pen" || i.at?.r || i.end) return false;
  const b = boundsOf(i);
  return Math.max(b.w, b.h) >= 40;
}

/** Moves a stroke's points or a box through f, its width times s. */
const through = (i: Ink, f: (p: Pt) => Pt, s: number): Ink => {
  if (i.kind === "pen" || i.kind === "hl") return { ...i, pts: i.pts.map(([x, y, p]) => { const q = f({ x, y }); return [q.x, q.y, p] as StrokePt; }), w: i.w * s };
  if (!("box" in i)) return i;
  const a = f({ x: i.box.x, y: i.box.y });
  return { ...i, box: { x: a.x, y: a.y, w: i.box.w * s, h: i.box.h * s } };
};

type OnPage = { at: "mark"; mark: Ink; k: number; bands?: StrokePt[][] } | { at: "tick"; why: "gone" | "tiny" | "margin"; block: string | null };
/** One mark on its own section's page now, in that section's space. */
function onPage(i: Exclude<Ink, { kind: "arrow" }>, v: View): OnPage {
  const b0 = i.at && blockNow(i.at, v), e0 = i.end && blockNow(i.end, v);
  // A span whose first block is gone hangs on its last; one whose last is gone, on its first alone.
  const [A, B] = b0 ? [i.at!, b0] : e0 ? [i.end!, e0] : [null, null];
  if (!A || !B) return { at: "tick", why: "gone", block: goneNear(i.at!, i.lw ?? PAGE_W, v) };
  const E = b0 && e0 ? i.end! : null, k = kOf(A, B), bb = boundsOf(i), ref = refOf(i, bb);
  const rects = A.rx ? v.rects?.[i.id] : undefined;
  let out: OnPage;
  if (rects?.length && A.rx && (i.kind === "pen" || i.kind === "hl")) {
    // On its words: placed on their box now. Words that now wrap: a highlight, or a flat pen line
    // (a strike-through, an underline: half a line tall or less), is a band on each line's piece of
    // them, so every word it struck stays struck (gh#212); a ring or a scribble keeps its shape on the first.
    const R = A.rx, R0 = rects[0], sx = R0.w / R.w, sy = R0.h / R.h;
    if (rects.length > 1 && (i.kind === "hl" || boundsOf(i).h <= 0.5 * R.h)) {
      const fy = (i.pts.reduce((n, p) => n + p[1], 0) / i.pts.length - R.y) / R.h;
      const bands = rects.map((r): StrokePt[] => [[r.x, r.y + fy * r.h, 0.5], [r.x + r.w, r.y + fy * r.h, 0.5]]);
      return { at: "mark", mark: { ...i, pts: bands[0], w: i.w * sy }, k: sy, bands };
    }
    out = { at: "mark", mark: { ...i, pts: i.pts.map(([x, y, p]) => [R0.x + (x - R.x) * sx, R0.y + (y - R.y) * sy, p] as StrokePt), w: i.w * sy }, k: sy };
  } else if ((i.kind === "rect" || i.kind === "ellipse") && "box" in i) {
    // A box keeps hugging what it was drawn round: each corner by its own block.
    const tl = mapPt({ x: bb.x, y: bb.y }, A, B, k), br = mapPt({ x: bb.x + bb.w, y: bb.y + bb.h }, E ?? A, e0 && E ? e0 : B, E && e0 ? kOf(E, e0) : k);
    const x = Math.max(0, tl.x), r = Math.min(v.w, br.x);
    out = { at: "mark", mark: { ...i, box: { x, y: tl.y, w: Math.max(1, r - x), h: Math.max(1, br.y - tl.y) } }, k };
  } else if (E && e0 && (i.kind === "pen" || i.kind === "hl")) {
    // A bracket stays as long as what it brackets: its top on the first block, its bottom on the last.
    const rx = axis(ref.x, A.bx, A.bw, B.x, B.w, k), y1 = mapPt({ x: ref.x, y: bb.y }, A, B, k).y, y2 = mapPt({ x: ref.x, y: bb.y + bb.h }, E, e0, kOf(E, e0)).y;
    out = { at: "mark", mark: through(i, (p) => ({ x: rx + k * (p.x - ref.x), y: y1 + ((p.y - bb.y) / (bb.h || 1)) * (y2 - y1) }), k), k };
  } else {
    // Handwriting and notes keep their shape: the same spot on the block, scaled by k.
    const r2 = mapPt(ref, A, B, k);
    out = { at: "mark", mark: through(i, (p) => ({ x: r2.x + k * (p.x - ref.x), y: r2.y + k * (p.y - ref.y) }), k), k };
  }
  if (out.at === "mark" && v.f !== undefined && isTiny(i, out.k * v.f)) return { at: "tick", why: "tiny", block: B.k };
  // Never off its page: a margin mark with no room beside its block is a tick; any other is fitted in.
  const m = out.mark, b = boundsOf(m);
  if (m.kind === "rect" || m.kind === "ellipse" || (b.x >= 0 && b.x + b.w <= v.w)) return out;
  if (ref.x < A.bx || ref.x > A.bx + A.bw) return { at: "tick", why: "margin", block: B.k };
  const s = b.w > v.w ? v.w / b.w : 1, dx = Math.min(0, v.w - (b.x + b.w * s)) - Math.min(0, b.x);
  return { ...out, mark: through(m, (p) => ({ x: b.x + (p.x - b.x) * s + dx, y: b.y + (p.y - b.y) * s }), s), k: out.k * s };
}

/**
 * A mark placed on the pages as they are now, in column space. `viewOf` gives a section's page
 * (null when it isn't on this view: the mark is too). A mark not yet hooked on a block (old ink,
 * §4) is placed by its section, as placed() does.
 */
export function placeOn(i: Ink, viewOf: (s: string) => View | null | undefined): Placed | null {
  // A mark not yet hooked on a block is in its section's space as drawn, at the column's width: placed as before.
  const lay = (...ss: string[]): Layout => ss.flatMap((s) => { const v = viewOf(s); return v ? [{ id: s, top: v.top, h: v.h }] : []; });
  const col = (v: View, p: Pt) => ({ x: (v.x0 ?? 0) + (p.x - (v.x0 ?? 0)) * (v.u ?? 1), y: v.top + p.y * (v.u ?? 1) });
  if (i.kind === "arrow") {
    const fv = viewOf(i.from.s), tv = viewOf(i.to.s);
    if (!fv || !tv) return null;
    // An end not yet hooked on a block is where it was drawn on its section (as placed() puts it).
    const end = (e: typeof i.from, v: View) => { if (!e.at) return { x: e.x, y: v.top + e.y }; const B = blockNow(e.at, v); return B ? col(v, mapPt(e, e.at, B, kOf(e.at, B))) : null; };
    const p = end(i.from, fv), q = end(i.to, tv);
    if (!p || !q) { const [e, v] = p ? [i.to, tv] : [i.from, fv]; return { at: "tick", id: i.id, s: e.s, block: goneNear(e.at!, i.lw ?? PAGE_W, v), why: "gone" }; }
    return { at: "mark", mark: { ...i, from: { ...i.from, ...p }, to: { ...i.to, ...q } }, k: 1 };
  }
  const v = viewOf(i.s);
  if (!v) return null;
  if (!i.at) return { at: "mark", mark: placed(i, lay(i.s))!, k: 1 };
  const r = onPage(i, v);
  if (r.at === "tick") return { at: "tick", id: i.id, s: i.s, block: r.block, why: r.why };
  return { at: "mark", mark: inColumn(r.mark, v), k: r.k, ...(r.bands ? { bands: r.bands.map((b) => b.map(([x, y, p]) => { const q = col(v, { x, y }); return [q.x, q.y, p] as StrokePt; })) } : {}) };
}

/** A section's page as the layer sees it (gh#212): placed by its blocks once its frame has said where they are (`ready`). */
export type PageView = View & { ready: boolean };
export type Tick = { id: string; s: string; block: string | null; why: "gone" | "tiny" | "margin" };
export type Shown = { marks: (Ink & { bands?: StrokePt[][] })[]; hidden: number; ticks: Tick[] };
/**
 * Every mark placed on the pages as they are now, in the column. A mark hooked on a block waits
 * for its page's blocks; one whose block is gone, or margin writing with no room beside its
 * block, isn't drawn over other words: it's counted in `hidden` (piece 5 draws it as a tick).
 */
export function placeAll(shapes: Ink[], viewOf: (s: string) => PageView | null): Shown {
  const marks: Shown["marks"] = [], ticks: Tick[] = [];
  for (const i of shapes) {
    const ends = i.kind === "arrow" ? [i.from, i.to] : [i];
    if (ends.some((e) => e.at && !viewOf(e.s)?.ready)) continue;
    const r = placeOn(i, viewOf);
    if (!r) continue;
    if (r.at === "tick") ticks.push({ id: r.id, s: r.s, block: r.block, why: r.why });
    else marks.push(r.bands ? { ...r.mark, bands: r.bands } : r.mark);
  }
  return { marks, hidden: ticks.length, ticks };
}

/** A page laid out at the column's width, out of sight, as it was when ink was drawn on it (gh#213): its size and blocks, in its section's space. */
export type Measured = { w: number; h: number; blocks: BlockBox[] };
/**
 * A mark from before blocks, hooked on the blocks of the page it was drawn on: its geometry is
 * kept as it is (it was drawn on that page at the column's width), only `at` and `lw` are added,
 * so on that same page it's placed exactly where it was. Null until every page it's on is measured.
 */
export function convertOld(i: Ink, pageOf: (s: string) => Measured | null): Ink | null {
  if (i.kind === "arrow") {
    const end = (e: typeof i.from) => { if (e.at) return e; const p = pageOf(e.s); return p ? anchorEnd(e, p) : null; };
    const from = end(i.from), to = end(i.to);
    return from && to ? { ...i, from, to, lw: i.lw ?? PAGE_W } : null;
  }
  if (i.at) return i;
  const p = pageOf(i.s);
  return p ? { ...anchorOn(i, p), lw: i.lw ?? PAGE_W } : null;
}

/**
 * Where ticks go (gh#214): one per block, just past the right edge of its first line (`max`: the
 * page's right edge, which the tick never crosses), in the column.
 * Marks too small to read here or with no room beside their block share a solid tick; marks
 * whose words are gone get a hollow one of their own, on the block before where they were
 * (goneNear), so it never reads as a note on what follows. `ids` newest first; `z` the newest's.
 */
export type TickSpot = { key: string; s: string; block: string | null; x: number; y: number; max: number; ids: string[]; hollow: boolean; beside?: boolean };
export function tickSpots(ticks: Tick[], shapes: Ink[], viewOf: (s: string) => View | null | undefined): TickSpot[] {
  const z = new Map(shapes.map((i) => [i.id, i.z])), spots = new Map<string, TickSpot>();
  for (const t of ticks) {
    const v = viewOf(t.s);
    if (!v) continue;
    const hollow = t.why === "gone", key = `${t.s}|${t.block ?? ""}|${hollow ? "gone" : "here"}`;
    const had = spots.get(key);
    if (had) { had.ids.push(t.id); continue; }
    const b = t.block ? v.blocks.find((x) => x.k === t.block) : undefined, u = v.u ?? 1, x0 = v.x0 ?? 0;
    // The block's right edge and the middle of its first line; with no block, the page's top right.
    const right = b ? b.x + b.w : x0 + v.w, mid = b ? b.y + Math.min(b.lh ?? 24, b.h) / 2 : 12;
    spots.set(key, { key, s: t.s, block: t.block, x: x0 + (right - x0) * u, y: v.top + mid * u, max: x0 + v.w * u, ids: [t.id], hollow });
  }
  // A solid tick and a hollow one on the same block sit side by side (`beside`: the hollow one moves left), not on top of each other.
  const out = [...spots.values()];
  for (const sp of out) { sp.ids.sort((a, b) => (z.get(b) ?? 0) - (z.get(a) ?? 0)); if (sp.hollow && spots.has(sp.key.replace(/\|gone$/, "|here"))) sp.beside = true; }
  return out;
}

/** A mark whose words are gone, put on the block its tick sits at (gh#214, "Put it here"): the same spot of that block, its words forgotten. */
export function putOn(i: Ink, b: BlockBox): Ink {
  if (i.kind === "arrow" || !i.at) return i;
  const a = i.at, rest = { ...i, at: { k: b.k, t: b.t, q: b.q.slice(0, 80), bx: a.bx, by: a.by, bw: a.bw, bh: a.bh } };
  delete (rest as { end?: BlockAt }).end;
  return rest;
}
