// Stuck detection, as Trailboss does it: 90 quiet minutes is a nudge, 30 more is stuck, once
// each per stretch of quiet; anything new starts the clock again; waiting on Lannon never counts.
import assert from "node:assert/strict";
import test from "node:test";
import { quietStep } from "../quiet.ts";

const T = (min: number) => new Date(Date.parse("2026-11-08T10:00:00Z") + min * 60_000).toISOString();

test("quiet for 90 minutes: nudge; 30 more after the nudge: stuck; then nothing until it moves again", () => {
  const q = { lastMove: T(0) };
  assert.deepEqual(quietStep(q, "building", false, T(89)), { act: "none" });
  assert.deepEqual(quietStep(q, "building", false, T(90)), { act: "nudge" });
  const n = { ...q, nudged: T(90) };
  assert.deepEqual(quietStep(n, "building", false, T(119)), { act: "none" });
  assert.deepEqual(quietStep(n, "building", false, T(120)), { act: "stuck", minutes: 120 });
  assert.deepEqual(quietStep({ ...n, stuck: T(120) }, "building", false, T(400)), { act: "none" }, "told once");
});

test("anything new starts the clock again", () => {
  const moved = { lastMove: T(100), nudged: T(90) };
  assert.deepEqual(quietStep(moved, "building", false, T(150)), { act: "none" }, "the old nudge is for the old stretch");
  assert.deepEqual(quietStep(moved, "building", false, T(190)), { act: "nudge" });
});

test("its turn only: never while it waits on Lannon, in review, or with its PR open", () => {
  const q = { lastMove: T(0) };
  assert.deepEqual(quietStep(q, "building", true, T(500)), { act: "none" });
  for (const s of ["in review", "pr-open", "queued", "merged"]) assert.deepEqual(quietStep(q, s, false, T(500)), { act: "none" }, s);
  assert.deepEqual(quietStep(q, "changes", false, T(90)), { act: "nudge" }, "fixing review notes counts");
});

test("a nudge that couldn't be typed for 30 minutes is stuck; one that went through starts its own 30", () => {
  const q = { lastMove: T(0), untyped: { since: T(90), why: "at a prompt" } };
  assert.deepEqual(quietStep(q, "building", false, T(119)), { act: "nudge" }, "still trying");
  assert.deepEqual(quietStep(q, "building", false, T(120)), { act: "stuck", minutes: 120 });
  assert.deepEqual(quietStep({ ...q, lastMove: T(100) }, "building", false, T(200)), { act: "nudge" }, "the failed tries were for the old stretch");
});
