// The ticket canvas's placement rule: done beats target beats even spread, the scale
// follows the ticket's due date, requirements attach to the next sub-task, sessions
// to the sub-task they worked on.
import assert from "node:assert/strict";
import test from "node:test";
import { buildCanvas, placeSteps } from "../canvas.ts";
import type { Lifecycle, Step } from "../lifecycle.ts";
import type { Session } from "../../../../src/lib/pm/sessions.ts";

const D = (s: string) => Date.parse(s + "T00:00:00Z");
const step = (n: number, over: Partial<Step> = {}): Step => ({
  key: `X-${n}`, title: `step ${n}`, status: "todo", requirement: false, owner: "", created: "", order: n, target: null, started: null, finished: null, sessions: [], activeMin: 0, ...over,
});
const sess = (label: string): Session => ({ label, jiraKey: "X-1", subtask: null, ticketId: "1", ticketTitle: "t", segmentId: label, start: "2026-10-17T10:00:00.000Z", end: null, activeMin: 10, wallMin: 10, running: true, repo: null, branch: null, conversation: null, manager: false, workerId: null });
const lc = (steps: Step[], task: Partial<Lifecycle["task"]> = {}): Lifecycle => ({
  created: "2026-10-15T09:00:00.000Z", task: { actualStart: "", actualEnd: "", planEnd: "2026-10-25", ...task } as Lifecycle["task"], story: "", requester: "",
  steps, milestones: [], notes: [], activeMin: 0, sessionCount: 0, since: null,
});
const now = D("2026-10-18");

test("undated open sub-tasks spread evenly from today to due", () => {
  const p = placeSteps([step(1), step(2), step(3)], D("2026-10-11"), D("2026-10-23"), D("2026-10-15"));
  assert.deepEqual(p.map((x) => new Date(x.at).toISOString().slice(0, 10)), ["2026-10-17", "2026-10-19", "2026-10-21"]);
  assert.deepEqual(p.map((x) => x.source), ["spread", "spread", "spread"]);
});

test("a done date wins over a target, and a target anchors the spread around it", () => {
  const p = placeSteps([
    step(1, { status: "done", finished: "2026-10-16", target: "2026-10-20" }),
    step(2), step(3, { target: "2026-10-22" }), step(4),
  ], D("2026-10-12"), D("2026-10-26"), D("2026-10-16"));
  const at = p.map((x) => new Date(x.at).toISOString().slice(0, 10));
  assert.equal(at[0], "2026-10-16"); // done
  assert.equal(at[1], "2026-10-19"); // halfway between today (16) and the target (22)
  assert.equal(at[2], "2026-10-22"); // target
  assert.equal(at[3], "2026-10-24"); // halfway between 22 and 26
  assert.deepEqual(p.map((x) => x.source), ["done", "spread", "target", "spread"]);
});

test("moving the ticket's due date rescales the undated sub-tasks", () => {
  const a = buildCanvas(lc([step(1), step(2)], { planEnd: "2026-10-21" }), now);
  const b = buildCanvas(lc([step(1), step(2)], { planEnd: "2026-10-27" }), now);
  const xs = (c: ReturnType<typeof buildCanvas>) => c.shapes.filter((s) => s.kind === "step").map((s) => s.x);
  assert.ok(xs(b)[1] > xs(a)[1]);
});

test("the spine runs start → sub-tasks in order → due, and a requirement hangs off the next sub-task", () => {
  const c = buildCanvas(lc([step(1), step(2, { requirement: true }), step(3)]), now);
  assert.deepEqual(c.edges.filter((e) => e.kind === "spine").map((e) => `${e.from}>${e.to}`), ["start>step:X-1", "step:X-1>step:X-3", "step:X-3>end"]);
  const req = c.shapes.find((s) => s.kind === "req")!;
  assert.equal(req.kind === "req" && req.parent, "step:X-3");
  assert.ok(req.y > 0); // below the spine
});

test("a session hangs off the sub-task it worked on; one on the ticket itself off the start", () => {
  const itself = step(0, { key: "", sessions: [sess("X-1-B")] });
  const c = buildCanvas(lc([step(1, { sessions: [sess("X-1-A")] }), itself]), now);
  const a = c.shapes.find((s) => s.kind === "session" && s.session.label === "X-1-A")!;
  const b = c.shapes.find((s) => s.kind === "session" && s.session.label === "X-1-B")!;
  assert.equal(a.kind === "session" && a.parent, "step:X-1");
  assert.equal(b.kind === "session" && b.parent, "start");
});

test("an open ticket past its due date stretches to today and is marked late", () => {
  const c = buildCanvas(lc([step(1)], { planEnd: "2026-10-16" }), now);
  const end = c.shapes.find((s) => s.id === "end")!;
  assert.equal(end.kind === "end" && end.late, true);
  assert.ok(c.to >= now);
});

test("open work is never drawn in the past, even between done steps", () => {
  const p = placeSteps([step(1, { status: "done", finished: "2026-10-12" }), step(2), step(3, { status: "done", finished: "2026-10-14" })], D("2026-10-10"), D("2026-10-24"), D("2026-10-18"));
  assert.ok(p[1].at >= D("2026-10-18"));
});

test("same-day sub-tasks stay on the straight spine, in order, never overlapping", () => {
  const many = [1, 2, 3, 4].map((n) => step(n, { status: "done", finished: "2026-10-13" }));
  const c = buildCanvas(lc(many, { actualStart: "2026-10-12" }), now);
  const spine = c.shapes.filter((s) => s.kind === "step" || s.kind === "start" || s.kind === "end");
  assert.ok(spine.every((s) => s.y === 0));
  for (let i = 1; i < spine.length; i++) assert.ok(spine[i].x - spine[i - 1].x >= 160, `gap ${i}`);
  assert.deepEqual(c.shapes.filter((s) => s.kind === "step").map((s) => s.kind === "step" && s.step.order), [1, 2, 3, 4]);
});

test("the time axis stays in order through a stretched stretch", () => {
  const c = buildCanvas(lc([1, 2, 3].map((n) => step(n, { status: "done", finished: "2026-10-13" })), { actualStart: "2026-10-12" }), now);
  for (let i = 1; i < c.anchors.length; i++) assert.ok(c.anchors[i].x >= c.anchors[i - 1].x && c.anchors[i].t >= c.anchors[i - 1].t);
});
