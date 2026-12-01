// gh#460, through the real `ops`: `ops kickoff --epic <EPIC> --master --phases B` on a seeded epic opens one
// task lead and one Planner on the epic's key over every open sub-task of phase B's tickets; the Planner's
// check takes those sub-tasks and refuses any other; the phase's tickets open no lead of their own; and
// `ops chain pm` names the phase as Now. A scratch ~/.ops, a fake Jira and board (curl), a fake gh, a
// fake WezTerm that runs the window's command, and a fake Claude that binds as ops bind would.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ops-kickoff-master-")));
const BIN = path.join(HOME, "bin"), REPO = path.join(HOME, "app"), H = path.join(HOME, ".ops");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
for (const d of [BIN, H, path.join(HOME, "repos")]) fs.mkdirSync(d, { recursive: true });
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };

// The epic: phase B over ENT-110 (in flight on its own), ENT-111, ENT-112 (parked) and ENT-113; phase C is ENT-114.
const EPIC = "ENT-100", [T0, T1, T2, T3, T4] = ["ENT-110", "ENT-111", "ENT-112", "ENT-113", "ENT-114"];
const SUBS: Record<string, [string, string, string][]> = { // key, title, status category
  [T1]: [["ENT-120", "The list", "new"], ["ENT-121", "The filters", "indeterminate"], ["ENT-125", "Old bit", "done"]],
  [T2]: [["ENT-122", "The memo", "new"], ["ENT-126", "The memo's footer", "new"]],
  [T3]: [["ENT-123", "The export", "new"], ["ENT-124", "The audit line", "new"]],
  [T0]: [["ENT-130", "Running elsewhere", "indeterminate"]],
};
const board = (key: string, title: string, epic = EPIC, isEpic = false) => ({ key, title, status: "To Do", statusCategory: "new", owner: "", epic: isEpic ? "" : epic, isEpic, planStart: "", planEnd: "", blockedBy: [] });
const JIRA: Record<string, unknown> = {
  [EPIC]: { key: EPIC, fields: { summary: "Legal's platform", status: { name: "In Progress" }, duedate: null, description: "The epic.", issuetype: { subtask: false }, subtasks: [] } },
  ...Object.fromEntries([T0, T1, T2, T3, T4].map((k) => [k, { key: k, fields: { summary: `Ticket ${k}`, status: { name: "To Do" }, duedate: null, description: "", issuetype: { subtask: false },
    subtasks: (SUBS[k] ?? []).map(([key, summary, cat]) => ({ key, fields: { summary, status: { name: cat === "done" ? "Done" : "To Do", statusCategory: { key: cat } } } })) } }])),
  ...Object.fromEntries(Object.entries(SUBS).flatMap(([parent, xs]) => xs.map(([key, summary]) => [key, { key, fields: { summary, status: { name: "To Do" }, description: `h2. Acceptance criteria\n* ${summary.toLowerCase()} works`, issuetype: { subtask: true }, parent: { key: parent } } }]))),
};
fs.writeFileSync(path.join(HOME, "fixtures.json"), JSON.stringify({ board: { tasks: [T0, T1, T2, T3, T4].map((k) => board(k, `Ticket ${k}`)), epics: [board(EPIC, "Legal's platform", "", true)] }, jira: JIRA }));
// curl: the board (no status line) and Jira (its status code last, as -w asks).
fs.writeFileSync(path.join(HOME, "curl.mjs"), `import fs from "node:fs";
const a = process.argv.slice(2), u = a.at(-1), f = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(HOME, "fixtures.json"))}, "utf8")), w = a.includes("-w");
const say = (body, code = 200) => process.stdout.write(JSON.stringify(body) + (w ? "\\n" + code : ""));
if (u.includes("/api/pm/legal/board")) say(f.board);
else if (u.includes("/api/pm/departments")) say({ departments: [] });
else if (u.includes("/api/pm/")) say({ tasks: [] });
else { const m = /\\/issue\\/([A-Z0-9-]+)/.exec(u); const j = m && f.jira[m[1]]; j ? say(j) : say({}, 404); }`);
fake("curl", `exec node ${JSON.stringify(path.join(HOME, "curl.mjs"))} "$@"`);
fake("gh", "exit 1");
fake("osascript", "exit 1");
fs.writeFileSync(path.join(HOME, "wez.mjs"), `import { execFileSync } from "node:child_process";
const s = process.argv.at(-1).replace(/; exec \\$SHELL -l$/, "");
try { execFileSync("sh", ["-c", s], { stdio: "ignore", env: process.env }); } catch {}
console.log(String(4000 + Math.floor(Math.random() * 999)));`);
fake("wezterm", `exec node ${JSON.stringify(path.join(HOME, "wez.mjs"))} "$@"`);
fake("claude", `CLAUDE_CODE_SESSION_ID="sess-$$-$(date +%s)" exec node --no-warnings ${JSON.stringify(OPS)} bind`);

execFileSync("git", ["init", "-q", "-b", "main", REPO]);
execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);

const env = { ...process.env, HOME, OPS_HOME: H, OPS_BOARD_URL: "http://board.test", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX: "0", PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", TMUX: "", TMUX_PANE: "",
  OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_RESUMED_FROM: "" };
const PM = { OPS_ROLE: "pm", OPS_CHAIN_SCOPE: EPIC };
const run = (args: string[], more: Record<string, string> = {}) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
const ops = (args: string[], more: Record<string, string> = {}) => JSON.parse(run(args, more));
const refused = (args: string[], more: Record<string, string> = {}) => { try { run(args, more); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const at = (...p: string[]) => path.join(H, ...p);
const readJ = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const write = (f: string, x: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(x)); };

// Seed: the project, a Mission Control ticket per key (the epic's too, as ENTAPPS-292's is ticket 200), the approved roadmap with phases, ENT-110 in flight, ENT-112 parked.
ops(["project", "create", "app", "--repo", REPO]);
for (const k of [EPIC, T0, T1, T2, T3, T4]) ops(["create", `Ticket ${k}`, "--project", "app", "--alias", k]);
const AT = "2026-11-30T18:00:00.000Z", B = { id: "B", name: "Match the memo" }, C = { id: "C", name: "His decisions" };
const row = (key: string, phase: object, after: string[]) => ({ key, phase, after, start: "2026-12-01", end: "2026-12-02", why: "placed" });
write(at("roadmaps", `${EPIC}.json`), { epic: EPIC, dept: "legal", revision: 5, status: "approved", written: AT, summary: "", window: { start: null, due: null, from: "jira" }, wip: 1,
  rows: [row(T0, B, []), row(T1, B, [T0]), row(T2, B, [T1]), row(T3, B, [T2]), row(T4, C, [T3])], dropped: [], approved: { at: AT, revision: 5, words: "go" }, changes: [] });
const step0 = { id: "S1", title: "Running", subtask: "ENT-130", changes: [], depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est: "S" } };
write(at("plans", `${T0}.json`), { key: T0, revision: 1, status: "approved", written: AT, summary: "", steps: [step0], design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: AT, revision: 1, words: "go" }, changes: [] });
write(at("crew", `${T0}.json`), { key: T0, workers: [], log: [], plan: { since: AT, because: "go", started: { S1: { at: AT, revision: 1, step: step0 } }, steps: { S1: { branch: "b", items: [{ key: "ENT-130", state: "building", rounds: [] }] } } } });
// ENT-112 is parked with ENT-122 already begun on its own plan (as ENTAPPS-293's #211 and #212 are).
write(at("crew", `${T2}.json`), { key: T2, workers: [], log: [], plan: { since: AT, because: "x", parked: { at: AT, because: "one per project, go", by: "pm" },
  started: { S1: { at: AT, revision: 1, step: { ...step0, subtask: "ENT-122" } } }, steps: { S1: { branch: "agent/ent-112-s1", items: [{ key: "ENT-122", state: "pr-open", rounds: [], pr: { number: 211, url: "u" } }] } } } });

const leadRows = () => fs.readdirSync(at("tickets")).flatMap((f) => readJ(at("tickets", f)).segments as { role?: string; jira_key?: string; seat_id?: string }[]).filter((g) => g.role === "manager");
const briefs = () => fs.readdirSync(at("briefs")).map((f) => fs.readFileSync(at("briefs", f), "utf8"));

test("gh#460 ops kickoff --epic --master: one task lead and one Planner over phase B's open sub-tasks", async (t) => {
  const dry = ops(["kickoff", "--epic", EPIC, "--master", "--phases", "B", "--dry", "--because", "one plan, gun it"], PM);
  assert.deepEqual([dry.dry, dry.master.tickets, dry.master.subtasks, dry.master.finishing], [true, [T1, T2, T3], 5, ["ENT-122 (ENT-112): finishing on its own plan (PR #211)"]]);
  assert.ok(!fs.existsSync(at("crew", `${EPIC}.json`)), "a dry run writes nothing");

  const r = ops(["kickoff", "--epic", EPIC, "--master", "--phases", "B", "--because", "one plan, gun it"], PM);

  await t.test("AC-1: one task lead and one Planner, on the epic's key; the Planner's brief lists every open sub-task of the three tickets", () => {
    assert.deepEqual([r.ok, r.key, r.started], [true, EPIC, true], JSON.stringify(r).slice(0, 400));
    assert.deepEqual(r.master.tickets, [T1, T2, T3]);
    assert.deepEqual(r.master.left.map((x: { key: string }) => x.key), [T0], "ENT-110, in flight on its own, keeps running");
    const leads = leadRows();
    assert.deepEqual(leads.map((g) => g.jira_key), [EPIC], "one task lead, the epic's");
    const c = readJ(at("crew", `${EPIC}.json`));
    assert.deepEqual(c.master.tickets, [T1, T2, T3]);
    assert.ok(c.plan.planner, "one Planner");
    const planner = briefs().filter((b) => b.startsWith(`You're the Planner for Jira ticket ${EPIC}`));
    assert.equal(planner.length, 1, "one Planner brief");
    const b = planner[0];
    assert.match(b, /This is ENT-100's master plan: master plan · B · Match the memo · 3 tickets\. One plan, approved once, runs to the end/);
    for (const [k, subs] of Object.entries(SUBS).filter(([k]) => k !== T0)) {
      assert.match(b, new RegExp(`${k}'s sub-tasks, with their acceptance criteria`), k);
      for (const [s, title, cat] of subs) assert.match(b, new RegExp(`- ${s} ${title} \\[${cat === "done" ? "Done" : "To Do"}\\]`), s);
    }
    assert.match(b, /- ENT-120 The list \[To Do\]\n {4}- AC-1: the list works/);
    assert.ok(!b.includes("ENT-130"), "nothing of the ticket in flight on its own");
    // Started on its own ticket's plan: it finishes there, out of the master, and nobody is asked.
    assert.match(b, /- ENT-122 The memo \[To Do\]: finishing on its own plan \(PR #211\), no step needed/);
    assert.ok(!/ENT-122[^\n]*ops plan ask/.test(b));
    assert.deepEqual(r.master.finishing, ["ENT-122 (ENT-112): finishing on its own plan (PR #211)"]);
    const kick = readJ(at("plans", `${EPIC}.kickoff.json`));
    assert.deepEqual(kick.subtasks.map((s: { key: string; parent: string }) => `${s.parent}/${s.key}`), ["ENT-111/ENT-120", "ENT-111/ENT-121", "ENT-112/ENT-126", "ENT-113/ENT-123", "ENT-113/ENT-124"], "every sub-task not yet started");
    assert.match(briefs().find((x) => x.includes("master task lead")) ?? "", /You're ENT-100's master task lead: master plan · B · Match the memo · 3 tickets \(ENT-111, ENT-112, ENT-113\)/);
  });

  await t.test("AC-2: the Planner's check takes the three tickets' sub-tasks and refuses any other", () => {
    const st = (id: string, subtasks: string[], file: string, depends_on: string[] = []) => ({ id, title: `Step ${id}`, subtasks, changes: [file], depends_on, criteria: [`npm test: ${id}`], do_not_touch: [], size: { est: "S", loc: 80 } });
    const steps = [st("S1", ["ENT-120", "ENT-121"], "src/a.ts"), st("S2", ["ENT-126"], "src/b.ts"), st("S3", ["ENT-123", "ENT-124"], "src/c.ts", ["S1"])];
    const draft = (s: object[]) => { const f = path.join(HOME, `draft-${s.length}.json`); fs.writeFileSync(f, JSON.stringify({ summary: "one plan", steps: s, design: { parts: [], links: [], machines: [] }, agents: { runner: "steps", cap: 5, checks: [] } })); return f; };
    const seat = { OPS_SEAT: `seat:${EPIC}:planner`, OPS_LAUNCH_JIRA: EPIC };
    assert.match(refused(["plan", "propose", EPIC, "--file", draft([...steps, st("S4", ["ENT-130"], "src/d.ts")])], seat), /S4 names ENT-130, which isn't one of the master plan's sub-tasks \(ENT-100's phase B\)/);
    assert.match(refused(["plan", "propose", EPIC, "--file", draft([...steps, st("S4", ["ENT-122"], "src/d.ts")])], seat), /S4 names ENT-122, which isn't one of the master plan's sub-tasks/, "one finishing on its own plan stays out");
    const ok = ops(["plan", "propose", EPIC, "--file", draft(steps)], seat);
    assert.deepEqual([ok.ok, readJ(at("plans", `${EPIC}.json`)).status], [true, "proposed"], JSON.stringify(ok).slice(0, 400));
  });

  await t.test("AC-4: the phase's tickets open no lead of their own; ops chain pm names the master plan's phase as Now", () => {
    assert.match(refused(["kickoff", T1, "--because", "start 111"], PM), /ENT-111 is under ENT-100's master plan \(phase B\): its task lead builds it, and it opens no lead of its own/);
    assert.match(refused(["launch", T3, "--task-lead"]), /ENT-113 is under ENT-100's master plan \(phase B\)/);
    assert.match(refused(["kickoff", T2, "--because", "start the parked one"], PM), /ENT-112 is under ENT-100's master plan/, "a parked ticket's park is lifted for the master plan only");
    assert.deepEqual(leadRows().map((g) => g.jira_key), [EPIC], "still one task lead");
    const picture = run(["chain", "pm", EPIC]);
    assert.match(picture, /^Now: ENT-100 · master plan · B · Match the memo · 3 tickets · its task lead · plan r1 proposed · waiting on: you: its approval/m);
    assert.match(picture, /^Also in flight: ENT-110 /m);
    const next = picture.split("\n").find((l) => l.startsWith("Next: ")) ?? "";
    assert.ok(!/ENT-11[123]/.test(next), next);
    // The epic's own kick-off holds them too: nothing of phase B starts, and ENT-114 waits on the master plan.
    const line = ops(["kickoff", "--epic", EPIC, "--dry", "--because", "go"], PM);
    assert.deepEqual(line.ready.map((x: { key: string }) => x.key), []);
    assert.match(line.skipped.find((x: { key: string }) => x.key === T1)?.why ?? "", /^under ENT-100's master plan/);
  });
});
