// One context file per ticket (gh#291, 288-3), against a seeded ~/.ops: the Planner is asked for
// ~/.ops/drafts/<KEY>/context.md with four headings; a step's Builder isn't woken without it (its
// steps wait, said once, and start on the first beat after it's written); every Builder brief
// carries it whole; and a brief can't be built without it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-context-"));
process.env.OPS_HOME = home;
const tc = await import("../ticket-context.ts");
const { startSteps } = await import("../plan-run.ts");
const issue = await import("../plan-issue.ts");
type Plan = import("../plan.ts").Plan;
type PlanStep = import("../plan.ts").PlanStep;
type Planned = import("../plan-cli.ts").Planned;

const T0 = "2026-11-30T17:00:00.000Z";
const step = (id: string, depends_on: string[], subtask: string | null): PlanStep => ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], do_not_touch: [], size: { est: "S", loc: 80 } });
const plan = (key: string, steps: PlanStep[]): Plan => ({ key, revision: 1, status: "approved", written: T0, summary: "", steps, design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: T0, revision: 1, words: "go" }, changes: [] });
const crew = (key: string): Planned => ({ key, workers: [], log: [], plan: { since: T0, because: "go" } }) as Planned;
const GOOD = `# ENT-10's context

## Files that matter
- src/lib/views.ts: the list's filter lives here

## Conventions
- Pure helpers in src/lib; no node:fs in client components

## How to run the checks
- npm test
- npx tsc --noEmit -p .

## What's decided
- Lannon (29 Nov): filters are AND, never OR
`;
const write = (key: string, text: string) => { fs.mkdirSync(path.dirname(tc.contextFile(key)), { recursive: true }); fs.writeFileSync(tc.contextFile(key), text); };

test("the file lives beside the plan draft, and is checked for its four headings with something under each", () => {
  assert.equal(tc.contextFile("ENT-10"), path.join(home, "drafts", "ENT-10", "context.md"));
  assert.equal(tc.contextFile("gh#291"), path.join(home, "drafts", "GH_291", "context.md"), "named the way plan-store names the plan's folder");
  assert.equal(tc.contextWhy(GOOD), null);
  assert.equal(tc.contextWhy(GOOD.replace("What's decided", "what’s  DECIDED")), null, "case, curly quotes and spacing don't matter");
  assert.equal(tc.contextWhy(null), "it has no context file");
  assert.match(tc.contextWhy(GOOD.replace("## Conventions", "## Style"))!, /no "Conventions" heading/);
  assert.match(tc.contextWhy(GOOD.replace("- npm test\n- npx tsc --noEmit -p .\n", ""))!, /says nothing under "How to run the checks"/);
  assert.match(tc.contextWhy(GOOD + "x".repeat(tc.CONTEXT_MAX))!, /over 24 KB/);
});

test("the Planner is asked for it: the path, the four headings, before it proposes", () => {
  const ask = tc.contextAsk("ENT-10").join("\n");
  assert.ok(ask.includes(tc.contextShown("ENT-10")));
  for (const h of tc.CONTEXT_PARTS) assert.ok(ask.includes(`## ${h}`), h);
  assert.match(ask, /No step's Builder starts without it, so write it before you propose/);
});

test("no context file: no step's Builder is woken, its steps wait (not stuck), and the task lead hears why, once", () => {
  const c = crew("ENT-10"), p = plan("ENT-10", [step("S1", [], "ENT-11"), step("S2", [], "ENT-12")]), woken: string[] = [], made: string[] = [];
  const io = { worktree: (id: string) => { made.push(id); return { repo: "/r/app", worktree: `/r/app-${id}`, base: "main0" }; }, wakeBuilder: (id: string) => woken.push(id), now: () => T0, context: () => tc.contextRefusal("ENT-10") };
  const r = startSteps(c, p, io, 3);
  assert.deepEqual(r.started, []);
  assert.deepEqual(r.ready, ["S1", "S2"], "still due: they start as soon as it's there");
  assert.deepEqual([made, woken], [[], []], "no worktree, no window");
  assert.equal(c.plan.stuck, undefined, "waiting, not stuck: nothing to clear by hand");
  assert.equal(c.plan.noContext, T0);
  assert.equal(c.log.filter((l) => /context file/.test(l.text)).length, 1);
  assert.match(c.log.at(-1)!.text, /ENT-10's Builders and checks aren't started: it has no context file \(.*drafts\/ENT-10\/context\.md\)/);
  startSteps(c, p, io, 3);
  assert.equal(c.log.filter((l) => /context file/.test(l.text)).length, 1, "said once, not every beat");

  write("ENT-10", GOOD.replace("## What's decided", "## Decisions"));
  startSteps(c, p, io, 3);
  assert.deepEqual(woken, [], "a file without its headings is refused too");

  write("ENT-10", GOOD);
  const go = startSteps(c, p, io, 3);
  assert.deepEqual(go.started, ["S1", "S2"], "the first beat after it's written starts them");
  assert.deepEqual(woken, ["S1", "S2"]);
  assert.equal(c.plan.noContext, undefined);
});

test("every Builder brief carries it whole, and one can't be built without it", () => {
  assert.throws(() => tc.contextBlock("ENT-99"), /ENT-99's Builders and checks aren't started: it has no context file/);
  const block = tc.contextBlock("ENT-10").join("\n");
  assert.ok(block.includes(GOOD.trim()), "the whole file, as written");
  assert.match(block, /----- context\.md -----\n# ENT-10's context[\s\S]*----- end of context\.md -----$/);
  // An issue step's Builder brief (plan-issue.ts), as ops passes it.
  write("gh#291", GOOD.replace("ENT-10", "gh#291"));
  const p = plan("gh#291", [step("S1", [], null)]);
  const brief = issue.stepBrief({ n: 291, title: "One context file", url: "https://github.com/x/y/issues/291", p, s: p.steps[0], r: { branch: "issue/291-s1-step-s1", worktree: "/r/app-291", base: "b0", at: T0 }, ops: "ops", context: tc.contextBlock("gh#291") });
  assert.ok(brief.includes("filters are AND, never OR"));
  assert.ok(brief.indexOf("----- context.md -----") > brief.indexOf("Its acceptance criteria"), "after the step's own criteria");
});

test("an issue's step waits for it the same way", () => {
  const c = crew("gh#300"), p = plan("gh#300", [step("S1", [], null)]), woke: string[] = [];
  const io = { branch: (_s: PlanStep, b: string) => ({ worktree: "/r/app-300", base: `base-${b}` }), wake: (s: PlanStep) => { woke.push(s.id); return "tmux:b"; }, close: () => {}, now: () => T0, context: () => tc.contextRefusal("gh#300") };
  assert.equal(issue.startStep(c, p, io), null);
  assert.equal(c.plan.issue, undefined, "no branch recorded");
  assert.equal(c.plan.noContext, T0);
  write("gh#300", GOOD);
  assert.equal(issue.startStep(c, p, io), "S1");
  assert.deepEqual(woke, ["S1"]);
});
