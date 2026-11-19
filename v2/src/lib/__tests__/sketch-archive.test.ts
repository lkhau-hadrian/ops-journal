// Saved boards: putting a board away writes one file with every note, and bringing it back
// puts each one where it was.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { archiveBoard, listBoards, readBoard } from "../sketch-archive.ts";
import type { Shape } from "../sketch.ts";

// 20 shapes like the 18 Nov board: 12 stickies, 5 boxes, 3 arrows (one pinned to a card).
const board = (): Shape[] => [
  ...Array.from({ length: 12 }, (_, i): Shape => ({ id: `n${i}`, kind: "sticky", box: { x: -2778.16 + i * 400, y: 274.34, w: 251.37, h: 191.25 }, text: `Note ${i}\n- a line`, color: "yellow", z: i })),
  ...Array.from({ length: 5 }, (_, i): Shape => ({ id: `b${i}`, kind: "rect", box: { x: -988.9 + i * 600, y: -948.09, w: 358.79, h: 191.46 }, text: `Box ${i}`, color: "blue", z: 12 + i })),
  { id: "a0", kind: "arrow", from: { to: "b0" }, to: { to: "b1" }, text: "", color: "blue", z: 17 },
  { id: "a1", kind: "arrow", from: { at: { x: 36.23, y: -856.6 } }, to: { at: { x: 316.21, y: -900.06 } }, text: "then", color: "blue", z: 18 },
  { id: "a2", kind: "arrow", from: { to: "n0" }, to: { to: "mgr:ENTAPPS-471" }, text: "", color: "grey", z: 19 },
];

test("putting a board of 20 away writes one file with all 20, and its notes' text as markdown", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sketch-archive-"));
  const out = archiveBoard(dir, board(), new Date(2026, 10, 18, 20, 15));
  assert.deepEqual(out, { name: "2026-11-18-2015", count: 20 });
  assert.deepEqual(fs.readdirSync(dir).sort(), ["2026-11-18-2015.json", "2026-11-18-2015.md"]);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "2026-11-18-2015.json"), "utf8")) as { shapes: Shape[] };
  assert.equal(saved.shapes.length, 20);
  const md = fs.readFileSync(path.join(dir, "2026-11-18-2015.md"), "utf8");
  assert.match(md, /^# Flow map notes, saved 2026-11-18-2015/);
  assert.equal(md.match(/^## Note$/gm)?.length, 12);
  assert.equal(md.match(/^## Box$/gm)?.length, 5);
  assert.ok(md.includes("Note 3\n- a line"));
  // A second board in the same minute never overwrites the first.
  assert.equal(archiveBoard(dir, board().slice(0, 3), new Date(2026, 10, 18, 20, 15)).name, "2026-11-18-2015-2");
});

test("bringing a saved board back puts every note, box and arrow where it was", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sketch-archive-"));
  const { name } = archiveBoard(dir, board(), new Date(2026, 10, 18, 20, 15));
  assert.deepEqual(readBoard(dir, name), board());
  assert.equal(readBoard(dir, "../sketch"), null, "only a board's own name reads a file");
  assert.equal(readBoard(dir, "2026-01-01-0000"), null);
});

test("saved boards list newest first, with how many notes each had", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sketch-archive-"));
  archiveBoard(dir, board(), new Date(2026, 10, 18, 20, 15));
  archiveBoard(dir, board().slice(12, 14), new Date(2026, 10, 19, 9, 5));
  fs.writeFileSync(path.join(dir, "notes.json"), "{}");
  const list = listBoards(dir);
  assert.deepEqual(list.map((b) => [b.name, b.at, b.count, b.notes]), [["2026-11-19-0905", "2026-11-19T09:05", 2, 0], ["2026-11-18-2015", "2026-11-18T20:15", 20, 12]]);
  assert.equal(list[1].first, "Note 0");
  assert.deepEqual(listBoards(path.join(dir, "none")), []);
});
