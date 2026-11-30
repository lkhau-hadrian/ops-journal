// Auto mode's gate wired in (gh#193 193-7): each raiser's real ping placed on §8.1's table, what's held
// kept for the Workshop, a must-ask and a PR to merge still reaching him, and nothing on the auto
// path that merges (gh#345: it approves a clean plan now, auto-approve.test.ts).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-auto-"));
const { autoGate, pingCase } = await import("../auto.ts");
const { gatePing } = await import("../auto-held.ts");
const { readCrew, saveCrew } = await import("../crew.ts");
const { savePlan } = await import("../plan-store.ts");
const { SEAT_DENY } = await import("../loop-cli.ts");
const { beatPlan } = await import("../plan-beat.ts");
const { propose, start } = await import("../plan-cli.ts");
import type { RaisedPing } from "../auto.ts";
import type { Plan } from "../plan.ts";
import type { PlanIo, Planned } from "../plan-cli.ts";

const KEY = "ENTAPPS-214", AT = "2026-11-29T20:00:00.000Z";
const on = { on: true, at: AT, by: "Lannon", words: "Lannon switched auto mode on in the Workshop" };
const step = (id: string, depends_on: string[], subtask: string) => ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], size: { est: "S", loc: 80 } });
const DRAFT = { summary: "Adds the filter.", steps: [step("S1", [], "ENTAPPS-215"), step("S2", ["S1"], "ENTAPPS-216"), step("S3", ["S1"], "ENTAPPS-217")], design: { parts: [{ id: "api", label: "API", kind: "route", steps: ["S1"] }], links: [] } };

// The words each raiser writes (loop-cli, loop-beat, plan-cli, plan-beat, plan-check), one per row.
const REAL: [RaisedPing, string][] = [
  [{ kind: "manager", title: "The plan for ENTAPPS-214 waits on you: r2, 3 steps" }, "plan"],
  [{ kind: "manager", title: "The plan for ENTAPPS-214 (r2) has waited on you a day" }, "plan-waited"],
  [{ kind: "question", subtask: "ENTAPPS-215", title: "The builder needs you on ENTAPPS-215", body: "One filter or several?\n(a) One\n(b) Several\nGoes with (b) Several at 15:00" }, "question"],
  [{ kind: "question", subtask: "ENTAPPS-215", title: "The builder needs you on ENTAPPS-215", body: "Drop the old column?\nMust ask: it waits for you, never goes by default" }, "must-ask"],
  [{ kind: "question", title: "The Planner needs you on ENTAPPS-214's plan", body: "Which page first?\nGoes with (a) at 15:00" }, "question"],
  [{ kind: "question", subtask: "ENTAPPS-215", title: "The builder's question on ENTAPPS-215 has waited on you a day", body: 'Since Sat. "One filter or several?"' }, "question-waited"],
  [{ kind: "question", title: "The Planner's must-ask question on ENTAPPS-214 has waited on you 2 days", body: "Which page first?" }, "must-ask-waited"],
  [{ kind: "question", subtask: "ENTAPPS-216", title: "ENTAPPS-216, approved by the Reviewer, has waited on you a day", body: "Since Sat. Its PR opens on his word: the filter" }, "merge-waited"],
  [{ kind: "question", subtask: "ENTAPPS-216", title: "The task lead would restack ENTAPPS-216: OK to drop uncommitted work?", body: "Restack?\n(a) Yes, go ahead\n(b) No: commit it first\nMust ask: it waits for you." }, "must-ask"],
  [{ kind: "question", subtask: "ENTAPPS-216", title: "The task lead needs you on ENTAPPS-216", body: "Split it?\nGoes with (a) at 15:00" }, "escalate"],
  [{ kind: "complete", subtask: "ENTAPPS-215", title: "ENTAPPS-215 complete · report ready", body: "Done." }, "complete"],
  [{ kind: "complete", subtask: "ENTAPPS-215", title: "ENTAPPS-215 · PR #412 open", body: "The filter." }, "merge"],
  [{ kind: "stuck", subtask: "ENTAPPS-215", title: "The Builder's window closed on ENTAPPS-215 (building)", body: "Its work is on the branch" }, "window"],
  [{ kind: "stuck", subtask: "ENTAPPS-215", title: "Builder on ENTAPPS-215: waiting for a login for 12 min", body: "Its window has shown the same dialog" }, "dialog"],
  [{ kind: "stuck", subtask: "ENTAPPS-215", title: "Builder on ENTAPPS-215: at a permission prompt for 15 min" }, "dialog"],
  [{ kind: "stuck", subtask: "ENTAPPS-215", title: "The Builder on ENTAPPS-215 is stuck: the task lead didn't triage it", body: "It went to the task lead 30 minutes ago" }, "triage-late"],
  [{ kind: "stuck", title: "C1 on ENTAPPS-214 is stuck: the task lead didn't triage it", body: "It's been quiet since 14:00" }, "triage-late"],
  [{ kind: "stuck", subtask: "ENTAPPS-215", title: "The Builder on ENTAPPS-215 is stuck", body: "Nothing for 120 minutes (no task lead to triage it)" }, "stall"],
  [{ kind: "stuck", title: "ENTAPPS-214's Planner has been quiet for 2 hours", body: "Nothing new on the plan" }, "stuck"],
  [{ kind: "something-new", title: "A ping nobody wrote a row for" }, "stall"],
];

const seed = (status: Plan["status"], auto = on) => {
  savePlan({ key: KEY, revision: 1, status, written: AT, summary: "x", steps: [], design: { parts: [], links: [] }, changes: [] } as unknown as Plan);
  saveCrew({ ...readCrew(KEY), auto, held: [] });
};

test("pingCase: every raiser's real words land on their row of §8.1; anything unknown goes through", () => {
  for (const [p, want] of REAL) assert.equal(pingCase(p), want, p.title);
  assert.equal(pingCase({ kind: "question", title: "The builder needs you on ENTAPPS-215", body: "Pick one" }, true), "must-ask", "the item's own flag");
  const c = { key: KEY, auto: on }, approved = { status: "approved" };
  assert.equal(autoGate(c, approved, pingCase(REAL.at(-1)![0])), "ping", "unknown is never held");
});

test("AC: a must-ask still reaches Needs you with auto mode on; a question with a default is held on the Workshop", () => {
  seed("approved");
  const sent: string[] = [];
  const send = (p: RaisedPing) => sent.push(p.title);
  assert.equal(gatePing(KEY, REAL[3][0], send), "ping");
  assert.equal(gatePing(KEY, REAL[2][0], send, { at: AT }), "workshop");
  assert.equal(gatePing(KEY, { kind: "question", subtask: "ENTAPPS-215", title: "The builder needs you on ENTAPPS-215", body: "Goes with (a)" }, send, { mustAsk: true }), "ping", "its own flag");
  assert.deepEqual(sent, ["The builder needs you on ENTAPPS-215", "The builder needs you on ENTAPPS-215"]);
  const held = readCrew(KEY).held!;
  assert.equal(held.length, 1);
  assert.deepEqual({ ...held[0], body: undefined }, { at: AT, case: "question", kind: "question", subtask: "ENTAPPS-215", title: "The builder needs you on ENTAPPS-215", body: undefined });
});

test("AC: off, or on before he approves, every ping goes through; nothing is held", () => {
  for (const [status, auto] of [["approved", { ...on, on: false }], ["proposed", on]] as const) {
    seed(status, auto);
    const sent: string[] = [];
    for (const [p] of REAL) gatePing(KEY, p, (q) => sent.push(q.title));
    assert.equal(sent.length, REAL.length, `${status} · ${auto.on ? "on" : "off"}`);
    assert.deepEqual(readCrew(KEY).held, []);
  }
});

test("AC: an approved plan runs to PRs ready with no ping but a must-ask and the PRs ready to merge", () => {
  seed("approved");
  // Its run, as the raisers word it: questions with defaults, the task lead's escalation and triage,
  // a closed window, the reports, one must-ask, then each step approved and waiting on his word.
  const run = [REAL[2], REAL[4], REAL[9], REAL[18], REAL[12], REAL[10], REAL[3], REAL[5], REAL[7], REAL[11]].map(([p]) => p);
  const sent: string[] = [];
  for (const p of run) gatePing(KEY, p, (q) => sent.push(pingCase(q)));
  assert.deepEqual(sent, ["must-ask", "merge-waited", "merge"]);
  assert.equal(readCrew(KEY).held!.length, run.length - 3, "the rest are on the Workshop's list");
});

test("AC: auto mode on, a proposed plan it left for him (a sub-task left out) is still proposed after ten beats, and its wait still reaches him", () => {
  let file: Plan | null = null;
  const io = { read: () => (file ? structuredClone(file) : null), save: (p: Plan) => { file = structuredClone(p); }, subtasks: () => DRAFT.steps.map((s) => ({ key: s.subtask, open: true })), worktree: () => "/tmp/wt", spawn: () => "tmux:p1", brief: () => "brief", tell: () => true, alive: () => true, close: () => {}, dropWorktree: () => {}, ping: () => {}, answered: () => {}, lead: () => {}, decide: () => {}, now: () => AT } as unknown as PlanIo;
  const c = { key: "ENTAPPS-300", workers: [], log: [], auto: on } as Parameters<typeof start>[0];
  start(c, { lead: false, because: "plan it" }, io);
  // ENTAPPS-217 in no step: auto mode leaves it for him; no beat approves it either.
  const left = propose(c as Planned, { ...DRAFT, steps: DRAFT.steps.slice(0, 2) }, io).auto;
  assert.match(left && "waits" in left ? left.waits : "", /a sub-task is left out/);
  const pings: string[] = [];
  for (let n = 1; n <= 10; n++) {
    const at = new Date(Date.parse(AT) + n * 6 * 3_600_000).toISOString();
    beatPlan(c as Planned, { read: io.read, alive: () => true, tell: () => true, ping: (p) => { if (autoGate(c, file, pingCase(p)) === "ping") pings.push(p.title); }, lead: () => null, at });
  }
  assert.equal(file!.status, "proposed", "only he approves");
  assert.ok(pings.some((t) => /The plan for ENTAPPS-300 \(r1\) has waited on you/.test(t)));
});

test("DNT / AC-3: no code on the auto path merges, opens a PR or runs gh; only autoApprove approves, and a seat still can't merge", () => {
  const strip = (x: string) => x.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "").replace(/`[^`]*`|"[^"\n]*"/g, '""');
  const code = (f: string) => strip(fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8"));
  const between = (x: string, from: string, to: string) => { const i = x.indexOf(from), j = x.indexOf(to, i + 1); assert.ok(i >= 0 && j > i, `found ${from}`); return x.slice(i, j); };
  const ops = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "cli", "commands", "plan.ts"), "utf8");
  const cli = fs.readFileSync(path.join(import.meta.dirname, "..", "plan-cli.ts"), "utf8");
  // The auto path end to end: the switch, the gate, the approval in propose, and ops plan propose's auto branch.
  const auto = between(ops, "  async auto(a) {", "  // ops plan — ");
  const proposeAuto = between(ops, 'if (r.auto && "approved" in r.auto) {', "        return out(");
  const approval = between(cli, "export function autoHold(", "/** B-*") + between(cli, "export function retirePlanner(", "/** `ops plan skip");
  const NO_MERGE = /\bmerge\s*\(|mergePr|openPr|\bgh\b|gh\s+pr|pr\s+merge|execFile|execSync|spawn\w*\s*\(/;
  for (const [name, src] of [["auto.ts", code("auto.ts")], ["auto-held.ts", code("auto-held.ts")], ["ops auto", strip(auto)], ["ops plan propose's auto branch", strip(proposeAuto)], ["plan-cli autoHold → approve", strip(approval)]]) {
    assert.doesNotMatch(src, NO_MERGE, name);
  }
  for (const [name, src] of [["auto.ts", code("auto.ts")], ["auto-held.ts", code("auto-held.ts")], ["ops auto", strip(auto)]]) assert.doesNotMatch(src, /\bapprove\w*\s*\(|status\s*=\s*""/, name);
  for (const d of ["Bash(gh pr merge)", "Bash(gh pr merge *)", "Bash(gh pr create)", "Bash(gh pr review)"]) assert.ok(SEAT_DENY.includes(d), d);
});
