// Save as PDF (#124): the sections run on as one ribbon cut into pages. A short section shares a
// page with the one before, a tall picture is split rather than pushed, and no page but the last
// is left mostly empty.
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { paginate, pdfFolder, type Part } from "../doc-pdf.ts";

const H = 1343;
/** A page of text: a free row every 25px. */
const lines = (h: number): [number, number][] => Array.from({ length: Math.floor(h / 25) }, (_, k) => [k * 25 + 20, k * 25 + 25] as [number, number]);
const fill = (sheets: ReturnType<typeof paginate>) => sheets.map((s) => s.len / H);

test("a short section shares the page with the one before, a divider between them", () => {
  const parts: Part[] = [{ i: 0, h: 600, gaps: lines(600) }, { i: 1, h: 72, divider: true }, { i: 1, h: 400, gaps: lines(400) }];
  const sheets = paginate(parts, H);
  assert.equal(sheets.length, 1);
  assert.deepEqual(sheets[0].slices.map((s) => [s.i, !!s.divider, s.y]), [[0, false, 0], [1, true, 600], [1, false, 672]]);
});

test("ten pages' worth of text and pictures prints in ten pages, each page full", () => {
  // 13,101px, as "Never stop people short" measures: text, with pictures no row crosses at 2,071–3,400 and 6,000–7,300.
  const gaps = lines(13101).filter(([a]) => !(a > 2071 && a < 3400) && !(a > 6000 && a < 7300));
  const sheets = paginate([{ i: 0, h: 13101, gaps }], H);
  assert.equal(sheets.length, 10);
  assert.ok(fill(sheets).slice(0, -1).every((f) => f >= 0.875 && f <= 1.02), `every page but the last is at least seven-eighths full: ${fill(sheets).map((f) => f.toFixed(2))}`);
  assert.ok(sheets.every((s) => s.scale > 0.98 && s.scale <= 1), "a page holds at most 2% over its height, shrunk to fit");
  assert.equal(sheets.at(-1)!.slices[0].to, 13101, "nothing is left off the end");
  // The pages follow on from each other with no row printed twice or skipped.
  for (const [k, s] of sheets.entries()) assert.equal(s.slices[0].from, k ? sheets[k - 1].slices[0].to : 0);
});

test("a picture taller than what's left of the page is split, not pushed to the next page", () => {
  const sheets = paginate([{ i: 0, h: 3000, gaps: [[0, 20], [640, 660], [2980, 3000]] }], H); // text to 650, then one picture to 2,980
  assert.equal(sheets[0].len, H, "the first page is filled: the picture starts on it");
  assert.equal(sheets.length, 3);
});

test("a section that would start in a page's last quarter starts the next page; a divider is never cut from its section", () => {
  const parts: Part[] = [{ i: 0, h: 1100, gaps: lines(1100) }, { i: 1, h: 72, divider: true }, { i: 1, h: 2000, gaps: lines(2000) }];
  const sheets = paginate(parts, H);
  assert.equal(sheets[0].len, 1100);
  assert.deepEqual(sheets[1].slices.slice(0, 2).map((s) => [s.divider ?? false, s.y]), [[true, 0], [false, 72]]);
  // A divider that lands mid-page keeps at least the head of its section with it.
  const mid = paginate([{ i: 0, h: 1250 - 72, gaps: lines(1178) }, { i: 1, h: 72, divider: true }, { i: 1, h: 2000, gaps: lines(2000) }], H * 1);
  assert.ok(mid.every((s) => s.slices.at(-1)!.divider !== true), "no page ends on a divider");
});

test("a sliver left over goes on the last page, shrunk a little, not on a page of its own", () => {
  const h = H * 2 + 30;
  const sheets = paginate([{ i: 0, h, gaps: lines(h) }], H);
  assert.equal(sheets.length, 2);
  assert.ok(sheets[1].scale >= 0.95 && sheets[1].scale < 1);
});

test("a chapter's heading stays with its first entry: no page ends between the heading, the divider and the top of the section", () => {
  // The first section ends 85% down the page, then a chapter's heading, its first entry's divider, and the entry.
  const parts: Part[] = [{ i: 0, h: Math.round(H * 0.85), gaps: lines(Math.round(H * 0.85)) }, { i: 1, h: 96, divider: true }, { i: 2, h: 72, divider: true }, { i: 3, h: 2000, gaps: lines(2000) }];
  const sheets = paginate(parts, H);
  assert.deepEqual(sheets[0].slices.map((s) => s.i), [0], "the heading starts the next page");
  assert.deepEqual(sheets[1].slices.map((s) => [s.i, s.y]), [[1, 0], [2, 96], [3, 168]]);
  // Two empty chapters and the next one's heading stay together too.
  const run = paginate([{ i: 0, h: Math.round(H * 0.9), gaps: lines(Math.round(H * 0.9)) }, { i: 1, h: 96, divider: true }, { i: 2, h: 96, divider: true }, { i: 3, h: 96, divider: true }, { i: 4, h: 72, divider: true }, { i: 5, h: 900, gaps: lines(900) }], H);
  assert.deepEqual(run[1].slices.map((s) => s.i), [1, 2, 3, 4, 5]);
});

test("a doc's PDFs go to its department's reMarkable folder; Mission Control's beside its other reports", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rm-"));
  for (const d of ["EnterpriseApps", "Legal"]) fs.mkdirSync(path.join(root, d));
  assert.deepEqual(pdfFolder("mc", undefined, root), ["EnterpriseApps", "ops-journal"]);
  assert.deepEqual(pdfFolder("legal", undefined, root), ["Legal", "legal"]);
  assert.deepEqual(pdfFolder("legal", "ENTAPPS-313", root), ["Legal", "entapps-313"]);
  assert.deepEqual(pdfFolder("entapps", undefined, root), ["EnterpriseApps", "entapps"]);
});
