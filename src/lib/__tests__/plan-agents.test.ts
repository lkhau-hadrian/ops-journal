// Who runs a plan (gh#193): the orchestration's rules, his edits, the agent graph and what lights together.
import assert from "node:assert/strict";
import test from "node:test";
import { agentGraph, agentStates, applyEdits, checkAgents, checkWord, editWords, linked, widest, type Check } from "../plan-agents.ts";
import { agentsOf, checkPlan, readPlan, refusal, type Box, type Plan, type PlanStep } from "../plan.ts";

const step = (id: string, depends_on: string[] = []): PlanStep => ({ id, title: `Step ${id}`, subtask: null, changes: [`src/${id}.ts`], depends_on, criteria: [`${id} passes`], size: { est: "S", loc: 100 } });
const check = (o: Partial<Check> = {}): Check => ({ id: "C1", kind: "verify", after: "S2", brief: "Look at the screens", criteria: ["Only NDAs show"], blocks: true, by: "lannon", ...o });
// S1 → S2 → S4, S1 → S3 → S5: the wireframes' plan.
const five = [step("S1"), step("S2", ["S1"]), step("S3", ["S1"]), step("S4", ["S2"]), step("S5", ["S3"])];
const plan = (agents?: unknown, steps = five) => ({ summary: "s", steps, design: { parts: [], links: [], machines: [] }, ...(agents !== undefined ? { agents } : {}) });
const texts = (f: { rule: string; text: string }[], rule: string) => f.filter((x) => x.rule === rule).map((x) => x.text);

test("a plan with no agents is checked as before; a good orchestration passes with nothing to say", () => {
  assert.deepEqual(checkPlan(plan()), []);
  assert.deepEqual(checkPlan(plan({ cap: 2, checks: [check()] })), []);
});

test("AC-4: a check with no criterion is refused, as is one with no brief, naming each", () => {
  const f = checkPlan(plan({ cap: 2, checks: [check({ criteria: [" "] }), check({ id: "C2", brief: "" })] }));
  assert.deepEqual(texts(f, "O-CRITERIA"), ["C1 has no criteria: say what it passes on"]);
  assert.deepEqual(texts(f, "O-BRIEF"), ["C2 has no brief: say what it does"]);
  assert.match(refusal(f)!, /^the plan is refused \(2 problems\)/);
});

test("the cap, ids and where a check sits are refused with their reasons", () => {
  const f = checkPlan(plan({ cap: 5, checks: [check(), check({ after: "S9" }), check({ id: "V1" })] }));
  assert.deepEqual(texts(f, "O-CAP"), ["the cap is 5: Builders at once is 1, 2 or 3"]);
  assert.deepEqual(texts(f, "O-IDS"), ["two checks are called C1", "V1 isn't a check id: name checks C1, C2, …"]);
  assert.deepEqual(texts(f, "O-AT"), ["C1 runs after S9, which isn't a step"]);
});

test("an orchestration that isn't one is refused on its shape alone", () => {
  assert.deepEqual(texts(checkPlan(plan(3)), "O-SHAPE"), ["the agents aren't { cap, checks }"]);
  assert.deepEqual(texts(checkPlan(plan({ cap: 2, checks: [{ ...check(), kind: "Audit Trail!", criteria: "x" }] })), "O-SHAPE"), ["C1's kind isn't a role name: lowercase, hyphens for spaces (verify, review, security-review)", "C1's criteria isn't a list of text"]);
});

test("the cap that can never fill is a warning, never a refusal", () => {
  assert.equal(widest(five), 2);
  assert.equal(widest([step("S1"), step("S2", ["S1"]), step("S3", ["S2"])]), 1);
  assert.equal(widest([step("S1"), step("S2"), step("S3"), step("S4", ["S1", "S2", "S3"])]), 3);
  const f = checkPlan(plan({ cap: 3, checks: [] }));
  assert.deepEqual(texts(f, "O-IDLE"), ["the cap is 3, but at most two steps can run at once: one Builder would never start"]);
  assert.equal(refusal(f), null);
  assert.deepEqual(checkAgents({ cap: 3, checks: [] }, [step("S1"), step("S2", ["S1"])]).map((x) => x.text), ["the cap is 3, but at most one step can run at once: two Builders would never start"]);
});

test("readPlan keeps the orchestration, blocks and by filled in; none stays none", () => {
  const { plan: p } = readPlan(plan({ cap: 2, checks: [{ id: "C1", kind: "review", after: "S5", brief: " Second look ", criteria: ["a", ""] }] }));
  assert.deepEqual(p!.agents, { runner: "steps", cap: 2, checks: [{ id: "C1", kind: "review", after: "S5", brief: "Second look", criteria: ["a"], blocks: true, by: "planner" }] });
  assert.equal(readPlan(plan()).plan!.agents, undefined);
});

test("AC-4: his edits apply in order; a cycle he drags in is refused by checkPlan with its reason", () => {
  const base = { ...plan({ cap: 2, checks: [] }), agents: { runner: "steps" as const, cap: 2 as const, checks: [] } };
  const { plan: p, problems } = applyEdits(base, [
    { op: "add-check", check: { kind: "verify", after: "S2", brief: "Screens at 1512 and 1920", criteria: ["Only NDAs show"] } },
    { op: "cap", cap: 1 },
    { op: "depends", step: "S4", depends_on: ["S2", "S3", "S2"] },
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(p.agents, { runner: "steps", cap: 1, checks: [{ id: "C1", kind: "verify", after: "S2", brief: "Screens at 1512 and 1920", criteria: ["Only NDAs show"], blocks: true, by: "lannon" }] });
  assert.deepEqual(p.steps.find((s) => s.id === "S4")!.depends_on, ["S2", "S3"]);
  assert.deepEqual(base.steps.find((s) => s.id === "S4")!.depends_on, ["S2"], "the plan it started from is untouched");
  assert.deepEqual(checkPlan(p), []);
  const loop = applyEdits(base, [{ op: "depends", step: "S2", depends_on: ["S1", "S4"] }]).plan;
  assert.deepEqual(texts(checkPlan(loop), "D-ACYCLIC"), ["the steps go round in a circle: S2 → S4 → S2"]);
});

test("removing and changing checks; a removed id isn't reused; an edit on nothing is said, not thrown", () => {
  const base = { steps: five, agents: { runner: "steps" as const, cap: 2 as const, checks: [check(), check({ id: "C2", after: "S3" })] } };
  const r = applyEdits(base, [{ op: "remove-check", id: "C2" }, { op: "check", id: "C1", blocks: false }, { op: "add-check", check: { kind: "review", after: "S5", brief: "b", criteria: ["c"] } }, { op: "remove-check", id: "C9" }, { op: "depends", step: "S8", depends_on: [] }]);
  assert.deepEqual(r.plan.agents!.checks.map((c) => [c.id, c.blocks]), [["C1", false], ["C3", true]]);
  assert.deepEqual(r.problems, ["there's no check C9 to remove", "there's no step S8 to change"]);
  assert.equal(editWords(base, [{ op: "add-check", check: { kind: "verify", after: "S3", brief: "b", criteria: ["c"] } }, { op: "cap", cap: 3 }, { op: "depends", step: "S4", depends_on: [] }]),
    "added C3, a verifier after S3; Builders at once 2 → 3; S4 now waits on nothing");
});

const lanes = { S1: 1, S2: 1, S4: 1, S3: 2, S5: 2 };
const g = agentGraph({ steps: five, revision: 2, agents: { runner: "steps", cap: 2, checks: [check()] } }, lanes);

test("the agent graph is drawn from the plan: a lane per Builder slot, each check, and You at the end", () => {
  assert.deepEqual(g.nodes.map((n) => `${n.id}:${n.steps.join(",")}`), ["lead:", "planner:", "lane:1:S1,S2,S4", "lane:2:S3,S5", "reviewer:S1,S2,S3,S4,S5", "check:C1:S2", "you:"]);
  const e = new Map(g.edges.map((x) => [`${x.from}>${x.to}`, x]));
  assert.equal(e.get("lead>planner")!.label, "kick-off payload");
  assert.equal(e.get("planner>lead")!.label, "plan r2");
  assert.equal(e.get("reviewer>check:C1")!.label, "approved S2");
  // S2 and S4 share lane 1: the fail and the pass go along one wire, both said.
  assert.equal(e.get("check:C1>lane:1")!.label, "fails: S2 back · passes: S4 may start");
  assert.equal(e.get("reviewer>you")!.label, "PR ready");
  // An old plan: cap 3, no checks.
  assert.deepEqual(agentGraph({ steps: five, revision: 1 }).nodes.filter((n) => n.kind === "lane").map((n) => n.steps.length), [5, 0, 0]);
});

const boxes: Record<string, Box> = { S1: { state: "approved", word: "PR #212 open", pr: 212 }, S2: { state: "building", word: "Building" }, S3: { state: "in review", word: "reviewing" }, S4: { state: "waiting", word: "waits on S2" }, S5: { state: "waiting", word: "waits on S3" } };

test("every node reads the step boxes: a lane takes its step's state, the Reviewer the desk's, You the PRs", () => {
  const s = agentStates({ status: "approved", revision: 3, steps: five, agents: { runner: "steps", cap: 2, checks: [check()] } }, boxes, g, { on: "S3", line: [] });
  assert.deepEqual(s["lane:1"], { state: "building", word: "S2 · building · next S4" });
  assert.deepEqual(s["lane:2"], { state: "in review", word: "S3 · reviewing · next S5" });
  assert.deepEqual(s.reviewer, { state: "in review", word: "reviewing S3" });
  assert.deepEqual(s["check:C1"], { state: "waiting", word: "waits for S2" });
  assert.deepEqual(s.you, { state: "waiting", word: "1 PR to merge" });
  assert.deepEqual(s.planner, { state: "done", word: "r3 approved" });
  assert.equal(agentStates({ status: "approved", revision: 3, steps: five }, boxes, g, undefined, { C1: { state: "running", at: "x" } })["check:C1"].word, "running on S2");
});

test("AC-3: hovering a step, a lane, a check or a row lights the same things in all three views", () => {
  assert.deepEqual(linked({ kind: "step", id: "S2" }, g, boxes), { steps: ["S2"], nodes: ["lane:1", "check:C1"], rows: ["S2", "C1"] });
  assert.deepEqual(linked({ kind: "step", id: "S3" }, g, boxes), { steps: ["S3"], nodes: ["lane:2", "reviewer"], rows: ["S3"] });
  assert.deepEqual(linked({ kind: "row", id: "S3" }, g, boxes), linked({ kind: "step", id: "S3" }, g, boxes));
  assert.deepEqual(linked({ kind: "node", id: "lane:2" }, g, boxes), { steps: ["S3", "S5"], nodes: ["lane:2"], rows: ["S3", "S5"] });
  assert.deepEqual(linked({ kind: "row", id: "C1" }, g, boxes), { steps: ["S2"], nodes: ["check:C1", "lane:1"], rows: ["C1", "S2"] });
  assert.deepEqual(linked({ kind: "node", id: "reviewer" }, g, boxes).steps, ["S3"]);
  assert.deepEqual(linked({ kind: "node", id: "you" }, g, boxes).steps, ["S1"]);
  assert.deepEqual(linked(null, g), { steps: [], nodes: [], rows: [] });
});

// docs/plans-on-the-map.md §3.3's example, as a plan file from before #193 (no agents, no runner).
const OLD: Plan = { key: "ENTAPPS-999", revision: 2, status: "proposed", written: "2026-11-25T17:40:00Z", summary: "Adds a filter for matter type.", questions: [], approved: null, changes: [{ at: "2026-11-25T16:58:00Z", revision: 1, note: "Saved views are their own step" }],
  steps: [{ id: "S1", title: "The API filters", subtask: "ENTAPPS-1001", changes: ["src/lib/requests.ts"], depends_on: [], criteria: ["npm test"], size: { est: "S", loc: 120 } },
    { id: "S2", title: "The list filters", subtask: "ENTAPPS-1002", changes: ["src/lib/views.ts"], depends_on: ["S1"], criteria: ["at 1512 and 1920"], do_not_touch: ["src/lib/requests.ts"], size: { est: "M", loc: 260 } },
    { id: "S3", title: "Saved views", subtask: null, changes: ["src/lib/views.ts"], depends_on: ["S1"], criteria: ["npm test: views"], size: { est: "L" } }],
  design: { parts: [{ id: "api", label: "GET /api/requests", kind: "route", steps: ["S1"] }], links: [], machines: [] } };

test("F5: a plan saved before #193 checks exactly as it did, and runs as cap 3 with no checks", () => {
  assert.deepEqual(checkPlan(OLD).map((f) => `${f.level}:${f.rule}: ${f.text}`), [
    "warn:P-OVERLAP: S2 and S3 both change src/lib/views.ts but don't wait on each other: they'll conflict",
    "warn:P-SIZE: S3 is estimated L with no line count: say how many, or split it",
  ]);
  assert.deepEqual(agentsOf(OLD), { runner: "steps", cap: 3, checks: [] });
});

test("F5: a GitHub issue's plan runs on one branch: one Builder, no shared Reviewer, and no checks", () => {
  assert.deepEqual(agentsOf({ key: "gh#191" }), { runner: "one-branch", cap: 1, checks: [] });
  const f = checkPlan({ ...plan({ runner: "one-branch", cap: 2, checks: [check()] }), key: "gh#191" });
  assert.deepEqual(f.filter((x) => x.level === "error").map((x) => x.text), ["the cap is 2, but a one-branch plan has one Builder: the cap is 1", "C1 can't run: a one-branch plan has one Builder and no checks"]);
  const g1 = agentGraph({ key: "gh#191", steps: five, revision: 1 });
  assert.deepEqual(g1.nodes.map((n) => n.id), ["lead", "planner", "lane:1", "you"]);
  assert.deepEqual(g1.edges.find((e) => e.to === "you"), { from: "lane:1", to: "you", label: "the PR, on your word" });
});

test("F5: three independent steps at cap 2 are two Builder lanes and one Reviewer, each lane handing its steps to the Reviewer", () => {
  const three = [step("S1"), step("S2"), step("S3")];
  const g3 = agentGraph({ steps: three, revision: 1, agents: { runner: "steps", cap: 2, checks: [] } }, { S1: 1, S2: 2, S3: 1 });
  const lanes = g3.nodes.filter((n) => n.kind === "lane");
  assert.deepEqual(lanes.map((n) => n.steps), [["S1", "S3"], ["S2"]]);
  assert.equal(g3.nodes.filter((n) => n.kind === "reviewer").length, 1);
  for (const s of three) { const lane = lanes.find((n) => n.steps.includes(s.id))!; assert.ok(g3.edges.some((e) => e.from === lane.id && e.to === "reviewer"), s.id); }
});

test("193-5: a check's role is an open list: any role name passes, known ones read in words, others as their name", () => {
  for (const kind of ["researcher", "architect", "test-writer", "security-review"]) assert.deepEqual(checkPlan(plan({ cap: 2, checks: [check({ kind })] })), [], kind);
  assert.deepEqual([checkWord("verify"), checkWord("review"), checkWord("security-review")], ["verifier", "second reviewer", "security review"]);
  assert.equal(editWords({ steps: five }, [{ op: "add-check", check: { kind: "security-review", after: "S3", brief: "b", criteria: ["c"] } }]), "added C1, a security review after S3");
  assert.equal(agentGraph({ steps: five, revision: 1, agents: { runner: "steps", cap: 2, checks: [check({ kind: "test-writer" })] } }).nodes.find((n) => n.kind === "check")!.label, "C1 · test writer");
});
