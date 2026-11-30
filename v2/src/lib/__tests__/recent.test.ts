// The Recent tab's list (gh#382): newest first, one row per thing, at most 15, × removes one, and
// blocked or broken storage reads as an empty list.
import assert from "node:assert/strict";
import test from "node:test";
import { CAP, dropped, opened, readRecent, readSeen, recentId, writeRecent, type Recent } from "../recent.ts";

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const chat = (seg: string) => ({ title: "ENTAPPS-320", kind: "manager" as const, task: "Intake form", chat: { ticketId: "t1", segmentId: seg }, dept: "legal" });
const row = (id: string, kind: Recent["kind"] = "chat"): Omit<Recent, "at"> => ({ id, kind, seat: `mgr:${id}`, title: `${id} task lead`, dept: "legal" });

test("one id per session and per Workshop door", () => {
  assert.equal(recentId({ chat: chat("s1") }), "s:t1/s1");
  assert.equal(recentId({ plan: "gh#191", chat: chat("s1") }), "w:plan:gh#191");
  assert.equal(recentId({ roadmap: "ENTAPPS-100" }), "w:roadmap:ENTAPPS-100");
  assert.equal(recentId({ director: true }), "w:director");
  assert.equal(recentId({}), null);
});

test("newest first: three chats and a Workshop are four rows, the last opened on top", () => {
  let l: Recent[] = [];
  l = opened(l, row("a"), 1); l = opened(l, row("b"), 2); l = opened(l, row("c"), 3); l = opened(l, row("w:plan:X", "workshop"), 4);
  assert.deepEqual(l.map((x) => x.id), ["w:plan:X", "c", "b", "a"]);
  assert.equal(l[0].at, 4);
});

test("opening one again moves it to the top, once, with its new kind and time", () => {
  let l: Recent[] = [];
  l = opened(l, row("a"), 1); l = opened(l, row("b"), 2); l = opened(l, row("a", "terminal"), 3);
  assert.deepEqual(l.map((x) => [x.id, x.kind, x.at]), [["a", "terminal", 3], ["b", "chat", 2]]);
});

test("at most 15: the oldest falls off", () => {
  let l: Recent[] = [];
  for (let i = 0; i < CAP + 4; i++) l = opened(l, row(`k${i}`), i);
  assert.equal(CAP, 15);
  assert.equal(l.length, CAP);
  assert.equal(l[0].id, `k${CAP + 3}`);
  assert.equal(l.at(-1)!.id, "k4");
});

test("× removes that row and only that row", () => {
  const l = [row("a"), row("b"), row("c")].map((r, i) => ({ ...r, at: i }));
  assert.deepEqual(dropped(l, "b").map((x) => x.id), ["a", "c"]);
  assert.deepEqual(dropped(l, "nope").map((x) => x.id), ["a", "b", "c"]);
});

test("kept across a reload; blocked or broken storage reads as an empty list", () => {
  const s = store();
  const l = opened(opened([], row("a"), 1), row("b"), 2);
  writeRecent(l, s);
  assert.deepEqual(readRecent(s).map((x) => x.id), ["b", "a"]);
  const blocked = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("SecurityError"); } };
  assert.doesNotThrow(() => writeRecent(l, blocked));
  assert.deepEqual(readRecent(blocked), []);
  assert.deepEqual(readRecent(null), []);
  assert.deepEqual(readSeen(blocked), []);
  const junk = store(); junk.setItem("mc-v3-recent", "{not json"); assert.deepEqual(readRecent(junk), []);
  junk.setItem("mc-v3-recent", JSON.stringify([{ id: 3 }, { ...row("ok"), at: 5 }, "x"])); assert.deepEqual(readRecent(junk).map((x) => x.id), ["ok"]);
});
