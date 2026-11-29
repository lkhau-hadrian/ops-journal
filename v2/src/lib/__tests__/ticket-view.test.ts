// A ticket's page and its Kick off tab (gh#311): on the loop, kick-off is a tab away and Workspace stays the default.
import assert from "node:assert/strict";
import test from "node:test";
import { ticketView } from "../ticket-view.ts";

test("ticket page kick-off tab: a ticket on the loop opens the Workshop on ?view=kickoff", () => {
  assert.equal(ticketView({ planned: false, hasCrew: true, view: "kickoff" }), "workshop");
  assert.equal(ticketView({ planned: false, hasCrew: false, view: "kickoff" }), "workshop", "no crew yet, as before");
});

test("ticket page kick-off tab: Workspace stays the default, the other tabs as they were", () => {
  assert.equal(ticketView({ planned: false, hasCrew: true }), "loop");
  assert.equal(ticketView({ planned: false, hasCrew: true, tab: "map" }), "map");
  assert.equal(ticketView({ planned: false, hasCrew: true, tab: "writeup" }), "writeup");
  assert.equal(ticketView({ planned: false, hasCrew: false }), "map", "no crew: its stage map");
  assert.equal(ticketView({ planned: false, hasCrew: false, tab: "loop" }), "loop");
});

test("ticket page kick-off tab: a planned ticket opens on its Workshop, its stages behind ?view=stages", () => {
  assert.equal(ticketView({ planned: true, hasCrew: true }), "workshop");
  assert.equal(ticketView({ planned: true, hasCrew: true, view: "stages" }), "map");
});
