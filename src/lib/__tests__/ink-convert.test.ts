// Old ink converts (gh#213, 190-4): each mark from before blocks is hooked on the blocks of the
// page it was drawn on, so on that page it's placed within 0.5 px of where placed() put it; the
// first save that converts keeps ink.json as ink.pre-190.json, once; no stored page changes.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Ink } from "../doc-ink.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-ink-convert-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs"); // never ~/.ops/docs
const docs = await import("../docs.ts");
const { placed } = await import("../doc-ink.ts");
const { convertOld, fingerprint, placeOn } = await import("../ink-anchor.ts");

const page = (h1: string, p: string) => `<!doctype html><html><head><title>${h1}</title></head><body><h1>${h1}</h1><p>${p}</p></body></html>`;
let n = 0;
const fresh = () => {
  const name = `conv-${n++}`;
  docs.newDoc("legal", { name });
  const a = docs.appendSection("legal", { doc: name, title: "One", html: page("One", "First words."), chapter: "changes" });
  return { id: a.doc.id, sid: a.section.id };
};
const pen = (id: string, s: string, pts: [number, number][]): Ink => ({ id, kind: "pen", s, pts: pts.map(([x, y]) => [x, y, 0.5] as [number, number, number]), color: "ink", w: 3.2, z: 1 });
const hashes = (doc: string) => {
  const out: Record<string, string> = {}, root = path.join(docs.docDir("legal", doc), "s");
  for (const s of fs.readdirSync(root)) for (const f of fs.readdirSync(path.join(root, s))) out[`${s}/${f}`] = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, s, f))).digest("hex");
  return out;
};

test("drawnOn: the version a mark was drawn on, and how its page was shown then", () => {
  docs.readFrom(); // pages were shown for reading from before this doc (kept once, the first time it's asked)
  const d = fresh();
  docs.saveInk("legal", d.id, [pen("now", d.sid, [[10, 10], [20, 20]])], { base: 0 }); // drawn on v1, shown for reading
  assert.deepEqual(docs.drawnOn("legal", d.id).map((x) => [x.id, x.v, x.as]), [["now", 1, "read"]], "drawn since pages were shown for reading: measured for reading");
  docs.editSection("legal", d.id, d.sid, page("One", "First words, rewritten."), "edit"); // v2 since
  // A mark from before pages were shown for reading: in the log with an earlier time.
  const from = docs.readFrom(), early = new Date(Date.parse(from) - 86_400_000).toISOString();
  const dir = docs.docDir("legal", d.id);
  fs.appendFileSync(path.join(dir, "ink.log.jsonl"), JSON.stringify({ rev: 0, at: early, added: [pen("old", d.sid, [[5, 5], [6, 6]])] }) + "\n");
  const ink = docs.readInk("legal", d.id);
  fs.writeFileSync(path.join(dir, "ink.json"), JSON.stringify({ rev: ink.rev, shapes: [...ink.shapes, pen("old", d.sid, [[5, 5], [6, 6]]), pen("unlogged", d.sid, [[7, 7], [8, 8]]), { id: "hooked", kind: "pen", s: d.sid, pts: [[1, 1, 0.5], [2, 2, 0.5]], color: "ink", w: 3, z: 1, at: { k: "p:0", t: fingerprint("x"), q: "x", bx: 0, by: 0, bw: 10, bh: 10 } }] }));
  const got = docs.drawnOn("legal", d.id);
  assert.deepEqual(got.map((x) => [x.id, x.v]), [["now", 1], ["old", 1], ["unlogged", 2]], "the version then; with no record, the page as it is; a hooked mark isn't listed");
  // The section now carries ink from before reading, so it's kept as written, and so was "now" when drawn on it.
  assert.ok(got.every((x) => x.as === "written"));
});

test("a converted mark lands within 0.5 px of where placed() put it, every kind, on the page it was drawn on", () => {
  const B = (k: string, text: string, x: number, y: number, w: number, h: number) => ({ k, t: fingerprint(text), q: text, x: x + 1, y, w, h, lh: 24 });
  const measured = { w: 1038, h: 700, blocks: [B("main:0>h2:0", "Where things stand", 40, 20, 958, 40), B("main:0>p:0", "The NDA portal went to staging.", 40, 80, 958, 48), B("#mc-tickets>table:0>tbody:0>tr:3", "ENTAPPS-292 My Legal Requests", 40, 320, 958, 36)] };
  const marks: Ink[] = [
    pen("p", "sec", [[236, 1154 - 900], [298, 1210 - 900]]),
    { id: "h", kind: "hl", s: "sec", pts: [[60, 100, 0.5], [400, 101, 0.5]], color: "yellow", w: 18, z: 2 },
    { id: "r", kind: "rect", s: "sec", box: { x: 208, y: 300, w: 121, h: 80 }, text: "", color: "red", z: 3 },
    { id: "b", kind: "rect", s: "sec", box: { x: 30, y: 70, w: 980, h: 300 }, text: "", color: "red", z: 4 }, // round two blocks: a span
    { id: "n", kind: "sticky", s: "sec", box: { x: 700, y: 330, w: 240, h: 170 }, text: "ask", color: "yellow", z: 5 },
    pen("dot", "sec", [[932, 152], [932, 152]]),
    { id: "a", kind: "arrow", from: { s: "sec", x: 500, y: 100 }, to: { s: "two", x: 300, y: 340 }, text: "", color: "ink", z: 6 },
  ];
  const view = (top: number) => ({ top, w: 1038, h: 700, u: 1, x0: 1, blocks: measured.blocks });
  const views: Record<string, ReturnType<typeof view>> = { sec: view(100), two: view(900) };
  const lay = [{ id: "sec", top: 100, h: 700 }, { id: "two", top: 900, h: 700 }];
  const pts = (m: Ink) => (m.kind === "arrow" ? [m.from, m.to] : "box" in m ? [{ x: m.box.x, y: m.box.y }, { x: m.box.x + m.box.w, y: m.box.y + m.box.h }] : m.pts.map(([x, y]) => ({ x, y })));
  for (const i of marks) {
    const c = convertOld(i, () => measured)!;
    assert.ok(c.kind === "arrow" ? c.from.at && c.to.at : c.at, `${i.id} is hooked`);
    assert.equal(c.lw, 1038);
    const r = placeOn(c, (s) => views[s]);
    assert.ok(r?.at === "mark", i.id);
    if (r?.at !== "mark") continue;
    const was = pts(placed(i, lay)!), now = pts(r.mark);
    assert.ok(now.every((p, j) => Math.abs(p.x - was[j].x) <= 0.5 && Math.abs(p.y - was[j].y) <= 0.5), `${i.id}: ${JSON.stringify(now)} against ${JSON.stringify(was)}`);
  }
  assert.equal(convertOld(marks[0], () => null), null, "its page not measured yet: not converted");
  assert.equal(convertOld(marks[6], (s) => (s === "sec" ? measured : null)), null, "an arrow waits for both its pages");
});

test("the first save that converts keeps ink.json as ink.pre-190.json, once; no stored page changes", () => {
  const d = fresh(), dir = docs.docDir("legal", d.id), pre = path.join(dir, "ink.pre-190.json");
  docs.saveInk("legal", d.id, [pen("m", d.sid, [[10, 10], [20, 20]])], { base: 0 });
  docs.saveInk("legal", d.id, [pen("m", d.sid, [[10, 10], [20, 20]]), pen("m2", d.sid, [[30, 30], [40, 40]])], { base: 1 });
  assert.ok(!fs.existsSync(pre), "saves that hook nothing keep no backup");
  const before = fs.readFileSync(path.join(dir, "ink.json"), "utf8"), pages = hashes(d.id);
  const measured = { w: 1038, h: 400, blocks: [{ k: "p:0", t: fingerprint("First words."), q: "First words.", x: 41, y: 10, w: 958, h: 40, lh: 24 }] };
  const converted = docs.readInk("legal", d.id).shapes.map((i) => convertOld(i, () => measured)!);
  const r = docs.saveInk("legal", d.id, converted, { base: 2 });
  assert.equal(r.rev, 3);
  assert.equal(fs.readFileSync(pre, "utf8"), before, "the file as it was, byte for byte");
  assert.ok(docs.readInk("legal", d.id).shapes.every((i) => i.kind !== "arrow" && i.at?.k === "p:0"));
  const log = fs.readFileSync(path.join(dir, "ink.log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual([log.at(-1).added.length, log.at(-1).changed.map((x: Ink) => x.id), log.at(-1).removed], [0, ["m", "m2"], []], "logged as changed: the same marks");
  // A later conversion never overwrites the backup.
  docs.saveInk("legal", d.id, [...converted, pen("m3", d.sid, [[50, 50], [60, 60]])], { base: 3 });
  docs.saveInk("legal", d.id, docs.readInk("legal", d.id).shapes.map((i) => convertOld(i, () => measured)!), { base: 4 });
  assert.equal(fs.readFileSync(pre, "utf8"), before);
  assert.deepEqual(hashes(d.id), pages, "every stored version, html and txt, hashes the same");
});
