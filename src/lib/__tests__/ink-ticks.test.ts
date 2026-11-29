// Marks too small to read become margin ticks (gh#214, 190-5): in a narrow middle panel a note
// drawn at full width is a tick with a count on its block; marks on one block share one tick; one
// whose words are gone is a hollow tick on the block before (never read as a note on the next);
// "Put it here" hooks it on that block and it's drawn again.
import assert from "node:assert/strict";
import test from "node:test";
import type { Ink } from "../doc-ink.ts";
import { TINY, anchorOn, fingerprint, placeAll, putOn, tickSpots, type BlockBox, type PageView } from "../ink-anchor.ts";

const blk = (k: string, text: string, x: number, y: number, w: number, h: number): BlockBox => ({ k, t: fingerprint(text), q: text, x: x + 1, y, w, h, lh: 24 });
const P1 = "The NDA portal went to staging on Friday.", P2 = "Two things wait on Lannon: the Box folder and the reviewer rule.";
const full: PageView = { top: 0, w: 1038, h: 600, u: 1, f: 1, x0: 1, ready: true, blocks: [blk("main:0>p:0", P1, 40, 80, 958, 48), blk("main:0>p:1", P2, 40, 160, 958, 48)] };
// A 420 px pane: the column at 0.385, each page laid out at 400 px, its paragraphs 360 wide.
const narrow = (blocks = [blk("main:0>p:0", P1, 20, 60, 360, 96), blk("main:0>p:1", P2, 20, 180, 360, 120)]): PageView => ({ top: 500, w: 400, h: 900, u: 1 / 0.385, f: 1, x0: 1, ready: true, blocks });
const one = (v: PageView) => (s: string) => (s === "sec" ? v : null);
const note = (id: string, x: number, y: number, z = 1): Ink => anchorOn({ id, kind: "sticky", s: "sec", box: { x, y, w: 240, h: 170 }, text: "ask Christen", color: "yellow", z }, full);
const pen = (id: string, pts: [number, number][], z = 1): Ink => anchorOn({ id, kind: "pen", s: "sec", pts: pts.map(([x, y]) => [x, y, 0.5]), color: "red", w: 3.2, z }, full);

test("in a 420 px panel a note drawn at full width is a tick with a count, not a note too small to read", () => {
  const n = note("n1", 600, 90);
  const r = placeAll([n], one(narrow()));
  assert.ok(360 / 958 < TINY, "its paragraph is 360 of 958: under 0.4 of the size it was drawn");
  assert.deepEqual(r.marks, []);
  assert.deepEqual(r.ticks, [{ id: "n1", s: "sec", block: "main:0>p:0", why: "tiny" }]);
  // At full width it's the note it was.
  assert.equal(placeAll([n], one(full)).marks.length, 1);
});

test("marks on one block share one tick at its right edge, newest first; a small check is never a tick", () => {
  const shapes = [note("old", 600, 90, 1), note("new", 300, 100, 5), pen("check", [[100, 90], [108, 100]], 3)];
  const v = narrow(), r = placeAll(shapes, one(v));
  assert.deepEqual(r.marks.map((m) => m.id), ["check"], "a check stays drawn, small");
  const [sp] = tickSpots(r.ticks, shapes, one(v));
  assert.deepEqual(sp.ids, ["new", "old"]);
  assert.equal(sp.hollow, false);
  // At the paragraph's right edge, the middle of its first line, in the column.
  assert.ok(Math.abs(sp.x - (1 + 380 / 0.385)) < 1e-6, `${sp.x}`);
  assert.ok(Math.abs(sp.y - (500 + 72 / 0.385)) < 1e-6, `${sp.y}`);
});

test("a mark whose words are gone is a hollow tick on the block before, beside any solid one there", () => {
  const onP2 = pen("p2", [[300, 170], [420, 200]], 2), small = note("n", 600, 90, 1);
  const v = narrow([blk("main:0>p:0", P1, 20, 60, 360, 96), blk("main:0>p:7", "Something else entirely now.", 20, 180, 360, 120)]);
  const r = placeAll([onP2, small], one(v));
  assert.deepEqual(r.ticks.map((t) => [t.id, t.why, t.block]).sort(), [["n", "tiny", "main:0>p:0"], ["p2", "gone", "main:0>p:0"]]);
  const spots = tickSpots(r.ticks, [onP2, small], one(v));
  const hollow = spots.find((x) => x.hollow)!, solid = spots.find((x) => !x.hollow)!;
  assert.equal(hollow.block, "main:0>p:0", "the block before where it was, not the one after");
  assert.ok(hollow.beside && !solid.beside, "side by side on that block");
  assert.equal(r.hidden, 2);
});

test("Put it here hooks the mark on the tick's block, its words forgotten, and it's drawn again", () => {
  const onP2 = pen("p2", [[300, 170], [420, 200]], 2);
  const withWords = { ...onP2, at: { ...(onP2 as { at: object }).at, r: [0, 3], w: "Two", rx: { x: 41, y: 160, w: 30, h: 24 } } } as Ink;
  const gone: PageView = { ...full, blocks: [full.blocks[0]] };
  assert.equal(placeAll([withWords], one(gone)).ticks[0].why, "gone");
  const put = putOn(withWords, gone.blocks[0]);
  assert.ok(put.kind === "pen" && put.at?.k === "main:0>p:0" && !put.at.r && !put.at.w && !put.at.rx);
  const r = placeAll([put], one(gone));
  assert.equal(r.marks.length, 1);
  assert.equal(r.ticks.length, 0);
});

test("a tick with no block to sit on goes at its page's top right", () => {
  const n = note("n1", 600, 90);
  const bare: PageView = { ...narrow([]), blocks: [] };
  const [sp] = tickSpots([{ id: "n1", s: "sec", block: null, why: "gone" }], [n], one(bare));
  assert.ok(Math.abs(sp.x - (1 + 400 / 0.385)) < 1e-6 && Math.abs(sp.y - (500 + 12 / 0.385)) < 1e-6);
});
