// gh#189: the header chip, and the view a page hands itself across an update's one reload.
import assert from "node:assert/strict";
import test from "node:test";
import { chipOf, isStale, type AppStatus } from "../app-version.ts";
import { KEEP_MS, keep, take } from "../view-keep.ts";

const st = (o: Partial<AppStatus> = {}): AppStatus => ({ mode: "release", release: "a-1", sha: "a", head: "a", ahead: 0, update: null, ...o });
const at = new Date().toISOString();

test("the chip shows when main is ahead of what's serving, and not otherwise", () => {
  assert.deepEqual(chipOf(st(), "a-1"), { show: false });
  assert.deepEqual(chipOf(st({ ahead: 2 }), "a-1"), { show: true, state: "ready" });
  assert.deepEqual(chipOf(st({ ahead: 2, mode: "dev", release: null }), undefined), { show: false }, "a dev server reloads by itself: no chip");
  assert.deepEqual(chipOf(null, "a-1"), { show: false });
});

test("while an update runs the chip says so; once done and loaded it goes away", () => {
  assert.equal(chipOf(st({ ahead: 1, update: { pid: 1, state: "building", at, from: "x" } }), "a-1").show && "updating", "updating");
  assert.deepEqual(chipOf(st({ release: "b-2", update: { pid: 1, state: "done", at, from: "x" } }), "b-2"), { show: false });
});

test("the server already moved on (an update from a terminal): Update just loads it", () => {
  assert.deepEqual(chipOf(st({ release: "b-2" }), "a-1"), { show: true, state: "reload" });
  assert.equal(isStale(st({ release: "b-2" }), "a-1"), true);
  assert.equal(isStale(st(), "a-1"), false);
  assert.equal(isStale(st({ mode: "dev", release: null }), undefined), false);
});

test("a failed update gives its reason, and Update can try again", () => {
  const c = chipOf(st({ ahead: 1, update: { pid: 1, state: "failed", why: "the build failed: Type error", at, from: "x" } }), "a-1");
  assert.deepEqual(c, { show: true, state: "failed", why: "the build failed: Type error" });
});

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }; };

test("the map's view comes back once after the reload, on the same page, and only once", () => {
  const s = mem(), view = { view: { x: -420, y: 88, k: 0.55 }, sel: "mgr:ENTAPPS-292", side: "feed" };
  assert.equal(keep("flow", "/flow", view, 1000, s), true);
  assert.deepEqual(take("flow", "/flow", 2000, s), view);
  assert.equal(take("flow", "/flow", 2000, s), null, "read once: an ordinary load later starts fresh");
});

test("a hand-over from another page, an old visit, or a broken entry is ignored", () => {
  const s = mem();
  keep("flow", "/flow", { a: 1 }, 1000, s);
  assert.equal(take("flow", "/org", 2000, s), null);
  keep("flow", "/flow", { a: 1 }, 1000, s);
  assert.equal(take("flow", "/flow", 1000 + KEEP_MS + 1, s), null);
  s.setItem("mc-keep:flow", "{not json");
  assert.equal(take("flow", "/flow", 2000, s), null);
  assert.equal(keep("flow", "/flow", 1, 0, null), false, "no storage: nothing kept, nothing thrown");
  assert.equal(take("flow", "/flow", 0, null), null);
});
