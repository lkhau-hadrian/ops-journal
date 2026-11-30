// `ops plan`'s rules (gh#174): the bar at hand, the Planner's seat, propose through the check,
// Change and Approve, and the Planner's beat. Windows, Jira and the plan file stood in for.
import assert from "node:assert/strict";
import test from "node:test";
import { parseAsk, type Ask } from "../ask.ts";
import { newLoop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import type { Decision } from "../decisions.ts";
import type { Plan } from "../plan.ts";
import { beatPlan, type PlanBeatIo } from "../plan-beat.ts";
import { approve, ask, change, edit, handGate, kickoff, onPlan, propose, Refused, skip, start, tell, type KickoffIo, type Planned, type PlanIo } from "../plan-cli.ts";
import { assemble, type Kickoff } from "../kickoff.ts";

const T0 = "2026-11-25T17:00:00.000Z";
const later = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();
const subs = [{ key: "ENT-11", open: true }, { key: "ENT-12", open: true }, { key: "ENT-13", open: true }];
const fresh = (): Crew => ({ key: "ENT-10", workers: [], log: [] });
const step = (id: string, depends_on: string[], subtask: string | null, o: object = {}) => ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], size: { est: "S", loc: 80 }, ...o });
const DRAFT = { summary: "Adds the filter.", steps: [step("S1", [], "ENT-11"), step("S2", ["S1"], "ENT-12"), step("S3", ["S1"], "ENT-13")], design: { parts: [{ id: "api", label: "API", kind: "route", steps: ["S1"] }], links: [] } };
const q = (more: Partial<Parameters<typeof parseAsk>[0]> = {}) => parseAsk({ question: "One filter or several?", options: "One | Several", recommend: "b", because: "Legal asked for both", default: "b", by: later(60), from: "the Planner", ...more }, "q_p1", T0) as Ask;

/** A fake world: the plan file in memory, windows that open on spawn, everything told and pinged kept. */
function world(over: Partial<PlanIo> = {}) {
  let file: Plan | null = null, n = 0;
  const open = new Set<string>();
  const spawned: string[] = [], told: [string, string][] = [], pings: string[] = [], lead: string[] = [], decided: Omit<Decision, "key" | "ts">[] = [], answered: string[] = [], closed: string[] = [], dropped: string[] = [];
  const io: PlanIo = {
    read: () => (file ? JSON.parse(JSON.stringify(file)) : null),
    save: (p) => { file = JSON.parse(JSON.stringify(p)); },
    subtasks: () => subs,
    worktree: () => "/repos/app-ent-10-plan",
    spawn: (brief) => { const s = `tmux:p${++n}`; open.add(s); spawned.push(brief); return s; },
    brief: (note) => `planner brief${note ? ` + ${note.slice(0, 30)}` : ""}`,
    tell: (s, text) => { if (!open.has(s)) return false; told.push([s, text]); return true; },
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) { open.delete(s); closed.push(s); } },
    dropWorktree: (w) => dropped.push(w),
    ping: (p) => pings.push(`${p.kind}: ${p.title}`),
    answered: (k) => answered.push(k),
    lead: (text) => lead.push(text),
    decide: (d) => decided.push(d),
    now: () => T0,
    ...over,
  };
  return { io, open, spawned, told, pings, lead, decided, answered, closed, dropped, file: () => file };
}
const Lannon = { lead: false, because: "go, plan it" };
const planned = (w: ReturnType<typeof world>) => { const c = fresh(); start(c, Lannon, w.io); return c as Planned; };

// ── the bar ──────────────────────────────────────────────────────────────────

test("the bar: a ticket with 3 or more open sub-tasks and nothing started is refused at hand, with the way to plan it", () => {
  const why = handGate(fresh(), "ENT-11", null, subs)!;
  assert.match(why, /^ENT-10 is big \(3 open sub-tasks\): it starts with a Planner/);
  assert.match(why, /ops plan start ENT-10 --by task-lead --because "<his words>"/);
  assert.match(why, /ops plan skip ENT-10/);
});

test("AC-5: under the bar, or already running, hand goes through as today", () => {
  assert.equal(handGate(fresh(), "ENT-11", null, subs.slice(0, 2)), null, "two sub-tasks: today's path");
  assert.equal(handGate(fresh(), "ENT-11", null, [...subs.slice(0, 2), { key: "ENT-13", open: false }]), null, "a done one doesn't count");
  assert.equal(handGate(fresh(), "ENT-11", null, null), null, "Jira can't say: as today");
  const onLoop = { ...fresh(), loop: newLoop("ENT-10", { repo: "/r", worktree: "/w", base: "b" }) };
  assert.equal(handGate(onLoop, "ENT-11", null, subs), null, "on the loop already: keeps running whatever its size");
  const skipped: Crew = { ...fresh(), plan: { since: T0, because: "x", skipped: { at: T0, because: "no plan needed" } } };
  assert.equal(handGate(skipped, "ENT-11", null, subs), null, "skipped on his word");
});

test("a planned ticket hands nothing by hand: before approval, a step, or a sub-task not in the plan", () => {
  const w = world(), c = planned(w);
  assert.match(handGate(c, "ENT-11", w.file(), null)!, /^ENT-10 is on a plan: nothing is built until Lannon approves it \(the Planner is drawing it\)/);
  propose(c, DRAFT, w.io);
  assert.match(handGate(c, "ENT-11", w.file(), null)!, /\(r1 is proposed\)/);
  approve(c, 1, Lannon, w.io);
  assert.match(handGate(c, "ENT-12", w.file(), null)!, /^ENT-12 is step S2 of ENT-10's plan r1: it starts by itself once everything it waits on is done \(S1\)/);
  assert.match(handGate(c, "ENT-99", w.file(), null)!, /^ENT-99 isn't in ENT-10's plan r1: send a Change/);
});

// ── start ────────────────────────────────────────────────────────────────────

test("AC-1: start opens one Planner and nothing else: no loop, no Builder, an empty plan drafting", () => {
  const w = world(), c = fresh();
  const r = start(c, Lannon, w.io);
  assert.ok(onPlan(c));
  assert.equal(c.loop, undefined, "no loop");
  assert.equal(w.spawned.length, 1, "one window: the Planner's");
  assert.equal(c.plan!.planner!.id, "seat:ENT-10:planner");
  assert.equal(c.plan!.planner!.surface, r.surface);
  assert.equal(c.plan!.planner!.worktree, "/repos/app-ent-10-plan");
  assert.deepEqual([w.file()!.status, w.file()!.revision, w.file()!.steps.length], ["drafting", 0, 0]);
  assert.match(c.log[0].text, /^Lannon put ENT-10 on a plan: a Planner draws the steps and the design, and nothing is built until Lannon approves it\.$/);
});

test("start needs his word, refuses a ticket on the loop or with old agents, and a second start wakes the same Planner", () => {
  assert.throws(() => start(fresh(), { lead: true }, world().io), /the task lead starts a Planner only on Lannon's word/);
  const onLoop = { ...fresh(), loop: newLoop("ENT-10", { repo: "/r", worktree: "/w", base: "b" }) };
  assert.throws(() => start(onLoop, Lannon, world().io), /already on the build loop/);
  const w = world(), c = planned(w);
  start(c, Lannon, w.io);
  assert.equal(w.spawned.length, 1, "its open window, not a second one");
  w.open.clear();
  c.plan.planner!.session = "sess-1";
  const resumed: string[] = [];
  w.io.resume = (s) => { resumed.push(s); w.open.add("tmux:back"); return "tmux:back"; };
  assert.equal(start(c, Lannon, w.io).surface, "tmux:back");
  assert.deepEqual(resumed, ["sess-1"], "its own conversation resumes");
  assert.equal(c.log.filter((e) => /put ENT-10 on a plan/.test(e.text)).length, 1, "logged once");
});

// ── propose ──────────────────────────────────────────────────────────────────

test("AC-2: a draft with a cycle, a missing step and no criteria is refused with every reason; the plan stays as it was", () => {
  const w = world(), c = planned(w);
  const bad = { ...DRAFT, steps: [step("S1", ["S3"], "ENT-11"), step("S2", ["S9"], "ENT-12", { criteria: [] }), step("S3", ["S1"], "ENT-13")] };
  assert.throws(() => propose(c, bad, w.io), (e: Error) => {
    assert.ok(e instanceof Refused);
    assert.equal(e.message, "the plan is refused (3 problems):\n- S2 waits on S9, which isn't a step\n- the steps go round in a circle: S1 → S3 → S1\n- S2 has no acceptance criteria");
    return true;
  });
  const f = w.file()!;
  assert.deepEqual([f.status, f.revision, f.steps.length], ["drafting", 0, 0], "nothing proposed");
  assert.deepEqual(f.refused!.findings.map((x) => x.rule), ["D-IDS", "D-ACYCLIC", "P-CRITERIA"], "kept for the map to say why");
  assert.equal(w.pings.length, 0, "Lannon isn't bothered with a refused draft");
  assert.match(c.log.at(-1)!.text, /^The Planner's draft for ENT-10 was refused: S2 waits on S9/);
});

test("a draft naming a sub-task that isn't the ticket's is refused too", () => {
  const w = world(), c = planned(w);
  assert.throws(() => propose(c, { ...DRAFT, steps: [step("S1", [], "ENT-77")] }, w.io), /S1 names ENT-77, which isn't one of this ticket's sub-tasks/);
});

test("a passing draft is r1, proposed: Lannon hears once in Needs you, the task lead once, warnings kept", () => {
  const w = world(), c = planned(w);
  const r = propose(c, { ...DRAFT, steps: [...DRAFT.steps.slice(0, 2), step("S3", [], "ENT-13", { changes: ["src/S1.ts"] })] }, w.io);
  assert.deepEqual([r.plan.revision, r.plan.status], [1, "proposed"]);
  assert.deepEqual(r.warnings.map((x) => x.rule), ["P-OVERLAP"]);
  assert.deepEqual(w.file()!.warnings!.map((x) => x.rule), ["P-OVERLAP"]);
  assert.equal(w.file()!.refused, undefined);
  assert.deepEqual(w.pings, ["manager: The plan for ENT-10 waits on you: r1, 3 steps, 2 can start at once, 1 warning"]);
  assert.equal(w.lead.length, 1);
  assert.match(w.lead[0], /nothing is built until he approves it/);
  assert.deepEqual(c.plan.waiting, { on: "approval", since: T0 });
});

// ── change and approve ───────────────────────────────────────────────────────

test("AC-4: Change sends his note to the Planner's inbox; the redrawn plan is r2 and replaces r1", () => {
  const w = world(), c = planned(w);
  propose(c, DRAFT, w.io);
  const told: [string, string, string][] = [];
  w.io.tell = (s, text, msg) => { told.push([s, text, msg?.kind ?? ""]); return true; };
  change(c, "Saved views are their own step", Lannon, w.io);
  assert.deepEqual([w.file()!.status, w.file()!.revision], ["changes", 1]);
  assert.deepEqual(w.file()!.changes.map((x) => [x.revision, x.note]), [[1, "Saved views are their own step"]]);
  assert.equal(told.length, 1);
  assert.equal(told[0][2], "plan-change", "to its inbox, as a plan change");
  assert.match(told[0][1], /^Lannon sent plan r1 back with a change: "Saved views are their own step" — Redraw it/);
  assert.deepEqual(w.answered, ["manager"], "the approval ping is settled");
  assert.throws(() => approve(c, 1, Lannon, w.io), /back with the Planner/);
  const r2 = propose(c, { ...DRAFT, steps: [...DRAFT.steps, step("S4", ["S2"], null)] }, w.io);
  assert.deepEqual([r2.plan.revision, r2.plan.status, r2.plan.steps.length], [2, "proposed", 4]);
  assert.equal(w.file()!.changes.length, 1, "his note stays with the plan");
});

test("approve: his word on exactly the revision on the map; the Planner's window and worktree go; nothing is built", () => {
  const w = world(), c = planned(w);
  assert.throws(() => approve(c, 1, Lannon, w.io), /still being drawn/);
  propose(c, DRAFT, w.io);
  assert.throws(() => approve(c, 1, { lead: false }, w.io), /approves a plan only on Lannon's word/);
  assert.throws(() => approve(c, 2, Lannon, w.io), /r2 isn't the plan on the map: r1 is/);
  const win = c.plan.planner!.surface!;
  const p = approve(c, 1, { lead: false, because: "Lannon pressed Approve on plan r1" }, w.io);
  assert.deepEqual([p.status, p.approved!.revision, p.approved!.words], ["approved", 1, "Lannon pressed Approve on plan r1"]);
  assert.deepEqual(w.closed, [win]);
  assert.deepEqual(w.dropped, ["/repos/app-ent-10-plan"]);
  assert.equal(c.plan.planner!.surface, null);
  assert.equal(c.loop, undefined, "no loop, no Builder: steps start with the scheduler");
  assert.equal(c.plan.waiting, undefined);
  assert.throws(() => approve(c, 1, Lannon, w.io), /already approved/);
  assert.throws(() => change(c, "more", { lead: true }, w.io), /changes a running plan only on Lannon's word/); // a running plan changes on his word (piece 4)
});

test("approve checks the plan again: a sub-task gone from the ticket since it was proposed refuses it", () => {
  const w = world(), c = planned(w);
  propose(c, DRAFT, w.io);
  w.io.subtasks = () => subs.slice(0, 2);
  assert.throws(() => approve(c, 1, Lannon, w.io), /r1 no longer passes the check: \(1 problem\):\n- S3 names ENT-13, which isn't one of this ticket's sub-tasks/);
});

test("a ticket that is itself a sub-task (ENTAPPS-831, 30 Nov): approve gives its steps its own key, never asks Jira to nest, and the check accepts it", () => {
  let asked = 0;
  const w = world({ subtasks: () => [], isSubtask: () => true, makeSubtask: () => { asked++; return null; } }), c = planned(w);
  const draft = { ...DRAFT, steps: [step("S1", [], null), step("S2", ["S1"], null), step("S3", ["S1"], null)] };
  propose(c, draft, w.io);
  approve(c, 1, Lannon, w.io);
  assert.equal(asked, 0, "Jira isn't asked to nest a sub-task");
  assert.deepEqual(w.file()!.steps.map((s) => s.subtask), ["ENT-10", "ENT-10", "ENT-10"]);
  assert.equal(w.file()!.status, "approved");
  // A later Change re-checks the same steps: the ticket's own key, on several steps, still passes.
  change(c, "S3 first", Lannon, w.io);
});

test("skip: on his word, the big ticket goes on the loop as today", () => {
  const w = world(), c = planned(w);
  assert.throws(() => skip(c, { lead: true }, w.io), /only on Lannon's word/);
  skip(c, { lead: true, because: "this one doesn't need a plan" }, w.io);
  assert.equal(onPlan(c), false);
  assert.equal(handGate(c, "ENT-11", w.file(), subs), null);
  assert.equal(c.plan!.planner!.surface, null, "the Planner's window closed");
});

// ── the Planner's question (#171) ────────────────────────────────────────────

test("the Planner asks once at a time; his one-word answer is typed whole and logged; a second answer is refused", () => {
  const w = world(), c = planned(w);
  ask(c, q(), w.io);
  assert.throws(() => ask(c, q(), w.io), /already has a question open/);
  assert.deepEqual(w.file()!.questions, ["q_p1"]);
  assert.match(w.pings[0], /^question: The Planner needs you on ENT-10's plan/);
  const r = tell(c, "b", w.io, "q_p1");
  assert.equal(r.typed, `Lannon's answer to "One filter or several?": (b) Several.`);
  assert.deepEqual(w.decided.map((d) => [d.id, d.answer, d.by, d.from]), [["q_p1", "(b) Several", "Lannon", "the Planner"]]);
  assert.equal(c.plan.ask, undefined);
  assert.throws(() => tell(c, "a", w.io, "q_p1"), /already settled/);
});

test("a must-ask question holds the proposal and the approval until he answers", () => {
  const w = world(), c = planned(w);
  ask(c, q({ mustAsk: true, default: undefined }), w.io);
  assert.throws(() => propose(c, DRAFT, w.io), /is a must-ask and Lannon hasn't answered/);
});

// ── the beat ─────────────────────────────────────────────────────────────────

function beatIo(w: ReturnType<typeof world>, at: string, over: Partial<PlanBeatIo> = {}) {
  const pings: string[] = [], told: string[] = [];
  const io: PlanBeatIo = { read: w.io.read, alive: w.io.alive, tell: (s, text) => { if (!w.open.has(s)) return false; told.push(text); return true; }, ping: (p) => pings.push(`${p.kind}: ${p.title}`), decide: w.io.decide, answered: w.io.answered, lead: () => null, at, ...over };
  return { io, pings, told };
}

test("beat: the Planner's question goes with its default on time, heard once, logged as defaulted", () => {
  const w = world(), c = planned(w);
  ask(c, q(), w.io);
  assert.equal(beatPlan(c, beatIo(w, later(30)).io).lines.length, 0, "not yet");
  const b = beatIo(w, later(61));
  beatPlan(c, b.io);
  assert.equal(b.told.length, 1);
  assert.match(b.told[0], /going with \(b\) Several\. Carry on drawing ENT-10's plan with that/);
  assert.deepEqual(w.decided.map((d) => [d.answer, d.by]), [["(b) Several", "default"]]);
  assert.equal(c.plan.ask, undefined);
  const again = beatIo(w, later(62));
  beatPlan(c, again.io);
  assert.equal(again.told.length, 0, "once");
});

test("beat: a quiet Planner is nudged at 90 minutes and stuck 30 later; Lannon hears once", () => {
  const w = world(), c = planned(w);
  const n = beatIo(w, later(91));
  beatPlan(c, n.io);
  assert.equal(n.told.length, 1);
  assert.match(n.told[0], /Nothing new on ENT-10's plan for 90 minutes/);
  const s = beatIo(w, later(122));
  beatPlan(c, s.io);
  assert.deepEqual(s.pings, ["stuck: ENT-10's Planner has been quiet for 2 hours"]);
  const s2 = beatIo(w, later(150));
  beatPlan(c, s2.io);
  assert.deepEqual(s2.pings, [], "told once for this stretch");
});

test("beat: a proposed plan is never the Planner's turn and never defaults; it's raised again once a day", () => {
  const w = world(), c = planned(w);
  propose(c, DRAFT, w.io);
  const quiet = beatIo(w, later(200));
  beatPlan(c, quiet.io);
  assert.deepEqual([quiet.told.length, quiet.pings.length], [0, 0], "no nudge: it waits on Lannon");
  const day = beatIo(w, later(24 * 60 + 5));
  beatPlan(c, day.io);
  assert.deepEqual(day.pings, ["manager: The plan for ENT-10 (r1) has waited on you a day"]);
  assert.equal(w.file()!.status, "proposed", "still waiting: approval never defaults");
  const sameDay = beatIo(w, later(24 * 60 + 60));
  beatPlan(c, sameDay.io);
  assert.deepEqual(sameDay.pings, []);
});

test("beat: a closed Planner window while drawing is logged and forgotten; the task lead hears new lines once", () => {
  const w = world(), c = planned(w);
  w.open.clear();
  const leadTold: string[] = [];
  const b = beatIo(w, later(5), { lead: () => "tmux:lead", tell: (s, text) => { if (s === "tmux:lead") { leadTold.push(text); return true; } return false; } });
  beatPlan(c, b.io);
  assert.equal(c.plan.planner!.surface, null);
  assert.match(c.log.at(-1)!.text, /The Planner's window closed while ENT-10's plan was drafting/);
  assert.equal(leadTold.length, 1);
  assert.match(leadTold[0], /^Plan update for ENT-10/);
  beatPlan(c, beatIo(w, later(6), { lead: () => "tmux:lead", tell: (s, text) => { if (s === "tmux:lead") { leadTold.push(text); return true; } return false; } }).io);
  assert.equal(leadTold.length, 1, "nothing new: nothing told");
});

// ── an issue's plan (gh#191): no Jira sub-tasks, and approve never asks Jira ─────

test("gh#191: an issue's plan is refused with a sub-task, r1 with none, and approved with no Jira at all", () => {
  let asked = 0;
  const w = world({ subtasks: () => { asked++; return null; }, makeSubtask: undefined });
  const c: Crew = { key: "gh#191", workers: [], log: [] };
  start(c, Lannon, w.io);
  const nul = (o: object = {}) => ({ ...DRAFT, steps: DRAFT.steps.map((s) => ({ ...s, subtask: null, ...o })) });
  assert.throws(() => propose(c as Planned, { ...DRAFT, steps: [{ ...DRAFT.steps[0], subtask: "ENTAPPS-1" }, ...nul().steps.slice(1)] }, w.io),
    (e: Error) => e instanceof Refused && /S1 names ENTAPPS-1, but an issue's steps have no Jira sub-task/.test(e.message));
  const r = propose(c as Planned, nul(), w.io);
  assert.deepEqual([r.plan.revision, r.plan.status], [1, "proposed"]);
  const p = approve(c as Planned, 1, Lannon, w.io);
  assert.equal(p.status, "approved");
  assert.deepEqual(p.steps.map((s) => s.subtask), [null, null, null], "no sub-task was made for any step");
  assert.ok(asked > 0, "the sub-tasks were asked of the io, which says none");
  assert.match(c.log.at(-1)!.text, /Its steps are the issue's own/);
});

// ── who runs it (gh#193) ───────────────────────────────────────────────────────

test("F5: propose keeps the agents the Planner drew; a check after no step is refused with its reason", () => {
  const w = world(), c = planned(w);
  const { plan } = propose(c, { ...DRAFT, agents: { cap: 2, checks: [{ id: "C1", kind: "verify", after: "S2", brief: "Screens at 1512 and 1920", criteria: ["Only NDAs show"] }] } }, w.io);
  assert.deepEqual(plan.agents, { runner: "steps", cap: 2, checks: [{ id: "C1", kind: "verify", after: "S2", brief: "Screens at 1512 and 1920", criteria: ["Only NDAs show"], blocks: true, by: "planner" }] });
  assert.throws(() => propose(c, { ...DRAFT, agents: { cap: 2, checks: [{ id: "C1", kind: "verify", after: "S9", brief: "b", criteria: ["c"] }] } }, w.io), (e: Error) => e instanceof Refused && /C1 runs after S9, which isn't a step/.test(e.message));
});

test("193-1: with no switch on, a plan waits on his word, and his word approves it (auto mode's approval: auto-approve.test.ts)", () => {
  const w = world(), c = planned(w);
  const { plan } = propose(c, DRAFT, w.io);
  assert.equal(w.file()!.status, "proposed");
  const ok = approve(c, plan.revision, Lannon, w.io);
  assert.equal(ok.status, "approved");
  assert.equal(ok.approved!.by, undefined, "his own approval, not Auto's");
});

// ── the kick-off (gh#193 193-4) ────────────────────────────────────────────────

const parts = (): Omit<Kickoff, "hash" | "at" | "by" | "words"> => ({
  key: "ENT-10",
  ticket: { key: "ENT-10", title: "Matter-type filter", status: "In Progress", due: "2026-12-01", url: "https://jira/ENT-10", description: "d" },
  subtasks: subs.map((s) => ({ key: s.key, title: s.key, status: "To Do", open: true, criteria: [] })),
  pm: { epic: "ENT-1", doc: [{ title: "Matter types", chapter: "decisions", line: "matter types follow Legal's list in fields.ts", at: T0, by: "pm", url: "/docs/legal/ent-1#s=s1" }], standing: null, waiting: [{ what: "ENT-10: which types show first", on: "Legal", from: "doc" }], decisions: [], prs: [], report: [] },
});
const kick = (by: Kickoff["by"], words: string, at = T0) => assemble({ ...parts(), at, by, words });
function kickWorld() {
  const w = world();
  let file: Kickoff | null = null;
  const io: KickoffIo = { ...w.io, readKickoff: () => file, saveKickoff: (k) => { file = JSON.parse(JSON.stringify(k)); }, file: "~/.ops/plans/ENT-10.kickoff.json" };
  return { ...w, io, kicked: () => file };
}

test("193-4 AC: from the PM and from the Workshop, one Planner each, the same payload hash, the PM's doc lines in its brief", () => {
  const a = kickWorld(), b = kickWorld();
  const ca = fresh(), cb = fresh();
  assert.deepEqual(kickoff(ca, { lead: true, because: "let's work on it" }, kick("pm", "let's work on it"), a.io), { started: true, also: false, surface: "tmux:p1" });
  kickoff(cb, { lead: false, because: "Lannon pressed Kick off in the Workshop" }, kick("workshop", "Lannon pressed Kick off in the Workshop", later(5)), b.io);
  assert.equal(a.kicked()!.hash, b.kicked()!.hash);
  assert.equal(a.spawned.length, 1);
  for (const s of ["The kick-off:", "let's work on it", "matter types follow Legal's list in fields.ts", "ENT-10: which types show first (on Legal)", "~/.ops/plans/ENT-10.kickoff.json"]) assert.ok(a.spawned[0].includes(s), s);
  assert.ok(a.spawned[0].indexOf("The kick-off:") > a.spawned[0].indexOf("planner brief"), "the section rides in the brief");
  assert.equal(a.file()!.kickoff!.hash, a.kicked()!.hash);
  assert.match(a.lead.at(-1)!, /the project manager kicked off ENT-10: "let's work on it"/);
  assert.match(ca.log.at(-1)!.text, /Kick-off for ENT-10 from the project manager: "let's work on it". The Planner opened with the project manager's context: 1 doc line, 1 waiting, 0 decisions, 0 PRs/);
});

test("193-4 AC: a second kick-off while the Planner draws appends `also` and opens no second Planner", () => {
  const w = kickWorld(), c = fresh();
  kickoff(c, { lead: true, because: "let's work on it" }, kick("pm", "let's work on it"), w.io);
  const r = kickoff(c, { lead: false, because: "and keep the old links working" }, kick("workshop", "and keep the old links working", later(3)), w.io);
  assert.deepEqual([r.started, r.also], [false, true]);
  assert.equal(w.spawned.length, 1, "one Planner");
  assert.deepEqual(w.kicked()!.also, [{ at: later(3), by: "workshop", words: "and keep the old links working" }]);
  assert.equal(w.kicked()!.words, "let's work on it", "the first kick-off stays as it was sent");
  assert.match(w.told.at(-1)![1], /Lannon also said, through a second kick-off \(Lannon, from the Workshop\): "and keep the old links working"/);
  // The Planner's window closed and its conversation gone: a fresh one still opens with the kick-off.
  w.open.clear();
  (c as Planned).plan.planner!.session = undefined;
  kickoff(c, { lead: true, because: "again" }, kick("pm", "again", later(9)), w.io);
  assert.ok(w.spawned.at(-1)!.includes("matter types follow Legal's list in fields.ts"));
});

test("193-4: a running plan is refused with the way to change it; his word is required", () => {
  const w = kickWorld(), c = fresh();
  kickoff(c, { lead: true, because: "go" }, kick("pm", "go"), w.io);
  propose(c as Planned, DRAFT, w.io);
  approve(c as Planned, 1, Lannon, w.io);
  assert.throws(() => kickoff(c, { lead: true, because: "again" }, kick("pm", "again"), w.io), (e: Error) => e instanceof Refused && /plan r1 is running: send a Change instead \(ops plan change ENT-10/.test(e.message));
  assert.throws(() => kickoff(fresh(), { lead: true }, kick("pm", ""), kickWorld().io), (e: Error) => e instanceof Refused && /only on Lannon's word/.test(e.message));
});

// ── his edits before approving (gh#193 193-5) ──────────────────────────────────

const proposed = () => { const w = world(), c = planned(w); propose(c, DRAFT, w.io); return { w, c }; };
const verifier = (after = "S3", criteria = ["Only NDAs show, at 1512 and 1920"]) => ({ op: "add-check" as const, check: { kind: "verify" as const, after, brief: "Look at the screens", criteria } });

test("193-5 AC: adding a verifier after S3 is r+1 with C1, his note and the edits on its record; it waits on him again", () => {
  const { w, c } = proposed();
  const r = edit(c, 1, [verifier(), { op: "cap", cap: 2 }], "verify the screens first", Lannon, w.io);
  assert.deepEqual([r.plan.revision, r.plan.status], [2, "proposed"]);
  assert.deepEqual(r.plan.agents, { runner: "steps", cap: 2, checks: [{ id: "C1", kind: "verify", after: "S3", brief: "Look at the screens", criteria: ["Only NDAs show, at 1512 and 1920"], blocks: true, by: "lannon" }] });
  assert.deepEqual(r.plan.changes.at(-1), { at: T0, revision: 1, note: "verify the screens first", by: "lannon-edit", edits: [verifier(), { op: "cap", cap: 2 }] });
  assert.equal(c.plan.waiting?.on, "approval");
  assert.match(c.log.at(-1)!.text, /edited ENT-10's plan r1 into r2: added C1, a verifier after S3; Builders at once 3 → 2/);
  assert.match(w.told.at(-1)![1], /^Lannon edited plan r1 into r2 himself: added C1, a verifier after S3; Builders at once 3 → 2 \("verify the screens first"\)/);
});

test("193-5 AC: a dependency that makes a cycle is refused with the cycle named; a check with no criteria is refused; nothing is saved", () => {
  const { w, c } = proposed();
  assert.throws(() => edit(c, 1, [{ op: "depends", step: "S1", depends_on: ["S2"] }], "", Lannon, w.io), (e: Error) => e instanceof Refused && /^the edit is refused \(1 problem\):\n- the steps go round in a circle: S1 → S2 → S1$/.test(e.message));
  assert.throws(() => edit(c, 1, [verifier("S3", [" "])], "", Lannon, w.io), (e: Error) => e instanceof Refused && /C1 has no criteria: say what it passes on/.test(e.message));
  assert.throws(() => edit(c, 1, [{ op: "remove-check", id: "C9" }], "", Lannon, w.io), (e: Error) => e instanceof Refused && /there's no check C9 to remove/.test(e.message));
  assert.equal(w.file()!.revision, 1, "every refusal leaves r1 as it was");
});

test("193-5 AC: Approve then approves exactly that revision: the one he edited is gone from under it", () => {
  const { w, c } = proposed();
  edit(c, 1, [verifier()], "", Lannon, w.io);
  assert.throws(() => approve(c, 1, Lannon, w.io), (e: Error) => e instanceof Refused && /r1 isn't the plan on the map: r2 is/.test(e.message));
  const a = approve(c, 2, Lannon, w.io);
  assert.deepEqual([a.status, a.revision, a.agents?.checks.map((x) => x.id)], ["approved", 2, ["C1"]]);
});

test("193-5: only on the revision he sees, only while it's proposed, only on his word", () => {
  const { w, c } = proposed();
  assert.throws(() => edit(c, 2, [verifier()], "", Lannon, w.io), (e: Error) => e instanceof Refused && /r1 is on the map now: look at it, then edit r1/.test(e.message));
  assert.throws(() => edit(c, 1, [verifier()], "", { lead: true }, w.io), (e: Error) => e instanceof Refused && /only on Lannon's word/.test(e.message));
  assert.throws(() => edit(c, 1, [], "", Lannon, w.io), (e: Error) => e instanceof Refused && /no edits/.test(e.message));
  change(c, "redraw it", Lannon, w.io);
  assert.throws(() => edit(c, 1, [verifier()], "", Lannon, w.io), (e: Error) => e instanceof Refused && /the Planner is redrawing r1: edit r2 when it comes/.test(e.message));
});
