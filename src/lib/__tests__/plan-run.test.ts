// A planned ticket's steps, running (gh#174 piece 4): one at a time, each from main once what it
// waits on has merged; Jira sub-tasks for steps that have none; the loop commands on a step's
// own loop; a Change to a running plan that can't rewrite a started step.
import assert from "node:assert/strict";
import test from "node:test";
import { done, review, type Io } from "../loop-cli.ts";
import { log, type Crew } from "../crew.ts";
import { checkPlan, stepState, type Plan, type PlanStep } from "../plan.ts";
import { approve, change, propose, start, type Planned, type PlanIo } from "../plan-cli.ts";
import { contractOf, dueSteps, planDone, startSteps, startedSteps, stepOf, stepView, subtaskBody, subtasksOnApprove, type RunIo } from "../plan-run.ts";

const T0 = "2026-11-25T17:00:00.000Z";
const step = (id: string, depends_on: string[], subtask: string | null, o: Partial<PlanStep> = {}): PlanStep =>
  ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], do_not_touch: [], size: { est: "S", loc: 80 }, ...o });
const approvedPlan = (steps: PlanStep[]): Plan => ({ key: "ENT-10", revision: 1, status: "approved", written: T0, summary: "", steps, design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: T0, revision: 1, words: "go" }, changes: [] });
const crew = (): Planned => ({ key: "ENT-10", workers: [], log: [], plan: { since: T0, because: "go" } });

/** The scheduler's world: worktrees made on a fake disk, Builders woken into a list. */
function runIo(over: Partial<RunIo> = {}) {
  const made: string[] = [], woken: string[] = [];
  const io: RunIo = { worktree: (id) => { made.push(id); return { repo: "/r/app", worktree: `/r/app-ent-10-${id.toLowerCase()}`, base: "main0" }; }, wakeBuilder: (id) => woken.push(id), now: () => T0, ...over };
  return { io, made, woken };
}
const G = [step("S1", [], "ENT-11"), step("S2", ["S1"], "ENT-12"), step("S3", ["S1"], "ENT-13"), step("S4", [], "ENT-14")];

// ── Jira sub-tasks on approve ────────────────────────────────────────────────

test("approve's Jira step: each step with no sub-task gets one, its criteria under an Acceptance criteria heading", () => {
  const bodies: string[] = [];
  let n = 20;
  const r = subtasksOnApprove(approvedPlan([step("S1", [], "ENT-11"), step("S2", ["S1"], null, { criteria: ["it saves", "it loads"], do_not_touch: ["src/db/"] })]), (title, body) => { bodies.push(`${title}\n${body}`); return `ENT-${n++}`; });
  assert.deepEqual(r.made, [{ step: "S2", key: "ENT-20" }]);
  assert.equal(r.plan.steps[1].subtask, "ENT-20");
  assert.equal(r.failed, undefined);
  assert.match(bodies[0], /^Step S2 \(ENT-10 plan S2\)\nStep S2 of ENT-10's plan r1/);
  assert.match(bodies[0], /h2\. Acceptance criteria\n\* it saves\n\* it loads\n\nh2\. Do not touch\n\* src\/db\//);
  assert.match(bodies[0], /Waits on: S1\./);
});

test("Jira refusing part-way stops there, keeps what it made, and says to approve again (no duplicates)", () => {
  const steps = [step("S1", [], null), step("S2", [], null), step("S3", [], null)];
  let calls = 0;
  const r = subtasksOnApprove(approvedPlan(steps), () => (++calls === 2 ? null : `ENT-${30 + calls}`));
  assert.deepEqual(r.made, [{ step: "S1", key: "ENT-31" }]);
  assert.match(r.failed!, /^Jira wouldn't make the sub-task for S2 \("Step S2"\); S1 is ENT-31\. Approve again once Jira answers: only the missing ones are made$/);
  const again = subtasksOnApprove(r.plan, () => `ENT-${40 + ++calls}`);
  assert.deepEqual(again.made.map((m) => m.step), ["S2", "S3"], "S1 isn't made twice");
});

test("the sub-task body reads back as the step's contract through criteria.ts", async () => {
  const { parseContract } = await import("../criteria.ts");
  const s = step("S2", ["S1"], null, { criteria: ["npm test passes", "the list filters"], do_not_touch: ["`src/lib/views.ts`"] });
  const k = parseContract(subtaskBody(s, "ENT-10", 2), "ENT-20", T0);
  assert.deepEqual(k.criteria.map((x) => `${x.id} ${x.text}`), ["AC-1 npm test passes", "AC-2 the list filters", "DNT-1 `src/lib/views.ts`"]);
  assert.deepEqual(contractOf({ ...s, subtask: "ENT-20" }, T0).criteria.map((x) => x.id), ["AC-1", "AC-2", "DNT-1"]);
});

// ── the scheduler, one at a time ─────────────────────────────────────────────

test("AC-3 (serial): at cap 1, approve starts one step, the critical path first, from main, with its own branch and worktree", () => {
  const c = crew(), { io, made, woken } = runIo();
  const r = startSteps(c, approvedPlan(G), io, 1);
  assert.deepEqual(r, { started: ["S1"], ready: ["S4"] });
  assert.deepEqual([made, woken], [["S1"], ["S1"]]);
  const l = c.plan.steps!.S1;
  assert.deepEqual([l.branch, l.worktree, l.seats.builder.id, l.seats.reviewer.id], ["agent/ent-10-s1", "/r/app-ent-10-s1", "seat:ENT-10:S1:builder", "seat:ENT-10:S1:reviewer"]);
  assert.deepEqual(l.items.map((i) => [i.key, i.state]), [["ENT-11", "building"]]);
  assert.deepEqual(l.items[0].contract!.criteria.map((x) => x.text), ["npm test: S1"], "the step's criteria, from the plan");
  assert.deepEqual(startedSteps(c).map((s) => s.id), ["S1"]);
  assert.match(c.log[0].text, /^Step S1 of ENT-10's plan started: ENT-11 "Step S1" on agent\/ent-10-s1, from main\.$/);
});

test("nothing starts twice, nothing starts past the cap, and nothing before approval", () => {
  const c = crew(), { io } = runIo();
  startSteps(c, approvedPlan(G), io, 1);
  assert.deepEqual(startSteps(c, approvedPlan(G), io, 1).started, [], "S1 at work: a cap of 1 holds");
  assert.deepEqual(dueSteps(c, approvedPlan(G), 1), []);
  assert.deepEqual(startSteps(crew(), { ...approvedPlan(G), status: "proposed" }, io).started, []);
});

test("with no way to stack (no stackBase), a step waits for what it's on to merge and starts from main", () => {
  const c = crew(), { io: io0, woken } = runIo();
  const io: RunIo = io0;
  const p = approvedPlan(G);
  const startSteps1 = (cc: Planned, pp: Plan, ii: RunIo) => startSteps(cc, pp, ii, 1);
  startSteps1(c, p, io);
  const i = c.plan.steps!.S1.items[0];
  Object.assign(i, { state: "in review", rounds: [{ n: 1, at: T0, verdict: "approved" }] });
  assert.deepEqual(startSteps1(c, p, io).started, ["S4"], "S1 approved frees the slot; S2 and S3 wait for its merge, S4 waits on nothing");
  assert.equal(stepState(p, { steps: c.plan.steps! }, 1, "merged").S2.word, "waits for S1 to merge", "with no way to stack, it waits for the merge");
  Object.assign(c.plan.steps!.S4.items[0], { state: "merged", pr: { number: 9, url: "u", merged: T0 } });
  Object.assign(i, { state: "merged", pr: { number: 8, url: "u", merged: T0 } });
  assert.deepEqual(startSteps1(c, p, io).started, ["S2"], "S1 merged: S2 starts (one at a time), S3 next");
  assert.deepEqual(woken, ["S1", "S4", "S2"]);
  Object.assign(c.plan.steps!.S2.items[0], { state: "merged", pr: { number: 10, url: "u", merged: T0 } });
  assert.deepEqual(startSteps1(c, p, io).started, ["S3"]);
  Object.assign(c.plan.steps!.S3.items[0], { state: "closed" });
  assert.ok(planDone(c, p), "every step merged or closed as already done");
});

test("a worktree that can't be made leaves that step stuck with the reason; what waits on it waits", () => {
  const c = crew(), { io } = runIo({ worktree: () => { throw new Error("fatal: 'agent/ent-10-s1' is already checked out"); } });
  const r = startSteps(c, approvedPlan(G), io);
  assert.deepEqual(r.started, []);
  assert.match(c.plan.stuck!.S1, /^its worktree couldn't be made: fatal: 'agent\/ent-10-s1' is already checked out/);
  const box = stepState(approvedPlan(G), { steps: {}, stuck: c.plan.stuck }, 1, "merged");
  assert.deepEqual([box.S1.state, box.S2.word], ["stuck", "waits on S1 (S1 stuck)"]);
});

test("a wake that fails is logged, and the step stays on its loop for the heartbeat to wake again", () => {
  const c = crew(), { io } = runIo({ wakeBuilder: () => { throw new Error("no tmux"); } });
  assert.deepEqual(startSteps(c, approvedPlan(G), io, 1).started, ["S1"]);
  assert.equal(c.plan.steps!.S1.items[0].state, "building");
  assert.match(c.log.at(-1)!.text, /S1's Builder couldn't be woken: no tmux/);
});

// ── the loop commands on a step's own loop ───────────────────────────────────

function world(over: Partial<Io> = {}) {
  const open = new Set<string>(); let n = 0;
  const spawned: string[] = [], told: [string, string][] = [];
  const io: Io = {
    spawn: (role, _b, title) => { const s = `tmux:${++n}`; open.add(s); spawned.push(`${role} ${title}`); return s; },
    tell: (s, text) => { if (!open.has(s)) return false; told.push([s, text]); return true; },
    alive: (s) => !!s && open.has(s), close: (s) => { if (s) open.delete(s); },
    brief: (role, item) => `${role} brief for ${item.key}`, openPr: () => ({ number: 1, url: "u" }), baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: () => {}, nudge: () => {}, now: () => T0, ...over,
  };
  return { io, spawned, told };
}

test("DNT-1: done and review run unchanged on a step's loop, and their lines land in the ticket's one log", () => {
  const c = crew(), { io: rio } = runIo();
  startSteps(c, approvedPlan(G), rio, 1);
  const v = stepView(c, "S1"), w = world();
  assert.equal(v.loop, c.plan.steps!.S1, "the step's own loop");
  done(v, "ENT-11", { summary: "built it", tests: "npm test: 12 pass", report: "/rep", outcome: "shipped" }, w.io);
  assert.equal(c.plan.steps!.S1.items[0].state, "in review");
  assert.deepEqual(w.spawned, ["reviewer ENT-10 · reviewer · ENT-11"], "the step's Reviewer seat wakes");
  review(v, "ENT-11", "approve", "checked it", w.io, [{ id: "AC-1", verdict: "pass", note: "npm test: 12 pass" }]);
  assert.equal(c.plan.steps!.S1.items[0].rounds.at(-1)!.verdict, "approved");
  assert.ok(c.log.some((e) => e.text.startsWith("The builder finished ENT-11")) && c.log.some((e) => e.text.startsWith("The reviewer approved ENT-11")), "on the crew's own log");
  log(v, "a line through the view");
  assert.equal(c.log.at(-1)!.text, "a line through the view");
  v.told = "2026-11-25T18:00:00.000Z";
  assert.equal(c.told, "2026-11-25T18:00:00.000Z", "the task lead's clock is the crew's");
  assert.throws(() => stepView(c, "S2"), /S2 hasn't started/);
});

test("stepOf: which step a sub-task is", () => {
  const p = approvedPlan(G);
  assert.equal(stepOf(p, "ent-13")!.id, "S3");
  assert.equal(stepOf(p, "ENT-99"), null);
  assert.equal(stepOf(null, "ENT-11"), null);
});

// ── a Change to a running plan ───────────────────────────────────────────────

/** plan-cli's world, the plan file in memory. */
function planWorld(file: Plan) {
  let f: Plan = JSON.parse(JSON.stringify(file));
  const told: string[] = [];
  const io: PlanIo = {
    read: () => JSON.parse(JSON.stringify(f)), save: (p) => { f = JSON.parse(JSON.stringify(p)); }, subtasks: () => G.map((s) => ({ key: s.subtask!, open: true })),
    worktree: () => "/r/app-ent-10-plan", spawn: () => "tmux:p", brief: () => "planner brief", tell: (_s, text) => { told.push(text); return true; }, alive: () => false,
    close: () => {}, ping: () => {}, lead: () => {}, now: () => T0, resume: () => "tmux:p2",
  };
  return { io, told, file: () => f };
}

test("Change on an approved, running plan: started steps keep going and are named to the Planner; nothing new starts", () => {
  const c = crew(), { io: rio } = runIo();
  startSteps(c, approvedPlan(G), rio, 1);
  const w = planWorld(approvedPlan(G));
  c.plan.planner = { id: "seat:ENT-10:planner", worktree: "", surface: null, session: "sess-p", history: [] };
  assert.throws(() => change(c, "S3 isn't needed", { lead: true }, w.io), /changes a running plan only on Lannon's word/);
  change(c, "S3 isn't needed", { lead: false, because: "Lannon sent a change from Mission Control" }, w.io);
  assert.equal(w.file().status, "changes");
  assert.equal(c.plan.planner.worktree, "/r/app-ent-10-plan", "its read-only worktree, back for the redraw");
  assert.match(w.told[0], /S1 \(ENT-11\) has already started: keep it exactly as it is in your draft/);
  assert.match(c.log.at(-1)!.text, /S1 has started and keeps going; nothing new starts until the redrawn plan is approved\.$/);
  assert.deepEqual(startSteps(c, w.file(), rio, 1).started, [], "not approved: nothing starts");
  assert.equal(c.plan.steps!.S1.items[0].state, "building", "S1 untouched");
});

test("the redraw may change steps not started, never a started one (P-LAUNCHED); approving it carries on from there", () => {
  const c = crew(), { io: rio } = runIo();
  startSteps(c, approvedPlan(G), rio, 1);
  const w = planWorld({ ...approvedPlan(G), status: "changes", changes: [{ at: T0, revision: 1, note: "drop S3" }] });
  const rewrite = { summary: "s", steps: [{ ...G[0], criteria: ["something else"] }, G[1], G[3]], design: { parts: [], links: [] } };
  assert.throws(() => propose(c, rewrite, w.io), /S1 has started: a Change can't rewrite it/);
  const dropped = { summary: "s", steps: [G[1], G[3]].map((s) => ({ ...s, depends_on: [] })), design: { parts: [], links: [] } };
  assert.throws(() => propose(c, dropped, w.io), /S1 has started: a Change can't remove it/);
  const ok = { summary: "s", steps: [G[0], G[1], G[3]], design: { parts: [], links: [] } };
  const r = propose(c, ok, w.io);
  assert.deepEqual([r.plan.revision, r.plan.steps.map((s) => s.id)], [2, ["S1", "S2", "S4"]]);
  approve(c, 2, { lead: false, because: "Lannon pressed Approve on plan r2" }, w.io);
  assert.equal(w.file().status, "approved");
  assert.deepEqual(Object.keys(c.plan.steps!), ["S1"], "S1 keeps its loop, not restarted");
  assert.deepEqual(startSteps(c, w.file(), rio, 1).started, [], "S1 still at work: at a cap of 1, nothing more");
  assert.deepEqual(checkPlan(w.file(), { started: startedSteps(c) }).filter((f) => f.level === "error"), []);
});

test("approve makes the missing Jira sub-tasks first, and a part-way failure keeps what it made", () => {
  const c = crew();
  const steps = [step("S1", [], "ENT-11"), step("S2", ["S1"], null), step("S3", [], null)];
  const proposed: Plan = { ...approvedPlan(steps), status: "proposed", approved: null };
  let n = 0;
  const w = planWorld(proposed);
  w.io.subtasks = () => [{ key: "ENT-11", open: true }];
  w.io.makeSubtask = () => (++n === 2 ? null : `ENT-${50 + n}`);
  assert.throws(() => approve(c, 1, { lead: false, because: "go" }, w.io), /Jira wouldn't make the sub-task for S3 \("Step S3"\); S2 is ENT-51/);
  assert.deepEqual([w.file().status, w.file().steps.map((s) => s.subtask)], ["proposed", ["ENT-11", "ENT-51", null]], "kept, still waiting on approval");
  w.io.subtasks = () => [{ key: "ENT-11", open: true }, { key: "ENT-51", open: true }];
  approve(c, 1, { lead: false, because: "go" }, w.io);
  assert.deepEqual([w.file().status, w.file().steps.map((s) => s.subtask)], ["approved", ["ENT-11", "ENT-51", "ENT-53"]]);
  assert.match(c.log.find((e) => e.text.startsWith("Jira sub-tasks made"))!.text, /S2 is ENT-51/);
  const none = planWorld({ ...proposed });
  assert.throws(() => approve(crew(), 1, { lead: false, because: "go" }, none.io), /S2, S3 have no Jira sub-task, and Jira can't be written from here/);
});

test("start on a planned ticket that's running is refused like any approved plan", () => {
  const c = crew(), w = planWorld(approvedPlan(G));
  assert.throws(() => start(c as Crew, { lead: false, because: "go" }, w.io), /is already approved/);
});

// ── the heartbeat on a step's loop ───────────────────────────────────────────

test("a step's loop beats through its view: GitHub's merge settles that step, the next starts on the scheduler's turn, and the task lead isn't told per step", async () => {
  const { beatLoop } = await import("../loop-beat.ts");
  const c = crew(), { io: rio } = runIo();
  const p = approvedPlan(G);
  startSteps(c, p, rio, 1);
  const i = c.plan.steps!.S1.items[0];
  Object.assign(i, { state: "pr-open", pr: { number: 81, url: "u" }, rounds: [{ n: 1, at: T0, verdict: "approved" }] });
  const told: string[] = [], reset: string[] = [];
  const w = world();
  beatLoop(stepView(c, "S1"), { ...w.io, quietLead: true, prState: () => ({ state: "merged", mergedAt: T0 }), reset: (sub) => { reset.push(sub); return { tag: null, leftovers: false }; }, lead: () => "tmux:lead", tell: (_s, text) => { told.push(text); return true; }, at: T0 });
  assert.equal(c.plan.steps!.S1.items[0].state, "merged", "on the step's own loop");
  assert.deepEqual(reset, ["ENT-11"], "the step's branch is reset, not the ticket's");
  assert.ok(!told.some((x) => x.startsWith("Loop update")), "the plan's beat tells the task lead once, for every step");
  assert.deepEqual(dueSteps(c, p, 1), ["S2"], "S2's turn now: the beat runs ops plan next");
  assert.deepEqual(startSteps(c, p, rio, 1).started, ["S2"]);
});

// ── from the loop (gh#331 AC-4): approve hands the loop's running item to its step, and nothing restarts ──

test("gh#331 AC-4: after approve, S1's loop is 843's own (branch, worktree, seats, PR #203, 16 rounds), c.loop is gone, and the repo's HEAD is unchanged", async () => {
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path"), { execFileSync } = await import("node:child_process");
  const { assemble } = await import("../kickoff.ts");
  const { loopPart } = await import("../kickoff-loop.ts");
  const { kickoff } = await import("../plan-cli.ts");
  const { crew536, draft, KEY, SUBS, T0: T } = await import("./loop-fixture.ts");
  const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).trim();
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "ops-536-"));
  g(repo, "init", "-q", "-b", "main"); g(repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "main");
  g(repo, "switch", "-q", "-c", "agent/entapps-536"); g(repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "843 round 16");
  const head = g(repo, "rev-parse", "HEAD");
  const c = crew536(repo), was = JSON.parse(JSON.stringify(c.loop));
  let p: Plan | null = null;
  const closed: string[] = [];
  const io = { read: () => p, save: (x: Plan) => { p = x; }, subtasks: () => SUBS.map((s) => ({ key: s.key, open: s.open })), worktree: () => "/r/planner", spawn: () => "tmux:planner", brief: () => "brief",
    tell: () => true, alive: (s: string | null) => s === "tmux:planner", close: (s: string | null) => { if (s) closed.push(s); }, ping: () => {}, lead: () => {}, now: () => T, readKickoff: () => null, saveKickoff: () => {} };
  kickoff(c, { lead: false, because: "onto a plan" }, assemble({ key: KEY, at: T, by: "workshop", words: "onto a plan", ticket: { key: KEY, title: "t", status: "In Progress", due: null, url: "u", description: "" }, subtasks: SUBS, pm: { epic: null, doc: [], standing: null, waiting: [], decisions: [], prs: [], report: [] }, loop: loopPart(c.loop, c.log, SUBS) }), io);
  const pc = c as Planned;
  propose(pc, draft(), io);
  approve(pc, p!.revision, { lead: false, because: "approved" }, io);
  const l = pc.plan.steps!.S1;
  assert.equal(pc.loop, undefined, "c.loop is gone in the same save");
  assert.deepEqual([l.branch, l.worktree, l.repo, l.base], [was.branch, was.worktree, was.repo, was.base]);
  assert.deepEqual(l.seats, was.seats, "the same seats, ids, windows and sessions");
  assert.deepEqual(l.items.map((i) => [i.key, i.state, i.pr?.number, i.rounds.length]), [["ENTAPPS-843", "pr-open", 203, 16]]);
  assert.deepEqual(pc.plan.started!.S1, { at: T, revision: 1, step: p!.steps[0] });
  assert.deepEqual(pc.plan.fromLoop!.done, ["ENTAPPS-701"]);
  assert.deepEqual(pc.plan.fromLoop!.left!.map((i) => i.key), ["ENTAPPS-701", "ENTAPPS-492"], "what left the loop is kept as the record; 839's queue place is dropped");
  assert.deepEqual(closed, ["tmux:planner"], "only the Planner's window closes, as on any approve");
  assert.ok(pc.log.some((e) => e.text.includes("ENTAPPS-843 is S1, on agent/entapps-536 as it was (its seats, PR and 16 rounds kept)") && e.text.includes("The loop's queue (ENTAPPS-839) is dropped")));
  // The scheduler never starts S1 again, and nothing touched the repo.
  const made: string[] = [];
  startSteps(pc, p!, { worktree: (id) => { made.push(id); return { repo, worktree: `${repo}-${id}`, base: head }; }, wakeBuilder: () => {}, now: () => T });
  assert.ok(!made.includes("S1"));
  assert.deepEqual([g(repo, "rev-parse", "HEAD"), g(repo, "rev-parse", "--abbrev-ref", "HEAD")], [head, "agent/entapps-536"], "HEAD is unchanged: nothing was reset");
  // A later Change: 843's step can't be rewritten, and 701 still isn't asked for.
  const f = checkPlan(p!, { subtasks: SUBS.map((s) => ({ key: s.key, open: s.open })), started: startedSteps(pc), ...(await import("../kickoff-loop.ts")).crewLoopCtx(pc, null) });
  assert.ok(!f.some((x) => x.rule === "P-SUBTASKS-LEFT"));
  fs.rmSync(repo, { recursive: true, force: true });
});
