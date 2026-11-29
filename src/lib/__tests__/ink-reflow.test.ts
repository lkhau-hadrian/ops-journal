// An inked page reflows in the middle panel, and its marks follow their words (gh#212, 190-3):
// a mark is drawn in its page's own px and hooked on its block as the pen lifts, then placed by
// that block's box on the page as the pane lays it out. These go the way the reader does: a
// stroke in the column, into the page's px, hooked, then back into the column at the other size.
import assert from "node:assert/strict";
import test from "node:test";
import { placed, type Ink, type StrokePt } from "../doc-ink.ts";
import { anchorEnd, anchorOn, boundsOf, fingerprint, inColumn, placeAll, placeOn, type BlockBox, type PageView } from "../ink-anchor.ts";

const BORDER = 1, PAGE_W = 1038, SCALE = 0.55; // the middle panel: the column at 0.55, pages laid out at 571 px
const blk = (k: string, text: string, x: number, y: number, w: number, h: number): BlockBox => ({ k, t: fingerprint(text), q: text, x: x + BORDER, y, w, h, lh: 24 });
const P = "The NDA portal went to staging on Friday and Christen signed off on the intake form.";
// One section at the top of the column at full width, and the same section laid out at the pane's width (taller, its paragraph lower).
const full: PageView = { top: 100, w: PAGE_W, h: 600, u: 1, x0: BORDER, ready: true, blocks: [blk("main:0>h2:0", "Where things stand", 40, 20, 958, 40), blk("main:0>p:0", P, 40, 80, 958, 48)] };
const panel: PageView = { top: 100, w: Math.round(PAGE_W * SCALE), h: 900, u: 1 / SCALE, x0: BORDER, ready: true, blocks: [blk("main:0>h2:0", "Where things stand", 20, 16, 531, 64), blk("main:0>p:0", P, 20, 96, 531, 120)] };
const one = (v: PageView) => (s: string) => (s === "sec" ? v : null);
// As the layer does it at pen-up: the column's stroke into the page's px, hooked on its block.
const draw = (pts: [number, number][], v: PageView, w = 3.2): Ink => {
  const col: Ink = { id: "p1", kind: "pen", s: "sec", pts: pts.map(([x, y]) => [x, y, 0.6] as StrokePt), color: "red", w: w * (v.u ?? 1), z: 1 };
  return anchorOn(inColumn(col, v, true), { w: v.w, h: v.h, blocks: v.blocks });
};
const inside = (b: { x: number; y: number; w: number; h: number }, o: { x: number; y: number; w: number; h: number }) => b.x >= o.x && b.y >= o.y && b.x + b.w <= o.x + o.w && b.y + b.h <= o.y + o.h;
// A block of the page, in the column: where the reader draws it.
const colBox = (b: BlockBox, v: PageView) => ({ x: BORDER + (b.x - BORDER) * v.u!, y: v.top + b.y * v.u!, w: b.w * v.u!, h: b.h * v.u! });

test("a stroke drawn at full width over a paragraph is over that paragraph in the middle panel (AC-1)", () => {
  // Over the paragraph's words at 1920: column y 100 + 80..128.
  const m = draw([[300, 190], [420, 200], [520, 188], [610, 205]], full);
  assert.equal(m.kind !== "arrow" && m.at?.k, "main:0>p:0");
  assert.equal(m.kind !== "arrow" && m.lw, PAGE_W);
  const r = placeOn(m, one(panel));
  assert.ok(r?.at === "mark");
  if (r?.at !== "mark") return;
  const para = colBox(panel.blocks[1], panel);
  assert.ok(inside(boundsOf(r.mark), para), `${JSON.stringify(boundsOf(r.mark))} inside ${JSON.stringify(para)}`);
  // In the page's own px it's shrunk with its paragraph (531 of 958), never stretched; pressure kept.
  assert.ok(Math.abs(r.k - 531 / 958) < 1e-9);
  assert.ok(r.mark.kind === "pen" && r.mark.pts.every((p) => p[2] === 0.6));
  // And back at full width it's exactly where it was drawn.
  const back = placeOn(m, one(full));
  assert.ok(back?.at === "mark" && back.mark.kind === "pen");
  if (back?.at === "mark" && back.mark.kind === "pen") assert.deepEqual(back.mark.pts.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]), [[300, 190], [420, 200], [520, 188], [610, 205]]);
});

test("a stroke drawn in the middle panel keeps its size against its words in full view", () => {
  // 40 px on screen in the panel: 40 / 0.55 column units, over the paragraph there.
  const y = 100 + 140 / SCALE, m = draw([[200, y], [200 + 40 / SCALE, y + 10]], panel);
  assert.equal(m.kind !== "arrow" && m.lw, 571);
  const r = placeOn(m, one(full));
  assert.ok(r?.at === "mark");
  if (r?.at !== "mark") return;
  assert.equal(r.k, 1, "never larger than drawn");
  // On screen: 40 px in the panel (column × 0.55), 40 px in full view (column × 1). The pen's width the same way.
  assert.ok(Math.abs(boundsOf(r.mark).w - 40) < 1e-6, `${boundsOf(r.mark).w}`);
  assert.ok(r.mark.kind === "pen" && Math.abs(r.mark.w - 3.2) < 1e-9);
  assert.ok(inside(boundsOf(r.mark), colBox(full.blocks[1], full)));
});

test("into a page's px and back: every kind comes back where it was", () => {
  const marks: Ink[] = [
    { id: "a", kind: "pen", s: "sec", pts: [[300, 400, 0.5], [320, 410, 0.7]], color: "ink", w: 5.8, z: 1 },
    { id: "b", kind: "sticky", s: "sec", box: { x: 700, y: 300, w: 436, h: 309 }, text: "x", color: "yellow", z: 2 },
    { id: "c", kind: "arrow", from: { s: "sec", x: 100, y: 200 }, to: { s: "sec", x: 400, y: 900 }, text: "", color: "blue", z: 3 },
  ];
  for (const m of marks) {
    const own = inColumn(m, panel, true), again = inColumn(own, panel);
    assert.deepEqual(boundsOf(again).x.toFixed(6), boundsOf(m).x.toFixed(6), m.kind);
    assert.deepEqual(boundsOf(again).y.toFixed(6), boundsOf(m).y.toFixed(6), m.kind);
    assert.deepEqual(boundsOf(again).w.toFixed(6), boundsOf(m).w.toFixed(6), m.kind);
  }
  assert.equal((inColumn(marks[1], panel, true) as { box: { w: number } }).box.w.toFixed(3), (436 * SCALE).toFixed(3), "a note in the panel is 240 px of its page");
  const pen = marks[0] as Extract<Ink, { pts: StrokePt[] }>;
  assert.deepEqual(inColumn(pen, full), { ...pen, pts: pen.pts.map(([x, y, p]) => [x, y + 100, p]) }, "at full width: only moved down to its section");
});

test("an arrow's ends hook each on its own section's block, and follow them when the pages reflow", () => {
  const two: PageView = { ...full, top: 900 }, twoPanel: PageView = { ...panel, top: 1400 };
  const from = anchorEnd({ s: "sec", x: 500, y: 100 }, full), to = anchorEnd({ s: "two", x: 500, y: 100 }, two);
  assert.equal(from.at?.k, "main:0>p:0");
  assert.equal(to.at?.k, "main:0>p:0");
  const a: Ink = { id: "ar", kind: "arrow", from, to, text: "", color: "ink", z: 1, lw: PAGE_W };
  const r = placeOn(a, (s) => (s === "sec" ? panel : s === "two" ? twoPanel : null));
  assert.ok(r?.at === "mark" && r.mark.kind === "arrow");
  if (r?.at === "mark" && r.mark.kind === "arrow") {
    assert.ok(inside({ ...r.mark.from, w: 0, h: 0 }, colBox(panel.blocks[1], panel)));
    assert.ok(inside({ ...r.mark.to, w: 0, h: 0 }, colBox(twoPanel.blocks[1], twoPanel)));
  }
});

test("placeAll: a hooked mark waits for its page's blocks; one whose words are gone isn't drawn over others, it's counted", () => {
  const m = draw([[300, 190], [420, 200]], full);
  const old: Ink = { id: "o", kind: "pen", s: "sec", pts: [[50, 50, 0.5], [60, 60, 0.5]], color: "ink", w: 3.2, z: 1 };
  const waiting: PageView = { ...panel, ready: false, blocks: [] };
  assert.deepEqual(placeAll([m], one(waiting)), { marks: [], hidden: 0, ticks: [] }, "not ready: neither drawn nor counted");
  const gone: PageView = { ...panel, blocks: [panel.blocks[0]] };
  assert.deepEqual(placeAll([m], one(gone)), { marks: [], hidden: 1, ticks: [{ id: "p1", s: "sec", block: "main:0>h2:0", why: "gone" }] });
  // A mark from before blocks (no `at`) on a page kept at full width: exactly where placed() put it, ready or not.
  const kept = placeAll([old], one({ ...full, ready: false, blocks: [] }));
  assert.deepEqual(kept, { marks: [placed(old, [{ id: "sec", top: 100, h: 600 }])!], hidden: 0, ticks: [] });
  assert.deepEqual(placeAll([m], () => null), { marks: [], hidden: 0, ticks: [] }, "a section not on this view: nothing");
});

test("a highlight whose words wrap in the panel is a band per line, in the column", () => {
  const hl: Ink = { id: "h", kind: "hl", s: "sec", pts: [[60, 92, 0.5], [400, 92, 0.5]], color: "yellow", w: 18, z: 1,
    at: { k: "main:0>p:0", t: fingerprint(P), q: P, bx: 41, by: 80, bw: 958, bh: 48, r: [0, 40], w: "The NDA portal went to staging on Friday", rx: { x: 60, y: 80, w: 340, h: 24 } }, lw: PAGE_W };
  const r = placeOn(hl, one({ ...panel, rects: { h: [{ x: 21, y: 96, w: 500, h: 24 }, { x: 21, y: 120, w: 60, h: 24 }] } }));
  assert.ok(r?.at === "mark" && r.bands?.length === 2);
  if (r?.at === "mark" && r.bands) assert.ok(r.bands[1][0][1] > 100 + 120 / SCALE && r.bands[1][0][1] < 100 + 144 / SCALE, "the second band on the second line, in the column");
});

test("a strike-through whose words now wrap is a line on each piece; a ring keeps its shape on the first", () => {
  const at = { k: "main:0>p:0", t: fingerprint(P), q: P, bx: 41, by: 80, bw: 958, bh: 48, r: [23, 50] as [number, number], w: "staging on Friday and Christen", rx: { x: 200, y: 80, w: 300, h: 24 } };
  const strike: Ink = { id: "s", kind: "pen", s: "sec", pts: [[200, 92, 0.5], [500, 93, 0.5]], color: "red", w: 3.2, z: 1, at, lw: PAGE_W };
  const ring: Ink = { id: "g", kind: "pen", s: "sec", pts: [[195, 78, 0.5], [505, 80, 0.5], [505, 104, 0.5], [195, 104, 0.5]], color: "red", w: 3.2, z: 1, at, lw: PAGE_W };
  const wrapped = (id: string): PageView => ({ ...full, rects: { [id]: [{ x: 800, y: 80, w: 190, h: 24 }, { x: 41, y: 104, w: 110, h: 24 }] } });
  const s = placeOn(strike, one(wrapped("s")));
  assert.ok(s?.at === "mark" && s.bands?.length === 2, "struck on both lines");
  if (s?.at === "mark" && s.bands) assert.deepEqual(s.bands.map((b) => [b[0][0], b[1][0]]), [[800, 990], [41, 151]]);
  const g = placeOn(ring, one(wrapped("g")));
  assert.ok(g?.at === "mark" && !g.bands, "a ring: one shape, on the first piece");
});
