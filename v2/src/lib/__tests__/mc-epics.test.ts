// Mission Control's issues as epics (gh#248): which issue is an epic, which leaves hang under
// it, which ones a folded epic still draws, and in what order.
import assert from "node:assert/strict";
import test from "node:test";
import { mcTree, progressLine, type SubState } from "../mc-epics.ts";

const iss = (number: number, parent: number | null = null, total = 0) => ({ number, parent, subs: { total } });
const issues = [iss(151), iss(189, null, 2), iss(191, null, 4), iss(199), iss(210, 189), iss(211, 189), iss(219, 191), iss(220, 191), iss(221, 191), iss(300, 999)];
const states: Record<number, SubState> = { 221: "working", 220: "stuck", 219: "waiting" };
const stateOf = (n: number) => ({ state: states[n] ?? "off", live: n in states });

test("an issue with sub-issues is an epic; one with neither stands alone; none sits under the PM twice", () => {
  const t = mcTree(issues, stateOf, new Set());
  assert.deepEqual(t.epics.map((e) => e.issue.number), [189, 191]);
  assert.deepEqual(t.loose.map((i) => i.number), [151, 199, 300]); // 300's parent is closed: it stands alone
  assert.deepEqual(t.epics[0].subs.map((i) => i.number), [210, 211]);
});

test("within an epic: working, then waiting, then stuck, then the rest by number", () => {
  const t = mcTree([...issues, iss(218, 191)], stateOf, new Set());
  assert.deepEqual(t.epics[1].subs.map((i) => i.number), [221, 219, 220, 218]);
});

test("folded, an epic draws only its live sub-issues; open, all of them", () => {
  const shut = mcTree(issues, stateOf, new Set());
  assert.deepEqual(shut.epics[0].shown, []);
  assert.deepEqual(shut.epics[1].shown.map((i) => i.number), [221, 219, 220]);
  const open = mcTree(issues, stateOf, new Set([189]));
  assert.deepEqual(open.epics[0].shown.map((i) => i.number), [210, 211]);
});

test("an epic whose sub-issues are all closed is still an epic, from GitHub's count", () => {
  assert.deepEqual(mcTree([iss(195, null, 7)], stateOf, new Set()).epics.map((e) => e.issue.number), [195]);
});

test("the progress line", () => {
  assert.equal(progressLine({ done: 3, total: 8, working: 2 }), "3 of 8 done · 2 working");
  assert.equal(progressLine({ done: 0, total: 11, working: 0 }), "0 of 11 done");
});
