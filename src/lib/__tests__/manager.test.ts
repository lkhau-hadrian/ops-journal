// The manager agent's first judgement: which row a sub-task belongs on, from its title.
import assert from "node:assert/strict";
import test from "node:test";
import { guessStage } from "../manager.ts";

test("requirements always go to Needs", () => {
  assert.equal(guessStage("Pilot with 3 managers", true), "needs");
});

test("titles about testing, review or a pilot go to Check", () => {
  for (const t of ["Tests: a manager can't open another team", "Pilot with 2-3 managers, then add the rest", "Reconcile counts against Rippling", "Walk the whole flow with Christen", "Monica tests the dashboard as a manager"]) assert.equal(guessStage(t, false), "check", t);
});

test("titles about going live, handover or closing go to Ship", () => {
  for (const t of ["Turn it on for everyone", "Tell Legal it's live", "Close ENTAPPS-19 and ENTAPPS-98", "Send all managers, month end"]) assert.equal(guessStage(t, false), "ship", t);
});

test("everything else is Build, even with a check-like word inside", () => {
  for (const t of ["One access check for every page, CSV export and email send", "Okta manager group auto_lms_manager on the LMS app", "Manager landing page: their own preview", "Overdue starts at 1 day in the dashboard, records, CSV and email"]) assert.equal(guessStage(t, false), "build", t);
});

test("windows that share a conversation are judged together, once", async () => {
  const { unsettled } = await import("../manager.ts");
  const seg = (id: string, conv: string, at: string) => ({ id, session_id: conv, started_at: at, ended_at: null, session_ref: null });
  const segs = [seg("w2", "c1", "2026-10-18T02:00:00Z"), seg("w1", "c1", "2026-10-18T01:00:00Z"), seg("x", "c2", "2026-10-18T03:00:00Z")];
  const p = (segmentId: string, home: string) => ({ segmentId, home, why: "", at: "" });
  // nothing placed: one group per conversation, oldest window first
  assert.deepEqual(unsettled(segs, []).map((g) => g.map((s) => s.id)), [["w1", "w2"], ["x"]]);
  // all windows of c1 agree: settled
  assert.deepEqual(unsettled(segs, [p("w1", "A"), p("w2", "A"), p("x", "general")]), []);
  // c1's windows disagree: judge it again as a whole
  assert.deepEqual(unsettled(segs, [p("w1", "A"), p("w2", "general"), p("x", "general")]).map((g) => g.map((s) => s.id)), [["w1", "w2"]]);
  // a new window on a placed conversation re-opens it
  assert.deepEqual(unsettled([...segs, seg("w3", "c1", "2026-10-18T04:00:00Z")], [p("w1", "A"), p("w2", "A"), p("x", "general")]).map((g) => g.length), [3]);
});
