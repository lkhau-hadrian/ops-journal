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

// A sticky tied to a director or a project manager (#128).
import { besideCard, tieAt, type TieCard } from "../sketch.ts";
const legal: TieCard = { id: "dir:legal", box: { x: 0, y: 0, w: 320, h: 112 }, tag: { dept: "legal", project: null } };
const nda: TieCard = { id: "proj:ENTAPPS-313", box: { x: 0, y: 200, w: 280, h: 100 }, tag: { dept: "legal", project: "ENTAPPS-313" } };

test("a note dropped within one card-width of a card ties to it; farther off it doesn't", () => {
  assert.equal(tieAt({ x: 300, y: 220, w: 200, h: 160 }, [legal, nda])?.id, "proj:ENTAPPS-313");
  assert.equal(tieAt({ x: 340, y: -20, w: 200, h: 60 }, [legal, nda])?.id, "dir:legal");
  assert.equal(tieAt({ x: 900, y: 220, w: 200, h: 160 }, [legal, nda]), null);
  // Between two project managers, overlapping the next one: the card nearer its centre wins.
  const rfpo: TieCard = { id: "proj:ENTAPPS-508", box: { x: 460, y: 200, w: 280, h: 100 }, tag: { dept: "legal", project: "ENTAPPS-508" } };
  assert.equal(tieAt({ x: 250, y: 170, w: 220, h: 160 }, [legal, nda, rfpo])?.id, "proj:ENTAPPS-313");
});

test("a note's tie and its doc link survive the store; a bad tie is dropped", () => {
  const [a, b] = clean([
    { id: "n1", kind: "sticky", box: { x: 0, y: 0, w: 200, h: 160 }, text: "x", color: "yellow", z: 1, tag: { dept: "legal", project: "ENTAPPS-313", topic: "NDA Portal" }, doc: { dept: "legal", doc: "entapps-313", section: "2026-11-19-x" } },
    { id: "n2", kind: "sticky", box: { x: 0, y: 0, w: 200, h: 160 }, text: "y", color: "yellow", z: 2, tag: { dept: "../etc", project: null } },
  ]);
  assert.deepEqual("tag" in a && a.tag, { dept: "legal", project: "ENTAPPS-313", topic: "NDA Portal" });
  assert.deepEqual("doc" in a && a.doc, { dept: "legal", doc: "entapps-313", section: "2026-11-19-x" });
  assert.equal("tag" in b && b.tag, false);
});

test("a note added beside a card sits right of it, below any note already there", () => {
  const first = besideCard(legal.box, []);
  assert.equal(first.x, 344);
  const second = besideCard(legal.box, [{ id: "n", kind: "sticky", box: first, text: "", color: "yellow", z: 1 }]);
  assert.ok(second.y >= first.y + first.h);
});

// The connector is the tie (#128, 2:14 pm): an arrow between a sticky and a card ties it, a chain belongs to the same card.
import { tiedByArrows } from "../sketch.ts";
const tags: Record<string, { dept: string; project: string | null }> = { "dir:legal": { dept: "legal", project: null }, "proj:ENTAPPS-313": { dept: "legal", project: "ENTAPPS-313" } };
const tagOf = (id: string) => tags[id] ?? null;
const note = (id: string, extra = {}): Shape => ({ id, kind: "sticky", box: { x: 0, y: 0, w: 200, h: 160 }, text: id, color: "yellow", z: 1, ...extra });
const arrow = (id: string, from: string, to: string, z = 5): Shape => ({ id, kind: "arrow", from: { to: from }, to: { to }, text: "", color: "grey", z });

test("an arrow from a sticky to a card ties it, either way round; moving the end changes it; deleting it unties", () => {
  let b = tiedByArrows([note("n"), arrow("a", "n", "dir:legal")], tagOf);
  assert.deepEqual((b[0] as { tag?: unknown }).tag, { dept: "legal", project: null, seat: "dir:legal" });
  assert.deepEqual((tiedByArrows([note("n"), arrow("a", "dir:legal", "n")], tagOf)[0] as { tag?: unknown }).tag, { dept: "legal", project: null, seat: "dir:legal" });
  const moved2 = tiedByArrows([b[0], arrow("a", "n", "proj:ENTAPPS-313")], tagOf, b);
  assert.deepEqual((moved2[0] as { tag?: unknown }).tag, { dept: "legal", project: "ENTAPPS-313", seat: "proj:ENTAPPS-313" });
  const gone = tiedByArrows([moved2[0]], tagOf, moved2);
  assert.equal((gone[0] as { tag?: unknown }).tag, undefined);
  // A note with a tie and no connector at all (an older board) keeps it.
  const old = [note("o", { tag: { dept: "legal", project: null } })];
  assert.equal(tiedByArrows(old, tagOf), old);
});

test("a note connected to a tied note belongs to the same card", () => {
  const b = tiedByArrows([note("n1"), note("n2"), arrow("a", "n1", "proj:ENTAPPS-313"), arrow("b", "n2", "n1")], tagOf);
  assert.deepEqual((b[1] as { tag?: unknown }).tag, { dept: "legal", project: "ENTAPPS-313", seat: "proj:ENTAPPS-313" });
});
