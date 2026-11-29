// One ink store for any view (gh#216, 190-7): only the views on the allow-list have a file, and
// nothing reaches outside the ink folder; a view's saves merge by mark as a doc's do; a note on a
// plan's step is on that step in another view of the plan, and after the Planner redraws it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Ink } from "../doc-ink.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-ink-store-"));
process.env.OPS_HOME = home;
process.env.OPS_INK = path.join(home, "ink");
const { inkViewFile, readInkFile, saveInkFile } = await import("../ink-store.ts");
const { anchorOn, fingerprint, placeOn } = await import("../ink-anchor.ts");
const { inkKit } = await import("../ink-blocks.ts");

test("a view's file: only plan/<KEY>, report-on/<id>, report/<SUB>/<id> and prs, inside the ink folder", () => {
  const root = path.join(home, "ink");
  assert.equal(inkViewFile("plan/ENTAPPS-221"), path.join(root, "plan", "ENTAPPS-221.json"));
  assert.equal(inkViewFile("plan/gh-190"), path.join(root, "plan", "gh-190.json"));
  assert.equal(inkViewFile("report-on/r-20261129-legal"), path.join(root, "report-on", "r-20261129-legal.json"));
  assert.equal(inkViewFile("report/ENTAPPS-745/20261128-1404"), path.join(root, "report", "ENTAPPS-745", "20261128-1404.json"));
  assert.equal(inkViewFile("prs"), path.join(root, "prs.json"));
  for (const bad of ["../etc", "../../etc/passwd", "plan/../../etc", "plan/..", "plan/.", "plan/a/b", "plan/", "plan", "report/ENTAPPS-745/../x", "report/../../x", "report-on/../x", "report-on/A", "prs/x", "prs/..", "docs/legal/legal", "/etc/passwd", "plan/%2e%2e", "", "plan/ENTAPPS-221\u0000"]) {
    assert.equal(inkViewFile(bad), null, JSON.stringify(bad));
  }
});

test("a view's ink saves like a doc's: merged by mark, a rev, the log beside it", () => {
  const file = inkViewFile("plan/ENTAPPS-221")!;
  const pen = (id: string): Ink => ({ id, kind: "pen", s: "shared", pts: [[10, 10, 0.5], [20, 20, 0.5]], color: "ink", w: 3, z: 1 });
  assert.deepEqual(readInkFile(file), { shapes: [], rev: 0 }, "nothing yet");
  saveInkFile(file, [pen("a")], { base: 0 });
  const b = saveInkFile(file, [pen("b")], { base: 0 }); // another view, still at rev 0
  assert.deepEqual(b.shapes.map((i) => i.id).sort(), ["a", "b"]);
  assert.equal(readInkFile(file).rev, 2);
  assert.equal(fs.readFileSync(file.replace(/\.json$/, ".log.jsonl"), "utf8").trim().split("\n").length, 2);
});

test("a note on S2 in the Workshop is on S2 in the chat's card, and after the Planner redraws the plan as r+1", () => {
  // The kit knows a data-ink box by its key, not its words: S2 is S2 whatever it's called next revision.
  const doc = { defaultView: { scrollX: 0, scrollY: 0, getComputedStyle: () => ({ lineHeight: "18px", fontSize: "13px" }) } };
  const node = (tag: string, box: [number, number, number, number], kids: unknown[] = [], attrs: Record<string, string> = {}): Element => {
    const [x, y, w, h] = box, k = kids.map((c) => (typeof c === "string" ? { nodeType: 3, data: c } : c)) as { nodeType: number }[];
    return { nodeType: 1, tagName: tag.toUpperCase(), ownerDocument: doc, childNodes: k, children: k.filter((c) => c.nodeType === 1), getAttribute: (n: string) => attrs[n] ?? null, getBoundingClientRect: () => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h }) } as unknown as Element;
  };
  const plan = (x2: number, title: string, scale: number) => node("div", [0, 0, 1200, 400], [node("svg", [0, 0, 900 * scale, 300 * scale], [
    node("g", [20 * scale, 20 * scale, 164 * scale, 64 * scale], ["S1 Read the doc"], { "data-ink": "step:S1" }),
    node("g", [x2 * scale, 20 * scale, 164 * scale, 64 * scale], [title], { "data-ink": "step:S2" }),
  ], { viewBox: "0 0 900 300" })]);
  const kit = inkKit(fingerprint, refindStub);
  const workshop = kit.blocks(plan(240, "S2 Build the reader", 1)), card = kit.blocks(plan(20, "S2 Lay the pages out", 0.5)); // r+1: S2 renamed, wrapped under S1, the card at half size
  const s2 = workshop.find((b) => b.k === "step:S2")!;
  assert.equal(s2.t, fingerprint("ink step:S2"));
  const note = anchorOn({ id: "n", kind: "sticky", s: "shared", box: { x: s2.x + 20, y: s2.y + 10, w: 120, h: 40 }, text: "ask why", color: "yellow", z: 1 }, { w: 1200, h: 400, blocks: workshop });
  assert.ok(note.kind === "sticky" && note.at?.k === "step:S2");
  const r = placeOn(note, () => ({ top: 0, w: 600, h: 200, u: 1, f: 1, x0: 0, blocks: card }));
  assert.ok(r?.at === "mark" && "box" in r.mark);
  const c2 = card.find((b) => b.k === "step:S2")!;
  if (r?.at === "mark" && "box" in r.mark) assert.ok(r.mark.box.x >= c2.x && r.mark.box.y >= c2.y && r.mark.box.x < c2.x + c2.w && r.mark.box.y < c2.y + c2.h, `${JSON.stringify(r.mark.box)} on ${JSON.stringify(c2)}`);
});
function refindStub() { return null; }
