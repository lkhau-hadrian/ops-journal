// Where a page's blocks are (gh#190 §2, piece 2): keys, fingerprints and boxes on a fake page, the same from the kit's own
// source, and the checks on what a frame reports. Words and rects run in a real browser: v2/src/lib/__tests__/doc-frame.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { fingerprint, refind } from "../ink-anchor.ts";
import { cleanBlocks, cleanRects, cleanWords, inkKit, type InkKit } from "../ink-blocks.ts";

// A fake page: elements with a tag, attributes, a box and children (text as strings).
type Spec = { t: string; a?: Record<string, string>; b?: [number, number, number, number]; c?: (Spec | string)[]; lh?: string };
const view = { scrollX: 0, scrollY: 0, getComputedStyle: (el: { lh?: string }) => ({ lineHeight: el.lh ?? "24px", fontSize: "16px" }) };
const doc = { defaultView: view };
function make(s: Spec): Element {
  const kids = (s.c ?? []).map((k) => (typeof k === "string" ? { nodeType: 3, data: k } : make(k)));
  const [x, y, w, h] = s.b ?? [0, 0, 0, 0];
  return {
    nodeType: 1, tagName: s.t.toUpperCase(), lh: s.lh, ownerDocument: doc,
    childNodes: kids, children: kids.filter((k) => k.nodeType === 1),
    getAttribute: (n: string) => s.a?.[n] ?? null,
    getBoundingClientRect: () => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h }),
  } as unknown as Element;
}
const el = (t: string, b: [number, number, number, number] | null, c: (Spec | string)[] = [], a?: Record<string, string>): Spec => ({ t, b: b ?? undefined, c, a });

// A section page as an agent writes them: a mast, a summary table, a card of decisions, a picture.
const PAGE = make(el("body", [0, 0, 1038, 1200], [
  el("style", null, ["p{color:red}"], { "data-mc-doc": "" }),
  el("div", [0, 0, 1038, 1180], [ // the page's wrapper: not a block
    el("h2", [40, 20, 958, 40], ["Where   things\n stand"]),
    el("p", [40, 80, 958, 48], ["The NDA portal went to ", el("b", [0, 0, 1, 1], ["staging"]), " on Friday.", el("script", null, ["var x = 1"])]),
    el("p", [40, 140, 958, 0], ["zero height: hidden"]),
    el("p", [40, 150, 958, 20], ["   "]),
    el("section", [40, 180, 958, 300], [
      el("table", [40, 200, 958, 120], [el("tbody", [40, 200, 958, 120], [
        el("tr", [40, 200, 958, 36], [el("td", [40, 200, 200, 36], ["ENTAPPS-292"]), el("td", [240, 200, 758, 36], ["My Legal Requests"])]),
        el("tr", [40, 236, 958, 36], [el("td", [40, 236, 200, 36], ["ENTAPPS-301"]), el("td", [240, 236, 758, 36], ["NDA Portal"])]),
      ])]),
    ], { id: "mc-tickets" }),
    el("div", [40, 500, 958, 200], [el("h3", [60, 520, 600, 30], ["Box folder"]), el("p", [60, 560, 600, 60], ["Christen decided on Friday."])], { class: "panel ask" }),
    el("figure", [40, 720, 900, 420], [
      el("img", [40, 720, 900, 380], [], { src: "data:image/png;base64,AAAA", alt: "Before" }),
      el("figcaption", [40, 1100, 900, 40], ["Before: the old form"]),
    ]),
  ]),
  el("div", [0, 0, 1038, 1200], [], { "data-mc-ink": "" }),
]));

const kit = inkKit(fingerprint, refind);
const byKey = (k: InkKit, root = PAGE) => new Map(k.blocks(root).map((b) => [b.k, b]));

test("each block's key: its path as tag:index among same-tag siblings, from the nearest #id", () => {
  assert.deepEqual([...byKey(kit).keys()], [
    "div:0>h2:0", "div:0>p:0",
    "#mc-tickets>table:0>tbody:0>tr:0", "#mc-tickets>table:0>tbody:0>tr:1",
    "div:0>div:0", "div:0>div:0>h3:0", "div:0>div:0>p:0",
    "div:0>figure:0", "div:0>figure:0>img:0", "div:0>figure:0>figcaption:0",
  ]);
});

test("what the app put in the page is never a block and never shifts a key", () => {
  // The helper's style before the wrapper and the PDF's ink after: the wrapper is still div:0.
  assert.ok(byKey(kit).has("div:0>p:0"));
  const bare = make(el("body", [0, 0, 1038, 1200], [el("div", [0, 0, 1038, 1180], [el("p", [40, 80, 958, 48], ["Hello."])])]));
  assert.deepEqual(kit.blocks(bare).map((b) => b.k), ["div:0>p:0"]);
});

test("its fingerprint and opening words: the text, collapsed; a row's opening words are its first cell", () => {
  const b = byKey(kit);
  assert.equal(b.get("div:0>h2:0")!.t, fingerprint("Where things stand"));
  assert.equal(b.get("div:0>h2:0")!.q, "Where things stand");
  // A script inside a paragraph is no part of its text.
  assert.equal(b.get("div:0>p:0")!.q, "The NDA portal went to staging on Friday.");
  assert.equal(b.get("div:0>p:0")!.t, fingerprint("The NDA portal went to staging on Friday."));
  assert.equal(b.get("#mc-tickets>table:0>tbody:0>tr:1")!.q, "ENTAPPS-301");
  assert.equal(b.get("#mc-tickets>table:0>tbody:0>tr:1")!.t, fingerprint("ENTAPPS-301 NDA Portal"));
  // Cells, and a card's heading and paragraph, part as words though no space is written between them.
  assert.equal(b.get("div:0>div:0")!.q, "Box folder Christen decided on Friday.");
});

test("its box, line height and picture flag; the scroll is added so a box is from the page's top", () => {
  const b = byKey(kit);
  assert.deepEqual(b.get("div:0>p:0"), { k: "div:0>p:0", t: fingerprint("The NDA portal went to staging on Friday."), q: "The NDA portal went to staging on Friday.", x: 40, y: 80, w: 958, h: 48, lh: 24 });
  const img = b.get("div:0>figure:0>img:0")!;
  assert.equal(img.pic, 1);
  assert.equal(img.lh, undefined);
  assert.equal(img.q, "Before");
  view.scrollY = 300;
  try { assert.equal(byKey(kit).get("div:0>p:0")!.y, 380); } finally { view.scrollY = 0; }
  const normal = make(el("body", [0, 0, 500, 500], [{ t: "p", b: [0, 0, 400, 40], c: ["Normal line height"], lh: "normal" }]));
  assert.equal(kit.blocks(normal)[0].lh, 19.2);
});

test("not blocks: empty, zero-sized, a wrapper card, the body, and what's inside a picture", () => {
  const b = byKey(kit);
  assert.ok(![...b.keys()].some((k) => k.endsWith("p:1") || k.endsWith("p:2")), "zero height and empty are skipped");
  assert.ok(!b.has("div:0"), "the page's wrapper is no block");
  // A card taller than 80% of the page wraps it; the paragraphs in it are still blocks.
  const wrapped = make(el("body", [0, 0, 1000, 500], [el("div", [0, 0, 1000, 480], [el("p", [20, 20, 900, 40], ["Inside the panel."])], { class: "panel" })]));
  assert.deepEqual(kit.blocks(wrapped).map((x) => x.k), ["div:0>p:0"]);
  // A picture's parts aren't blocks; a plan box with data-ink in it is, under its own key.
  const plan = make(el("body", [0, 0, 1000, 500], [
    el("svg", [0, 0, 900, 300], [el("text", [10, 10, 80, 20], ["Plan"]), el("g", [100, 50, 164, 64], [el("text", [110, 60, 100, 20], ["S2 Build the reader"])], { "data-ink": "step:S2" })], { viewBox: "0 0 900 300" }),
  ]));
  const ks = kit.blocks(plan);
  assert.deepEqual(ks.map((x) => [x.k, x.pic ?? 0]), [["svg:0", 1], ["step:S2", 0]]);
  assert.equal(ks[1].q, "S2 Build the reader");
});

test("two pictures are never the same block; a duplicate or odd #id falls back to its path; at most cap", () => {
  const two = make(el("body", [0, 0, 1000, 900], [
    el("img", [0, 0, 400, 300], [], { src: "data:image/png;base64,AAAA" }),
    el("img", [0, 400, 400, 300], [], { src: "data:image/png;base64,BBBB" }),
    el("p", [0, 750, 400, 30], ["One"], { id: "x" }),
    el("p", [0, 800, 400, 30], ["Two"], { id: "x" }),
  ]));
  const bs = kit.blocks(two);
  assert.notEqual(bs[0].t, bs[1].t);
  assert.deepEqual(bs.map((b) => b.k), ["img:0", "img:1", "#x", "p:1"]);
  // An #id with other characters is passed over for the path; at most cap blocks.
  assert.deepEqual(kit.blocks(make(el("body", [0, 0, 1000, 900], [el("p", [0, 0, 400, 30], ["Odd id"], { id: "naïve id" })]))).map((b) => b.k), ["p:0"]);
  const many = make(el("body", [0, 0, 1000, 90000], Array.from({ length: 2500 }, (_, i) => el("p", [0, i * 30, 400, 30], [`Line ${i}`]))));
  assert.deepEqual([kit.blocks(many).length, kit.blocks(many, 10).length], [2000, 10]);
});

test("its text and its characters agree: each character knows the text node it came from", () => {
  const p = make(el("p", [0, 0, 400, 40], ["  Ask  ", el("b", [0, 0, 1, 1], ["Lannon"]), "\n first. "]));
  const m = kit.chars(p);
  assert.equal(m.text, "Ask Lannon first.");
  assert.equal(m.text, kit.textOf(p));
  assert.equal(m.at.length, m.text.length);
  assert.equal((m.at[4][0] as Text).data, "Lannon");
  assert.equal(m.at[4][1], 0);
  assert.deepEqual([(m.at[3][0] as Text).data, m.at[3][1]], ["  Ask  ", 5], "a collapsed space: where its run began");
  const row = make(el("tr", [0, 0, 400, 30], [el("td", [0, 0, 100, 30], ["ENTAPPS-292"]), el("td", [100, 0, 300, 30], [el("span", [0, 0, 1, 1], ["In"]), " progress"])]));
  const r = kit.chars(row);
  assert.equal(r.text, "ENTAPPS-292 In progress");
  assert.equal(r.text, kit.textOf(row));
  assert.deepEqual([(r.at[11][0] as Text).data, r.at[11][1]], ["ENTAPPS-292", 11], "a parting between cells: just after the cell's last character");
});

test("the kit is self-contained: run from its own source it gives the same blocks", () => {
  const src = `return (${inkKit.toString()})(${fingerprint.toString()},${refind.toString()})`;
  const own = new Function(src)() as InkKit;
  assert.deepEqual(own.blocks(PAGE), kit.blocks(PAGE));
  assert.ok(!/<\/script/i.test(src), "nothing in it closes the helper's script tag");
  assert.ok(!/\brequire\(|\bimport\b/.test(inkKit.toString()), "nothing in it imports");
});

test("cleanBlocks keeps what checks out and drops the rest", () => {
  const good = kit.blocks(PAGE);
  assert.deepEqual(cleanBlocks(JSON.parse(JSON.stringify(good))), good);
  const p = good[1];
  const bad = [{ ...p, k: "<img onerror>" }, { ...p, t: "nope" }, { ...p, w: 0 }, { ...p, x: Infinity }, { ...p, h: "9" }, null, "x"];
  assert.deepEqual(cleanBlocks(bad), []);
  assert.deepEqual(cleanBlocks({ list: good }), []);
  assert.equal(cleanBlocks([{ ...p, q: "x".repeat(400), lh: -3, pic: 2 }])[0].q.length, 80);
  assert.equal(cleanBlocks([{ ...p, lh: -3 }])[0].lh, undefined);
  assert.equal(cleanBlocks(Array(3000).fill(p)).length, 2000);
});

test("cleanWords and cleanRects check a frame's answers", () => {
  const w = { k: "div:0>p:0", r: [23, 30], w: "staging", rect: { x: 220.04, y: 80, w: 61.3, h: 24 }, lh: 24, t: "words", id: "p1", mc: 1, sid: "s" };
  assert.deepEqual(cleanWords(w), { k: "div:0>p:0", r: [23, 30], w: "staging", rect: { x: 220, y: 80, w: 61.3, h: 24 }, lh: 24 });
  for (const bad of [{ t: "words", id: "p1" }, { ...w, r: [30, 23] }, { ...w, r: [1.5, 3] }, { ...w, k: "a b" }, { ...w, w: "" }, { ...w, rect: { x: 0, y: 0, w: 0, h: 10 } }, null]) assert.equal(cleanWords(bad), null);
  assert.equal(cleanWords({ ...w, w: "x".repeat(200) })!.w.length, 60);
  const rs = cleanRects([{ id: "a", rects: [{ x: 1, y: 2, w: 3, h: 4 }, { x: 0, y: 0, w: 0, h: 0 }, "x"] }, { id: "b", rects: [], r: [5, 9] }, { id: "", rects: [] }, { id: "c" }]);
  assert.deepEqual(rs, { a: { rects: [{ x: 1, y: 2, w: 3, h: 4 }] }, b: { rects: [], r: [5, 9] } });
  assert.deepEqual(cleanRects("nope"), {});
});

test("what's inside a folded <details> is no block until it's opened; its summary line is", () => {
  const rows = [el("tr", [40, 300, 958, 36], [el("td", [40, 300, 200, 36], ["ENTAPPS-292"])])];
  const page = (open: boolean) => make(el("body", [0, 0, 1038, 600], [el("details", [40, 200, 958, 300], [el("summary", [40, 200, 958, 30], ["All tickets (20)"]), el("table", [40, 240, 958, 200], [el("tbody", [40, 240, 958, 200], rows)])], open ? { open: "" } : {})]));
  assert.deepEqual(kit.blocks(page(false)).map((b) => b.k), ["details:0>summary:0"]);
  assert.deepEqual(kit.blocks(page(true)).map((b) => b.k), ["details:0>summary:0", "details:0>table:0>tbody:0>tr:0"]);
});
