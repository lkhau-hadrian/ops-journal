// Auto mode's gate (gh#193 §8.1), row by row: what it holds back, and what always reaches him.
import assert from "node:assert/strict";
import test from "node:test";
import { autoAllowed, autoGate, autoOn, autoWords, PING_CASES, stallDue, type PingCase } from "../auto.ts";

// "Nobody triaged it" goes through until the stall ping runs (auto.ts HELD).
const ALWAYS: PingCase[] = ["plan", "plan-waited", "must-ask", "must-ask-waited", "triage-late", "merge", "merge-waited", "dialog", "stall"];
const a = { on: true, at: "2026-11-28T22:02:00Z", by: "Lannon", words: "Lannon switched auto mode on in the Workshop" };
const on = { key: "ENTAPPS-999", auto: a }, approved = { status: "approved" };

test("off: every ping goes through, as today", () => {
  for (const c of PING_CASES) assert.equal(autoGate({ key: "ENTAPPS-999", auto: { ...a, on: false } }, approved, c), "ping", c);
  for (const c of PING_CASES) assert.equal(autoGate({ key: "ENTAPPS-999" }, approved, c), "ping", c);
});

test("AC-5: on, a must-ask, a PR to merge and a login or permission dialog reach him; the rest waits on the Workshop", () => {
  for (const c of ["must-ask", "merge", "dialog"] as const) assert.equal(autoGate(on, approved, c), "ping", c);
  assert.deepEqual(PING_CASES.filter((c) => autoGate(on, approved, c) === "ping"), ALWAYS);
  assert.deepEqual(PING_CASES.filter((c) => autoGate(on, approved, c) === "workshop"), ["question", "question-waited", "escalate", "stuck", "complete", "window"]);
});

test("DNT-2: auto mode applies only once he has approved the plan, and never to a Mission Control issue", () => {
  assert.equal(autoOn(on, { status: "proposed" }), false);
  assert.equal(autoOn(on, approved), true);
  assert.equal(autoOn(on, null), false);
  assert.equal(autoAllowed("ENTAPPS-999"), true);
  assert.equal(autoAllowed("gh#191"), false);
  assert.equal(autoGate({ key: "gh#191", auto: a }, approved, "question"), "ping");
  assert.equal(autoWords(a), 'Auto mode, switched on by Lannon at 14:02 PT (decision log): "Lannon switched auto mode on in the Workshop"');
});

test("the stall ping: once per quiet, after three hours, only with auto mode on", () => {
  const last = "2026-11-28T20:00:00Z";
  assert.equal(stallDue(true, last, "2026-11-28T22:59:00Z"), false);
  assert.equal(stallDue(true, last, "2026-11-28T23:00:00Z"), true);
  assert.equal(stallDue(true, last, "2026-11-29T01:00:00Z", "2026-11-28T23:00:00Z"), false);
  assert.equal(stallDue(false, last, "2026-11-29T01:00:00Z"), false);
});
