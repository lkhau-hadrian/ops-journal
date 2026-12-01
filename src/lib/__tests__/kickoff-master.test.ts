// A master plan (gh#460): one task lead and one plan on the epic's own key over its phases' tickets.
// A seeded epic E: phase B over E-1, E-2 and E-3 (E-2 parked on his word), E-0 in B already in flight on
// its own, E-4 in phase C. Pure: crews and plans in memory, no Planner, no Jira.
import assert from "node:assert/strict";
import test from "node:test";
import type { Crew } from "../crew.ts";
import type { Loop } from "../build-loop.ts";
import { lineUp, masterScope, type EpicKickoffIo, type EpicRow, type Master } from "../kickoff-epic.ts";
import { nowLine, nowText } from "../now-line.ts";
import { checkPlan, emptyPlan, refusal, type Plan, type PlanStep } from "../plan.ts";
import type { Planned } from "../plan-cli.ts";
import { startSteps, type RunIo } from "../plan-run.ts";
import type { Roadmap, RoadmapRow } from "../roadmap.ts";

const AT = "2026-11-30T18:00:00.000Z", E = "ENT-100";
const B = { id: "B", name: "Match the memo" }, C = { id: "C", name: "His decisions" };
const row = (key: string, phase: RoadmapRow["phase"], after: string[] = []): RoadmapRow => ({ key, phase, after, start: "2026-12-01", end: "2026-12-02", why: "placed" });
const MAP: Roadmap = { epic: E, dept: "legal", revision: 5, status: "approved", written: AT, summary: "", window: { start: null, due: null, from: "jira" }, wip: 1,
  rows: [row("ENT-110", B), row("ENT-111", B, ["ENT-110"]), row("ENT-112", B, ["ENT-111"]), row("ENT-113", B, ["ENT-112"]), row("ENT-114", C, ["ENT-113"])],
  dropped: [], approved: { at: AT, revision: 5, words: "go" }, changes: [] };
const [T0, T1, T2, T3, T4] = MAP.rows.map((r) => r.key);
const ROWS: EpicRow[] = MAP.rows.map((r) => ({ key: r.key, statusCategory: "indeterminate" }));
const SUBS = { [T1]: ["ENT-120", "ENT-121"], [T2]: ["ENT-122"], [T3]: ["ENT-123", "ENT-124"] };

const step = (id: string, subtasks: string[], changes: string[], depends_on: string[] = []): PlanStep =>
  ({ id, title: `Step ${id}`, subtask: subtasks[0], subtasks, changes, depends_on, criteria: [`npm test: ${id}`], do_not_touch: [], size: { est: "S", loc: 80 } });
const approved = (key: string, steps: PlanStep[], builds_on = ["np-1"]): Plan => ({ ...emptyPlan(key, AT), revision: 1, status: "approved", approved: { at: AT, revision: 1, words: "go" }, steps, agents: { runner: "steps", cap: 4, checks: [] },
  design: { parts: [{ id: "p1", label: "Part", kind: "module", builds_on }], links: [], machines: [] } });
/** Its one change set building, as the scheduler leaves it. */
const inFlight = (key: string): Crew => ({ key, workers: [], log: [], plan: { since: AT, because: "go", started: { S1: { at: AT, revision: 1, step: step("S1", [`${key}-1`], []) } }, steps: { S1: { branch: "b", items: [{ key: `${key}-1`, state: "building", rounds: [] }] } as unknown as Loop } } });

/** The world: the crews and plans given, everything else empty; E-2 parked, E-0 in flight on its own. */
function world(crews: Record<string, Crew> = {}, plans: Record<string, Plan> = {}, leads: string[] = []): EpicKickoffIo & { crews: Record<string, Crew> } {
  const all: Record<string, Crew> = { [T0]: inFlight(T0), [T2]: { key: T2, workers: [], log: [], plan: { since: AT, because: "x", parked: { at: AT, because: "wait for Christen", by: "pm" } } }, ...crews };
  const plan0: Record<string, Plan> = { [T0]: approved(T0, [step("S1", [`${T0}-1`], [])]), ...plans };
  return { crews: all, rows: () => ROWS, roadmap: () => MAP, crew: (k) => all[k] ?? { key: k, workers: [], log: [] }, plan: (k) => plan0[k] ?? null, hasLead: (k) => leads.includes(k), kick: async () => ({}) };
}
const master = (w: ReturnType<typeof world>): Master => {
  const s = masterScope(w, ["B"]);
  if (typeof s === "string") assert.fail(s);
  return { epic: E, ...s, subtasks: Object.entries(SUBS).flatMap(([parent, ks]) => ks.map((key) => ({ key, parent, title: key, status: "To Do", open: true }))), at: AT, by: "pm", because: "one plan, gun it" };
};
const keys = (xs: { key: string }[]) => xs.map((x) => x.key);

test("AC-1: the scope is phase B's open tickets in the roadmap's order; one in flight on its own stays out, a parked one comes", () => {
  const w = world(), m = master(w);
  assert.deepEqual(m.tickets, [T1, T2, T3]);
  assert.deepEqual(m.phases, [B]);
  assert.deepEqual(m.left.map((x) => x.key), [T0]);
  assert.match(m.left[0].why, /^in flight on its own .*: it keeps running$/);
  assert.equal(m.subtasks.length, 5);
  // No --phases: every phase with open, unparked work (B and C here).
  const all = masterScope(w);
  assert.deepEqual(typeof all === "string" ? all : all.phases.map((p) => p.id), ["B", "C"]);
  assert.match(String(masterScope(w, ["Z"])), /has no phase Z: its phases are B, C/);
  assert.match(String(masterScope({ ...w, roadmap: () => ({ ...MAP, approved: null }) }, ["B"])), /never approved/);
});

test("AC-2: a plan naming sub-tasks from all three tickets proposes clean; one outside the phase is refused", () => {
  const m = master(world()), ctx = { subtasks: m.subtasks, master: `${E}'s phase B` };
  const steps = [step("S1", ["ENT-120", "ENT-121"], ["src/a.ts"]), step("S2", ["ENT-122"], ["src/b.ts"]), step("S3", ["ENT-123", "ENT-124"], ["src/c.ts"], ["S1"])];
  const good = { summary: "one plan", steps, design: { parts: [], links: [], machines: [] }, agents: { runner: "steps", cap: 6, checks: [] } };
  assert.equal(refusal(checkPlan(good, ctx)), null, JSON.stringify(checkPlan(good, ctx)));
  const outside = { ...good, steps: [...steps, step("S4", ["ENT-130"], ["src/d.ts"])] };
  assert.match(refusal(checkPlan(outside, ctx)) ?? "", /S4 names ENT-130, which isn't one of the master plan's sub-tasks \(ENT-100's phase B\)/);
  // A master plan's step carries sub-tasks: none is made under the epic. Its pool goes to 6, never 7; a ticket's plan stays at 3.
  assert.match(refusal(checkPlan({ ...good, steps: [...steps, { ...step("S4", [], ["src/d.ts"]), subtask: null, subtasks: undefined }] }, ctx)) ?? "", /S4 names no sub-task, but a master plan's steps carry its tickets' sub-tasks/);
  assert.match(refusal(checkPlan({ ...good, agents: { runner: "steps", cap: 7, checks: [] } }, ctx)) ?? "", /the cap is 7: Builders at once is 1 to 6/);
  assert.match(refusal(checkPlan({ ...good, agents: { runner: "steps", cap: 4, checks: [] } }, { subtasks: m.subtasks })) ?? "", /the cap is 4: Builders at once is 1, 2 or 3/);
});

test("AC-3: approved, two change sets on disjoint files start together, a third waits only on its own dependency; nothing re-plans when a ticket's last change set merges", () => {
  const p = approved(E, [step("S1", ["ENT-120", "ENT-121"], ["src/a.ts"]), step("S2", ["ENT-122"], ["src/b.ts"]), step("S3", ["ENT-123", "ENT-124"], ["src/c.ts"], ["S1"])]);
  const c: Planned = { key: E, workers: [], log: [], plan: { since: AT, because: "go" } };
  const woken: string[] = [];
  let floor: string | null = null;
  const io: RunIo = { worktree: (id) => ({ repo: "/r", worktree: `/r/${id}`, base: "main0" }), wakeBuilder: (id) => woken.push(id), floor: () => floor, now: () => AT };
  assert.deepEqual(startSteps(c, p, io), { started: ["S1", "S2"], ready: [] }, "S1 and S2 on disjoint files start on one beat; S3 waits on S1");
  // S2 (all of ENT-111's work) merges: nothing re-plans and nothing new starts, since S3 waits only on S1.
  Object.assign(c.plan.steps!.S2.items[0], { state: "merged", pr: { number: 2, url: "u", merged: AT } });
  floor = "next: ENT-100, after ENT-110 merges"; // the floor is asked before the first change set only
  assert.deepEqual(startSteps(c, p, io).started, [], "S3 still waits on S1, and only on S1");
  // S1 (ENT-110's two sub-tasks) merges: S3 starts on the same beat, the plan as approved.
  Object.assign(c.plan.steps!.S1.items[0], { state: "merged", pr: { number: 1, url: "u", merged: AT } });
  assert.deepEqual(startSteps(c, p, io).started, ["S3"]);
  assert.deepEqual(woken, ["S1", "S2", "S3"]);
  assert.deepEqual([p.revision, p.status], [1, "approved"], "one plan, approved once");
});

test("AC-4: while the master plan runs, its tickets are under it, never kicked off; the rest of the line waits on it", () => {
  const w0 = world(), m = master(w0);
  // Drawing: the master is in flight first, its tickets under it (E-2's park lifted for it only), E-4 after it.
  const drawing = world({ [E]: { key: E, workers: [], log: [], master: m, plan: { since: AT, because: "go", planner: { id: `seat:${E}:planner`, worktree: "/w", surface: null, history: [] } } } }, {}, [E, T4]);
  const l = lineUp(drawing);
  assert.deepEqual(keys(l.running), [E, T0]);
  assert.match(l.running[0].why, /^master plan · B · Match the memo · 3 tickets: its Planner is drawing; holds every part$/);
  for (const k of m.tickets) assert.match(l.skipped.find((x) => x.key === k)?.why ?? "", /^under ENT-100's master plan \(phase B\): its task lead builds it, and it opens no lead of its own$/, k);
  assert.deepEqual(keys(l.ready), [], "no ticket of the phase is kicked off on its own");
  assert.match(l.next.find((x) => x.key === T4)?.why ?? "", /next: ENT-114, after ENT-110 and ENT-100 merge$/);
  // The Now line names the phase; its tickets aren't next and aren't parked.
  const n = nowLine(E, { ...drawing, href: (k) => `/t/legal/${k}` });
  const text = nowText(n);
  assert.match(text[0], /^Now: ENT-100 · master plan · B · Match the memo · 3 tickets · its task lead · its Planner is drawing the plan · waiting on: its Planner/);
  assert.ok(!/ENT-11[123]/.test(text.at(-1)!), text.at(-1));
  assert.deepEqual(n.parked, []);
  // Approved, nothing started: its first change set waits on E-0, in flight on the same part; free once E-0's part is apart.
  const ready = (on: string[]) => lineUp(world({ [E]: { key: E, workers: [], log: [], master: m, plan: { since: AT, because: "go" } } }, { [E]: approved(E, [step("S1", ["ENT-120"], ["src/a.ts"])], on), [T0]: approved(T0, [step("S1", [`${T0}-1`], [])]) }));
  assert.match(ready(["np-1"]).next.find((x) => x.key === E)?.why ?? "", /^master plan · .*: next: ENT-100, after ENT-110 merges$/);
  assert.deepEqual(keys(ready(["np-2"]).ready), [E]);
});
