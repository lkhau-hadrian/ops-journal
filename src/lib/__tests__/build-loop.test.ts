// The build loop's rules: two seats, one branch, items moving through one cycle, and the
// old per-agent crew records read as the seats' history.
import assert from "node:assert/strict";
import test from "node:test";
import { approved, close, current, done, enqueue, fromWorkers, left, legacyInFlight, merged, newLoop, openPr, prBaseRefusal, queued, Refused, reorder, review, startNext, startRefusal } from "../build-loop.ts";
import type { Worker } from "../crew.ts";

const where = { repo: "/repos/litt", worktree: "/repos/litt-entapps-221", base: "abc" };
const t = (n: number) => `2026-10-27T10:${String(n).padStart(2, "0")}:00.000Z`;

test("two sub-tasks in sequence use one builder seat and one branch; the second starts only after the first merges", () => {
  const l = newLoop("ENTAPPS-221", where);
  assert.equal(l.branch, "agent/entapps-221");
  assert.deepEqual([l.seats.builder.id, l.seats.reviewer.id], ["seat:ENTAPPS-221:builder", "seat:ENTAPPS-221:reviewer"]);
  const a = enqueue(l, "ENTAPPS-269", undefined, t(0)), b = enqueue(l, "ENTAPPS-283", "Lannon: go", t(1));
  assert.deepEqual([a.state, b.state, b.because], ["building", "queued", "Lannon: go"]);
  assert.match(startRefusal(l, "ENTAPPS-283")!, /ENTAPPS-269 is building/);
  done(l, "ENTAPPS-269", { summary: "did it" }, t(2));
  review(l, "ENTAPPS-269", "approved", undefined, t(3));
  assert.ok(approved(a));
  openPr(l, "ENTAPPS-269", { number: 77, url: "u" }, { ready: true, why: "w", evidence: [] }, t(4));
  assert.equal(a.state, "pr-open");
  assert.equal(b.state, "queued", "the branch is still the first item's while its PR is open");
  assert.match(startRefusal(l, "ENTAPPS-283")!, /PR #77 is open and not merged yet/);
  const m = merged(l, "ENTAPPS-269", t(5));
  assert.deepEqual([m.item.state, m.item.pr?.merged, m.next?.key, m.next?.state], ["merged", t(5), "ENTAPPS-283", "building"]);
  assert.equal(current(l)?.key, "ENTAPPS-283");
  assert.equal(left(l).length, 1);
});

test("changes re-wakes the same builder; the PR updates in place rather than opening another", () => {
  const l = newLoop("ENTAPPS-221", where);
  const a = enqueue(l, "ENTAPPS-269");
  done(l, "ENTAPPS-269", {});
  review(l, "ENTAPPS-269", "changes", "one note left");
  assert.deepEqual([a.state, a.rounds.length, a.rounds[0].notes], ["changes", 1, "one note left"]);
  assert.throws(() => openPr(l, "ENTAPPS-269", { number: 1, url: "u" }), Refused); // not approved
  done(l, "ENTAPPS-269", { summary: "fixed" }); // the same item, back to review
  review(l, "ENTAPPS-269", "approved", undefined);
  openPr(l, "ENTAPPS-269", { number: 77, url: "u" });
  assert.deepEqual([a.state, a.rounds.map((r) => r.verdict), a.pr?.number], ["pr-open", ["changes", "approved"], 77]);
  // a fix after CodeRabbit: the item stays pr-open on the same PR; nothing new is queued for it
  assert.throws(() => enqueue(l, "ENTAPPS-269"), /already in the loop \(pr-open\)/);
});

test("merge keeps the item (and so the worktree) until GitHub reports merged; only then is the seat free", () => {
  const l = newLoop("ENTAPPS-221", where);
  enqueue(l, "A-1"); enqueue(l, "A-2");
  done(l, "A-1", {}); review(l, "A-1", "approved", undefined); openPr(l, "A-1", { number: 5, url: "u" });
  assert.equal(current(l)?.key, "A-1", "pr-open still holds the branch");
  assert.throws(() => merged(l, "A-2"), /only an open PR can merge/);
  merged(l, "A-1");
  assert.equal(current(l)?.key, "A-2");
});

test("closing an item as already done frees the branch; closing a queued one doesn't start anything", () => {
  const l = newLoop("ENTAPPS-221", where);
  enqueue(l, "A-1"); enqueue(l, "A-2"); enqueue(l, "A-3");
  assert.equal(close(l, "A-3").next, null);
  const r = close(l, "A-1");
  assert.deepEqual([r.item.state, r.next?.key], ["closed", "A-2"]);
  assert.throws(() => close(l, "A-1"), /already left the loop/);
  assert.throws(() => enqueue(l, "A-1"), /already went through the loop/);
});

test("the queue reorders only queued items, in Jira rank order by default", () => {
  const l = newLoop("K", where);
  enqueue(l, "A-1"); enqueue(l, "A-2"); enqueue(l, "A-3"); enqueue(l, "A-4");
  reorder(l, "A-4", "A-2");
  assert.deepEqual(queued(l).map((i) => i.key), ["A-4", "A-2", "A-3"]);
  reorder(l, "A-2");
  assert.deepEqual(queued(l).map((i) => i.key), ["A-4", "A-3", "A-2"]);
  assert.throws(() => reorder(l, "A-1"), /only a queued item/);
});

test("a PR whose base isn't on main is refused with a clear message", () => {
  assert.equal(prBaseRefusal(true, null), null);
  assert.match(prBaseRefusal(false, { branch: "agent/entapps-221", pr: 82 })!, /based on work that isn't on main yet \(agent\/entapps-221, PR #82\)\. A PR is always opened against main/);
  assert.match(prBaseRefusal(false, null)!, /rebase the branch onto origin\/main first/);
});

// ENTAPPS-221 on 27 Oct: 14 agents for 5 sub-tasks, nearly every one on its own branch.
const w = (name: string, role: Worker["role"], subtask: string, state: Worker["state"], branch: string, more: Partial<Worker> = {}): Worker =>
  ({ id: `w_${name.replace(" ", "")}`, name, role, subtask, ticketId: "188", state, branch, worktree: `/repos/${branch}`, repo: "/repos/litt", base: "abc", surface: null, started: t(Number(name.slice(6))), updated: t(Number(name.slice(6)) + 20), ...more });
const legacy221 = [
  w("Agent 1", "worker", "ENTAPPS-269", "stopped", "agent/entapps-269-x-1"),
  w("Agent 2", "reviewer", "ENTAPPS-269", "finished", "agent/entapps-269-x-1", { for: "w_Agent1", notes: "round 1 notes" }),
  w("Agent 3", "reviewer", "ENTAPPS-269", "finished", "agent/entapps-269-x-1", { for: "w_Agent1" }),
  w("Agent 6", "worker", "ENTAPPS-283", "merged", "agent/entapps-269-x-1", { pr: { number: 77, url: "u77" }, onTopOf: "w_Agent1" }),
  w("Agent 7", "reviewer", "ENTAPPS-283", "finished", "agent/entapps-269-x-1", { for: "w_Agent6" }),
  w("Agent 8", "worker", "ENTAPPS-284", "merged", "agent/entapps-284-x-8", { pr: { number: 79, url: "u79" } }),
  w("Agent 12", "worker", "ENTAPPS-321", "merged", "agent/entapps-321-x-12", { pr: { number: 85, url: "u85" } }),
  w("Agent 13", "reviewer", "ENTAPPS-321", "finished", "agent/entapps-321-x-12", { for: "w_Agent12" }),
  w("Agent 14", "worker", "ENTAPPS-321", "working", "agent/entapps-321-x-14"),
];

test("old crew files read as the two seats' history: one item per sub-task, rounds from the reviewers, nothing lost", () => {
  const l = fromWorkers("ENTAPPS-221", legacy221);
  assert.deepEqual(l.items.map((i) => [i.key, i.state, i.legacy]), [
    ["ENTAPPS-269", "closed", true], // its last builder stopped
    ["ENTAPPS-283", "pr-open", true], // an old "merged" with a PR and no merged date: the watcher settles it, never rebuilds it
    ["ENTAPPS-284", "pr-open", true], // the same: a legacy item with a PR is never queued
    ["ENTAPPS-321", "building", true], // Agent 14 still holds it, on its own branch: the ticket stays on the old path
  ]);
  assert.equal(current(l), undefined, "no legacy item holds the loop's branch");
  assert.deepEqual(queued(l), [], "legacy items are never queued");
  assert.equal(legacyInFlight(l)?.key, "ENTAPPS-321");
  assert.equal(startNext(l), null, "nothing starts while an old agent holds work");
  assert.deepEqual(l.items.find((i) => i.key === "ENTAPPS-269")!.rounds.map((r) => [r.verdict, r.notes]), [["changes", "round 1 notes"], ["changes", undefined]]);
  assert.equal(l.items.find((i) => i.key === "ENTAPPS-283")!.pr?.number, 77);
  assert.equal(l.seats.builder.history.length, 5, "every worker is a line of the builder's history");
  assert.equal(l.seats.reviewer.history.length, 4);
  assert.equal(l.seats.builder.history[0].agent, "w_Agent1");
  assert.equal(fromWorkers("ENTAPPS-72", []).items.length, 0, "an empty crew file is an empty loop");
});

test("an approval GitHub sent back since no longer holds (ENTAPPS-746 S1, 30 Nov): the resubmission waits on the Reviewer", async () => {
  const { approved, sentBackSince } = await import("../build-loop.ts");
  const i = { key: "X-1", state: "in review", rounds: [{ n: 1, at: "2026-11-30T21:45:00.000Z", verdict: "approved" }], github: [] as { at: string; key: string; kind: string; text: string }[] } as unknown as Parameters<typeof approved>[0];
  assert.equal(approved(i), true);
  i.github!.push({ at: "2026-11-30T23:53:54.000Z", key: "review:213:1", kind: "review", text: "coderabbitai requested changes" } as never);
  assert.equal(sentBackSince(i), true);
  assert.equal(approved(i), false, "the Builder's resubmission is in review, not approved");
  i.rounds.push({ n: 2, at: "2026-12-01T00:10:00.000Z", verdict: "approved" } as never);
  assert.equal(approved(i), true, "the Reviewer's new round approves it again");
});

test("done on an open PR after its approval opens a new round; the old approval no longer holds (ENTAPPS-839 on #219)", async () => {
  const { done, approved } = await import("../build-loop.ts");
  const l = { branch: "b", worktree: "/w", repo: "/r", base: "a", items: [{ key: "E-1", state: "pr-open", rounds: [{ n: 1, at: "2026-12-01T18:47:00.000Z", verdict: "approved" }], pr: { number: 219, url: "u" } }] } as never;
  const i = done(l, "E-1", { summary: "fixes CodeRabbit's 2 Minors" }, "2026-12-01T21:50:00.000Z");
  assert.equal(i.state, "in review");
  assert.equal(approved(i), false, "the Reviewer looks at the fix");
});
