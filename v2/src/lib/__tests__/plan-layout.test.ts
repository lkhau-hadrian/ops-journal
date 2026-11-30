// Where a plan's pictures put things (gh#174): steps in columns by what they wait on, the
// design's parts by their links with cycles drawn back, a state machine as one strip.
import assert from "node:assert/strict";
import test from "node:test";
import { layoutDesign, layoutMachine, layoutSteps, STEP_BOX, STEP_LINE, stepLines } from "../plan-layout.ts";

const at = (l: ReturnType<typeof layoutSteps>) => Object.fromEntries(l.boxes.map((b) => [b.id, [b.col, b.row]]));

test("steps: a column per depth, a fan sits centred on its widest column", () => {
  const l = layoutSteps([{ id: "S1", depends_on: [] }, { id: "S2", depends_on: ["S1"] }, { id: "S3", depends_on: ["S1"] }, { id: "S4", depends_on: ["S2", "S3"] }]);
  assert.deepEqual(at(l), { S1: [0, 0], S2: [1, 0], S3: [1, 1], S4: [2, 0] });
  const y = (id: string) => l.boxes.find((b) => b.id === id)!.y + STEP_BOX.h / 2;
  assert.equal(y("S1"), (y("S2") + y("S3")) / 2);
  assert.equal(y("S4"), y("S1"));
  assert.equal(l.edges.length, 4);
  assert.ok(l.edges.every((e) => !e.back && e.d.startsWith("M")));
  // The arrow leaves the right edge of the step waited on and meets the left edge of the one waiting.
  const s1 = l.boxes.find((b) => b.id === "S1")!, s2 = l.boxes.find((b) => b.id === "S2")!;
  const e = l.edges.find((x) => x.from === "S1" && x.to === "S2")!;
  assert.ok(e.d.startsWith(`M${s1.x + s1.w},${s1.y + s1.h / 2} `));
  assert.ok(e.d.endsWith(` ${s2.x},${s2.y + s2.h / 2}`));
  assert.ok(l.w >= s1.x + 3 * STEP_BOX.w && l.h > 0);
});

test("steps: a column is ordered by the rows of what it waits on", () => {
  // S4 waits on S3 (row 1), S5 on S2 (row 0): S5 sits above S4 though it comes later in the plan.
  const l = layoutSteps([{ id: "S1", depends_on: [] }, { id: "S2", depends_on: ["S1"] }, { id: "S3", depends_on: ["S1"] }, { id: "S4", depends_on: ["S3"] }, { id: "S5", depends_on: ["S2"] }]);
  assert.deepEqual(at(l).S5, [2, 0]);
  assert.deepEqual(at(l).S4, [2, 1]);
});

test("steps: a cycle (refused upstream) is drawn, never looped on; unknown ids are skipped", () => {
  const l = layoutSteps([{ id: "S1", depends_on: ["S2"] }, { id: "S2", depends_on: ["S1", "S9"] }]);
  assert.equal(l.boxes.length, 2);
  assert.equal(l.edges.filter((e) => e.back).length, 1);
  assert.equal(l.edges.length, 2);
});

test("a one-step plan is one box", () => {
  const l = layoutSteps([{ id: "S1", depends_on: [] }]);
  assert.deepEqual(at(l), { S1: [0, 0] });
  assert.deepEqual(l.edges, []);
});

test("design: columns by links, a cycle as a return arc, each link labelled at its middle", () => {
  const l = layoutDesign([{ id: "list" }, { id: "api" }, { id: "store" }], [{ from: "list", to: "api", label: "reads" }, { from: "api", to: "store", label: "writes" }, { from: "store", to: "list", label: "notifies" }]);
  assert.deepEqual(Object.fromEntries(l.boxes.map((b) => [b.id, b.col])), { list: 0, api: 1, store: 2 });
  const back = l.edges.filter((e) => e.back);
  assert.deepEqual(back.map((e) => `${e.from}>${e.to}:${e.label}`), ["store>list:notifies"]);
  assert.ok(l.edges.every((e) => e.at && Number.isFinite(e.at.x) && Number.isFinite(e.at.y)));
  // The return arc runs under the row, so the picture is taller than the boxes.
  assert.ok(l.h > Math.max(...l.boxes.map((b) => b.y + b.h)) + 12);
});

test("machine: states in the order the moves reach them, forward over, back under", () => {
  const m = layoutMachine({ start: "drafting", states: ["approved", "changes", "proposed", "drafting", "orphan"], moves: [
    { from: "drafting", to: "proposed", on: "propose" }, { from: "proposed", to: "approved", on: "Approve" },
    { from: "proposed", to: "changes", on: "Change" }, { from: "changes", to: "drafting", on: "redraw" }, { from: "proposed", to: "proposed", on: "refused" },
  ] });
  assert.deepEqual(m.states.map((s) => s.id), ["drafting", "proposed", "approved", "changes", "orphan"]);
  assert.deepEqual(m.moves.filter((v) => v.back).map((v) => v.on), ["redraw"]);
  const top = m.states[0].y;
  const redraw = m.moves.find((v) => v.on === "redraw")!;
  assert.ok(redraw.at.y > top + m.states[0].h); // under the row
  const change = m.moves.find((v) => v.on === "Change")!;
  assert.ok(change.at.y < top); // over the row
  assert.ok(m.h >= redraw.at.y && m.w > m.states.at(-1)!.x);
});

test("steps wrap: a long chain at 3 columns a band runs on below, with a wire down to the next band", () => {
  const chain = ["S1", "S2", "S3", "S4", "S5", "S6"].map((id, i, a) => ({ id, depends_on: i ? [a[i - 1]] : [] }));
  const flat = layoutSteps(chain), wrapped = layoutSteps(chain, { ...STEP_BOX, wrap: 3 });
  const by = (l: ReturnType<typeof layoutSteps>) => Object.fromEntries(l.boxes.map((b) => [b.id, b]));
  const w = by(wrapped);
  assert.equal(w.S4.x, w.S1.x, "S4 starts the second band, under S1");
  assert.ok(w.S4.y > w.S3.y + w.S3.h, "below the first band");
  assert.ok(wrapped.w < flat.w / 1.8, "about half as wide");
  const down = wrapped.edges.find((e) => e.from === "S3" && e.to === "S4")!;
  assert.ok(!down.back);
  assert.ok(down.d.startsWith(`M${w.S3.x + w.S3.w},`) && down.d.endsWith(` ${w.S4.x},${w.S4.y + w.S4.h / 2}`), "out of S3's right edge, into S4's left");
  assert.deepEqual(layoutSteps(chain.slice(0, 3), { ...STEP_BOX, wrap: 3 }).boxes.map((b) => b.y), layoutSteps(chain.slice(0, 3)).boxes.map((b) => b.y), "a short chain is unchanged");
});

test("design wraps too: five parts in a line at 3 a band, the wire down to the next band keeps its label", () => {
  const parts = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
  const links = [["a", "b"], ["b", "c"], ["c", "d"], ["d", "e"]].map(([from, to]) => ({ from, to, label: `${from} to ${to}` }));
  const l = layoutDesign(parts, links, 3);
  const at = Object.fromEntries(l.boxes.map((b) => [b.id, b]));
  assert.equal(at.d.x, at.a.x);
  assert.ok(at.d.y > at.c.y + at.c.h);
  const cd = l.edges.find((e) => e.from === "c")!;
  assert.ok(!cd.back && cd.label === "c to d" && cd.at!.y < at.d.y, "labelled, above the band it runs into");
});

test("no box ever sits above the frame: a two-step column beside one-step ones starts at the padding", () => {
  for (const wrap of [undefined, 3]) {
    const l = layoutSteps([{ id: "S1", depends_on: [] }, { id: "S2", depends_on: ["S1"] }, { id: "S3", depends_on: ["S1"] }, { id: "S4", depends_on: ["S2", "S3"] }, { id: "S5", depends_on: ["S4"] }], wrap ? { ...STEP_BOX, wrap } : STEP_BOX);
    assert.ok(Math.min(...l.boxes.map((b) => b.y)) >= 12, `wrap ${wrap}: top is inside`);
    assert.ok(Math.max(...l.boxes.map((b) => b.y + b.h)) <= l.h, `wrap ${wrap}: bottom is inside`);
  }
});

test("agents: the template's places (gh#346), left to right on a page, top to bottom in the panel; a label into the same box drawn once", async () => {
  const { layoutAgents, AGENT_BOX } = await import("../plan-layout.ts");
  const nodes = [{ id: "lead", kind: "lead" }, { id: "planner", kind: "planner" }, { id: "lane:1", kind: "lane" }, { id: "lane:2", kind: "lane" }, { id: "reviewer", kind: "reviewer" }, { id: "check:C1", kind: "check" }, { id: "you", kind: "you" }];
  const edges = [{ from: "lead", to: "lane:1", label: "step brief" }, { from: "lead", to: "lane:2", label: "step brief" }, { from: "lane:1", to: "reviewer", label: "diff of the step" }, { from: "lane:2", to: "reviewer", label: "diff of the step" }, { from: "planner", to: "lead", label: "plan r2", back: true }];
  const xy = (l: ReturnType<typeof layoutAgents>) => Object.fromEntries(l.boxes.map((b) => [b.id, [b.x, b.y]]));
  // docs/ticket-workshop-wireframes.html's POS.panel box for box, and POS.page's rows with its columns spread to 860 (gh#356: no label on a box).
  const lr = layoutAgents(nodes, edges, "lr");
  assert.deepEqual(xy(lr), { lead: [28, 150], planner: [28, 14], "lane:1": [258, 80], "lane:2": [258, 214], reviewer: [516, 147], "check:C1": [696, 24], you: [696, 232] });
  assert.deepEqual([lr.w, lr.h, lr.boxes[0].w], [860, 300, AGENT_BOX.lr.w]);
  const tb = layoutAgents(nodes, edges, "tb");
  assert.deepEqual(xy(tb), { lead: [20, 10], planner: [348, 10], "lane:1": [20, 118], "lane:2": [348, 118], reviewer: [184, 236], "check:C1": [20, 366], you: [348, 366] });
  assert.deepEqual([tb.w, tb.h], [528, 440]);
  // Each lane's "step brief" goes to a different box, so both are drawn; "diff of the step" into the Reviewer once.
  assert.deepEqual(lr.edges.map((e) => e.label ?? null), ["step brief", "step brief", "diff of the step", null, "plan r2"]);
  assert.ok(lr.edges[4].back && lr.edges[4].d.startsWith("M118,"), "a return runs 12px off its pair");
  // The kick-off: the two boxes side by side.
  assert.deepEqual(xy(layoutAgents(nodes.slice(0, 2), [], "kick")), { lead: [8, 26], planner: [316, 26] });
  // Three Builders on a page still clear one another; with no Reviewer (one branch), You come up a row in the panel.
  const three = layoutAgents([...nodes.slice(0, 4), { id: "lane:3", kind: "lane" }, { id: "you", kind: "you" }], [], "lr").boxes.filter((b) => b.id.startsWith("lane")).map((b) => b.y);
  assert.ok(three[1] - three[0] >= 58 + 20 && three[2] - three[1] >= 58 + 20);
  assert.equal(layoutAgents([nodes[0], nodes[1], nodes[2], nodes[6]], [], "tb").boxes.find((b) => b.id === "you")!.y, 236);
});

test("steps: maxRows splits a tall column side by side, and edges stay forward (gh#195's roadmap tree)", () => {
  const steps = [...Array.from({ length: 7 }, (_, i) => ({ id: `A${i}`, depends_on: [] as string[] })), { id: "B", depends_on: ["A6"] }];
  const l = layoutSteps(steps, { ...STEP_BOX, maxRows: 3 });
  const at = (id: string) => l.boxes.find((b) => b.id === id)!;
  assert.deepEqual(["A0", "A3", "A6", "B"].map((id) => [at(id).col, at(id).row]), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  assert.deepEqual(l.edges.map((e) => [e.from, e.to, !!e.back]), [["A6", "B", false]]);
  // without it, as before: one column of seven
  assert.equal(new Set(layoutSteps(steps).boxes.filter((b) => b.id.startsWith("A")).map((b) => b.col)).size, 1);
});

test("gh#344: a change set's box grows a line per sub-task and pushes the box under it down; the rest keep their place", () => {
  const steps = [{ id: "S1", depends_on: [] }, { id: "S2", depends_on: [], lines: 4 }, { id: "S3", depends_on: [] }, { id: "S4", depends_on: ["S1"] }];
  const flat = layoutSteps(steps.map(({ lines: _, ...s }) => s)), grown = layoutSteps(steps);
  const by = (l: ReturnType<typeof layoutSteps>) => Object.fromEntries(l.boxes.map((b) => [b.id, b]));
  const f = by(flat), g = by(grown);
  assert.equal(g.S2.h, STEP_BOX.h + 4 * STEP_LINE);
  assert.deepEqual([g.S1.h, g.S3.h, g.S4.h], [STEP_BOX.h, STEP_BOX.h, STEP_BOX.h]);
  assert.equal(g.S1.y, f.S1.y, "the box above stays put");
  assert.equal(g.S3.y - g.S2.y, g.S2.h + 18, "the box under it starts one gap below its bottom");
  assert.equal(grown.h - flat.h, 4 * STEP_LINE);
  assert.deepEqual(stepLines({ subtask: "ENTAPPS-839", subtasks: ["ENTAPPS-839"] }), [], "one sub-task lists nothing more");
  assert.deepEqual(stepLines({ subtask: "ENTAPPS-839" }), []);
  assert.deepEqual(stepLines({ subtask: "ENTAPPS-839", subtasks: ["ENTAPPS-839", "ENTAPPS-840"] }), ["ENTAPPS-839", "ENTAPPS-840"]);
});
