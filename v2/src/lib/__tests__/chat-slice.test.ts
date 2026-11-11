// A long chat in pages of exchanges: the last N, the N before a turn, and the tail after one.
import assert from "node:assert/strict";
import test from "node:test";
import { exchangesBefore, lastExchanges, mergeTail, turnsFrom } from "../chat-slice.ts";

// "a u a a u a": an opening reply, then two exchanges.
const chat = (roles: string) => roles.split(" ").map((r, i) => ({ id: `${r}${i}`, role: r === "u" ? "user" as const : "assistant" as const }));
const ids = (x: { id: string }[]) => x.map((t) => t.id).join(" ");

test("last N exchanges: each starts at one of your messages and runs to the next", () => {
  const c = chat("u a a u a u a a a");
  assert.deepEqual({ ...lastExchanges(c, 2), turns: ids(lastExchanges(c, 2).turns) }, { turns: "u3 a4 u5 a6 a7 a8", more: true });
  assert.equal(ids(lastExchanges(c, 1).turns), "u5 a6 a7 a8");
});

test("last N exchanges: a short chat comes back whole, with nothing more", () => {
  const c = chat("u a u a");
  assert.deepEqual(lastExchanges(c, 20), { turns: c, more: false });
  assert.deepEqual(lastExchanges(c, 2), { turns: c, more: false });
  assert.deepEqual(lastExchanges([], 20), { turns: [], more: false });
});

test("what the agent said before your first message belongs to the first exchange", () => {
  const c = chat("a a u a u a");
  assert.equal(ids(lastExchanges(c, 2).turns), "u2 a3 u4 a5");
  assert.equal(lastExchanges(c, 2).more, true);
  assert.deepEqual(lastExchanges(c, 3), { turns: c, more: false });
});

test("the N exchanges before a turn: the page above the one on screen", () => {
  const c = chat("u a u a u a u a");
  const page = lastExchanges(c, 2);
  assert.equal(ids(page.turns), "u4 a5 u6 a7");
  const above = exchangesBefore(c, page.turns[0].id, 1)!;
  assert.deepEqual({ ...above, turns: ids(above.turns) }, { turns: "u2 a3", more: true });
  const top = exchangesBefore(c, above.turns[0].id, 5)!;
  assert.deepEqual({ ...top, turns: ids(top.turns) }, { turns: "u0 a1", more: false });
  assert.deepEqual(exchangesBefore(c, "u0", 5), { turns: [], more: false });
  assert.equal(exchangesBefore(c, "gone", 5), null);
});

test("after a turn: that turn again (it may have grown) and everything newer", () => {
  const c = chat("u a u a");
  assert.equal(ids(turnsFrom(c, "a3")!), "a3");
  assert.equal(ids(turnsFrom(c, "u2")!), "u2 a3");
  assert.equal(turnsFrom(c, "gone"), null);
});

test("a poll's tail laid over the chat: same turns keep their objects, nothing new changes nothing", () => {
  const prev = [{ id: "u0", role: "user" as const, text: "hi" }, { id: "a1", role: "assistant" as const, text: "on it" }];
  assert.equal(mergeTail(prev, [{ id: "a1", role: "assistant", text: "on it" }]), prev);
  assert.equal(mergeTail(prev, []), prev);
  const grown = mergeTail(prev, [{ id: "a1", role: "assistant", text: "on it, done" }, { id: "u2", role: "user", text: "thanks" }]);
  assert.deepEqual(grown.map((t) => t.text), ["hi", "on it, done", "thanks"]);
  assert.equal(grown[0], prev[0]);
  const added = mergeTail(prev, [{ id: "a1", role: "assistant", text: "on it" }, { id: "u2", role: "user", text: "next" }]);
  assert.equal(added[1], prev[1]);
  assert.equal(added.length, 3);
});
