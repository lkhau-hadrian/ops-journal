// Jumps (gh#422): the rules under ops kickoff --jump, on a scratch OPS_HOME with the world passed in. The line puts
// a started jump first and lets it run beside what he picked; once it merges, what waited on it is free and those
// leads hear it; a paused ticket's next change sets wait; what counts as a conflict; and his pick has no default.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-jump-lib-"));
process.env.OPS_HOME = path.join(HOME, ".ops");
const { lineUp } = await import("../kickoff-epic.ts");
const jump = await import("../jump.ts");
const { startSteps } = await import("../plan-run.ts");
const { emptyPlan } = await import("../plan.ts");
import type { Crew } from "../crew.ts";
import type { Jump } from "../jump.ts";
import type { Plan, PlanStep } from "../plan.ts";
import type { Planned } from "../plan-cli.ts";
import type { Roadmap } from "../roadmap.ts";

const AT = "2026-11-30T20:00:00.000Z", EPIC = "ENTAPPS-700";
const row = (key: string, after: string[] = []) => ({ key, after, start: "2026-12-01", end: "2026-12-03", why: "placed", est: { days: 3, p25: null, p75: null, text: "3 d", history: false } });
const map = (rows: Roadmap["rows"]): Roadmap => ({ epic: EPIC, dept: "legal", revision: 2, status: "approved", written: AT, summary: "", window: { start: null, due: null, from: "jira" }, wip: 2, rows, dropped: [], approved: { at: AT, revision: 2, words: "go" }, changes: [] });
const idle = (key: string): Crew => ({ key, workers: [], log: [] });
const drawing = (key: string): Crew => ({ key, workers: [], log: [], plan: { since: AT, because: "go", planner: { id: `seat:${key}:planner`, worktree: "/tmp/x", surface: null, history: [] } } });
const step = (id: string, sub: string): PlanStep => ({ id, title: id, subtask: sub, changes: ["backend/internal/requests/form.go"], depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est: "M" } });
const planOn = (key: string, parts: string[]): Plan => ({ ...emptyPlan(key, AT), revision: 1, status: "approved", approved: { at: AT, revision: 1, words: "go" }, steps: [step("S1", `${key}-1`)], design: { parts: [{ id: "p1", label: "P", kind: "module", steps: ["S1"], builds_on: parts }], links: [], machines: [] } });
const j0 = (o: Partial<Jump>): Jump => ({ id: "j_1", epic: EPIC, key: "ENTAPPS-746", by: "pm", who: "his project manager", words: "start 746 now", at: AT, ahead: ["ENTAPPS-744"], waits: [], state: "started", told: [], ...o });
const rows = ["ENTAPPS-744", "ENTAPPS-746", "ENTAPPS-748"].map((key) => ({ key, statusCategory: "new" }));

test("the line: a started jump goes first, and what's after it in order waits for it", () => {
  const crews: Record<string, Crew> = { "ENTAPPS-746": drawing("ENTAPPS-746") };
  const io = { rows: () => rows, roadmap: () => map([row("ENTAPPS-744"), row("ENTAPPS-746"), row("ENTAPPS-748", ["ENTAPPS-746"])]), crew: (k: string) => crews[k] ?? idle(k), plan: () => null, hasLead: () => true };
  // Before: 746 is drawn while 744 comes first: it's a jump ahead of 744.
  const c = jump.classify("ENTAPPS-746", { ...io, crew: idle });
  assert.deepEqual(c.jump && [c.ahead, c.waits], [["ENTAPPS-744"], []]);
  assert.deepEqual(jump.classify("ENTAPPS-744", { ...io, crew: idle }), { jump: false, why: "ENTAPPS-744 is next in line" });
  // After, with the jump on the line: 744 is next, after 746.
  const l = lineUp({ ...io, jumps: () => [j0({})] });
  assert.deepEqual([l.running.map((x) => x.key), l.next.map((x) => x.why)], [["ENTAPPS-746"], ["next: ENTAPPS-744, after ENTAPPS-746 merges", "next: ENTAPPS-748, after ENTAPPS-744 merges"]]);
});

test("once a jump merges, what waited on it is free: 748's wait on 746 no longer holds, though Jira hasn't moved it to Done", () => {
  const merged = { key: "ENTAPPS-746", workers: [], log: [], plan: { since: AT, because: "go", started: { S1: { at: AT, revision: 1, step: step("S1", "ENTAPPS-746-1") } }, steps: { S1: { items: [{ key: "ENTAPPS-746-1", state: "merged" }] } } } } as unknown as Crew;
  const io = { rows: () => rows, roadmap: () => map([row("ENTAPPS-746"), row("ENTAPPS-748", ["ENTAPPS-746"]), row("ENTAPPS-744")]), crew: (k: string) => (k === "ENTAPPS-746" ? merged : idle(k)), plan: (k: string) => (k === "ENTAPPS-746" ? planOn(k, ["requests"]) : null), hasLead: () => true };
  const held = lineUp(io);
  assert.ok(held.skipped.some((x) => x.key === "ENTAPPS-748" && /waits on ENTAPPS-746, still open/.test(x.why)), "without the jump: it waits for Jira's Done");
  const free = lineUp({ ...io, jumps: () => [j0({ state: "merged" })] });
  assert.deepEqual(free.ready.map((x) => x.key), ["ENTAPPS-748"]);
});

test("beatJumps: a merged jump frees the one it went ahead of and the ones paused for it; each lead and the PM hear it once; lines taken are marked read", () => {
  const told: string[] = [];
  const j = jump.saveJump(j0({ pick: { choice: "pause", at: AT, words: "pause 748", by: "pm" }, conflict: { with: ["ENTAPPS-748"], why: ["x"] }, told: [{ seat: "ENTAPPS-744.task-lead", key: "ENTAPPS-744", file: "a.md", confirmed: true, at: AT }] }));
  const io = { now: () => AT, hasLead: () => true, tell: (seat: string, m: { key: string; text: string }) => { told.push(`${seat}: ${m.text}`); return { file: `${m.key}.md`, confirmed: true }; }, merged: () => false, taken: (_s: string, f: string) => f === "a.md" };
  assert.deepEqual(jump.beatJumps(io), []);
  assert.equal(jump.jumpById(j.id)!.told[0].read, AT, "744 took its line");
  assert.match(jump.pausedBy("ENTAPPS-748") ?? "", /^paused on Lannon's word until ENTAPPS-746 merges \("pause 748"\)$/);
  assert.deepEqual(jump.beatJumps({ ...io, merged: (k) => k === "ENTAPPS-746" }), ["ENTAPPS-700: ENTAPPS-746 merged; ENTAPPS-744 and ENTAPPS-748 free"]);
  assert.deepEqual(told, [
    "ENTAPPS-744.task-lead: [From Mission Control · not Lannon] ENTAPPS-746 merged. ENTAPPS-744 is next in line: it starts on the beat.",
    "ENTAPPS-748.task-lead: [From Mission Control · not Lannon] ENTAPPS-746 merged. ENTAPPS-748 isn't paused any more: its next change sets start on the beat.",
    "pm.ENTAPPS-700: [From Mission Control · not Lannon] ENTAPPS-746, which he jumped on ENTAPPS-700, merged. ENTAPPS-744 and ENTAPPS-748 are free and start on the beat; the roadmap's order carries on.",
  ]);
  assert.equal(jump.jumpById(j.id)!.state, "merged");
  assert.equal(jump.pausedBy("ENTAPPS-748"), null, "unpaused");
  assert.deepEqual(jump.beatJumps({ ...io, merged: () => true }), [], "said once");
});

test("a paused ticket's next change sets wait, said once; what's open carries on", () => {
  const p = { ...planOn("ENTAPPS-748", ["requests"]), steps: [step("S1", "ENTAPPS-748-1"), { ...step("S2", "ENTAPPS-748-2"), depends_on: [] }] };
  const c = { key: "ENTAPPS-748", workers: [], log: [], plan: { since: AT, because: "go", started: { S1: { at: AT, revision: 1, step: p.steps[0] } }, steps: { S1: { branch: "b", items: [{ key: "ENTAPPS-748-1", state: "building" }] } } } } as unknown as Planned;
  const made: string[] = [];
  const io = { worktree: (id: string) => { made.push(id); return { repo: "/r", worktree: `/w/${id}`, base: "abc" }; }, wakeBuilder: () => {}, pause: () => "paused on Lannon's word until ENTAPPS-746 merges", now: () => AT };
  assert.deepEqual(startSteps(c, p, io, 3).started, []);
  assert.deepEqual(startSteps(c, p, io, 3).started, []);
  assert.deepEqual([made, c.plan.paused, c.log.filter((l) => /wait: paused/.test(l.text)).length], [[], "paused on Lannon's word until ENTAPPS-746 merges", 1]);
  assert.deepEqual(startSteps(c, p, { ...io, pause: () => null }, 3).started, ["S2"]);
  assert.equal(c.plan.paused, undefined);
});

test("conflictOf: a part in flight, a claim, or one of its sub-tasks another plan is building; nothing else", () => {
  const flight = [{ key: "ENTAPPS-744", parts: ["requests"], flight: true }];
  assert.equal(jump.conflictOf("ENTAPPS-746", ["docs"], flight), null);
  assert.deepEqual(jump.conflictOf("ENTAPPS-746", ["requests"], flight)?.with, ["ENTAPPS-744"]);
  assert.match(jump.conflictOf("ENTAPPS-746", null, flight)!.why[0], /ENTAPPS-746 has no plan yet: it touches every part/);
  const claims = [{ kind: "file" as const, value: "backend/internal/api/routes.go", key: "ENTAPPS-313", at: AT }, { kind: "part" as const, value: "docs", key: "ENTAPPS-314", at: AT, released: AT }];
  assert.deepEqual(jump.conflictOf("ENTAPPS-746", ["docs"], [], { claims, files: ["backend/internal/api/routes.go"] }), { with: ["ENTAPPS-313"], why: ["ENTAPPS-313 holds file backend/internal/api/routes.go (its claim)"] });
  assert.equal(jump.conflictOf("ENTAPPS-746", ["docs"], [], { shared: [{ key: "ENTAPPS-750", subtask: "ENTAPPS-746-3", building: false }] }), null);
  assert.deepEqual(jump.conflictOf("ENTAPPS-746", ["docs"], [], { shared: [{ key: "ENTAPPS-750", subtask: "ENTAPPS-746-3", building: true }] })?.why, ["ENTAPPS-750's plan is building ENTAPPS-746-3, one of ENTAPPS-746's sub-tasks"]);
});

test("movesDate: order alone moves nothing; waiting on what it jumped, or a later last day, does", () => {
  const ctx = { today: "2026-11-30", tickets: rows.map((r) => ({ ...r, actualStart: "", actualEnd: "" })) };
  const cur = map([row("ENTAPPS-744"), row("ENTAPPS-746"), row("ENTAPPS-748")]);
  assert.equal(jump.movesDate(cur, { key: "ENTAPPS-746", ahead: ["ENTAPPS-744"], waits: [] }, ctx), null);
  assert.match(jump.movesDate(cur, { key: "ENTAPPS-746", ahead: ["ENTAPPS-744"], waits: ["ENTAPPS-744"] }, ctx) ?? "", /^ENTAPPS-746 waits on ENTAPPS-744, not started yet/);
  // 746's dates were set by the PM (2–4 Dec); jumped ahead of 744, 744 now waits for it, so the epic ends later.
  const fixed = map([row("ENTAPPS-744"), { ...row("ENTAPPS-746"), start: "2026-12-02", end: "2026-12-04", set: "pm" as const }]);
  assert.equal(jump.movesDate(fixed, { key: "ENTAPPS-746", ahead: ["ENTAPPS-744"], waits: [] }, ctx), "the epic's last day moves from 4 Dec to 9 Dec");
});

test("his pick: one of side, pause or cancel, only on a held jump, never a second different one", () => {
  const io = { now: () => AT, tell: () => ({ file: null, confirmed: false }), ping: () => {} };
  const j = jump.saveJump(j0({ id: "j_2", state: "held", conflict: { with: ["ENTAPPS-744"], why: ["ENTAPPS-744 is in flight on every part"] } }));
  assert.throws(() => jump.pickJump(j.id, "yes", "go", "pm", io), /say his pick exactly: side, pause, cancel; there is no default/);
  assert.equal(jump.pickJump(j.id, "side", "run them both", "pm", io).pick?.choice, "side");
  assert.throws(() => jump.pickJump(j.id, "cancel", "no", "pm", io), /already has his pick \(side\)/);
  assert.equal(jump.heldJumps().some((x) => x.id === j.id), false, "picked: off Needs you");
  assert.throws(() => jump.pickJump("j_none", "side", "go", "pm", io), /no jump j_none/);
});
