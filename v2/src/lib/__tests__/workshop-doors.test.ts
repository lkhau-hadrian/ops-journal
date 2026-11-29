// The issue card's door into the Workshop (gh#311): Kick off… before a plan, Open the plan after; the kick-off it opens is Plan first.
import assert from "node:assert/strict";
import test from "node:test";
import { issueDoor, kickoffCall } from "../workshop-doors.ts";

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
