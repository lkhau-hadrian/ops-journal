// Sessions on Jira tickets: active time must ignore a forgotten stop, and each
// Jira ticket letters its own sessions A, B, C in time order across MC tickets.
import assert from "node:assert/strict";
import test from "node:test";
import { activeMs, letter, sessionsByJiraKey } from "../sessions.ts";
import type { Segment, Ticket } from "../../types.ts";

const MIN = 60_000;

test("active time counts short gaps and drops long silences", () => {
  const t0 = Date.UTC(2026, 9, 16, 9);
  // 10 min of work, a 3-hour silence (a forgotten stop), then 5 more minutes
  const stamps = [t0, t0 + 5 * MIN, t0 + 10 * MIN, t0 + 190 * MIN, t0 + 195 * MIN];
  assert.equal(activeMs(stamps) / MIN, 15);
  assert.equal(activeMs([]), 0);
  assert.equal(activeMs([t0]), 0);
});

test("letters run A..Z then AA", () => {
  assert.deepEqual([0, 1, 25, 26, 27].map(letter), ["A", "B", "Z", "AA", "AB"]);
});

const seg = (over: Partial<Segment>): Segment => ({
  id: "s", started_at: "2026-10-16T09:00:00.000Z", ended_at: "2026-10-16T10:00:00.000Z", session_id: null, term_id: null, surface_id: null,
  session_ref: null, cwd: "/x/lms-training-dashboard", git_branch: "main", git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, ...over,
});
const ticket = (id: string, aliases: string[], segments: Segment[]) => ({ id, title: id, aliases, segments } as unknown as Ticket);

test("sessions join by Jira alias, letter per key in time order, and honour an explicit jira_key", () => {
  const now = Date.UTC(2026, 9, 17);
  const running = { ended_at: null }; // no transcript, but running: kept, with 0 active
  const m = sessionsByJiraKey([
    ticket("112", ["ENTAPPS-98"], [seg({ id: "b", started_at: "2026-10-14T09:00:00.000Z", ...running })]),
    ticket("090", ["ENTAPPS-98"], [seg({ id: "a", started_at: "2026-10-13T09:00:00.000Z", ...running })]),
    ticket("120", ["ENTAPPS-167"], [seg({ id: "c", started_at: "2026-10-16T09:00:00.000Z", jira_key: "ENTAPPS-190", jira_subtask: "ENTAPPS-191", ...running })]),
    ticket("009", [], [seg({ id: "d", ...running })]),
  ], now);
  assert.deepEqual(m.get("ENTAPPS-98")!.map((s) => [s.label, s.ticketId]), [["ENTAPPS-98-A", "090"], ["ENTAPPS-98-B", "112"]]);
  assert.deepEqual(m.get("ENTAPPS-190")!.map((s) => [s.label, s.subtask]), [["ENTAPPS-190-A", "ENTAPPS-191"]]);
  assert.equal(m.has("ENTAPPS-167"), false); // the explicit key wins over the ticket alias
  assert.equal([...m.values()].flat().some((s) => s.ticketId === "009"), false); // no Jira key, no row
});

test("a finished session with no transcript activity is left out", () => {
  const m = sessionsByJiraKey([ticket("096", ["ENTAPPS-98"], [seg({ id: "e" })])]);
  assert.equal(m.has("ENTAPPS-98"), false);
});

test("a resumed conversation is one session, not two", () => {
  const now = Date.UTC(2026, 9, 19);
  const m = sessionsByJiraKey([ticket("119", ["ENTAPPS-99"], [
    seg({ id: "first", session_id: "c1", started_at: "2026-10-18T10:00:00.000Z", ended_at: null }),
    seg({ id: "again", session_id: "c1", started_at: "2026-10-18T12:00:00.000Z", ended_at: null }),
    seg({ id: "other", session_id: "c2", started_at: "2026-10-18T13:00:00.000Z", ended_at: null }),
  ])], now);
  const list = m.get("ENTAPPS-99")!;
  assert.deepEqual(list.map((s) => s.label), ["ENTAPPS-99-A", "ENTAPPS-99-B"]);
  assert.equal(list[0].segmentId, "again"); // the open window is the one to jump to
});
