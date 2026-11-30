// The hot-file board (gh#259): two plans can't both start a step on flow-map.tsx. The second waits,
// not stuck, the Director's inbox says why once, and it starts by itself when the first merges; the
// Director's word lets one through. A merged or closed step holds nothing. Through the real issue and
// Jira runners, against a scratch ~/.ops.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-hot-"));
process.env.OPS_HOME = home;
process.env.OPS_HOT_FILES = path.join(home, "hot-files.json");
process.env.OPS_BLUEPRINT = path.join(home, "no-blueprint.json"); // the #259 board (HOT_FILES), not the live blueprint's
const hot = await import("../hot-files.ts");
const issue = await import("../plan-issue.ts");
const run = await import("../plan-run.ts");
const inbox = await import("../inbox.ts");
import type { Plan, PlanCrew, PlanStep } from "../plan.ts";

const step = (id: string, changes: string[], o: Partial<PlanStep> = {}): PlanStep => ({ id, title: `Step ${id}`, subtask: null, changes, depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est: "M" }, ...o });
const plan = (key: string, steps: PlanStep[]): Plan => ({ key, revision: 1, status: "approved", written: "2026-11-29T10:00:00Z", summary: "", steps, design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: "2026-11-29T10:00:00Z", revision: 1, words: "go" }, changes: [] });
type C = { key: string; plan: PlanCrew; log: { ts: string; text: string }[]; workers: never[] };
const crew = (key: string): C => ({ key, plan: { since: "2026-11-29T10:00:00Z", because: "go" }, log: [], workers: [] });

const FLOW = ["v2/src/components/flow-map.tsx: the PM card"];
const plans: { p: Plan; c: C }[] = [];
const all = () => plans.map(({ p, c }) => ({ key: p.key, plan: p, crew: c.plan }));
// As ops.ts does: the Director's inbox hears of each new wait once.
const DIRECTOR = "director.mc";
const told: string[] = [];
const io = (key: string) => ({
  branch: () => ({ worktree: `/w/${key}`, base: "abc" }), wake: () => null, now: () => "2026-11-29T12:00:00Z",
  hot: hot.hotGate(key, all, (w, why) => { told.push(`${w.key} ${w.step}`); inbox.post(DIRECTOR, { kind: "hot-file", key: `hot:${w.key}:${w.step}:${w.file}`, from: "the hot-file board", text: `${w.key} ${w.step} is due to start, but it ${why}` }); }),
});

test("which hot files a step's changes name: by path or by the file's own name, never a look-alike", () => {
  assert.deepEqual(hot.hotOf(["v2/src/components/flow-map.tsx"]), ["v2/src/components/flow-map.tsx"]);
  assert.deepEqual(hot.hotOf(["`ops.ts` (the doc subcommand)", "docs-reader.tsx mount point"]), ["src/cli/ops.ts", "v2/src/components/docs-reader.tsx"]);
  assert.deepEqual(hot.hotOf(["src/lib/plan-ops.ts", "flow-map.tsx.bak", "src/cli/ops.tsx", "the flow map"]), []);
});

test("two plans can't both start a step on flow-map.tsx: the second waits, the Director is told why once, and it starts when the first merges", () => {
  const a = { p: plan("gh#901", [step("S1", FLOW)]), c: crew("gh#901") }, b = { p: plan("gh#902", [step("S1", [...FLOW, "src/lib/peers.ts"])]), c: crew("gh#902") };
  plans.push(a, b);
  assert.equal(issue.startStep(a.c as never, a.p, io("gh#901")), "S1");
  assert.deepEqual(hot.holdsOf(all()).map((h) => [h.file, h.key, h.step]), [["v2/src/components/flow-map.tsx", "gh#901", "S1"]]);

  assert.equal(issue.startStep(b.c as never, b.p, io("gh#902")), null, "the second waits");
  assert.equal(b.c.plan.stuck?.S1, undefined, "waiting, not stuck: it starts by itself later");
  assert.match(b.c.log.at(-1)!.text, /^S1 of gh#902's plan waits on flow-map\.tsx: gh#901 S1 holds it until its PR merges/);
  assert.deepEqual(hot.readBoard().waits.map((w) => [w.file, w.key, w.step, w.heldBy.key]), [["v2/src/components/flow-map.tsx", "gh#902", "S1", "gh#901"]]);
  const mail = inbox.unread(DIRECTOR);
  assert.equal(mail.length, 1);
  assert.match(mail[0].text, /gh#902 S1 is due to start, but it waits on flow-map\.tsx: gh#901 S1 holds it/);

  issue.startStep(b.c as never, b.p, io("gh#902"));
  assert.deepEqual([told, b.c.log.length, inbox.unread(DIRECTOR).length], [["gh#902 S1"], 1, 1], "the next beat says nothing new");

  a.c.plan.issue!.S1.pr = { number: 300, url: "u", merged: "2026-11-29T15:00:00Z" };
  assert.equal(issue.startStep(b.c as never, b.p, io("gh#902")), "S1", "free once gh#901 S1 merged");
  assert.deepEqual(hot.readBoard().waits, []);
  assert.deepEqual(hot.holdsOf(all()).map((h) => h.key), ["gh#902"]);
});

test("the Director's word lets one step through a held file; nobody else's, and only for a hot file, with a reason", () => {
  const c = { p: plan("gh#903", [step("S1", ["flow-map.tsx"])]), c: crew("gh#903") };
  plans.push(c);
  assert.equal(issue.startStep(c.c as never, c.p, io("gh#903")), null);
  assert.throws(() => hot.grant({ file: "plan.ts", key: "gh#903", step: "S1", because: "x", by: "director.mc" }), /isn't a hot file/);
  assert.throws(() => hot.grant({ file: "flow-map.tsx", key: "gh#903", step: "S1", because: " ", by: "director.mc" }), /the Director's word/);
  const g = hot.grant({ file: "flow-map.tsx", key: "gh#903", step: "S1", because: "different panels, no shared lines", by: "director.mc" });
  assert.equal(g.file, "v2/src/components/flow-map.tsx");
  assert.deepEqual(hot.readBoard().waits, [], "its wait goes with the grant");
  assert.equal(issue.startStep(c.c as never, c.p, io("gh#903")), "S1");
  assert.deepEqual(hot.holdsOf(all()).filter((h) => h.file.endsWith("flow-map.tsx")).map((h) => h.key), ["gh#902", "gh#903"]);
});

test("a Jira plan's step waits the same way, and a merged or closed step holds nothing", () => {
  plans.length = 0;
  const holder = { p: plan("ENT-50", [step("S1", ["src/cli/ops.ts"], { subtask: "ENT-51" })]), c: crew("ENT-50") };
  const due = { p: plan("ENT-60", [step("S1", ["ops.ts: a new command"], { subtask: "ENT-61" }), step("S2", ["src/lib/x.ts"], { subtask: "ENT-62" })]), c: crew("ENT-60") };
  plans.push(holder, due);
  const rio = (key: string) => ({ worktree: (id: string) => ({ repo: "/r", worktree: `/w/${key}-${id}`, base: "b" }), wakeBuilder: () => {}, now: () => "2026-11-29T12:00:00Z", hot: io(key).hot });
  assert.deepEqual(run.startSteps(holder.c as never, holder.p, rio("ENT-50")).started, ["S1"]);
  const r = run.startSteps(due.c as never, due.p, rio("ENT-60"));
  assert.deepEqual(r.started, ["S2"], "S1 waits on ops.ts; S2 touches no hot file and starts");
  assert.match(due.c.log.find((l) => l.text.startsWith("S1 (ENT-61)"))!.text, /waits on ops\.ts: ENT-50 S1 holds it/);
  holder.c.plan.steps!.S1.items[0].state = "merged";
  assert.deepEqual(hot.holdsOf(all()).filter((h) => h.key === "ENT-50"), [], "merged: released");
  assert.deepEqual(run.startSteps(due.c as never, due.p, rio("ENT-60")).started, ["S1"]);
  const closed = { p: plan("gh#904", [step("S1", FLOW)]), c: crew("gh#904") };
  closed.c.plan.started = { S1: { at: "x", revision: 1, step: closed.p.steps[0] } };
  closed.c.plan.issue = { S1: { branch: "b", worktree: "w", at: "x", pr: { number: 1, url: "u", closed: true } } };
  assert.deepEqual(hot.holdsOf([{ key: "gh#904", plan: closed.p, crew: closed.c.plan }]), [], "closed: released");
});

test("the board's files come from the blueprint's board (gh#261), and the three when it has none or can't be read", () => {
  const f = path.join(home, "blueprint.json");
  process.env.OPS_BLUEPRINT = f;
  try {
    assert.deepEqual(hot.boardFiles(), hot.HOT_FILES);
    fs.writeFileSync(f, JSON.stringify({ board: ["src/cli/ops.ts", "v2/src/app/globals.css"] }));
    assert.deepEqual(hot.boardFiles(), ["src/cli/ops.ts", "v2/src/app/globals.css"]);
    assert.deepEqual(hot.hotOf(["globals.css", "flow-map.tsx"]), ["v2/src/app/globals.css"]);
    fs.writeFileSync(f, JSON.stringify({ board: [] }));
    assert.deepEqual(hot.boardFiles(), hot.HOT_FILES);
  } finally { delete process.env.OPS_BLUEPRINT; }
});
