// The Workshop's read (gh#193 193-2): the session each agent opens in place, and its LED.
import assert from "node:assert/strict";
import test from "node:test";
import { agentGraph } from "../../../../src/lib/plan-agents.ts";
import type { PlanStep } from "../../../../src/lib/plan.ts";
import { clockAt, headLine, nodeLook, pollMs, seatsOf } from "../workshop.ts";

const step = (id: string, depends_on: string[] = []): PlanStep => ({ id, title: id, subtask: null, changes: [], depends_on, criteria: ["c"], size: { est: "S" } });
const steps = [step("S1"), step("S2"), step("S3")];
const g = agentGraph({ key: "ENT-10", steps, revision: 2, agents: { runner: "steps", cap: 2, checks: [] } }, { S1: 1, S3: 1, S2: 2 });
const seg = (id: string, o: object) => ({ id, started_at: `2026-11-28T1${id.length}:00:00Z`, ended_at: null, surface_id: `tmux:${id}`, ...o });
const loops = { S1: { seats: { builder: { id: "seat:ENT-10:S1:builder" }, reviewer: { id: "seat:ENT-10:S1:reviewer" } } }, S2: { seats: { builder: { id: "seat:ENT-10:S2:builder" }, reviewer: { id: "seat:ENT-10:S2:reviewer" } } } } as never;
const tickets = [{ id: "t1", aliases: ["ENT-10"], segments: [
  seg("lead", { role: "manager", jira_key: "ENT-10" }), seg("plan", { seat_id: "seat:ENT-10:planner", ended_at: "2026-11-28T13:00:00Z" }),
  seg("b1", { seat_id: "seat:ENT-10:S1:builder" }), seg("b2", { seat_id: "seat:ENT-10:S2:builder" }), seg("rv2", { seat_id: "seat:ENT-10:S2:reviewer" }),
  seg("other", { role: "manager", jira_key: "ENT-99" }),
] }];

test("193-2: three steps at cap 2 are the task lead, the Planner, two Builder lanes and the Reviewer", () => {
  assert.deepEqual(g.nodes.map((n) => n.id), ["lead", "planner", "lane:1", "lane:2", "reviewer", "you"]);
});

test("193-2: each node opens its own seat's session: the lane's step at work, the Reviewer on the step it's on", () => {
  const boxes = { S1: { state: "approved", word: "" }, S2: { state: "in review", word: "" }, S3: { state: "waiting", word: "" } } as never;
  const s = seatsOf("ENT-10", g, boxes, loops, { on: "S2" }, tickets, (x) => x.ended_at === null);
  assert.deepEqual(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, `${v.segmentId}${v.live ? "" : " (closed)"}`])), { lead: "lead", planner: "plan (closed)", "lane:1": "b1", "lane:2": "b2", reviewer: "rv2" });
  assert.equal(s.reviewer.ticketId, "t1");
  // Nothing on the desk: the Reviewer still opens the last review it ran.
  assert.equal(seatsOf("ENT-10", g, boxes, loops, { on: null }, tickets, () => true).reviewer.segmentId, "rv2");
});

test("gh#346: each box in the template's words: the plan waiting puts Plan to verify and the dot on the task lead", () => {
  const plan = { key: "ENT-10", status: "proposed" as const, revision: 2, steps: [step("S1"), step("S2", ["S1"]), step("S3", ["S1"])], agents: { runner: "steps" as const, cap: 2 as const, checks: [] } };
  const boxes = { S1: { state: "ready", word: "starts on approval" }, S2: { state: "waiting", word: "waits on S1" }, S3: { state: "waiting", word: "waits on S1" } } as never;
  const gr = agentGraph(plan, { S1: 1, S2: 1, S3: 2 }), n = (id: string) => gr.nodes.find((x) => x.id === id)!;
  const look = (id: string, c: object = {}) => nodeLook(n(id), undefined, { plan, boxes, verify: "Plan to verify", ...c });
  assert.deepEqual(look("lead"), { st: "verify", s: "plan r2", s2: "", dot: true, verify: "Plan to verify" });
  assert.deepEqual(look("planner"), { st: "ok", s: "r2 proposed", s2: "closes on approve", dot: false });
  assert.deepEqual(look("lane:1"), { st: "off", s: "S1 → S2", s2: "starts on approval", dot: false }, "dashed until it starts");
  assert.deepEqual(look("lane:2"), { st: "off", s: "S3", s2: "starts after S1", dot: false });
  assert.deepEqual(look("reviewer"), { st: "off", s: "shared, one step at a time", s2: "", dot: false });
  assert.deepEqual(look("you"), { st: "you", s: "merge each PR", s2: "always your word", dot: false });
  // No plan yet (the kick-off): the task lead at work on the ticket, the Planner not started.
  assert.deepEqual(nodeLook(n("lead"), undefined, { key: "ENT-10", plan: null, boxes: {} }), { st: "work", s: "ENT-10", s2: "from the PM, or Kick off here", dot: false });
  assert.equal(nodeLook(n("planner"), undefined, { plan: null, boxes: {} }).st, "off");
});

test("gh#346: running, each box carries its step's state; a question in a seat's window gives it the dot, stuck reads stuck", () => {
  const plan = { key: "ENT-10", status: "approved" as const, revision: 3, steps: [step("S1"), step("S2", ["S1"]), step("S3", ["S1"]), step("S4", ["S2"])], agents: { runner: "steps" as const, cap: 2 as const, checks: [] } };
  const boxes = { S1: { state: "approved", word: "PR #212 open", pr: 212 }, S2: { state: "building", word: "building" }, S3: { state: "in review", word: "reviewing" }, S4: { state: "waiting", word: "waits on S2" } } as never;
  const gr = agentGraph(plan, { S1: 1, S2: 1, S4: 1, S3: 2 }), n = (id: string) => gr.nodes.find((x) => x.id === id)!;
  const look = (id: string, c: object = {}) => nodeLook(n(id), undefined, { plan, boxes, ...c });
  assert.deepEqual(look("lead", { auto: { on: true, at: "2026-11-28T22:02:00Z", by: "Lannon" } }), { st: "work", s: "auto mode on", s2: "since 14:02, by you", dot: false });
  assert.deepEqual(look("lane:1"), { st: "work", s: "S2 · building", s2: "next S4", dot: false });
  assert.deepEqual(look("lane:2"), { st: "review", s: "S3 · in review", s2: "its last step", dot: false });
  assert.deepEqual(look("reviewer"), { st: "review", s: "S3 · reviewing", s2: "none in line", dot: false });
  assert.deepEqual(look("you"), { st: "you", s: "1 PR to merge", s2: "#212 (S1)", dot: false });
  assert.equal(look("lane:1", { seat: { live: true, state: "waiting" } }).dot, true);
  assert.deepEqual(look("lane:1", { seat: { live: true, state: "idle", stuck: "Logged out" } }).st, "stuck");
  assert.equal(headLine({ ...plan, approved: { at: "2026-11-28T22:02:00Z", revision: 3, words: "" } }, boxes), "plan r3 · approved 14:02 · 1 building · 1 in review · 1 PR open");
  assert.equal(headLine({ ...plan, status: "proposed", revision: 2, approved: null }, boxes), "plan r2 · proposed");
  assert.equal(headLine(null, {}), "No plan yet");
});

test("gh#395: it asks every 4 s while something is at work, every 15 s while it waits on him or nothing moves", () => {
  const at = (status: string, states: Record<string, { state: string }>, seats = {}) => pollMs({ plan: { status }, states, seats } as never);
  assert.equal(pollMs(null), 4000, "no plan yet: the kick-off may be drawing one");
  assert.equal(at("drafting", {}), 4000);
  assert.equal(at("changes", {}), 4000, "the Planner redraws");
  assert.equal(at("approved", { S1: { state: "building" }, S2: { state: "waiting" } }), 4000);
  assert.equal(at("approved", { S1: { state: "in review" } }), 4000);
  assert.equal(at("approved", { S1: { state: "approved" } }, { "lane:1": { live: true, state: "working" } }), 4000, "a seat at work");
  assert.equal(at("proposed", { S1: { state: "ready" } }), 15000, "waits on his Approve");
  assert.equal(at("approved", { S1: { state: "approved" }, S2: { state: "done" } }, { "lane:1": { live: true, state: "idle" } }), 15000, "PRs wait on his merge");
});

test("gh#395: the forecast's clock moves in five-minute ticks, so the answer holds between them", () => {
  assert.equal(clockAt(Date.parse("2026-11-30T17:04:59.900Z")), "2026-11-30T17:00:00.000Z");
  assert.equal(clockAt(Date.parse("2026-11-30T17:05:00.000Z")), "2026-11-30T17:05:00.000Z");
});
