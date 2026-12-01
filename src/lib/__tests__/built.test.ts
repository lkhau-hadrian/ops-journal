// gh#491: every progress bar counts what's built. A sub-task is built when Jira says Done, its PR
// merged on GitHub, or its loop item or plan step reads merged (its own plan or its epic's master
// plan); the bar reads "built 8/10 · Jira 6/10" when the two disagree, one number when they agree.
import assert from "node:assert/strict";
import test from "node:test";
import { mergedKeys, planProgress, progressOf, progressWord, sumProgress, ticketProgress, type CrewPlan } from "../built.ts";
import type { Item } from "../build-loop.ts";
import type { PlanStep } from "../plan.ts";

const KEYS = Array.from({ length: 10 }, (_, i) => `ENT-${1081 + i}`);
const subs = (done: number) => KEYS.map((key, i) => ({ key, done: i < done }));
const pr = (ticket: string, state: "merged" | "open" | "closed", branch = "agent/ent-737-s1") => ({ state, ticket, branch }); // ticket: from the title's [KEY], which parsePrs strips from the title
const item = (key: string, state: Item["state"], merged?: string): Item => ({ key, state, queued: "", updated: "", rounds: [], ...(merged ? { pr: { number: 1, url: "u", merged } } : {}) } as Item);
const step = (id: string, subtasks: string[]): PlanStep => ({ id, title: id, subtask: subtasks[0] ?? null, ...(subtasks.length > 1 ? { subtasks } : {}), depends_on: [] } as unknown as PlanStep);
const loop = (items: Item[]) => ({ items } as never);

test("AC-1: Jira Done 6 of 10, two more merged on GitHub: built 8/10 · Jira 6/10; when Jira catches up, 8/10", () => {
  const built = mergedKeys([pr("ENT-1087", "merged"), pr("ENT-1088", "merged"), pr("ENT-1089", "open"), pr("ENT-1090", "closed")], []);
  const p = progressOf(subs(6), built);
  assert.deepEqual(p, { built: 8, jira: 6, total: 10 });
  assert.equal(progressWord(p), "built 8/10 · Jira 6/10");
  assert.equal(progressWord(progressOf(subs(8), built)), "8/10");
});

test("a plan step's branch names its ticket: a merged PR there counts only by the key in its title", () => {
  assert.deepEqual([...mergedKeys([{ state: "merged", ticket: "ENT-737", branch: "agent/ent-737-s1" }], [])], [], "no key in its title: ticketOf fell back to the branch's ticket");
  assert.deepEqual([...mergedKeys([{ state: "merged", ticket: "ENT-1089", branch: "ent-1089-fix" }], [])], ["ENT-1089"]);
});

test("AC-2: a sub-task merged on its epic's master plan step counts on its own ticket's card", () => {
  const master: CrewPlan = { crew: { plan: { since: "", because: "", steps: { S1: loop([item("ENT-1087", "merged")]), S2: loop([item("ENT-1089", "pr-open")]) } } }, plan: { status: "approved", steps: [step("S1", ["ENT-1087", "ENT-1088"]), step("S2", ["ENT-1089"])] } };
  const built = mergedKeys([], [master]);
  assert.deepEqual([...built].sort(), ["ENT-1087", "ENT-1088"], "every sub-task its merged step carries; the open step's none");
  assert.equal(progressWord(progressOf(subs(6), built)), "built 8/10 · Jira 6/10");
});

test("a loop item merged (or its PR merged) counts; one closed without a merge doesn't", () => {
  const own: CrewPlan = { crew: { loop: { items: [item("ENT-1087", "merged"), item("ENT-1088", "closed"), item("ENT-1089", "pr-open", "2026-11-30T20:00:00Z")] } as never }, plan: null };
  assert.deepEqual([...mergedKeys([], [own])].sort(), ["ENT-1087", "ENT-1089"]);
});

test("a sub-task ticket with its own approved plan and no Jira sub-tasks counts its plan's steps (the 831 0/5 case)", () => {
  const steps = ["S1", "S2", "S3", "S4", "S5"].map((id) => step(id, [`ENT-9${id[1]}`]));
  const own: CrewPlan = { crew: { plan: { since: "", because: "", steps: { S1: loop([item("ENT-91", "merged")]), S3: loop([item("ENT-93", "pr-open")]) } } }, plan: { status: "approved", steps } };
  const p = ticketProgress([], new Set(), own)!;
  assert.deepEqual(p, { built: 1, jira: null, total: 5 });
  assert.equal(progressWord(p), "1/5", "Jira doesn't count a plan's steps: one number");
  assert.deepEqual(planProgress(own.plan!, own.crew), p);
  assert.equal(ticketProgress([], new Set(), { ...own, plan: { ...own.plan!, status: "proposed" } }), null, "a plan not yet approved draws no bar");
  assert.equal(ticketProgress([], new Set(), null), null);
});

test("a project's bar sums its tickets'; a plan's steps add to both sides", () => {
  assert.equal(progressWord(sumProgress([{ built: 8, jira: 6, total: 10 }, null, { built: 1, jira: null, total: 5 }])), "built 9/15 · Jira 7/15");
});
