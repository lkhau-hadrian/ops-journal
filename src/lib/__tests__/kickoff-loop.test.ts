// Onto the Workshop from the loop (gh#331 AC-1): the kick-off's loop part says what ENTAPPS-536's
// loop holds, by the Q11 (a) rule, and the kick-off raises no question about it.
import assert from "node:assert/strict";
import test from "node:test";
import { assemble, kickoffSection, type Kickoff } from "../kickoff.ts";
import { becomes, becomesTable, loopPart, tagOf } from "../kickoff-loop.ts";
import { handGate, kickoff, start, type KickoffIo } from "../plan-cli.ts";
import type { Plan } from "../plan.ts";
import { crew536, KEY, NEVER, SUBS, T0, TAG } from "./loop-fixture.ts";

const parts = (loop?: Kickoff["loop"]): Omit<Kickoff, "hash"> => ({
  key: KEY, at: T0, by: "workshop", words: "Lannon pressed Kick off onto a plan in the Workshop",
  ticket: { key: KEY, title: "FAR/DFARS determination", status: "In Progress", due: null, url: "u", description: "" },
  subtasks: SUBS, pm: { epic: "ENTAPPS-702", doc: [], standing: null, waiting: [], decisions: [], prs: [], report: [] },
  ...(loop ? { loop } : {}),
});

/** The kick-off's world in memory: the plan file, the payload file, the Planner's window. */
function kio() {
  let plan: Plan | null = null, saved: Kickoff | null = null;
  const spawned: string[] = [], closed: string[] = [], pings: string[] = [];
  const io: KickoffIo = {
    read: () => plan, save: (p) => { plan = p; }, subtasks: () => SUBS.map((s) => ({ key: s.key, open: s.open })),
    worktree: () => "/r/planner", spawn: (b) => { spawned.push(b); return "tmux:planner"; }, brief: () => "brief\n\nStart by reading.",
    tell: () => true, alive: (s) => s === "tmux:planner" && spawned.length > 0, close: (s) => { if (s) closed.push(s); },
    ping: (p) => pings.push(p.title), lead: () => {}, now: () => T0,
    readKickoff: () => saved, saveKickoff: (k) => { saved = k; },
  };
  return { io, spawned, closed, pings, plan: () => plan };
}

test("AC-1: 536's loop part: 701 done (merged, though In Progress in Jira), 843 running, 492 tagged, 839 queued, the eight never", () => {
  const c = crew536(), p = loopPart(c.loop, c.log, SUBS);
  assert.equal(p.branch, "agent/entapps-536");
  assert.deepEqual(p.done, [{ key: "ENTAPPS-701", how: "merged · PR #174, 20 Nov" }], "merged at 00:09 UTC on the 21st is the 20th in Pacific time");
  assert.deepEqual(p.running, [{ key: "ENTAPPS-843", state: "pr-open", pr: 203, rounds: 16 }]);
  assert.deepEqual(p.tagged, [{ key: "ENTAPPS-492", tag: TAG, because: `closed without a merge; its commits are under ${TAG}` }]);
  assert.deepEqual(p.queued, ["ENTAPPS-839"]);
  assert.deepEqual(p.never, NEVER);
});

test("Jira's Done is done whatever the loop says; closed with no tag is open work from main", () => {
  const c = crew536();
  const p = loopPart(c.loop, [], SUBS.map((s) => (s.key === "ENTAPPS-839" ? { ...s, open: false, status: "Done" } : s)));
  assert.deepEqual(p.done.map((d) => d.key), ["ENTAPPS-701", "ENTAPPS-839"]);
  assert.equal(p.done.find((d) => d.key === "ENTAPPS-839")!.how, "Done in Jira");
  assert.deepEqual(p.tagged, [{ key: "ENTAPPS-492", tag: null, because: "closed without a merge" }]);
  assert.equal(tagOf(c.log, "ENTAPPS-49"), null, "a whole key: 49 isn't 492");
});

test("AC-1: the table and the brief say what each becomes, and ask nothing (Q11 is settled)", () => {
  const c = crew536(), p = loopPart(c.loop, c.log, SUBS);
  const rows = becomes(p, SUBS);
  assert.equal(rows.length, 12);
  assert.deepEqual(rows.slice(0, 4).map((r) => [r.key, r.kind]), [["ENTAPPS-701", "done"], ["ENTAPPS-843", "adopted"], ["ENTAPPS-492", "from-tag"], ["ENTAPPS-839", "set"]]);
  const table = becomesTable(rows);
  assert.match(table, /^Sub-task\s+On the loop\s+In Jira\s+Becomes$/m);
  assert.match(table, /ENTAPPS-843\s+pr-open, PR #203, 16 rounds\s+In Progress\s+a change set of its own, first: adopted as running/);
  const brief = kickoffSection(assemble(parts(p))).join("\n");
  for (const s of ["From the loop: ENTAPPS-536 is running on the build loop (branch agent/entapps-536)", "ENTAPPS-701 (merged · PR #174, 20 Nov)", "Running: ENTAPPS-843 (pr-open, PR #203, 16 rounds). It must be a change set of its own, first", `starts from ${TAG}, not main`, "Queued on the loop: ENTAPPS-839", `Never on the loop: ${NEVER.join(", ")}`]) assert.ok(brief.includes(s), s);
  assert.doesNotMatch(brief, /Q11|must-ask|\?/, "no question is raised: the rule decides each one");
});

test("AC-1: the kick-off from the loop opens one Planner beside the loop, with no question open, and the loop as it was", () => {
  const c = crew536(), w = kio(), before = JSON.stringify(c.loop);
  const k = assemble(parts(loopPart(c.loop, c.log, SUBS)));
  const r = kickoff(c, { lead: false, because: "Lannon pressed Kick off onto a plan" }, k, w.io);
  assert.equal(r.started, true);
  assert.equal(JSON.stringify(c.loop), before, "the loop isn't touched");
  assert.equal(c.plan?.ask, undefined, "no must-ask question");
  assert.deepEqual(c.plan?.fromLoop, { at: T0, branch: "agent/entapps-536", tags: { "ENTAPPS-492": TAG } });
  assert.match(w.spawned[0], /From the loop: ENTAPPS-536/, "the Planner's brief carries the loop's section");
  assert.match(handGate(c, "ENTAPPS-844", null, null)!, /being drawn onto a plan from the loop: nothing new is handed while the Planner draws\. ENTAPPS-843 keeps going/);
});

test("AC-5: without --from-loop a ticket on the loop is still refused; --from-loop on one that isn't is refused too; old payloads hash the same", () => {
  const c = crew536(), w = kio();
  assert.throws(() => kickoff(c, { lead: false, because: "go" }, assemble(parts()), w.io), /ENTAPPS-536 is on the build loop \(agent\/entapps-536\): it keeps running as it is\. To move it onto a plan, kick it off from the loop: ops kickoff ENTAPPS-536 --from-loop/);
  assert.equal(c.plan, undefined);
  const bare = { key: KEY, workers: [], log: [] };
  assert.throws(() => start(bare, { lead: false, because: "go" }, w.io, { k: assemble(parts(loopPart(crew536().loop, [], SUBS))) }), /isn't on the build loop: kick it off without --from-loop/);
  assert.equal(assemble(parts()).hash, assemble({ ...parts(), loop: undefined }).hash);
  assert.notEqual(assemble(parts()).hash, assemble(parts(loopPart(c.loop, c.log, SUBS))).hash);
});
