// Auto mode approves the plan, on his switch (gh#345): a clean proposal is approved at once, pinned to
// its revision, with one decision-log line naming the switch, and its steps start as on his approve.
// An error, a sub-task left out or a must-ask waits on him; other warnings go through, said on the
// plan, in the decision log and in one FYI line in his bell (decided 29 Nov). Off, nothing changes.
import assert from "node:assert/strict";
import test from "node:test";
import { parseAsk, type Ask } from "../ask.ts";
import { autoWords, type AutoMode } from "../auto.ts";
import type { Crew } from "../crew.ts";
import type { Decision } from "../decisions.ts";
import type { Plan } from "../plan.ts";
import { autoHold, propose, Refused, retirePlanner, start, type Planned, type PlanIo } from "../plan-cli.ts";
import { dueSteps, startSteps, type RunIo } from "../plan-run.ts";

const T0 = "2026-11-29T20:00:00.000Z";
const SWITCH: AutoMode = { on: true, at: "2026-11-29T19:30:00.000Z", by: "Lannon", words: "Lannon switched auto mode on in the Workshop" };
const subs = [{ key: "ENT-11", open: true }, { key: "ENT-12", open: true }, { key: "ENT-13", open: true }];
const step = (id: string, depends_on: string[], subtask: string | null, o: object = {}) => ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], size: { est: "S", loc: 80 }, ...o });
const DRAFT = { summary: "Adds the filter.", steps: [step("S1", [], "ENT-11"), step("S2", ["S1"], "ENT-12"), step("S3", ["S1"], "ENT-13")], design: { parts: [{ id: "api", label: "API", kind: "route", steps: ["S1"] }], links: [] } };

/** The plan's world in memory: the plan file, the Planner's window, every ping, decision and line to the task lead kept. */
function world(over: Partial<PlanIo> = {}) {
  let file: Plan | null = null, n = 0;
  const open = new Set<string>();
  const pings: string[] = [], lead: string[] = [], decided: Omit<Decision, "key" | "ts">[] = [], closed: string[] = [], dropped: string[] = [];
  const io: PlanIo = {
    read: () => (file ? structuredClone(file) : null),
    save: (p) => { file = structuredClone(p); },
    subtasks: () => subs,
    worktree: () => "/repos/app-ent-10-plan",
    spawn: () => { const s = `tmux:p${++n}`; open.add(s); return s; },
    brief: () => "planner brief",
    tell: (s) => open.has(s),
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) { open.delete(s); closed.push(s); } },
    dropWorktree: (w) => dropped.push(w),
    ping: (p) => pings.push(`${p.kind}: ${p.title}${p.body ? ` | ${p.body}` : ""}`),
    lead: (text) => lead.push(text),
    decide: (d) => decided.push(d),
    now: () => T0,
    ...over,
  };
  return { io, open, pings, lead, decided, closed, dropped, file: () => file };
}
const planned = (w: ReturnType<typeof world>, auto?: AutoMode) => { const c: Crew = { key: "ENT-10", workers: [], log: [], ...(auto ? { auto } : {}) }; start(c, { lead: false, because: "plan it" }, w.io); return c as Planned; };
const runIo = () => { const woken: string[] = []; const io: RunIo = { worktree: (id) => ({ repo: "/r/app", worktree: `/r/app-ent-10-${id.toLowerCase()}`, base: "main0" }), wakeBuilder: (id) => woken.push(id), now: () => T0 }; return { io, woken }; };

test("AC-1: auto on, a clean proposal is approved at once on its revision, and its steps start as on his approve", () => {
  const w = world(), c = planned(w, SWITCH);
  const r = propose(c, DRAFT, w.io);
  assert.deepEqual(r.auto, { approved: true });
  const p = w.file()!;
  assert.equal(p.status, "approved");
  assert.deepEqual(p.approved, { at: T0, revision: 1, words: autoWords(SWITCH), by: "auto" }, "pinned to r1, in his switch's words");
  assert.equal(c.plan.waiting, undefined, "nothing waits on him");
  assert.ok(!w.pings.some((x) => /waits on you/.test(x)), "no 'waits on you' in Needs you");
  assert.match(w.lead.at(-1)!, /Auto mode approved ENT-10's plan r1 on his switch/);
  assert.match(c.log.at(-1)!.text, /^Auto mode, on Lannon's switch, approved ENT-10's plan r1 \(3 steps\)/);
  // The scheduler's move, as ops plan propose makes it right after (scheduleSteps): S1 waits on nothing.
  const run = runIo();
  assert.deepEqual(startSteps(c, p, run.io).started, ["S1"]);
  assert.deepEqual(run.woken, ["S1"]);
  // The Planner's window stays until the steps have started (its own command is the one approving), then retires.
  assert.equal(w.closed.length, 0);
  retirePlanner(c, 1, w.io);
  assert.deepEqual([w.closed, w.dropped, c.plan.planner!.surface], [["tmux:p1"], ["/repos/app-ent-10-plan"], null]);
});

test("AC-2: one decision-log line for the auto approval, naming the switch and the revision", () => {
  const w = world(), c = planned(w, SWITCH);
  propose(c, DRAFT, w.io);
  assert.equal(w.decided.length, 1);
  const d = w.decided[0];
  assert.equal(d.id, "auto-approve:ENT-10:r1");
  assert.equal(d.question, "Approve ENT-10's plan r1?");
  assert.equal(d.answer, "(a) Approve r1: by Auto, on his switch");
  assert.equal(d.because, 'Auto mode, switched on by Lannon at 11:30 PT (decision log): "Lannon switched auto mode on in the Workshop"');
  assert.deepEqual([d.by, d.from, d.choice, d.changes], ["Lannon", "Auto mode", 0, "its steps start; merging stays his"]);
  assert.deepEqual(w.pings, [], "a clean plan: no line in his bell");
});

test("auto on, a warning goes through and is never silent: on the plan, in the decision-log line, one FYI line in his bell", () => {
  const w = world(), c = planned(w, SWITCH);
  const r = propose(c, { ...DRAFT, steps: [step("S1", [], "ENT-11", { size: { est: "L", loc: 900 } }), ...DRAFT.steps.slice(1)] }, w.io);
  assert.deepEqual(r.auto, { approved: true });
  const p = w.file()!;
  assert.equal(p.status, "approved");
  assert.deepEqual(p.warnings!.map((x) => x.rule), ["P-SIZE"], "on the plan, where the Workshop shows it");
  assert.equal(w.decided.length, 1);
  assert.equal(w.decided[0].changes, "its steps start; merging stays his · 1 warning went through: S1 is estimated at 900 lines, over the 600-line budget: split it");
  assert.deepEqual(w.pings, ["manager: FYI: Auto mode approved ENT-10's plan r1 with 1 warning | - S1 is estimated at 900 lines, over the 600-line budget: split it"]);
  assert.deepEqual(startSteps(c, p, runIo().io).started, ["S1"]);
});

test("auto on, a change set (gh#344): with its why it's approved clean; with none, P-GROUP goes through with its FYI line", () => {
  const set = (o: object) => ({ ...DRAFT, steps: [step("S1", [], null, { subtasks: ["ENT-11", "ENT-12"], ...o }), step("S2", ["S1"], "ENT-13")] });
  const clean = world(), c1 = planned(clean, SWITCH);
  assert.deepEqual(propose(c1, set({ why: "both change the filter route and share its tests" }), clean.io).auto, { approved: true });
  assert.deepEqual(clean.pings, []);
  const bare = world(), c2 = planned(bare, SWITCH);
  assert.deepEqual(propose(c2, set({}), bare.io).auto, { approved: true });
  assert.equal(bare.file()!.status, "approved");
  assert.deepEqual(bare.file()!.warnings!.map((x) => x.rule), ["P-GROUP"]);
  assert.match(bare.pings.at(-1)!, /^manager: FYI: Auto mode approved ENT-10's plan r1 with 1 warning \| - S1 holds ENT-11 and ENT-12 with no why/);
  assert.match(bare.decided[0].changes!, /1 warning went through: S1 holds ENT-11 and ENT-12 with no why/);
});

test("AC-1: auto on, a sub-task left out of the plan waits on him, with why; nothing is decided or started", () => {
  const w = world(), c = planned(w, SWITCH);
  const r = propose(c, { ...DRAFT, steps: DRAFT.steps.slice(0, 2) }, w.io);
  assert.equal(w.file()!.status, "proposed");
  assert.match((r.auto as { waits: string }).waits, /^a sub-task is left out of the plan \(ENT-13 is in no step: it won't be built\)/);
  assert.match(w.pings.at(-1)!, /^manager: The plan for ENT-10 waits on you: r1/);
  assert.match(w.pings.at(-1)!, /Auto mode is on, but this one waits on him: a sub-task is left out/);
  assert.deepEqual(c.plan.waiting, { on: "approval", since: T0 });
  assert.deepEqual(w.decided, []);
  assert.deepEqual(startSteps(c, w.file()!, runIo().io).started, []);
});

test("AC-1: auto on, a draft with an error is refused and nothing is approved; a proposed plan that no longer passes waits", () => {
  const w = world(), c = planned(w, SWITCH);
  assert.throws(() => propose(c, { ...DRAFT, steps: [step("S1", ["S9"], "ENT-11"), ...DRAFT.steps.slice(1)] }, w.io), (e: Error) => e instanceof Refused);
  assert.equal(w.file()!.status, "drafting");
  assert.deepEqual(w.decided, []);
  // Proposed, then Jira moved under it: the check again finds an error, so auto mode leaves it for him.
  const p = { ...w.file()!, ...DRAFT, revision: 1, status: "proposed" } as unknown as Plan;
  const gone = world({ subtasks: () => [{ key: "ENT-11", open: true }] });
  assert.match(autoHold(c, p, gone.io)!, /^\d+ errors? \(/);
});

test("AC-1: auto on, a must-ask question waits on him: the proposal is refused until he answers, and the gate says so", () => {
  const w = world(), c = planned(w, SWITCH);
  c.plan.ask = parseAsk({ question: "Drop the old column?", options: "Yes | No", recommend: "b", because: "data", mustAsk: true, from: "the Planner" }, "q_m1", T0) as Ask;
  assert.throws(() => propose(c, DRAFT, w.io), (e: Error) => e instanceof Refused && /is a must-ask and Lannon hasn't answered/.test(e.message));
  assert.notEqual(w.file()!.status, "approved");
  const p = { ...w.file()!, ...DRAFT, revision: 1, status: "proposed" } as unknown as Plan;
  assert.match(autoHold(c, p, w.io)!, /^the Planner's must-ask question is open/);
  assert.deepEqual(w.decided, []);
});

test("auto on, Jira won't make a step's sub-task: it waits on him with why, still proposed", () => {
  const w = world({ makeSubtask: () => null }), c = planned(w, SWITCH);
  const r = propose(c, { ...DRAFT, steps: [...DRAFT.steps, step("S4", ["S1"], null)] }, w.io);
  assert.ok(r.auto && "waits" in r.auto);
  assert.equal(w.file()!.status, "proposed");
  assert.match(w.pings.at(-1)!, /waits on you: r1/);
  assert.deepEqual(w.decided, []);
});

test("AC-1: auto off, or never switched, nothing changes: proposed, his Needs you, no decision", () => {
  for (const auto of [{ ...SWITCH, on: false }, undefined]) {
    const w = world(), c = planned(w, auto);
    const r = propose(c, DRAFT, w.io);
    assert.equal(r.auto, undefined);
    assert.equal(w.file()!.status, "proposed");
    assert.match(w.pings.at(-1)!, /^manager: The plan for ENT-10 waits on you: r1, 3 steps, 1 can start at once \| Adds the filter\.$/);
    assert.match(w.lead.at(-1)!, /nothing is built until he approves it\.$/);
    assert.deepEqual(w.decided, []);
    assert.deepEqual(startSteps(c, w.file()!, runIo().io).started, []);
  }
});

test("a Mission Control issue never has auto mode: the gate leaves its plan for him", () => {
  const w = world(), c = { ...planned(w, SWITCH), key: "gh#191" } as Planned;
  const p = { ...w.file()!, ...DRAFT, key: "gh#191", revision: 1, status: "proposed" } as unknown as Plan;
  assert.match(autoHold(c, p, w.io)!, /is a Mission Control issue/);
});

test("gh#436: a parked ticket with Auto on starts no step, the beat sees none due, and un-parked it starts again", () => {
  const w = world(), c = planned(w, SWITCH);
  propose(c, DRAFT, w.io);
  const p = w.file()!;
  c.plan.parked = { at: T0, because: "one per project, go", by: "project manager, on Lannon's word" };
  const run = runIo();
  assert.deepEqual(startSteps(c, p, run.io), { started: [], ready: ["S1"] });
  assert.deepEqual([run.woken, dueSteps(c, p)], [[], []]);
  delete c.plan.parked;
  assert.deepEqual(dueSteps(c, p), ["S1"]);
  assert.deepEqual(startSteps(c, p, run.io).started, ["S1"]);
});

test("a step stuck on 'no recorded head' starts once what it waits on merged (ENTAPPS-831 S2/S3, 30 Nov)", () => {
  const w = world(), c = planned(w, SWITCH);
  propose(c, DRAFT, w.io);
  const p = w.file()!, run = runIo();
  assert.deepEqual(startSteps(c, p, run.io).started, ["S1"]);
  const why = "S1 was approved with no recorded head to build on: its Reviewer approves again";
  c.plan.stuck = { S2: why, S3: why };
  assert.deepEqual(dueSteps(c, p), [], "S1 not merged yet: still stuck");
  c.plan.steps!.S1.items[0].state = "merged"; // pushed and merged by hand, no review head on record
  assert.deepEqual(dueSteps(c, p), ["S2", "S3"]);
  assert.deepEqual(startSteps(c, p, run.io).started, ["S2", "S3"]);
  assert.deepEqual(c.plan.stuck, {});
});

test("a master plan with no cap of its own runs MASTER_CAP Builders (gh#460: ENTAPPS-292 r2 ran 3 of 6)", async () => {
  const { capOf } = await import("../plan-run.ts");
  const { MASTER_CAP } = await import("../plan-agents.ts");
  const p = { agents: undefined } as unknown as Plan;
  assert.equal(capOf({ master: undefined }, p), 3);
  assert.equal(capOf({ master: {} as never }, p), MASTER_CAP);
  assert.equal(capOf({ master: {} as never }, { agents: { runner: "steps", cap: 2, checks: [] } } as unknown as Plan), 2, "its own cap wins");
});
