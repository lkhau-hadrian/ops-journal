// The issue card's door into the Workshop (gh#311): Kick off… before a plan, Open the plan after; the kick-off it opens is Plan first.
import assert from "node:assert/strict";
import test from "node:test";
import { issueDoor, kickoffCall, leadDoor, roadmapDoor } from "../workshop-doors.ts";

test("issue kick-off door: an issue with no plan shows Kick off… on gh#N", () => {
  assert.deepEqual(issueDoor({ issue: { number: 311 } }), { label: "Kick off…", key: "gh#311" });
});

test("issue kick-off door: an issue with a plan shows Open the plan, and no Kick off…", () => {
  assert.deepEqual(issueDoor({ issue: { number: 191 }, plan: { key: "gh#191" } }), { label: "Open the plan", key: "gh#191" });
  assert.equal(issueDoor({ plan: { key: "ENT-1" } }), null, "not an issue: no issue door");
});

test("issue kick-off door: the Workshop's kick-off on gh#N is Plan first; a Jira key's stays ops kickoff", () => {
  assert.deepEqual(kickoffCall("gh#311", { dry: true }), ["launch", "gh#311", "--plan", "--dry"]);
  assert.deepEqual(kickoffCall("gh#311", { dry: false, words: "ignored" }), ["launch", "gh#311", "--plan"]);
  assert.deepEqual(kickoffCall("ENTAPPS-320", { dry: true }), ["kickoff", "ENTAPPS-320", "--by", "workshop", "--because", "Lannon is looking at the kick-off in the Workshop", "--dry"]);
  assert.deepEqual(kickoffCall("ENTAPPS-320", { dry: false, words: "go" }), ["kickoff", "ENTAPPS-320", "--by", "workshop", "--because", 'Lannon pressed Kick off in the Workshop: "go"']);
});

test("PM's Workshop door (gh#317): a Mission Control epic opens on gh#N, a Jira project on its epic; no epic, no door", () => {
  assert.equal(roadmapDoor({ kind: "project", epic: { number: 195 } }), "gh#195");
  assert.equal(roadmapDoor({ kind: "project", project: { epic: "ENTAPPS-980" } }), "ENTAPPS-980");
  assert.equal(roadmapDoor({ kind: "project", project: { epic: null } }), null, "Issues with no epic");
  assert.equal(roadmapDoor({ kind: "issue", epic: { number: 195 } }), null, "only a project seat");
});

test("a task lead's Workshop tab (gh#353): its plan, else its kick-off, on the loop too; other seats have none", () => {
  assert.equal(leadDoor({ kind: "manager", title: "ENTAPPS-320" }), "ENTAPPS-320", "no plan: the kick-off on its key");
  assert.equal(leadDoor({ kind: "manager", title: "ENTAPPS-301", plan: { key: "ENTAPPS-301" } }), "ENTAPPS-301");
  assert.equal(leadDoor({ kind: "issue", title: "Workshop tab", issue: { number: 353 } }), "gh#353");
  assert.equal(leadDoor({ kind: "planner", title: "Planner", plan: { key: "gh#191" } }), "gh#191");
  assert.equal(leadDoor({ kind: "builder", title: "Builder" }), null);
  assert.equal(leadDoor({ kind: "project", title: "Legal" }), null);
});
