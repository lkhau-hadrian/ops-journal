// The frame's helper with the ink kit (gh#190 §2.2, piece 2), in a real browser: a page in a sandboxed frame says where
// its blocks are, again when its width changes, finds the words under a stroke (an underline too) and where they are
// after a reflow or an edit. Skipped where headless Chromium can't start.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Browser, Frame, Page } from "playwright";
import { fingerprint } from "../../../../src/lib/ink-anchor.ts";
import { inkKit } from "../../../../src/lib/ink-blocks.ts";
import { withHelper } from "../doc-frame.ts";

const LONG = "Two things wait on Lannon before staging can open to the whole Legal team: the Box folder for signed NDAs, and the rule for who sees a colleague's matters.";
const SECTION = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:16px/24px -apple-system,system-ui,sans-serif}main{padding:20px 40px}td{padding:6px}</style></head>
<body><main><h2>Where things stand</h2><p id="lede">The NDA portal went to staging on Friday.</p><p>${LONG}</p>
<section id="mc-tickets"><table><tbody><tr><td>ENTAPPS-292</td><td>My Legal Requests</td></tr><tr><td>ENTAPPS-301</td><td>NDA Portal</td></tr></tbody></table></section></main></body></html>`;
const SHELL = `<!doctype html><body style="margin:0"><iframe id="f" sandbox="allow-scripts" style="border:0;width:1038px;height:900px"></iframe>
<script>window.__m=[];addEventListener("message",function(e){if(e.data&&e.data.mc)window.__m.push(e.data)})</script></body>`;

type Msg = { t: string; sid: string; [k: string]: unknown };
type Block = { k: string; t: string; q: string; x: number; y: number; w: number; h: number };
// Started before the tests are declared, so each knows whether to skip.
const browser: Browser | null = await import("playwright").then((p) => p.chromium.launch()).catch(() => null);
let page: Page, frame: Frame;
after(async () => { await browser?.close(); });
const skip = () => (browser ? false : "headless Chromium can't start here");

const msgs = () => page.evaluate(() => (window as unknown as { __m: Msg[] }).__m);
async function wait(ok: (m: Msg) => boolean, ms = 8000): Promise<Msg> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) {
    const hit = (await msgs()).filter(ok).at(-1);
    if (hit) return hit;
  }
  throw new Error("no such message");
}
const ask = (m: Record<string, unknown>) => page.evaluate((m) => (document.getElementById("f") as HTMLIFrameElement).contentWindow!.postMessage({ mc: 1, ...m }, "*"), m);
// Where a word is in the frame, in its own px: what a stroke over it would cover.
const wordBox = (w: string, root = "body") => frame.evaluate(([w, root]) => {
  const walker = document.createTreeWalker(document.querySelector(root)!, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = (n as Text).data.indexOf(w);
    if (i < 0) continue;
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + w.length);
    const b = r.getBoundingClientRect();
    return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height };
  }
  return null;
}, [w, root] as const);
if (browser) {
  page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  await page.setContent(SHELL);
  await page.evaluate((html) => { (document.getElementById("f") as HTMLIFrameElement).srcdoc = html; }, withHelper(SECTION, "where-things-stand", 7));
  await wait((m) => m.t === "blocks");
  frame = page.frames().find((f) => f !== page.mainFrame())!;
}
const blocksAt = async (w: number) => (await wait((m) => m.t === "blocks" && m.w === w)).list as Block[];

test("the page says where its blocks are, with the version shown; heights still come; an edit gets the page as written", { skip: skip() }, async () => {
  const b = await wait((m) => m.t === "blocks");
  assert.equal(b.sid, "where-things-stand");
  assert.equal(b.n, 7);
  assert.equal(b.w, 1038);
  const list = b.list as Block[];
  assert.deepEqual(list.map((x) => x.k), ["main:0>h2:0", "#lede", "main:0>p:1", "#mc-tickets>table:0>tbody:0>tr:0", "#mc-tickets>table:0>tbody:0>tr:1"]);
  assert.equal(list[1].t, fingerprint("The NDA portal went to staging on Friday."));
  assert.equal(list[4].q, "ENTAPPS-301");
  assert.equal(list[4].t, fingerprint("ENTAPPS-301 NDA Portal"));
  assert.ok(list.every((x) => x.x >= 40 && x.w > 0 && x.h > 0));
  assert.ok((await msgs()).some((m) => m.t === "h"), "the height is still reported");
  // The page handed back for an edit is the page as written: the kit is no part of it.
  await ask({ t: "get" });
  const html = (await wait((m) => m.t === "html")).html as string;
  assert.ok(!html.includes("data-mc-doc") && !html.includes("caretPositionFromPoint") && html.includes('<p id="lede">'));
});

test("narrower, it says again: the same blocks, the same fingerprints, taller boxes", { skip: skip() }, async () => {
  const wide = await blocksAt(1038);
  await page.evaluate(() => { (document.getElementById("f") as HTMLElement).style.width = "420px"; });
  const narrow = await blocksAt(420);
  assert.deepEqual(narrow.map((x) => [x.k, x.t]), wide.map((x) => [x.k, x.t]));
  const long = (l: Block[]) => l.find((x) => x.k === "main:0>p:1")!;
  assert.ok(long(narrow).h >= long(wide).h * 2, `${long(narrow).h} against ${long(wide).h}`);
  assert.ok(long(narrow).w < 420);
  await page.evaluate(() => { (document.getElementById("f") as HTMLElement).style.width = "1038px"; });
  await blocksAt(1038);
});

test("the words under a stroke: widened to whole words, on its block, with their box", { skip: skip() }, async () => {
  const s = (await wordBox("staging"))!;
  await ask({ t: "words", id: "hl1", x1: s.x + 3, x2: s.x + s.w - 3, y: s.y + s.h / 2 });
  const w = await wait((m) => m.t === "words" && m.id === "hl1");
  assert.equal(w.k, "#lede");
  assert.equal(w.w, "staging");
  assert.deepEqual(w.r, [23, 30]);
  const rect = w.rect as Block;
  assert.ok(Math.abs(rect.x - s.x) < 1 && Math.abs(rect.w - s.w) < 1, JSON.stringify([rect, s]));
  // Across words, from inside one to inside another.
  const went = (await wordBox("went"))!;
  await ask({ t: "words", id: "hl2", x1: went.x + went.w / 2, x2: s.x + 4, y: s.y + s.h / 2 });
  assert.equal((await wait((m) => m.t === "words" && m.id === "hl2")).w, "went to staging");
});

test("an underline just below its line is on that line's words; a stroke over nothing has none", { skip: skip() }, async () => {
  const s = (await wordBox("staging"))!;
  await ask({ t: "words", id: "u1", x1: s.x + 2, x2: s.x + s.w - 2, y: s.y + s.h + 3, under: true });
  assert.equal((await wait((m) => m.t === "words" && m.id === "u1")).w, "staging");
  // Under the long paragraph's first line, in the top of its second: still the first line's words.
  const two = (await wordBox("Two"))!;
  await ask({ t: "words", id: "u2", x1: two.x + 1, x2: two.x + two.w - 1, y: two.y + two.h + 4, under: true });
  assert.equal((await wait((m) => m.t === "words" && m.id === "u2")).w, "Two");
  await ask({ t: "words", id: "none", x1: 1030, x2: 1036, y: 2 });
  const none = await wait((m) => m.t === "words" && m.id === "none");
  assert.equal(none.k, undefined);
});

test("where marks' words are now: after a reflow, a box per line; after an edit, found again", { skip: skip() }, async () => {
  const text = LONG, a = text.indexOf("the Box folder"), b = a + "the Box folder for signed NDAs".length;
  await page.evaluate(() => { (document.getElementById("f") as HTMLElement).style.width = "420px"; });
  await blocksAt(420);
  await ask({ t: "rects", list: [{ id: "m1", k: "#lede", r: [23, 30], w: "staging" }, { id: "m2", k: "main:0>p:1", r: [a, b], w: "the Box folder for signed NDAs" }, { id: "m3", k: "main:0>p:9", r: [0, 4] }] });
  const got = Object.fromEntries(((await wait((m) => m.t === "rects")).list as { id: string; rects: Block[]; r?: number[] }[]).map((x) => [x.id, x]));
  const s = (await wordBox("staging"))!;
  assert.equal(got.m1.rects.length, 1);
  assert.ok(Math.abs(got.m1.rects[0].x - s.x) < 1 && Math.abs(got.m1.rects[0].y - s.y) < 1);
  assert.ok(got.m2.rects.length >= 2, `wrapped: ${got.m2.rects.length} lines`);
  assert.ok(got.m2.rects.every((r) => r.h > 10 && r.h < 40));
  assert.deepEqual(got.m3.rects, [], "a block that isn't there: no boxes");
  // He edits the page: the words move along the line, and are found where they are now.
  await frame.evaluate(() => { document.getElementById("lede")!.prepend("Update: "); });
  await ask({ t: "rects", list: [{ id: "m4", k: "#lede", r: [23, 30], w: "staging" }] });
  const moved = ((await wait((m) => m.t === "rects" && (m.list as { id: string }[])[0]?.id === "m4")).list as { r: number[]; rects: Block[] }[])[0];
  assert.deepEqual(moved.r, [31, 38]);
  const now = (await wordBox("staging"))!;
  assert.ok(Math.abs(moved.rects[0].x - now.x) < 1);
  await page.evaluate(() => { (document.getElementById("f") as HTMLElement).style.width = "1038px"; });
});

test("the helper goes in whole, and the page as written is left as it was (DNT-1)", () => {
  const out = withHelper(SECTION, "s", 3);
  assert.ok(out.includes(inkKit.toString()), "every character of the kit, none read as a replacement pattern");
  const stripped = out.replace(/<base data-mc-doc[^>]*>/, "").replace(/<style data-mc-doc>[\s\S]*?<\/style>\n?/, "").replace(/<script data-mc-doc>[\s\S]*?<\/script>/, "");
  assert.equal(stripped, SECTION);
  assert.ok(withHelper("<p>No head</p>", "s").endsWith("<p>No head</p>"));
});
