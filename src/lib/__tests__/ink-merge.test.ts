// Ink is never lost when the doc is open in two places (#204, F1 of #190): each save is merged by
// mark into the file. Marks drawn elsewhere stay, one erased stays erased however stale the
// other view, a view sending back the copy it loaded never undoes an edit made elsewhere, and a
// save with no base (a page open from before) only adds.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Ink } from "../doc-ink.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-ink-merge-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs"); // never ~/.ops/docs
const docs = await import("../docs.ts");
const { mergeInk, takeMerged, withForeign } = await import("../doc-ink.ts");

const page = (h1: string) => `<!doctype html><html><head><title>${h1}</title></head><body><h1>${h1}</h1><p>Body.</p></body></html>`;
let n = 0;
const fresh = () => {
  const name = `merge-${n++}`, { doc } = docs.newDoc("legal", { name });
  docs.appendSection("legal", { doc: name, title: "One", html: page("One"), chapter: "changes" });
  return { id: doc.id, sid: docs.readDoc("legal", doc.id)!.sections[0].id };
};
const pen = (id: string, sid: string, x = 10): Ink => ({ id, kind: "pen", s: sid, pts: [[x, 10, 0.5], [x + 10, 20, 0.5]], color: "ink", w: 3, z: 1 });
const note = (id: string, sid: string, text: string): Ink => ({ id, kind: "sticky", s: sid, box: { x: 100, y: 100, w: 240, h: 170 }, text, color: "yellow", z: 2 });
const ids = (l: Ink[]) => l.map((i) => i.id).sort();
const log = (doc: string) => fs.readFileSync(path.join(docs.docDir("legal", doc), "ink.log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { rev: number; added: Ink[]; changed: Ink[]; removed: string[] });
/** A doc at rev 3: m0 drawn, then two more saves. */
const atRev3 = () => {
  const d = fresh();
  docs.saveInk("legal", d.id, [pen("m0", d.sid)], { base: 0 });
  docs.saveInk("legal", d.id, [pen("m0", d.sid), note("n0", d.sid, "first")], { base: 1 });
  docs.saveInk("legal", d.id, [pen("m0", d.sid), note("n0", d.sid, "ask Christen")], { base: 2 });
  const r = docs.readInk("legal", d.id);
  assert.equal(r.rev, 3);
  return { ...d, shapes: r.shapes };
};

test("A and B both load rev 3; A adds m1, B adds m2: the file holds both at rev 5, logged as two adds", () => {
  const d = atRev3();
  const a = docs.saveInk("legal", d.id, [...d.shapes, pen("m1", d.sid, 200)], { base: 3, removed: [] });
  const b = docs.saveInk("legal", d.id, [...d.shapes, pen("m2", d.sid, 400)], { base: 3, removed: [] });
  assert.equal(a.rev, 4);
  assert.equal(b.rev, 5);
  assert.deepEqual(ids(b.shapes), ["m0", "m1", "m2", "n0"], "B gets A's mark back in the merged set");
  assert.deepEqual(ids(docs.readInk("legal", d.id).shapes), ["m0", "m1", "m2", "n0"]);
  const tail = log(d.id).slice(-2);
  assert.deepEqual(tail.map((e) => [e.rev, ids(e.added), e.removed]), [[4, ["m1"], []], [5, ["m2"], []]]);
});

test("A erases m0; B, still holding m0 at base 3, saves: m0 stays gone", () => {
  const d = atRev3();
  docs.saveInk("legal", d.id, d.shapes.filter((i) => i.id !== "m0"), { base: 3, removed: ["m0"] });
  const b = docs.saveInk("legal", d.id, [...d.shapes, pen("m2", d.sid, 400)], { base: 3, removed: [] });
  assert.deepEqual(ids(b.shapes), ["m2", "n0"]);
  assert.ok(log(d.id).every((e) => !e.added.some((i) => i.id === "m0") || e.rev === 1), "never added back");
  // Nor by a page with no base, which holds every mark it ever loaded.
  docs.saveInk("legal", d.id, d.shapes);
  assert.ok(!docs.readInk("legal", d.id).shapes.some((i) => i.id === "m0"));
});

test("a save with no base that leaves everything out removes nothing; it can still add", () => {
  const d = atRev3();
  assert.equal(docs.saveInk("legal", d.id, []).rev, 3, "nothing changed, nothing logged");
  assert.equal(docs.saveInk("legal", d.id, [], { removed: ["m0", "n0"] }).rev, 3, "no base: what it says it erased stays");
  assert.equal(docs.saveInk("legal", d.id, [], { base: 99, removed: ["m0"] }).rev, 3, "a base the file never had is no base");
  const r = docs.saveInk("legal", d.id, [pen("m9", d.sid)]);
  assert.deepEqual(ids(r.shapes), ["m0", "m9", "n0"]);
});

test("a view sending back the note it loaded never undoes the edit made elsewhere; changed on both sides, the view's wins", () => {
  const d = atRev3();
  const edited = note("n0", d.sid, "ask Christen about the quokka clause");
  docs.saveInk("legal", d.id, [d.shapes[0], edited], { base: 3 }); // A edits the note: rev 4
  docs.saveInk("legal", d.id, [...d.shapes, pen("m2", d.sid)], { base: 3 }); // B, untouched copy at base 3
  assert.equal((docs.readInk("legal", d.id).shapes.find((i) => i.id === "n0") as { text: string }).text, "ask Christen about the quokka clause");
  // B writes in the note too: both changed it, B's wins.
  docs.saveInk("legal", d.id, [d.shapes[0], note("n0", d.sid, "B's words"), pen("m2", d.sid)], { base: 3 });
  assert.equal((docs.readInk("legal", d.id).shapes.find((i) => i.id === "n0") as { text: string }).text, "B's words");
  // A page with no base sending a stale copy: the newer text stays. A real edit from it lands.
  docs.saveInk("legal", d.id, d.shapes);
  assert.equal((docs.readInk("legal", d.id).shapes.find((i) => i.id === "n0") as { text: string }).text, "B's words");
  docs.saveInk("legal", d.id, [note("n0", d.sid, "from the old page")]);
  assert.equal((docs.readInk("legal", d.id).shapes.find((i) => i.id === "n0") as { text: string }).text, "from the old page");
});

test("an undo back to an older version is a change, not a stale copy", () => {
  const d = atRev3();
  const r = docs.saveInk("legal", d.id, [d.shapes[0], note("n0", d.sid, "typo")], { base: 3 });
  // The same view undoes, back to the note as it was at rev 3 (a version the log has).
  docs.saveInk("legal", d.id, d.shapes, { base: r.rev });
  assert.equal((docs.readInk("legal", d.id).shapes.find((i) => i.id === "n0") as { text: string }).text, "ask Christen");
});

test("mergeInk, alone: kept, erased, removed since base, new", () => {
  const f = [pen("a", "s"), pen("b", "s"), pen("c", "s")];
  const since = { removed: new Set(["c"]), loaded: () => false };
  assert.deepEqual(ids(mergeInk(f, [pen("a", "s"), pen("c", "s"), pen("d", "s")], 3, since, ["b"])), ["a", "c", "d"], "c is in the file: kept; b erased; d new");
  assert.deepEqual(ids(mergeInk([pen("a", "s")], [pen("c", "s")], 3, since)), ["a"], "c was removed since base: not brought back");
  assert.deepEqual(ids(mergeInk(f, [], null, { removed: new Set(), loaded: () => false }, ["a", "b"])), ["a", "b", "c"], "no base erases nothing");
});

test("takeMerged: what the view drew, changed or erased while its save was out stays on top", () => {
  const sent = [pen("a", "s"), pen("b", "s")];
  const now = [pen("a", "s", 50), pen("c", "s")]; // since sending: a moved, b erased, c drawn
  const merged = [pen("a", "s"), pen("b", "s"), pen("x", "s")]; // x: from the other view
  assert.deepEqual(takeMerged(merged, sent, now), [pen("a", "s", 50), pen("x", "s"), pen("c", "s")]);
  assert.deepEqual(takeMerged([pen("x", "s")], sent, sent), [pen("x", "s")], "a and b were erased elsewhere: gone here too");
});

test("withForeign: undo can't take away a mark from elsewhere, nor bring back one erased elsewhere", () => {
  const step = [pen("a", "s"), pen("g", "s")], now = [pen("a", "s", 50), pen("x", "s")];
  assert.deepEqual(withForeign(step, now, new Set(["x"]), new Set(["g"])), [pen("a", "s"), pen("x", "s")]);
  assert.deepEqual(withForeign([pen("x", "s", 9)], now, new Set(["x"]), new Set()), [pen("x", "s", 9)], "a foreign mark in the step: the step's version");
});
