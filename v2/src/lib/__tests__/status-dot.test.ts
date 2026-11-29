// The status LED's table (gh#200, Lannon's colours of 29 Nov): which dot a seat shows, the word beside
// it, when an open PR reads as done, and the chat's line as a seat.
import assert from "node:assert/strict";
import test from "node:test";
import { chatDot, dotOf, dotWord, headerCounts, prReady, seatLit, type PrLike } from "../status-dot.ts";

const ready: PrLike = { draft: false, ci: "success", review: "approved", waits: { on: "you" } };

test("a seat's dot: stuck wins, each state has its own, no session is an empty slot", () => {
  assert.equal(dotOf("working", "Echo loop"), "stuck");
  assert.equal(dotOf("idle", true, true), "stuck");
  for (const s of ["working", "waiting", "idle", "off"] as const) assert.equal(dotOf(s, null), s);
  assert.equal(dotOf(null), "none");
  assert.equal(dotOf(undefined, null), "none");
});

test("done (green): a quiet seat whose PR waits only on the final merge; working or needing you still shows that", () => {
  assert.equal(dotOf("idle", null, true), "done");
  assert.equal(dotOf("off", null, true), "done");
  assert.equal(dotOf("working", null, true), "working");
  assert.equal(dotOf("waiting", null, true), "waiting");
  assert.equal(dotOf(null, null, true), "none");
});

test("a PR is ready when checks are green, nothing holds it and no review is owed", () => {
  assert.equal(prReady(ready), true);
  assert.equal(prReady({ ...ready, review: null }), true, "a repo with no required review");
  assert.equal(prReady({ ...ready, review: "required" }), false);
  assert.equal(prReady({ ...ready, review: "changes", waits: { on: "agent" } }), false);
  assert.equal(prReady({ ...ready, ci: "pending", waits: { on: "ci" } }), false);
  assert.equal(prReady({ ...ready, draft: true }), false);
  assert.equal(prReady(null), false);
  assert.equal(prReady(undefined), false);
});

test("the word beside it has no arrows or symbols, and a stuck seat says why", () => {
  assert.equal(dotWord("working", null), "working");
  assert.equal(dotWord("waiting", null), "needs you");
  assert.equal(dotWord("idle", null), "idle");
  assert.equal(dotWord("off", null), "not running");
  assert.equal(dotWord("idle", null, true), "PR ready to merge");
  assert.equal(dotWord(null, null), "no session yet");
  assert.equal(dotWord("working", "Logged out"), "stuck: Logged out");
  for (const s of ["working", "waiting", "idle", "off"] as const) assert.match(dotWord(s, null), /^[a-z ]+$/);
});

test("the chat's status line as a seat: a step under way works, done and quiet are idle, stuck is stuck", () => {
  for (const s of ["thinking", "running", "writing", "starting"] as const) assert.equal(chatDot(s), "working");
  assert.equal(chatDot("done"), "idle");
  assert.equal(chatDot("quiet"), "idle");
  assert.equal(chatDot("stuck"), "stuck");
});

test("the map header counts open windows by their LED (gh#310): never you, and the buckets add up", () => {
  const seat = (state: "working" | "waiting" | "idle" | "off", extra: { kind?: string; live?: boolean; stuck?: string | null; pr?: PrLike | null } = {}) => ({ kind: "manager", live: true, state, stuck: null, ...extra });
  const seats = [
    seat("working"),
    ...Array.from({ length: 4 }, () => seat("waiting")),
    ...Array.from({ length: 18 }, () => seat("idle")),
    seat("working", { stuck: "Echo loop" }),
    seat("idle", { kind: "you" }),
    seat("off", { live: false }),
  ];
  const n = headerCounts(seats);
  assert.deepEqual(n, { working: 1, waiting: 4, idle: 18, stuck: 1, done: 0 });
  const open = seats.filter((s) => s.live && s.kind !== "you").length;
  assert.equal(Object.values(n).reduce((a, b) => a + b, 0), open);
  assert.equal(seatLit(seat("idle", { kind: "you" })), null);
  assert.equal(seatLit(seat("idle", { pr: ready })), "done");
  assert.equal(seatLit(seat("off")), "idle", "a window closing between polls still counts");
});
