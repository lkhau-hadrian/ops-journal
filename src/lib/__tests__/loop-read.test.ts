// What the map and the workspace read: an item's stage on the ring, a seat's state from its
// window and session, and the one-line summary a task lead's card draws from.
import assert from "node:assert/strict";
import test from "node:test";
import type { LiveAgent } from "../agents-live.ts";
import { newLoop, stageOf, summarize, type SeatView } from "../build-loop.ts";
import { done, enqueue, openPr, review } from "../build-loop.ts";
import { seatState } from "../loop-read.ts";

test("stage per state: queued hasn't entered the ring; building, in review, changes, pr-open are its four stations; merged and closed have left", () => {
  assert.deepEqual(
    (["queued", "building", "in review", "changes", "pr-open", "merged", "closed"] as const).map((s) => [s, stageOf(s)]),
    [["queued", null], ["building", "build"], ["in review", "review"], ["changes", "fix"], ["pr-open", "pr"], ["merged", null], ["closed", null]],
  );
});

const agent = (over: Partial<LiveAgent>): LiveAgent => ({ id: "s1", ticketId: "188", kind: "worker", name: "Builder", scope: "A-1", parent: "K", live: true, busy: false, state: "idle", stuck: null, ask: null, doing: "", lastSaid: "", lastAt: null, started: "2026-10-27T10:00:00.000Z", metrics: { turns: 0, tools: 0, tokensOut: 0, tokensIn: 0, edits: 0, minutes: 0 }, recent: [], ...over });

test("a seat's state comes from its window and session: dead-auth beats everything, then waiting, live, idle; no window is off", () => {
  assert.equal(seatState(undefined), "off");
  assert.equal(seatState(agent({ live: false, state: "closed" })), "off");
  assert.equal(seatState(agent({ state: "working", busy: true })), "live");
  assert.equal(seatState(agent({ state: "waiting", ask: "which?" })), "waiting");
  assert.equal(seatState(agent({ state: "idle" })), "idle");
  assert.equal(seatState(agent({ state: "working", stuck: "Logged out" })), "dead-auth");
  assert.equal(seatState(agent({ state: "idle", stuck: "API error: 401 Unauthorized" })), "dead-auth");
  assert.equal(seatState(agent({ state: "working", stuck: "Echo loop" })), "live", "a stuck that isn't auth doesn't read as dead-auth");
});

test("the summary: the current item with its stage and round, the queue in order, merged and closed counts, the seats", () => {
  const l = newLoop("K", { repo: "/r", worktree: "/w", base: "b" });
  enqueue(l, "A-1"); enqueue(l, "A-2"); enqueue(l, "A-3");
  done(l, "A-1", {}); review(l, "A-1", "changes", "n"); done(l, "A-1", {}); review(l, "A-1", "approved", undefined); openPr(l, "A-1", { number: 7, url: "u" });
  const seat = (role: "builder" | "reviewer", state: SeatView["state"]): SeatView => ({ role, state, item: null, lastSaid: "", since: null, session: null });
  const s = summarize(l, { builder: seat("builder", "idle"), reviewer: seat("reviewer", "off") });
  assert.deepEqual(s.current, { key: "A-1", state: "pr-open", stage: "pr", round: 2, lastVerdict: "approved", pr: { number: 7, url: "u" } });
  assert.deepEqual([s.queued, s.merged, s.closed, s.branch, s.onLoop], [["A-2", "A-3"], 0, 0, "agent/k", true]);
  l.items[0].state = "merged"; l.items[1].state = "building"; l.items[2].state = "closed";
  const s2 = summarize(l, s.seats);
  assert.deepEqual([s2.current?.key, s2.current?.stage, s2.queued, s2.merged, s2.closed], ["A-2", "build", [], 1, 1]);
});
