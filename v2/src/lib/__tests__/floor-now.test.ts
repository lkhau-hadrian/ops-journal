// The floor on the map (gh#451, 30 Nov 5:00 PM PT): on seeded data shaped like Lannon's screenshots,
// the working ticket reads Now and sits on top of its project whatever its window; parked tickets
// and their seats read Parked; the step badges are the approved roadmap's order, not Jira's links.
import assert from "node:assert/strict";
import test from "node:test";
import { layout } from "../flow-layout.ts";
import { nowLeadKey, parkedOf, roadmapSteps } from "../flow-projects.ts";
import type { Now } from "../../../../src/lib/now-line.ts";

// Approved roadmap r2: one chain.
const R2 = ["ENTAPPS-746", "ENTAPPS-737", "ENTAPPS-742", "ENTAPPS-738", "ENTAPPS-743", "ENTAPPS-739", "ENTAPPS-740", "ENTAPPS-747", "ENTAPPS-744", "ENTAPPS-745",
  "ENTAPPS-293", "ENTAPPS-497", "ENTAPPS-320", "ENTAPPS-599", "ENTAPPS-621", "ENTAPPS-80", "ENTAPPS-305", "ENTAPPS-319"];
const now: Now = { key: "ENTAPPS-746", under: null, title: "Request to Be Added", href: "/t/legal/ENTAPPS-746", step: "step S1, review round 3 approved, pushed 0f76c35", also: [], pr: { number: 213, url: "u" }, waits: "CodeRabbit and CI on 0f76c35", waitsYou: false, since: null };

test("the badges are the approved roadmap's order: 746 is 1, then 737, 742 … 319, none of them all 1", () => {
  const steps = roadmapSteps(R2, new Set([...R2, "ENTAPPS-999"]));
  assert.deepEqual(R2.map((k) => steps.get(k)?.step), R2.map((_, i) => i + 1));
  for (const k of ["ENTAPPS-621", "ENTAPPS-599", "ENTAPPS-320", "ENTAPPS-293", "ENTAPPS-80", "ENTAPPS-497", "ENTAPPS-305", "ENTAPPS-319"]) assert.notEqual(steps.get(k)?.step, 1, `${k} isn't step 1`);
  assert.deepEqual(steps.get("ENTAPPS-737"), { step: 2, by: "roadmap", waitsOn: ["ENTAPPS-746"], unblocks: ["ENTAPPS-742"], ready: false });
  assert.equal(steps.get("ENTAPPS-999"), undefined, "a ticket the roadmap hasn't placed has no badge");
  // A ticket done since is off the line: the rest close up.
  assert.equal(roadmapSteps(R2, new Set(R2.slice(1))).get("ENTAPPS-737")?.step, 1);
});

test("the Now ticket sits on top of its project, its window open or not; the rest in the roadmap's order", () => {
  assert.equal(nowLeadKey(now, (k) => R2.includes(k)), "ENTAPPS-746");
  assert.equal(nowLeadKey({ ...now, key: "ENTAPPS-831", under: "ENTAPPS-744" }, (k) => R2.includes(k)), "ENTAPPS-744", "a sub-task ticket's plan lights the board key it works under");
  assert.equal(nowLeadKey(null, () => true), null);
  const steps = roadmapSteps(R2, new Set(R2));
  // Jira's order put 746 last, its window closed (live false).
  const mgrs = [...R2.slice(1), R2[0]].map((k) => ({ id: `mgr:${k}`, kind: "manager", parent: "proj:ENTAPPS-292", dept: "legal", live: k !== "ENTAPPS-746" ? undefined : false, order: steps.get(k), ...(k === "ENTAPPS-746" ? { now: { step: now.step, waits: now.waits } } : {}) }));
  const at = layout([{ id: "dir:legal", kind: "director", parent: "vp", dept: "legal" }, { id: "proj:ENTAPPS-292", kind: "project", parent: "dir:legal", dept: "legal" }, ...mgrs]);
  const top = (id: string) => at.get(id)!.y;
  const first = Math.min(...mgrs.map((m) => top(m.id)));
  assert.equal(top("mgr:ENTAPPS-746"), first, "746 is on the top row");
  const below = mgrs.filter((m) => m.id !== "mgr:ENTAPPS-746").sort((a, b) => top(a.id) - top(b.id) || at.get(a.id)!.x - at.get(b.id)!.x).map((m) => m.id.slice(4));
  assert.deepEqual(below.slice(0, 3), ["ENTAPPS-737", "ENTAPPS-742", "ENTAPPS-738"], "then the roadmap's order");
});

test("a parked ticket and its seats read Parked", () => {
  const seats = new Map([
    ["proj:E", { kind: "project", parent: "dir:legal" }],
    ["mgr:ENTAPPS-320", { kind: "manager", parent: "proj:E", parked: "one per project, go" }],
    ["seat:ENTAPPS-320:S2:builder", { kind: "builder", parent: "mgr:ENTAPPS-320" }],
    ["seat:ENTAPPS-320:planner", { kind: "planner", parent: "mgr:ENTAPPS-320" }],
    ["mgr:ENTAPPS-746", { kind: "manager", parent: "proj:E" }],
    ["seat:ENTAPPS-746:S1:builder", { kind: "builder", parent: "mgr:ENTAPPS-746" }],
  ].map(([id, s]) => [id, s as { kind: string; parent: string | null; parked?: string }]));
  const of = (id: string) => parkedOf(seats.get(id)!, (x) => seats.get(x));
  assert.equal(of("seat:ENTAPPS-320:S2:builder"), "one per project, go");
  assert.equal(of("seat:ENTAPPS-320:planner"), "one per project, go");
  assert.equal(of("mgr:ENTAPPS-320"), "one per project, go");
  assert.equal(of("seat:ENTAPPS-746:S1:builder"), undefined, "the running ticket's seats aren't parked");
  assert.equal(of("mgr:ENTAPPS-746"), undefined, "nor is a sibling under the same project");
});
