// Auto mode's gate (gh#193 §8.1), row by row: what it holds back, and what always reaches him.
import assert from "node:assert/strict";
import test from "node:test";
import { autoGate, autoOn, autoWords, PING_CASES, stallDue, type PingCase } from "../auto.ts";

const ALWAYS: PingCase[] = ["plan", "plan-waited", "must-ask", "must-ask-waited", "merge", "merge-waited", "dialog", "stall"];

test("off: every ping goes through, as today", () => {
  for (const c of PING_CASES) assert.equal(autoGate(false, c), "ping", c);
});

test("AC-5: on, only a must-ask, a PR to merge, his plan, a seat only he can unstick and a stall reach him", () => {
  const through = PING_CASES.filter((c) => autoGate(true, c) === "ping");
  assert.deepEqual(through, ALWAYS);
  assert.deepEqual(PING_CASES.filter((c) => autoGate(true, c) === "hold"), ["question", "question-waited", "escalate", "stuck", "triage-late", "complete", "window"]);
});

test("DNT-2: auto mode applies only once he has approved the plan", () => {
  const a = { on: true, at: "2026-11-28T22:02:00Z", by: "Lannon", words: "Lannon switched auto mode on in the Workshop" };
  assert.equal(autoOn(a, { status: "proposed" }), false);
  assert.equal(autoOn(a, { status: "approved" }), true);
  assert.equal(autoOn({ ...a, on: false }, { status: "approved" }), false);
  assert.equal(autoOn(undefined, { status: "approved" }), false);
  assert.equal(autoWords(a), 'Auto mode, switched on by Lannon at 14:02 PT (decision log): "Lannon switched auto mode on in the Workshop"');
});

test("the stall ping: once per quiet, after three hours, only with auto mode on", () => {
  const last = "2026-11-28T20:00:00Z";
  assert.equal(stallDue(true, last, "2026-11-28T22:59:00Z"), false);
  assert.equal(stallDue(true, last, "2026-11-28T23:00:00Z"), true);
  assert.equal(stallDue(true, last, "2026-11-29T01:00:00Z", "2026-11-28T23:00:00Z"), false);
  assert.equal(stallDue(false, last, "2026-11-29T01:00:00Z"), false);
});
