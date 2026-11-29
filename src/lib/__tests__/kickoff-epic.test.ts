// `ops kickoff --epic` (gh#347): an epic's ready tickets kicked off in the roadmap's order, at most 3
// plans at once. A scratch OPS_HOME, the kick-off stubbed: no Planner opens and nothing reaches Jira.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-kickoff-epic-")), OPS_HOME = path.join(HOME, ".ops");
process.env.OPS_HOME = OPS_HOME;
const { readCrew, saveCrew } = await import("../crew.ts");
const { readPlanFile, savePlan } = await import("../plan-store.ts");
const { readRoadmapFile, saveRoadmap } = await import("../roadmap-store.ts");
const { createTicket, listTickets, saveTicket } = await import("../store.ts");
const { saveBoardCache } = await import("../board-cache.ts");
const { emptyPlan } = await import("../plan.ts");
const { KICKOFF_AT_ONCE, ON_THE_LOOP, kickoffEpic } = await import("../kickoff-epic.ts");
import type { EpicKickoffIo, EpicRow } from "../kickoff-epic.ts";
import type { Loop } from "../build-loop.ts";
import type { Roadmap } from "../roadmap.ts";

const AT = "2026-11-29T18:00:00.000Z";
const row = (key: string, after: string[] = []) => ({ key, after, start: "2026-12-01", end: "2026-12-05", why: "placed" });
const map = (epic: string, rows: Roadmap["rows"]): Roadmap => ({ epic, dept: "legal", revision: 2, status: "approved", written: AT, summary: "", window: { start: null, due: null, from: "jira" }, wip: 3, rows, dropped: [], approved: { at: AT, revision: 2, words: "go" }, changes: [] });
/** A task lead's window on each key, as `ops launch <KEY> --task-lead` leaves it. */
function leads(...keys: string[]) {
  for (const k of keys) {
    const t = createTicket({ title: k, aliases: [k] });
    t.segments.push({ id: `seg-${k}`, started_at: AT, ended_at: null, session_id: null, term_id: null, surface_id: null, session_ref: null, cwd: null, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, jira_key: k, role: "manager" });
    saveTicket(t);
  }
}
/** A Planner drawing the ticket's plan, r1 waiting on Lannon. */
function drawing(key: string) {
  const c = readCrew(key);
  c.plan = { since: AT, because: "let's plan it", planner: { id: `seat:${key}:planner`, worktree: "/tmp/x", surface: null, history: [] } };
  saveCrew(c);
  savePlan({ ...emptyPlan(key, AT), revision: 1, status: "proposed" });
}
/** On the old build loop. */
function onLoop(key: string) {
  const c = readCrew(key);
  c.loop = { branch: `loop/${key}`, worktree: "/tmp/y", repo: "/tmp/r", base: "abc" } as Loop;
  saveCrew(c);
}
const hasLead = (k: string) => listTickets().some((t) => t.segments.some((g) => g.role === "manager" && g.jira_key === k));
/** The real readers of the scratch OPS_HOME; the kick-off itself stubbed and recorded. */
function io(epic: string, rows: EpicRow[], kicked: string[], fail: string[] = []): EpicKickoffIo {
  return {
    rows: () => rows, roadmap: () => readRoadmapFile(epic), crew: readCrew, plan: readPlanFile, hasLead,
    kick: async (k) => { if (fail.includes(k)) throw new Error(`no Mission Control ticket for ${k}`); kicked.push(k); return { ok: true, started: true, surface: `stub:${k}` }; },
  };
}
const open = (key: string, blockedBy: string[] = []): EpicRow => ({ key, statusCategory: "new", blockedBy });

// The seeded epic of five: two start, one waits on another, one has a plan, one is on the loop.
const FIVE = "LEGAL-100";
saveRoadmap(map(FIVE, [row("LEGAL-105"), row("LEGAL-101"), row("LEGAL-102", ["LEGAL-101"]), row("LEGAL-103"), row("LEGAL-104")]));
leads("LEGAL-101", "LEGAL-102", "LEGAL-103", "LEGAL-104", "LEGAL-105");
drawing("LEGAL-103");
onLoop("LEGAL-104");
const FIVE_ROWS = ["LEGAL-101", "LEGAL-102", "LEGAL-103", "LEGAL-104", "LEGAL-105"].map((k) => open(k));

test("AC-1: of five, two start in the roadmap's order, and the other three are named with why", async () => {
  const kicked: string[] = [];
  const r = await kickoffEpic(FIVE, {}, io(FIVE, FIVE_ROWS, kicked));
  assert.deepEqual(kicked, ["LEGAL-105", "LEGAL-101"], "the roadmap's order, not the board's");
  assert.equal(r.order, "roadmap r2 (approved)");
  assert.deepEqual(r.started.map((x) => [x.key, x.why, x.surface]), [
    ["LEGAL-105", "started: no plan yet, waits on nothing, has a task lead", "stub:LEGAL-105"],
    ["LEGAL-101", "started: no plan yet, waits on nothing, has a task lead", "stub:LEGAL-101"],
  ]);
  assert.deepEqual(r.skipped, [
    { key: "LEGAL-102", why: "waits on LEGAL-101, still open" },
    { key: "LEGAL-103", why: "has a plan: r1 waits on Lannon's approval" },
    { key: "LEGAL-104", why: ON_THE_LOOP },
  ]);
  assert.equal(ON_THE_LOOP, "on the loop: moves over with #331");
  // LEGAL-103's plan is one of the three drawn at once: with two started, the cap is full and nothing is next.
  assert.deepEqual([r.drawing.map((x) => x.key), r.next, r.failed], [["LEGAL-103"], [], []]);
});

test("AC-1: Jira's blocked-by waits too, only on a ticket still open; no task lead is a skip", async () => {
  const epic = "LEGAL-200";
  leads("LEGAL-201", "LEGAL-202", "LEGAL-203");
  const rows = [open("LEGAL-201", ["LEGAL-202"]), open("LEGAL-202"), open("LEGAL-203", ["LEGAL-209"]), { key: "LEGAL-209", statusCategory: "done" }, open("LEGAL-204")];
  const kicked: string[] = [];
  const r = await kickoffEpic(epic, {}, io(epic, rows, kicked));
  assert.equal(r.order, "the board");
  assert.deepEqual(kicked, ["LEGAL-202", "LEGAL-203"], "no roadmap: the board's order; a done blocker waits on nothing");
  assert.deepEqual(r.skipped, [
    { key: "LEGAL-201", why: "waits on LEGAL-202, still open" },
    { key: "LEGAL-204", why: "has no task lead: open one first (ops launch LEGAL-204 --task-lead)" },
  ]);
});

const CAP = "LEGAL-300", CAP_KEYS = ["LEGAL-301", "LEGAL-302", "LEGAL-303", "LEGAL-304", "LEGAL-305"];
leads(...CAP_KEYS);

test("AC-2: --dry starts nothing, and the cap of 3 holds: three would start, the rest are next", async () => {
  const kicked: string[] = [];
  const r = await kickoffEpic(CAP, { dry: true }, io(CAP, CAP_KEYS.map((k) => open(k)), kicked));
  assert.equal(KICKOFF_AT_ONCE, 3);
  assert.deepEqual(kicked, [], "nothing kicked off");
  assert.deepEqual(r.started.map((x) => x.key), ["LEGAL-301", "LEGAL-302", "LEGAL-303"]);
  assert.ok(r.started.every((x) => x.why.startsWith("would start: ")));
  assert.deepEqual(r.next, ["LEGAL-304", "LEGAL-305"].map((key) => ({ key, why: "next: 3 plans are being drawn at once; it starts when one of them is approved" })));
  for (const k of CAP_KEYS) assert.equal(readCrew(k).plan, undefined, `${k} is on no plan`);
});

test("AC-2: plans already drawn count toward the 3; a kick-off that refuses is listed and the next takes its place", async () => {
  drawing("LEGAL-301");
  const kicked: string[] = [];
  const r = await kickoffEpic(CAP, {}, io(CAP, CAP_KEYS.map((k) => open(k)), kicked, ["LEGAL-302"]));
  assert.deepEqual(kicked, ["LEGAL-303", "LEGAL-304"], "one drawing, two started: three at once");
  assert.deepEqual(r.failed, [{ key: "LEGAL-302", why: "no Mission Control ticket for LEGAL-302" }]);
  assert.deepEqual(r.next.map((x) => x.key), ["LEGAL-305"]);
  // Once LEGAL-301's plan is approved, its slot is free again.
  savePlan({ ...readPlanFile("LEGAL-301")!, revision: 2, status: "approved" });
  const again: string[] = [];
  const s = await kickoffEpic(CAP, {}, io(CAP, CAP_KEYS.filter((k) => k !== "LEGAL-303" && k !== "LEGAL-304").map((k) => open(k)), again, ["LEGAL-302"]));
  assert.deepEqual([again, s.skipped], [["LEGAL-305"], [{ key: "LEGAL-301", why: "has a plan: r2 is approved" }]]);
});

// Through the real `ops`: the board from the heartbeat's cache, no app and no Jira.
const OPS = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
const base = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "none", OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "", OPS_CHAIN_SCOPE: "", OPS_LAUNCH_JIRA: "" };
const ops = (env: Record<string, string>, ...args: string[]) => {
  try { return { code: 0, out: execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...base, ...env }, cwd: HOME, stdio: ["ignore", "pipe", "pipe"] }), err: "" }; }
  catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: x.stdout, err: x.stderr }; }
};
const board = (rows: { key: string; epic: string; isEpic?: boolean }[]) => saveBoardCache("legal", rows.map((r) => ({ title: r.key, status: "To Do", statusCategory: "new", owner: "", isEpic: false, planStart: "", planEnd: "", blockedBy: [], ...r })), { from: "none", every: 600 });

test("AC-2: ops kickoff --epic X --dry names each ticket and starts nothing; the cap of 3 holds", () => {
  const epic = "LEGAL-400", keys = ["LEGAL-401", "LEGAL-402", "LEGAL-403", "LEGAL-404", "LEGAL-405"];
  leads(...keys);
  board([{ key: epic, epic: "", isEpic: true }, ...keys.map((key) => ({ key, epic })), { key: "LEGAL-999", epic: "LEGAL-998" }]);
  const r = ops({}, "kickoff", "--epic", epic, "--because", "lets start tackling our tickets today", "--dry");
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(r.out);
  assert.deepEqual([j.dry, j.order, j.started.map((x: { key: string }) => x.key), j.next.map((x: { key: string }) => x.key)], [true, "the board", keys.slice(0, 3), keys.slice(3)]);
  assert.equal(j.note, "Nothing started: these would.");
  for (const k of keys) assert.equal(readCrew(k).plan, undefined, `${k} is on no plan`);
  assert.ok(!fs.existsSync(path.join(OPS_HOME, "plans", "LEGAL-401.kickoff.json")), "no payload saved");
});

test("only on his word, from the PM of that epic or Lannon's terminal; never a seat or a task lead", () => {
  const go = ["kickoff", "--epic", "LEGAL-400", "--dry"];
  assert.match(ops({}, ...go).err, /only on Lannon's word/);
  const word = [...go, "--because", "go"];
  assert.match(ops({ OPS_SEAT: "seat:LEGAL-401:planner" }, ...word).err, /a seat can't kick off a plan/);
  assert.match(ops({ OPS_ROLE: "manager", OPS_LAUNCH_JIRA: "LEGAL-401" }, ...word).err, /a task lead only kicks off its own ticket/);
  assert.match(ops({ OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "LEGAL-100" }, ...word).err, /a project manager only kicks off its own project's tickets/);
  assert.equal(ops({ OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "LEGAL-400" }, ...word).code, 0);
  assert.match(ops({}, "kickoff", "--epic", "gh#343", "--because", "go").err, /a Mission Control epic/);
  assert.match(ops({}, "kickoff", "--epic", "LEGAL-777", "--because", "go").err, /LEGAL-777 has no tickets on any department's board/);
});

test("with a roadmap, a ticket it hasn't placed yet waits to be placed; it isn't kicked off", async () => {
  const epic = "LEGAL-500";
  saveRoadmap(map(epic, [row("LEGAL-501")]));
  leads("LEGAL-501", "LEGAL-502");
  const kicked: string[] = [];
  const r = await kickoffEpic(epic, {}, io(epic, [open("LEGAL-502"), open("LEGAL-501")], kicked));
  assert.deepEqual([kicked, r.skipped], [["LEGAL-501"], [{ key: "LEGAL-502", why: "isn't on roadmap r2 yet: place it first (ops roadmap propose)" }]]);
});

test("the PM's standing line names the command exactly as ops takes it", () => {
  const md = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "agents", "project-manager.md"), "utf8");
  const line = md.match(/^- \*\*"Let's start on our tickets" kicks off the ready ones\.\*\*[\s\S]*?(?=\n- )/m)?.[0].replace(/\s+/g, " ") ?? assert.fail("the PM's line is missing");
  const cmd = line.match(/`\{ops\} (kickoff --epic \{epic\} --because "<his words, quoted>")`/)?.[1] ?? assert.fail(`no command in: ${line}`);
  assert.match(line, /each open ticket on your roadmap that has no plan yet and isn't waiting on another, in roadmap order, at most three at once/);
  // Run as the brief fills it in: {epic} is the PM's own epic, and his words are one argument.
  const args = [...cmd.replace("{epic}", "LEGAL-400").replace(/ "<his words, quoted>"$/, "").split(" "), "lets start tackling our tickets today"];
  assert.deepEqual(args, ["kickoff", "--epic", "LEGAL-400", "--because", "lets start tackling our tickets today"]);
  const r = ops({ OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "LEGAL-400" }, ...args, "--dry");
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out).started.map((x: { key: string }) => x.key), ["LEGAL-401", "LEGAL-402", "LEGAL-403"]);
});
