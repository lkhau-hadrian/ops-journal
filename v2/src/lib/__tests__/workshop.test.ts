// The Workshop's read (gh#193 193-2): the session each agent opens in place, and its LED.
import assert from "node:assert/strict";
import test from "node:test";
import { agentGraph } from "../../../../src/lib/plan-agents.ts";
import type { PlanStep } from "../../../../src/lib/plan.ts";
import { nodeDot, seatsOf } from "../workshop.ts";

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

test("193-2: a node's LED, by gh#200's table: its session's own state first, else the plan's", () => {
  assert.equal(nodeDot("lane", "building", { live: true, state: "working" }), "working");
  assert.equal(nodeDot("lane", "building", { live: true, state: "idle", stuck: "Logged out" }), "stuck");
  assert.equal(nodeDot("lane", "building", { live: false }), "off", "at work with its window shut: a hollow ring");
  assert.equal(nodeDot("lane", "building"), "working");
  assert.equal(nodeDot("planner", "waiting"), "waiting", "its proposal needs you");
  assert.equal(nodeDot("lead", "idle", { live: true, state: "waiting" }), "waiting", "a question in its window");
  assert.equal(nodeDot("lead", "idle", { live: true, state: "idle" }), "idle");
  assert.equal(nodeDot("check", "waiting"), "none", "no session yet: an empty slot");
  assert.equal(nodeDot("you", "waiting"), "done", "a PR waits only on your merge");
  assert.equal(nodeDot("you", "idle"), "none");
});
