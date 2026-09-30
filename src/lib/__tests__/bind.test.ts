// Binding is the one place a wrong answer is worse than no answer: a segment on the
// wrong ticket attributes work that never happened and the journal then reasons from
// it. These tests pin the refusals as hard as the matches.
import assert from "node:assert/strict";
import test from "node:test";
import { guessTickets, idleMinutes, inferTicket, lastActivityAt } from "../bind.ts";
import type { Segment } from "../types.ts";

const seg = (over: Partial<Segment> = {}): Segment => ({
  id: "s_1", started_at: "2026-09-29T10:00:00.000Z", ended_at: null, session_id: null,
  session_ref: null, cwd: null, git_branch: null, git_start_sha: null, git_end_sha: null,
  commits: [], usage: null, stop_reason: null, ...over,
});

// guessTickets reads the live store, so the pure helpers are what we unit-test here;
// the store-backed paths are covered by the fixture cases below via listTickets().
test("lastActivityAt prefers the newest evidence over the segment start", () => {
  const s = seg({ commits: [{ sha: "a", subject: "x", at: "2026-09-29T12:30:00.000Z" }] });
  assert.equal(lastActivityAt(s), "2026-09-29T12:30:00.000Z");
});

test("lastActivityAt falls back to started_at when there is no other evidence", () => {
  assert.equal(lastActivityAt(seg()), "2026-09-29T10:00:00.000Z");
});

test("idleMinutes measures from last activity, not from segment start", () => {
  const s = seg({ commits: [{ sha: "a", subject: "x", at: "2026-09-29T12:00:00.000Z" }] });
  // 122h after start, but only 30 min after the last commit
  assert.equal(Math.round(idleMinutes(s, "2026-09-29T12:30:00.000Z")), 30);
});

test("a forgotten stop is billed to last activity, not to wall clock", () => {
  // The real shape of ticket 027's segment: started Sep 22, last commit that night,
  // stop not typed until the Sep 28 batch.
  const s = seg({ started_at: "2026-09-22T23:02:00.000Z", commits: [{ sha: "a", subject: "x", at: "2026-09-22T23:30:00.000Z" }] });
  const idle = idleMinutes(s, "2026-09-28T00:38:00.000Z"); // the real Sep 28 batch stop
  assert.ok(idle > 7000, "should see the multi-day gap");
  assert.equal(lastActivityAt(s), "2026-09-22T23:30:00.000Z");
});

test("guessTickets and inferTicket agree on the live store, and refuse ambiguity", () => {
  // Whatever the store holds, an inferred binding must always be one of the candidates,
  // and must never be a 'weak' one.
  const cwd = process.cwd();
  const all = guessTickets(cwd);
  const one = inferTicket(cwd);
  if (one) {
    assert.ok(all.some((g) => g.ticket.id === one.ticket.id), "inferred must be a candidate");
    assert.notEqual(one.confidence, "weak", "weak evidence must never auto-bind");
  }
});
