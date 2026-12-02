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
import { approve, ask, change, handGate, onPlan, propose, Refused, skip, start, tell, type Planned, type PlanIo } from "../plan-cli.ts";
import { startSteps } from "../plan-run.ts";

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

test("no plan by default (Lannon, 1 Dec): a ticket with 3 or more open sub-tasks is handed out by its task lead, no Planner first", () => {
  assert.equal(handGate(fresh(), "ENT-11", null, subs), null);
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

test("a planned ticket hands nothing by hand: while it's drawn, a step, or a sub-task not in the plan", () => {
  const w = world(), c = planned(w);
  assert.match(handGate(c, "ENT-11", w.file(), null)!, /^ENT-10 is on a plan: its steps start once the plan is written \(the Planner is drawing it\)/);
  propose(c, DRAFT, w.io); // proposed is approved at once (1 Dec)
  assert.match(handGate(c, "ENT-11", w.file(), null)!, /^ENT-11 is step S1 of ENT-10's plan r1: it starts by itself once everything it waits on is done \(nothing\)/);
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
  assert.match(c.log[0].text, /^Lannon put ENT-10 on a plan: a Planner draws the steps and the design; its steps start as soon as the plan is written\.$/);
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

test("a passing draft is r1 and starts at once: approved with no wait, no waits-on-you ping, the task lead told once, warnings kept", () => {
  const w = world(), c = planned(w);
  const r = propose(c, { ...DRAFT, steps: [...DRAFT.steps.slice(0, 2), step("S3", [], "ENT-13", { changes: ["src/S1.ts"] })] }, w.io);
  assert.deepEqual([r.plan.revision, r.plan.status, r.plan.approved!.revision], [1, "approved", 1]);
  assert.equal(r.plan.approved!.words, "plans start without approval (Lannon, 1 Dec)");
  assert.deepEqual(r.warnings.map((x) => x.rule), ["P-OVERLAP"]);
  assert.deepEqual(w.file()!.warnings!.map((x) => x.rule), ["P-OVERLAP"]);
  assert.equal(w.file()!.refused, undefined);
  assert.deepEqual(w.pings, [], "nothing waits on Lannon");
  assert.equal(w.lead.length, 1);
  assert.match(w.lead[0], /^\[From Mission Control · not Lannon\] ENT-10's plan r1 started: plans need no approval\. Its steps start by themselves/);
  assert.equal(c.plan.waiting, undefined);
  assert.ok(c.log.some((e) => /^The Planner wrote ENT-10's plan r1: 3 steps, 2 can start at once, 1 warning\. It starts now; no approval\.$/.test(e.text)));
  assert.ok(c.log.some((e) => /^ENT-10's plan r1 started \(3 steps\)\./.test(e.text)));
  assert.ok(!c.log.some((e) => /Lannon approved/.test(e.text)), "never says he approved it");
});

// ── change and approve ───────────────────────────────────────────────────────

test("AC-4: Change on the started plan sends his note to the Planner's inbox; the redrawn plan is r2, replaces r1 and starts too", () => {
  const w = world({ makeSubtask: () => "ENT-14" }), c = planned(w);
  propose(c, DRAFT, w.io);
  assert.throws(() => propose(c, DRAFT, w.io), /r1 is approved: a Change from Lannon comes first/);
  const told: [string, string, string][] = [];
  w.io.tell = (s, text, msg) => { told.push([s, text, msg?.kind ?? ""]); return true; };
  change(c, "Saved views are their own step", Lannon, w.io);
  assert.deepEqual([w.file()!.status, w.file()!.revision], ["changes", 1]);
  assert.deepEqual(w.file()!.changes.map((x) => [x.revision, x.note]), [[1, "Saved views are their own step"]]);
  assert.equal(told.length, 1);
  assert.equal(told[0][2], "plan-change", "to its inbox, as a plan change");
  assert.match(told[0][1], /^Lannon sent plan r1 back with a change: "Saved views are their own step" — Redraw it/);
  assert.equal(c.plan.planner!.worktree, "/repos/app-ent-10-plan", "its read-only worktree back");
  assert.throws(() => approve(c, 1, Lannon, w.io), /back with the Planner/);
  const r2 = propose(c, { ...DRAFT, steps: [...DRAFT.steps, step("S4", ["S2"], null)] }, w.io);
  assert.deepEqual([r2.plan.revision, r2.plan.status, r2.plan.approved!.revision, r2.plan.steps.length], [2, "approved", 2, 4]);
  assert.equal(r2.plan.steps.at(-1)!.subtask, "ENT-14", "the missing Jira sub-task made");
  assert.equal(w.file()!.changes.length, 1, "his note stays with the plan");
});

test("propose starts its own revision: the Planner's window and worktree stay; nothing is built; approving it again changes nothing", () => {
  const w = world(), c = planned(w);
  assert.throws(() => approve(c, 1, Lannon, w.io), /still being drawn/);
  const win = c.plan.planner!.surface!;
  const p = propose(c, DRAFT, w.io).plan;
  assert.deepEqual([p.status, p.approved!.revision], ["approved", 1]);
  assert.deepEqual([w.closed, w.dropped], [[], []], "never closed under its own propose");
  assert.equal(c.plan.planner!.surface, win);
  assert.equal(c.loop, undefined, "no loop, no Builder: steps start with the scheduler");
  assert.equal(c.plan.waiting, undefined);
  assert.throws(() => approve(c, 1, { lead: false }, w.io), /approves a plan only on Lannon's word/);
  const [file, logs, leads] = [w.file(), c.log.length, w.lead.length];
  assert.deepEqual(approve(c, 1, Lannon, w.io), file, "a second approve of r1 is a no-op");
  assert.deepEqual([w.file(), c.log.length, w.lead.length], [file, logs, leads]);
  assert.throws(() => approve(c, 2, Lannon, w.io), /r1 is already approved/);
  assert.throws(() => change(c, "more", { lead: true }, w.io), /changes a running plan only on Lannon's word/); // a running plan changes on his word (piece 4)
});

test("a plan still proposed from before 1 Dec approves only at its revision, and is checked again: a sub-task gone since refuses it", () => {
  const w = world(), c = planned(w);
  propose(c, DRAFT, w.io);
  w.io.save({ ...w.file()!, status: "proposed", approved: null }); // as left on disk by the old wait
  assert.throws(() => approve(c, 2, Lannon, w.io), /r2 isn't the plan on the map: r1 is/);
  w.io.subtasks = () => subs.slice(0, 2);
  assert.throws(() => approve(c, 1, Lannon, w.io), /r1 no longer passes the check: \(1 problem\):\n- S3 names ENT-13, which isn't one of this ticket's sub-tasks/);
  w.io.subtasks = () => subs;
  const win = c.plan.planner!.surface!;
  assert.equal(approve(c, 1, Lannon, w.io).status, "approved");
  assert.match(c.log.at(-1)!.text, /^ENT-10's plan r1 was approved by Lannon \(3 steps\)\./);
  assert.deepEqual([w.closed, c.plan.planner!.surface], [[win], null], "by hand, the Planner's window closes");
});

test("a plan that starts by itself still starts when Jira won't make a sub-task: logged, and that step waits", () => {
  const w = world({ makeSubtask: () => null }), c = planned(w);
  const r = propose(c, { ...DRAFT, steps: [...DRAFT.steps, step("S4", [], null)] }, w.io);
  assert.deepEqual([r.plan.status, r.plan.steps.at(-1)!.subtask], ["approved", null]);
  assert.ok(c.log.some((e) => /^ENT-10's plan r1 starts without Jira sub-tasks for some steps: Jira wouldn't make the sub-task for S4 .*\. Those steps wait until Jira answers\.$/.test(e.text)));
  const io = { worktree: (id: string) => ({ repo: "/r/app", worktree: `/r/app-ent-10-${id.toLowerCase()}`, base: "main0" }), wakeBuilder: () => {}, now: () => T0 };
  const merged = (id: string) => Object.assign(c.plan.steps![id].items[0], { state: "merged", pr: { number: 1, url: "u", merged: T0 } });
  assert.deepEqual(startSteps(c, r.plan, io).started, ["S1"]);
  merged("S1"); assert.deepEqual(startSteps(c, r.plan, io).started, ["S2"], "one at a time, each once the one before has merged");
  merged("S2"); assert.deepEqual(startSteps(c, r.plan, io).started, ["S3"]);
  merged("S3"); assert.deepEqual(startSteps(c, r.plan, io).started, [], "S4's turn, but it has no sub-task: it doesn't start");
  assert.match(c.plan.stuck!.S4, /S4 has no Jira sub-task/);
  assert.deepEqual(startSteps(c, r.plan, io).started, [], "stuck, it isn't tried again");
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

test("beat: a written plan never sits waiting on Lannon: it's approved, never nudged, and never raised a day later", () => {
  const w = world(), c = planned(w);
  propose(c, DRAFT, w.io);
  assert.equal(w.file()!.status, "approved", "its steps can start");
  const quiet = beatIo(w, later(200));
  beatPlan(c, quiet.io);
  assert.deepEqual([quiet.told.length, quiet.pings.length], [0, 0], "no nudge: not the Planner's turn");
  const day = beatIo(w, later(24 * 60 + 5));
  beatPlan(c, day.io);
  assert.deepEqual(day.pings, [], "nothing waits on him");
  assert.equal(c.plan.waiting, undefined);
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
