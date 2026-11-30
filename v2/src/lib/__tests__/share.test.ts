// Structural sharing (gh#395): what didn't change keeps its object, so a memoized section reading it doesn't draw again.
import assert from "node:assert/strict";
import test from "node:test";
import { share } from "../share.ts";

const answer = () => ({ at: "t1", graph: { nodes: [{ id: "lead" }, { id: "lane:1" }] }, states: { S1: { state: "building" }, S2: { state: "waiting" } }, deck: { subs: [] as string[] } });

test("an answer the same as the last gives the last one back", () => {
  const a = answer();
  assert.equal(share(a, answer()), a);
});

test("a change keeps every part that didn't change", () => {
  const a = answer(), b = answer();
  b.states.S1.state = "in review";
  const s = share(a, b);
  assert.notEqual(s, a);
  assert.equal(s.graph, a.graph, "the graph didn't change: the same object");
  assert.equal(s.deck, a.deck);
  assert.equal(s.states.S2, a.states.S2);
  assert.notEqual(s.states, a.states);
  assert.deepEqual(s.states.S1, { state: "in review" });
});

test("an array that grew or a key that went is a change; nothing old is changed in place", () => {
  const a = answer(), b = answer();
  b.graph.nodes.push({ id: "lane:2" });
  delete (b.states as Record<string, unknown>).S2;
  const s = share(a, b);
  assert.equal(s.graph.nodes.length, 3);
  assert.equal(s.graph.nodes[0], a.graph.nodes[0]);
  assert.deepEqual(Object.keys(s.states), ["S1"]);
  assert.equal(a.graph.nodes.length, 2);
});

test("from nothing, the new answer as it is", () => {
  const b = answer();
  assert.equal(share(null, b), b);
});
