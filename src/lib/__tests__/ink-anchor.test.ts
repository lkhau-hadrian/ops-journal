// Ink that stays on its words (gh#190, docs/ink-at-every-size.md, piece 1): a mark hooks on the
// block it was drawn over and is placed by that block's box now. Full view gives back exactly
// what was drawn; a reflowed page keeps each mark on its block; a block that moved, was edited,
// or both is found again; one that's gone is a tick, never a mark over other words.
import assert from "node:assert/strict";
import test from "node:test";
import { cleanInk, placed, type Ink, type StrokePt } from "../doc-ink.ts";
import { PAGE, TINY, alike, anchorOn, blockAt, boundsOf, findBlock, fingerprint, isTiny, keyDist, placeOn, refind, spanOf, wantsWords, withWords, type BlockBox, type View } from "../ink-anchor.ts";

const FULL = 1038; // PAGE_W: the width every mark drawn so far was drawn at
const blk = (k: string, text: string, x: number, y: number, w: number, h: number, more: Partial<BlockBox> = {}): BlockBox => ({ k, t: fingerprint(text), q: text.slice(0, 80), x, y, w, h, lh: 24, ...more });
// A page as written, at full width: a heading, two paragraphs, a table row.
const H = blk("#a>h2:0", "Where things stand", 40, 30, 958, 40);
const P1 = blk("#a>p:0", "The NDA portal went to staging on Friday and Christen signed off on the intake form.", 40, 100, 958, 72);
const P2 = blk("#a>p:1", "Two things wait on Lannon: the Box folder and the reviewer rule for colleagues' matters.", 40, 200, 958, 72);
// A table row's opening words are its first cell: the ticket key, the row's identity (§2.1).
const row = (k: string, text: string, y: number) => blk(k, text, 40, y, 958, 36, { q: text.split(" ")[0] });
const ROW = row("#mc-tickets>table:0>tbody:0>tr:3", "ENTAPPS-292 My Legal Requests In progress 2 Dec", 320);
const FULLV: View = { top: 0, w: FULL, h: 600, blocks: [H, P1, P2, ROW] };
// The same page reflowed at the middle panel's width: every block narrower and taller, lower down.
const NARROW = 520;
const at520 = (b: BlockBox, y: number, h: number): BlockBox => ({ ...b, x: 20, y, w: 480, h });
const SMALLV: View = { top: 0, w: NARROW, h: 900, blocks: [at520(H, 20, 64), at520(P1, 110, 168), at520(P2, 300, 168), at520(ROW, 500, 110)] };

let n = 0;
const pen = (pts: [number, number][], more: Partial<Ink> = {}): Ink => ({ id: `p${n++}`, kind: "pen", s: "sec", pts: pts.map(([x, y]) => [x, y, 0.6] as StrokePt), color: "red", w: 3.2, z: 1, ...more } as Ink);
const one = (v: View) => (s: string) => (s === "sec" ? v : null);
const drawnOn = (i: Ink, v = FULLV) => anchorOn(i, v);
const mark = (i: Ink, v: View) => { const r = placeOn(i, one(v)); assert.ok(r && r.at === "mark", `placed as a mark, got ${JSON.stringify(r)}`); return r; };
const ptsOf = (i: Ink) => (i.kind === "pen" || i.kind === "hl" ? i.pts : []);
const within = (b: { x: number; y: number; w: number; h: number }, o: { x: number; y: number; w: number; h: number }) =>
  b.x >= o.x - 0.01 && b.y >= o.y - 0.01 && b.x + b.w <= o.x + o.w + 0.01 && b.y + b.h <= o.y + o.h + 0.01;

test("full view is exact: at the width a mark was drawn, every kind lands on the point he drew", () => {
  const marks: Ink[] = [
    pen([[120, 130], [160, 140], [210, 128]]),
    pen([[1010, 110], [1015, 260]]), // a bracket down the margin, over two paragraphs
    { id: "hl", kind: "hl", s: "sec", pts: [[60, 140, 0.5], [300, 141, 0.5]], color: "yellow", w: 18, z: 2 },
    { id: "st", kind: "sticky", s: "sec", box: { x: 700, y: 210, w: 240, h: 170 }, text: "ask Christen", color: "yellow", z: 3 },
    { id: "bx", kind: "rect", s: "sec", box: { x: 30, y: 90, w: 980, h: 190 }, text: "", color: "blue", z: 4 },
    { id: "ar", kind: "arrow", from: { s: "sec", x: 500, y: 140 }, to: { s: "sec", x: 520, y: 338 }, text: "", color: "ink", z: 5 },
  ];
  for (const i of marks) {
    const a = drawnOn(i);
    const r = mark(a, FULLV);
    assert.deepEqual(boundsOf(r.mark), boundsOf(placed(i, [{ id: "sec", top: 0, h: 600 }])!), `${i.kind} ${i.id}`);
    assert.equal(r.k, 1);
  }
});

test("full view is exact with the section lower in the column, as placed() puts it", () => {
  const i = drawnOn(pen([[120, 130], [210, 128]]));
  const r = mark(i, { ...FULLV, top: 1500 });
  assert.deepEqual(ptsOf(r.mark).map((p) => p[1]), [1630, 1628]);
});

test("a stroke over a paragraph at full width is over the same paragraph at 520 (AC-1)", () => {
  const i = drawnOn(pen([[300, 120], [420, 150], [520, 128], [610, 160]]));
  assert.equal(i.kind !== "arrow" && i.at?.k, P1.k);
  const r = mark(i, SMALLV);
  const p1 = SMALLV.blocks[1];
  assert.ok(within(boundsOf(r.mark), p1), `${JSON.stringify(boundsOf(r.mark))} inside ${JSON.stringify(p1)}`);
  // Never stretched: shrunk the same both ways, by the block's width.
  assert.ok(Math.abs(r.k - 480 / 958) < 1e-9);
  const b0 = boundsOf(i), b1 = boundsOf(r.mark);
  assert.ok(Math.abs(b1.w / b0.w - b1.h / b0.h) < 1e-9);
  // The pen's width follows; its pressure doesn't change.
  assert.ok(r.mark.kind === "pen" && Math.abs(r.mark.w - 3.2 * r.k) < 1e-9 && r.mark.pts.every((p) => p[2] === 0.6));
});

test("a mark drawn in the small view keeps its size in full view, on the same spot of its block", () => {
  const i = anchorOn(pen([[100, 150], [140, 160]]), SMALLV);
  assert.equal(i.kind !== "arrow" && i.lw, NARROW);
  const r = mark(i, FULLV);
  assert.equal(r.k, 1);
  const b = boundsOf(r.mark);
  assert.ok(Math.abs(b.w - 40) < 1e-9 && within(b, P1));
});

test("finding its block: unchanged, moved, edited, moved and edited, gone", () => {
  const at = { k: ROW.k, t: ROW.t, q: ROW.q, bx: ROW.x, by: ROW.y, bw: ROW.w, bh: ROW.h };
  assert.equal(findBlock(at, [H, P1, ROW])?.how, "same");
  // Re-sorted: the same row two places down.
  const moved = { ...ROW, k: "#mc-tickets>table:0>tbody:0>tr:5", y: 392 };
  assert.deepEqual(findBlock(at, [H, P1, row("#mc-tickets>table:0>tbody:0>tr:3", "ENTAPPS-301 NDA Portal Done", 320), moved]), { b: moved, how: "moved" });
  // Edited in place: the living summary rewrote its date.
  const edited = row(ROW.k, "ENTAPPS-292 My Legal Requests In progress 4 Dec", 320);
  assert.equal(findBlock(at, [H, edited])?.how, "edited");
  // Moved and edited: its state and date changed, and another ticket took its place.
  const both = row("#mc-tickets>table:0>tbody:0>tr:1", "ENTAPPS-292 My Legal Requests On staging 4 Dec", 250);
  assert.deepEqual(findBlock(at, [H, row(ROW.k, "ENTAPPS-999 Something else entirely", 320), both]), { b: both, how: "moved, edited" });
  // A paragraph moved and lightly edited: found by its opening words.
  const p2 = { k: P2.k, t: P2.t, q: P2.q, bx: P2.x, by: P2.y, bw: P2.w, bh: P2.h };
  const reworded = blk("#a>p:4", "Two things wait on Lannon: the Box folder and the reviewer rule for colleagues' NDA matters.", 40, 500, 958, 72);
  assert.equal(findBlock(p2, [H, P1, reworded])?.how, "moved, edited");
  // Gone: nothing like it is left.
  assert.equal(findBlock(at, [H, P1, P2]), null);
});

test("two blocks with the same words: the one nearest where it was", () => {
  const dash = (i: number) => blk(`#t>tbody:0>tr:${i}`, "— — —", 40, 40 * i, 958, 36);
  const at = { k: "#t>tbody:0>tr:4", t: fingerprint("— — —"), q: "— — —", bx: 40, by: 160, bw: 958, bh: 36 };
  assert.equal(findBlock(at, [dash(1), dash(5), dash(9)])?.b.k, "#t>tbody:0>tr:5");
  assert.ok(keyDist("#t>tbody:0>tr:4", "#t>tbody:0>tr:5") < keyDist("#t>tbody:0>tr:4", "#t>tbody:0>tr:9"));
});

test("a block that's gone is a tick by the nearest block left, never a mark over other words", () => {
  const i = drawnOn(pen([[300, 335], [420, 340]]));
  const r = placeOn(i, one({ ...FULLV, blocks: [H, P1, P2] }));
  assert.deepEqual(r && r.at === "tick" && { why: r.why, block: r.block, id: r.id }, { why: "gone", block: P2.k, id: i.id });
  // In the same table: the row next to it, whatever the y.
  const r5 = row("#mc-tickets>table:0>tbody:0>tr:4", "ENTAPPS-301 NDA Portal Done", 360);
  const t = placeOn(i, one({ ...SMALLV, blocks: [...SMALLV.blocks.slice(0, 3), r5] }));
  assert.equal(t && t.at === "tick" && t.block, r5.k);
  // A gone paragraph near the top ticks by the heading above it, on the reflowed page too.
  const j = drawnOn(pen([[300, 110], [420, 140]]));
  const u = placeOn(j, one({ ...SMALLV, blocks: [SMALLV.blocks[0], SMALLV.blocks[2]] }));
  assert.equal(u && u.at === "tick" && u.block, H.k);
});

test("the words under a mark are found again after an edit, nearest where they were", () => {
  const text = "Two things wait on Lannon: the Box folder and the reviewer rule. Lannon decides.";
  assert.deepEqual(refind(text, "lannon", 20), [19, 25]);
  assert.deepEqual(refind(text, "Lannon", 70), [65, 71]);
  assert.equal(refind(text, "quokka", 0), null);
  assert.equal(refind(text, "", 0), null);
});

test("an underline sits on its words: on one line it follows them, and full view is exact", () => {
  const i0 = pen([[200, 128], [330, 129]]);
  assert.ok(wantsWords(i0, P1), "1 line tall: an underline asks for its words");
  assert.ok(!wantsWords(pen([[200, 100], [330, 200]]), P1), "a big stroke doesn't");
  const rx = { x: 190, y: 104, w: 150, h: 24 };
  const i = withWords(drawnOn(i0), [22, 31], "staging o", rx);
  // Full view: the words are where they were.
  assert.deepEqual(ptsOf(mark(i, { ...FULLV, rects: { [i.id]: [rx] } }).mark), ptsOf(i0));
  // Reflowed: the words are now at (60, 160), the same size.
  const r = mark(i, { ...SMALLV, rects: { [i.id]: [{ x: 60, y: 160, w: 150, h: 24 }] } });
  assert.deepEqual(ptsOf(r.mark).map(([x, y]) => [x, y]), [[70, 184], [200, 185]]);
});

test("a highlight whose words now wrap is a band on each line's piece of them", () => {
  const i = withWords(drawnOn({ id: "hl2", kind: "hl", s: "sec", pts: [[60, 116, 0.5], [400, 116, 0.5]], color: "yellow", w: 18, z: 1 }), [0, 40], "The NDA portal went to staging on Friday", { x: 60, y: 104, w: 340, h: 24 });
  const r = mark(i, { ...SMALLV, rects: { hl2: [{ x: 20, y: 110, w: 470, h: 24 }, { x: 20, y: 134, w: 90, h: 24 }] } });
  assert.equal(r.bands?.length, 2);
  assert.deepEqual(r.bands![1].map(([x, y]) => [x, y]), [[20, 146], [110, 146]]);
  assert.ok(r.bands!.every((b, j) => b[0][1] > [110, 134][j] && b[0][1] < [134, 158][j]), "each band on its own line");
});

test("a bracket down two paragraphs stays as long as they are", () => {
  const i = drawnOn(pen([[1010, 110], [1012, 180], [1015, 262]]));
  assert.ok(i.kind === "pen" && i.at?.k === P1.k && i.end?.k === P2.k, "hooked on the first and last it spans");
  const r = mark(i, { ...SMALLV, w: 1038, blocks: SMALLV.blocks.map((b) => ({ ...b, w: 958, x: 40 })) });
  const b = boundsOf(r.mark), [p1, p2] = [SMALLV.blocks[1], SMALLV.blocks[2]];
  // Drawn from 10 into P1 to 62 into P2 (of 72 each): the same share of the taller paragraphs.
  assert.ok(Math.abs(b.y - (p1.y + (10 / 72) * p1.h)) < 1e-9, `top ${b.y}`);
  assert.ok(Math.abs(b.y + b.h - (p2.y + (62 / 72) * p2.h)) < 1e-9, `bottom ${b.y + b.h}`);
});

test("a box round two paragraphs keeps hugging them when they reflow", () => {
  const i = drawnOn({ id: "bx", kind: "rect", s: "sec", box: { x: 30, y: 90, w: 980, h: 190 }, text: "", color: "blue", z: 1 });
  assert.ok(i.kind === "rect" && i.at?.k === P1.k && i.end?.k === P2.k);
  const r = mark(i, SMALLV), b = boundsOf(r.mark), [p1, p2] = [SMALLV.blocks[1], SMALLV.blocks[2]];
  assert.ok(b.x < p1.x && b.y < p1.y && b.x + b.w > p2.x + p2.w && b.y + b.h > p2.y + p2.h, `${JSON.stringify(b)} round both`);
  assert.ok(b.x >= 0 && b.x + b.w <= NARROW, "and on the page");
});

test("which block a point hooks on: the innermost it's in, else the one beside it, else the nearest", () => {
  const card = blk("#c>div:0", "Decided card", 20, 400, 1000, 160), inner = blk("#c>div:0>p:0", "What was decided", 40, 420, 600, 40);
  assert.equal(blockAt({ x: 100, y: 430 }, [card, inner])?.k, inner.k);
  assert.equal(blockAt({ x: 900, y: 520 }, [card, inner])?.k, card.k, "in the card's padding: the card");
  assert.equal(blockAt({ x: 1020, y: 230 }, [H, P1, P2])?.k, P2.k, "in the margin: the block beside it");
  assert.equal(blockAt({ x: 500, y: 185 }, [H, P1, P2])?.k, P1.k, "in a gap: the nearest");
  assert.equal(spanOf(pen([[10, 10], [20, 12]]), [P1, P2]), null);
});

test("a page with no blocks: the mark hooks on the page and scales with it", () => {
  const i = anchorOn(pen([[100, 100], [200, 300]]), { w: FULL, h: 600, blocks: [] });
  assert.ok(i.kind === "pen" && i.at?.k === PAGE);
  const r = mark(i, { top: 0, w: 519, h: 300, blocks: [] });
  assert.deepEqual(boundsOf(r.mark), { x: 50, y: 50, w: 50, h: 100 });
});

test("a picture's mark scales with the picture, both ways", () => {
  const pic = blk("#s>figure:0>img:0", "", 40, 100, 900, 500, { pic: 1 });
  const i = drawnOn(pen([[400, 300], [460, 340]]), { ...FULLV, blocks: [pic] });
  const r = mark(i, { ...FULLV, blocks: [{ ...pic, w: 450, h: 250 }] });
  assert.equal(r.k, 0.5);
  assert.deepEqual(boundsOf(r.mark), { x: 40 + 180, y: 100 + 100, w: 30, h: 20 });
});

test("too small to read: handwriting and stickies tick below TINY; checks, highlights and boxes never do", () => {
  const writing = drawnOn(pen([[100, 110], [300, 160]])), check = drawnOn(pen([[100, 110], [110, 120]]));
  const note = drawnOn({ id: "st", kind: "sticky", s: "sec", box: { x: 100, y: 110, w: 240, h: 170 }, text: "x", color: "yellow", z: 1 });
  const hl = drawnOn({ id: "hl", kind: "hl", s: "sec", pts: [[60, 140, 0.5], [600, 140, 0.5]], color: "yellow", w: 18, z: 1 });
  const box = drawnOn({ id: "bx", kind: "rect", s: "sec", box: { x: 50, y: 105, w: 400, h: 60 }, text: "", color: "blue", z: 1 });
  assert.equal(TINY, 0.4);
  for (const i of [writing, note]) assert.ok(isTiny(i, 0.39) && !isTiny(i, 0.4), i.kind);
  for (const i of [check, hl, box]) assert.ok(!isTiny(i, 0.1), i.kind);
  // Shown at a third of their size: the writing is a tick on its block; the highlight is still drawn.
  const tiny: View = { ...SMALLV, f: 0.66 };
  const r = placeOn(writing, one(tiny));
  assert.deepEqual(r && r.at === "tick" && [r.why, r.block], ["tiny", P1.k]);
  assert.equal(placeOn(hl, one(tiny))?.at, "mark");
  // At the middle panel's default width (k ≈ 0.5 here, on screen 1:1) writing is drawn.
  assert.equal(placeOn(writing, one({ ...SMALLV, f: 1 }))?.at, "mark");
});

test("never off its page: a stroke is fitted in; margin writing with no room beside its block is a tick", () => {
  // Written in the right margin, beside P1, at full width.
  const margin = drawnOn(pen([[1000, 110], [1030, 120], [1036, 150]]));
  assert.equal(margin.kind === "pen" && margin.at?.k, P1.k);
  const tight: View = { ...SMALLV, w: 500, blocks: SMALLV.blocks.map((b) => ({ ...b, w: 480 })) };
  const r = placeOn(margin, one(tight));
  assert.deepEqual(r && r.at === "tick" && r.why, "margin");
  // Over the text, near its right edge: fitted onto the page.
  const edge = drawnOn(pen([[900, 120], [996, 150]]));
  const e = mark(edge, { ...SMALLV, w: 495 });
  const b = boundsOf(e.mark);
  assert.ok(b.x >= 0 && b.x + b.w <= 495 + 1e-9, JSON.stringify(b));
});

test("an arrow places each end by its own block, across two sections; a gone end is a tick", () => {
  const a: Ink = { id: "ar", kind: "arrow", from: { s: "one", x: 500, y: 140 }, to: { s: "two", x: 300, y: 230 }, text: "", color: "ink", z: 1 };
  const views: Record<string, View> = { one: { ...FULLV, top: 0 }, two: { ...FULLV, top: 1000 } };
  const hooked = anchorOn(anchorOn(a, views.one), views.one) as Extract<Ink, { kind: "arrow" }>;
  assert.equal(hooked.from.at?.k, P1.k);
  const now: Record<string, View> = { one: { ...SMALLV, top: 0 }, two: { ...SMALLV, top: 2000 } };
  const r = placeOn(hooked, (s) => now[s]);
  assert.ok(r?.at === "mark" && r.mark.kind === "arrow");
  if (r?.at === "mark" && r.mark.kind === "arrow") {
    assert.ok(within({ ...r.mark.from, w: 0, h: 0 }, SMALLV.blocks[1]));
    assert.ok(r.mark.to.y > 2000, "its other end on the other section");
  }
  const gone = placeOn(hooked, (s) => (s === "one" ? { ...SMALLV, blocks: [SMALLV.blocks[0]] } : now[s]));
  assert.deepEqual(gone && gone.at === "tick" && [gone.why, gone.s], ["gone", "one"]);
  assert.equal(placeOn(hooked, (s) => (s === "one" ? now.one : null)), null, "a section not on this view: neither is the arrow");
});

test("old ink (no block yet) is placed by its section, exactly as before", () => {
  const old: Ink = { id: "old", kind: "rect", s: "sec", box: { x: 208, y: 1123, w: 121, h: 120 }, text: "", color: "red", z: 1 };
  const r = mark(old, { ...SMALLV, top: 400 });
  assert.deepEqual(r.mark, placed(old, [{ id: "sec", top: 400, h: 900 }]));
  assert.equal(placeOn(old, () => null), null);
});

test("cleanInk keeps a good block, drops a bad one and keeps the mark", () => {
  const good = drawnOn(pen([[300, 120], [420, 150]]));
  const withW = withWords(good, [4, 12], "NDA portal", { x: 80, y: 104, w: 120, h: 24 });
  const [kept] = cleanInk([JSON.parse(JSON.stringify(withW))]);
  assert.deepEqual(kept, withW);
  const bads = [
    { ...good, at: { ...(good as { at: object }).at, k: "<script>" } },
    { ...good, at: { ...(good as { at: object }).at, t: "zz" } },
    { ...good, at: { ...(good as { at: object }).at, bw: 0 } },
    { ...good, at: { ...(good as { at: object }).at, by: "x" } },
    { ...good, at: "P1" },
  ];
  for (const b of bads) {
    const [c] = cleanInk([b]);
    assert.ok(c && c.kind === "pen" && !c.at && c.pts.length === 2, JSON.stringify(b).slice(0, 80));
  }
  // Bad words are dropped, the block kept; an end with no start is dropped.
  const [w] = cleanInk([{ ...withW, at: { ...(withW as { at: object }).at, r: [12, 4] } }]);
  assert.ok(w.kind === "pen" && w.at && !w.at.r && !w.at.w && !w.at.rx);
  const [e] = cleanInk([{ ...good, at: undefined, end: (good as { at: object }).at }]);
  assert.ok(e.kind === "pen" && !e.at && !e.end);
  // Long words are cut; an arrow's ends keep theirs.
  const [q] = cleanInk([{ ...good, at: { ...(good as { at: object }).at, q: "x".repeat(300) } }]);
  assert.equal(q.kind === "pen" && q.at?.q.length, 80);
  const arrow = anchorOn({ id: "a", kind: "arrow", from: { s: "sec", x: 500, y: 140 }, to: { s: "sec", x: 500, y: 230 }, text: "", color: "ink", z: 1 }, FULLV);
  assert.deepEqual(cleanInk([JSON.parse(JSON.stringify(arrow))])[0], arrow);
});

test("an old file reads as before: no block, no width, nothing added", () => {
  const raw = [{ id: "i_w7hzuy1g", kind: "pen", s: "where-things-stand", pts: [[297.7, 1154, 0.5], [236, 1210, 0.5]], color: "ink", w: 3.2, z: 1 },
    { id: "r1", kind: "rect", s: "where-things-stand", box: { x: 208, y: 1123, w: 121, h: 120 }, text: "", color: "red", z: 2 },
    { id: "a1", kind: "arrow", from: { s: "a", x: 1, y: 2 }, to: { s: "b", x: 3, y: 4 }, text: "", color: "ink", z: 3 }];
  assert.deepEqual(cleanInk(raw), raw);
});

test("the fingerprint and refind are self-contained: they run from their own source, as the frame's helper will carry them", () => {
  const f = new Function(`return (${fingerprint.toString()})`)() as typeof fingerprint;
  const g = new Function(`return (${refind.toString()})`)() as typeof refind;
  assert.equal(f("  Where   things\nstand "), fingerprint("where things stand"));
  assert.match(f("x"), /^[0-9a-f]{8}$/);
  assert.notEqual(fingerprint("32 done"), fingerprint("33 done"));
  assert.deepEqual(g("Ask Lannon first", "lannon", 0), [4, 10]);
  assert.equal(alike("ENTAPPS-292 My Legal Requests In progress 2 Dec", "ENTAPPS-292 My Legal Requests In progress 4 Dec"), 0.8);
});
