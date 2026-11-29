// The PDF places ink by block (gh#218, 190-10): each mark is printed on its block as this PDF lays
// the page out (the reader's place for it at 1038 px), not at the coordinates it was drawn at; one
// drawn in the middle panel lands on its words too; one whose words are gone isn't printed over
// others; without the page's blocks, and for ink from before blocks, a mark goes where it was drawn.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Ink } from "../doc-ink.ts";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-pdf-ink-"));
const { inkOverlay } = await import("../doc-pdf.ts");
const { anchorOn, fingerprint } = await import("../ink-anchor.ts");

const P = "The NDA portal went to staging on Friday and Christen signed off on the intake form.";
const blk = (k: string, text: string, x: number, y: number, w: number, h: number) => ({ k, t: fingerprint(text), q: text, x: x + 1, y, w, h, lh: 24 });
const drawnOn = { w: 1038, h: 900, blocks: [blk("main:0>p:0", P, 40, 100, 958, 48)] };
// The same page as the PDF lays it out: the mast's heading shows here (the reader hides it), so the paragraph is 200 px lower.
const printed = { top: 0, w: 1038, h: 1100, u: 1, f: 1, x0: 1, blocks: [blk("main:0>h1:0", "Where things stand", 40, 40, 958, 160), blk("main:0>p:0", P, 40, 300, 958, 48)] };
const box = (svg: string) => { const m = /<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/.exec(svg); return m ? m.slice(1).map(Number) : null; };

test("a box drawn round a paragraph is printed round it, where this PDF puts the paragraph", () => {
  const rect = anchorOn({ id: "r", kind: "rect", s: "sec", box: { x: 30, y: 90, w: 980, h: 70 }, text: "", color: "red", z: 1 }, drawnOn);
  const [x, y, w, h] = box(inkOverlay([rect], "sec", 1100, printed))!;
  assert.deepEqual([x, y, w, h], [29, 290, 980, 70], "200 px lower with its paragraph, its x moved to the page's own corner (past the rule)");
  assert.deepEqual(box(inkOverlay([rect], "sec", 1100)), [29, 90, 980, 70], "without the page's blocks: where it was drawn");
});

test("a note drawn in the middle panel prints on its paragraph, at the size it was drawn against it", () => {
  // Drawn on the paragraph laid out at 618 px (taller there), its corner a third of the way in.
  const panel = { w: 618, h: 1400, blocks: [blk("main:0>p:0", P, 20, 120, 578, 96)] };
  const note = anchorOn({ id: "n", kind: "sticky", s: "sec", box: { x: 21 + 578 / 3, y: 120 + 32, w: 240, h: 170 }, text: "ask Christen", color: "yellow", z: 1 }, panel);
  const out = inkOverlay([note], "sec", 1100, printed);
  const left = Number(/left:([\d.]+)px/.exec(out)![1]), top = Number(/top:([\d.]+)px/.exec(out)![1]);
  assert.ok(Math.abs(left - (40 + 958 / 3)) < 1, `${left}`);
  assert.ok(Math.abs(top - (300 + 16)) < 1, `${top}`);
});

test("a mark whose words are gone isn't printed over other words; ink from before blocks prints as drawn", () => {
  const pen = anchorOn({ id: "p", kind: "pen", s: "sec", pts: [[300, 120, 0.5], [420, 126, 0.5]], color: "ink", w: 3.2, z: 1 }, drawnOn);
  assert.equal(inkOverlay([pen], "sec", 1100, { ...printed, blocks: [printed.blocks[0]] }), "");
  const old: Ink = { id: "o", kind: "rect", s: "sec", box: { x: 208, y: 1123, w: 121, h: 120 }, text: "", color: "red", z: 2 };
  assert.deepEqual(box(inkOverlay([old], "sec", 1300, printed)), [207, 1123, 121, 120]);
  assert.equal(inkOverlay([pen], "other", 1100, printed), "", "another section's ink isn't on this page");
});

test("a strike-through whose words wrap in the PDF prints on both lines", () => {
  const strike: Ink = { id: "s", kind: "pen", s: "sec", pts: [[200, 112, 0.5], [500, 113, 0.5]], color: "red", w: 3.2, z: 1, lw: 1038,
    at: { k: "main:0>p:0", t: fingerprint(P), q: P, bx: 41, by: 100, bw: 958, bh: 48, r: [23, 50], w: "staging on Friday and Christen", rx: { x: 200, y: 100, w: 300, h: 24 } } };
  const out = inkOverlay([strike], "sec", 1100, { ...printed, rects: { s: [{ x: 800, y: 300, w: 190, h: 24 }, { x: 41, y: 324, w: 110, h: 24 }] } });
  assert.equal((out.match(/<path /g) ?? []).length, 2);
});
