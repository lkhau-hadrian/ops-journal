// An update keeps his place (#210, 189-2): the reload waits for the saves handed to it (the doc's
// ink), but never for long; the ticket page's scrolling boxes are kept by name; the doc's place
// is handed over once and only to the same page.
import assert from "node:assert/strict";
import test from "node:test";
import { HOLD_MS, boxesOf, keep, settle, take } from "../view-keep.ts";

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };

test("the reload waits for the saves handed to it, and a failed save still lets it go", async () => {
  let saved = false;
  const ink = new Promise((r) => setTimeout(() => { saved = true; r(null); }, 30));
  assert.equal(await settle([ink, Promise.reject(new Error("offline"))], 1000), true);
  assert.ok(saved, "the ink was saved before the reload");
  assert.equal(await settle([]), true, "nothing to wait for: at once");
});

test("a save that hangs holds the reload no longer than its limit", async () => {
  const t0 = Date.now();
  assert.equal(await settle([new Promise(() => {})], 60), false);
  assert.ok(Date.now() - t0 < 500);
  assert.equal(HOLD_MS, 2500);
});

test("each marked box's scroll, by name; a box at the top is left out", () => {
  const box = (name: string, top: number) => ({ dataset: { keepScroll: name }, scrollTop: top });
  const d = { querySelectorAll: () => [box("tc-plan", 640), box("tc-loop", 0), box("", 90)] } as unknown as Document;
  assert.deepEqual(boxesOf(d), { "tc-plan": 640 });
});

test("the doc's place goes to the same doc on the same page, once; another doc or page starts fresh", () => {
  const s = store(), place = { id: "2026-11-19-four-fixes", f: 0.42, top: 3120 };
  keep("doc:legal/legal", "/flow", place, 1000, s);
  assert.equal(take("doc:legal/nda", "/flow", 2000, s), null, "another doc");
  assert.equal(take("doc:legal/legal", "/docs/legal/legal", 2000, s), null, "another page");
  keep("doc:legal/legal", "/flow", place, 1000, s);
  assert.deepEqual(take("doc:legal/legal", "/flow", 2000, s), place);
  assert.equal(take("doc:legal/legal", "/flow", 2000, s), null, "once: an ordinary load later opens on the brief");
});
