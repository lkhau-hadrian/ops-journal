// The workshop on the flow map: an arrow pinned to a card stops at its border and follows it,
// notes are hit and moved and removed the way Excalidraw's are, and a bad file is cleaned.
import assert from "node:assert/strict";
import test from "node:test";
import { arrowEnds, clean, edgePoint, hit, moved, removed, type Resolve, type Shape } from "../sketch.ts";

const card = { box: { x: 0, y: 0, w: 200, h: 100 }, shape: "rect" as const };
const resolve: Resolve = (id) => (id === "mgr:ENTAPPS-471" ? card : null);

test("an arrow pinned to a card meets the card's border, aimed at its other end", () => {
  const a: Shape = { id: "a", kind: "arrow", from: { at: { x: 500, y: 50 } }, to: { to: "mgr:ENTAPPS-471" }, text: "", color: "grey", z: 1 };
  const [p, q] = arrowEnds(a, resolve)!;
  assert.deepEqual(p, { x: 500, y: 50 });
  assert.equal(Math.round(q.x), 206, "the right edge plus the gap");
  assert.equal(Math.round(q.y), 50);
  // The card moves: the arrow follows it.
  const moving: Resolve = () => ({ box: { x: 0, y: 300, w: 200, h: 100 }, shape: "rect" });
  const q2 = arrowEnds(a, moving)![1];
  assert.ok(q2.y > 280 && q2.y < 300, `meets the moved card's top border, coming from above: ${q2.y}`);
  // The card leaves the map: the arrow isn't drawn.
  assert.equal(arrowEnds(a, () => null), null);
});

test("an ellipse and a diamond meet their own outline, not their box", () => {
  const b = { x: 0, y: 0, w: 200, h: 100 };
  assert.equal(Math.round(edgePoint(b, { x: 1000, y: 50 }, "ellipse", 0).x), 200);
  const d = edgePoint(b, { x: 1000, y: 1000 }, "diamond", 0);
  assert.ok(d.x < 200 && d.y < 100, "a diagonal meets the diamond inside its box's corner");
});

test("hit finds the topmost note; moving a note moves its free arrow ends, never its pins", () => {
  const s1: Shape = { id: "s1", kind: "sticky", box: { x: 0, y: 0, w: 100, h: 100 }, text: "", color: "yellow", z: 1 };
  const s2: Shape = { id: "s2", kind: "rect", box: { x: 50, y: 50, w: 100, h: 100 }, text: "", color: "blue", z: 2 };
  assert.equal(hit([s1, s2], { x: 60, y: 60 }, resolve)!.id, "s2");
  assert.equal(hit([s1, s2], { x: 10, y: 10 }, resolve)!.id, "s1");
  assert.equal(hit([s1, s2], { x: 400, y: 400 }, resolve), null);
  const a: Shape = { id: "a", kind: "arrow", from: { at: { x: 0, y: 0 } }, to: { to: "s1" }, text: "", color: "grey", z: 3 };
  const m = moved(a, 10, 20) as Extract<Shape, { kind: "arrow" }>;
  assert.deepEqual(m.from, { at: { x: 10, y: 20 } });
  assert.deepEqual(m.to, { to: "s1" });
});

test("deleting a note leaves an arrow that pointed at it where it was, unpinned", () => {
  const s1: Shape = { id: "s1", kind: "sticky", box: { x: 0, y: 0, w: 100, h: 100 }, text: "", color: "yellow", z: 1 };
  const a: Shape = { id: "a", kind: "arrow", from: { at: { x: 300, y: 50 } }, to: { to: "s1" }, text: "", color: "grey", z: 2 };
  const r: Resolve = (id) => (id === "s1" ? { box: s1.box, shape: "rect" } : null);
  const out = removed([s1, a], new Set(["s1"]), r);
  assert.equal(out.length, 1);
  assert.deepEqual((out[0] as Extract<Shape, { kind: "arrow" }>).to, { at: { x: 50, y: 50 } });
});

test("a saved board is cleaned: junk dropped, colours and sizes kept in range", () => {
  const out = clean([
    { id: "ok", kind: "sticky", box: { x: 1, y: 2, w: 5, h: 300 }, text: "Ask Kris", color: "neon", z: 1 },
    { kind: "pen", pts: [{ x: 0, y: 0 }] },
    { kind: "arrow", from: { at: { x: 0, y: 0 } }, to: { to: "mgr:X-1" } },
    { kind: "rocket" }, null, "x",
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].color, "yellow");
  assert.equal((out[0] as { box: { w: number } }).box.w, 20);
  assert.equal(out[1].kind, "arrow");
  assert.deepEqual(clean("nope"), []);
});
