// A plan drawn from the loop (gh#331 AC-2): P-ADOPT keeps 843 a change set of its own, first; 701,
// done on the loop, gets no step and isn't asked for; 492's change set starts from its tag.
import assert from "node:assert/strict";
import test from "node:test";
import { assemble, type Kickoff } from "../kickoff.ts";
import { crewLoopCtx, loopPart } from "../kickoff-loop.ts";
import { checkPlan, type Plan, type PlanStep } from "../plan.ts";
import { approve, kickoff, propose, type KickoffIo, type Planned } from "../plan-cli.ts";
import { startSteps, type RunIo } from "../plan-run.ts";
import { crew536, draft, GOOD_STEPS, KEY, SUBS, T0, TAG } from "./loop-fixture.ts";

const subs = SUBS.map((s) => ({ key: s.key, open: s.open }));
/** The check's context as plan-cli builds it while the plan is drafted beside the loop. */
const ctx = () => { const c = crew536(); c.plan = { since: T0, because: "go", fromLoop: { at: T0, branch: c.loop.branch } }; return { subtasks: subs, ...crewLoopCtx(c, subs) }; };
const errors = (steps: PlanStep[], o: Partial<ReturnType<typeof ctx>> = {}) => checkPlan(draft(steps), { ...ctx(), ...o }).filter((f) => f.level === "error").map((f) => f.text);
const RUNNING = "ENTAPPS-843 is running on PR #203: it must be a change set of its own, first";

test("AC-2: the plan as §6.2 draws it passes: no step for 701, and P-SUBTASKS-LEFT doesn't ask for it", () => {
  const f = checkPlan(draft(), ctx());
  assert.deepEqual(f.filter((x) => x.level === "error"), []);
  assert.ok(!f.some((x) => x.rule === "P-SUBTASKS-LEFT"), "701 is done on the loop: nothing to build");
  assert.deepEqual(ctx().doneOnLoop, ["ENTAPPS-701"]);
  assert.deepEqual(ctx().adopt, [{ key: "ENTAPPS-843", pr: 203 }]);
  // Without the loop's context, 701 would be asked for.
  assert.ok(checkPlan(draft(), { subtasks: subs }).some((x) => x.rule === "P-SUBTASKS-LEFT" && x.text.startsWith("ENTAPPS-701")));
});

test("AC-2: P-ADOPT refuses a plan that drops 843, groups it with others, or puts it after an unstarted step; and a step for 701", () => {
  const g = GOOD_STEPS();
  assert.deepEqual(errors(g.slice(1)), [RUNNING], "dropped");
  const grouped = [{ ...g[0], subtasks: ["ENTAPPS-843", "ENTAPPS-839"], why: "both stages" }, ...g.slice(1).map((s) => (s.id === "S3" ? { ...s, subtask: "ENTAPPS-841", subtasks: undefined, why: undefined } : s))];
  assert.deepEqual(errors(grouped), [RUNNING], "in a change set with others");
  assert.deepEqual(errors([g[1], g[0], ...g.slice(2)]), [RUNNING], "after S2, which hasn't started");
  assert.deepEqual(errors([{ ...g[0], depends_on: ["S4"] }, ...g.slice(1)]), [RUNNING], "waiting on S4");
  assert.deepEqual(errors([...g, { ...g[0], id: "S6", subtask: "ENTAPPS-701", title: "701 again" }]), ["ENTAPPS-701 is done on the loop: it's in no change set"]);
  assert.deepEqual(errors(g, { adopt: [{ key: "ENTAPPS-843", pr: 203, base: "agent/entapps-536-s2" }] }), ["ENTAPPS-843's PR #203 is based on agent/entapps-536-s2, not main: its step couldn't keep it"]);
});

/** Kick-off, propose and approve through plan-cli, in memory, as ops does; then the scheduler with a fake disk. */
function approved536() {
  let plan: Plan | null = null, saved: Kickoff | null = null;
  const c = crew536();
  const io: KickoffIo = {
    read: () => plan, save: (p) => { plan = p; }, subtasks: () => subs, worktree: () => "/r/planner", spawn: () => "tmux:planner", brief: () => "brief",
    tell: () => true, alive: (s) => s === "tmux:planner", close: () => {}, ping: () => {}, lead: () => {}, now: () => T0, readKickoff: () => saved, saveKickoff: (k) => { saved = k; },
  };
  const k = assemble({ key: KEY, at: T0, by: "workshop", words: "onto a plan", ticket: { key: KEY, title: "t", status: "In Progress", due: null, url: "u", description: "" }, subtasks: SUBS, pm: { epic: null, doc: [], standing: null, waiting: [], decisions: [], prs: [], report: [] }, loop: loopPart(c.loop, c.log, SUBS) });
  kickoff(c, { lead: false, because: "onto a plan" }, k, io);
  propose(c as Planned, draft(), io);
  return { c: c as Planned, io, plan: () => plan! };
}

test("AC-2: after approve, the scheduler starts 492's change set from its tag, and the rest from main; 843 isn't started again", () => {
  const { c, io, plan } = approved536();
  approve(c, plan().revision, { lead: false, because: "approved" }, io);
  const made: { id: string; from?: string; tag?: true }[] = [];
  const run: RunIo = { worktree: (id, from, o) => { made.push({ id, ...(from ? { from } : {}), ...(o?.tag ? { tag: true as const } : {}) }); return { repo: "/r/litt", worktree: `/r/litt-entapps-536-${id.toLowerCase()}`, base: "main0" }; }, wakeBuilder: () => {}, now: () => T0 };
  const r = startSteps(c, plan(), run);
  assert.deepEqual(made, [{ id: "S2", from: TAG, tag: true }, { id: "S4" }], "S1 is adopted, not made; S2 from 492's tag; S4 from main; S3 and S5 wait on them");
  assert.deepEqual(r.started, ["S2", "S4"]);
  assert.ok(c.log.some((e) => e.text.includes(`Step S2 of ENTAPPS-536's plan started: ENTAPPS-492 "The official text, checked and current" on agent/entapps-536-s2, from ${TAG}, the work ENTAPPS-492 kept when it was closed on the loop.`)));
});
