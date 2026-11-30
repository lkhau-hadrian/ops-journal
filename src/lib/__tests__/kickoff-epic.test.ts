// `ops kickoff --epic` (gh#347) under the floor (gh#397): one ticket at a time in the roadmap's order,
// the next once the one before it has merged, two at once only on disjoint north-star parts. A scratch
// OPS_HOME, the kick-off stubbed: no Planner opens and nothing reaches Jira.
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
const { ON_THE_LOOP, beatFloors, kickoffEpic } = await import("../kickoff-epic.ts");
const { dropFloorWord, floorFile, keepFloorWord, readFloorWords } = await import("../hot-parts.ts");
import type { EpicKickoffIo, EpicRow, FloorWord } from "../kickoff-epic.ts";
import type { Holder } from "../floor.ts";
import type { Item, Loop } from "../build-loop.ts";
import type { Plan, PlanStep } from "../plan.ts";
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
const step = (id: string, sub: string): PlanStep => ({ id, title: `Step ${id}`, subtask: sub, changes: [], depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est: "M" } });
/** An approved plan of one change set per north-star part list: S1 builds on `parts[0]`, S2 on `parts[1]`… */
function approved(key: string, ...parts: string[][]): Plan {
  const steps = parts.map((_, n) => step(`S${n + 1}`, `${key}-${n + 1}`));
  const p: Plan = { ...emptyPlan(key, AT), revision: 1, status: "approved", approved: { at: AT, revision: 1, words: "go" }, steps,
    design: { parts: parts.map((on, n) => ({ id: `p${n + 1}`, label: `Part ${n + 1}`, kind: "module", steps: [`S${n + 1}`], builds_on: on })), links: [], machines: [] } };
  savePlan(p);
  const c = readCrew(key);
  c.plan ??= { since: AT, because: "go" };
  saveCrew(c);
  return p;
}
/** Its change sets started, each one's PR in `state`. */
function building(key: string, state: Item["state"]) {
  const c = readCrew(key), p = readPlanFile(key)!;
  c.plan!.started = Object.fromEntries(p.steps.map((s) => [s.id, { at: AT, revision: 1, step: s }]));
  c.plan!.steps = Object.fromEntries(p.steps.map((s, n) => [s.id, { branch: `agent/${key}-s${n + 1}`, items: [{ key: s.subtask!, state, pr: { number: 100 + n, url: "u", ...(state === "merged" ? { merged: AT } : {}) } }] } as unknown as Loop]));
  saveCrew(c);
}
/** On the old build loop, a sub-task still building. */
function onLoop(key: string) {
  const c = readCrew(key);
  c.loop = { branch: `loop/${key}`, worktree: "/tmp/y", repo: "/tmp/r", base: "abc", items: [{ key: `${key}-1`, state: "building" }] } as unknown as Loop;
  saveCrew(c);
}
const hasLead = (k: string) => listTickets().some((t) => t.segments.some((g) => g.role === "manager" && g.jira_key === k));
/** The real readers of the scratch OPS_HOME; the kick-off itself stubbed and recorded: it opens a Planner, so the ticket is drawing after. */
function io(epic: string, rows: EpicRow[], kicked: string[], o: { fail?: string[]; holds?: Holder[] } = {}): EpicKickoffIo {
  return {
    rows: () => rows, roadmap: () => readRoadmapFile(epic), crew: readCrew, plan: readPlanFile, hasLead, holds: () => o.holds ?? [],
    kick: async (k) => { if (o.fail?.includes(k)) throw new Error(`no Mission Control ticket for ${k}`); kicked.push(k); drawing(k); return { ok: true, started: true, surface: `stub:${k}` }; },
  };
}
const open = (key: string, blockedBy: string[] = []): EpicRow => ({ key, statusCategory: "new", blockedBy });
const keys = (xs: { key: string }[]) => xs.map((x) => x.key);

// AC-1: an epic of four in roadmap order (not the board's): only the first starts, the second on the beat after the first merges.
const FOUR = "LEGAL-600", FOUR_KEYS = ["LEGAL-603", "LEGAL-601", "LEGAL-604", "LEGAL-602"];
saveRoadmap(map(FOUR, FOUR_KEYS.map((k) => row(k))));
leads(...FOUR_KEYS);
const FOUR_ROWS = ["LEGAL-601", "LEGAL-602", "LEGAL-603", "LEGAL-604"].map((k) => open(k));

test("AC-1: of four in roadmap order only the first starts; each of the rest is next, after the one before it", async () => {
  const kicked: string[] = [];
  const r = await kickoffEpic(FOUR, {}, io(FOUR, FOUR_ROWS, kicked));
  assert.deepEqual(kicked, ["LEGAL-603"], "the roadmap's first, not the board's");
  assert.equal(r.order, "roadmap r2 (approved)");
  assert.deepEqual(r.started.map((x) => [x.key, x.why, x.surface]), [["LEGAL-603", "started: no plan yet, waits on nothing, has a task lead", "stub:LEGAL-603"]]);
  assert.deepEqual(r.next, [
    { key: "LEGAL-601", why: "next: LEGAL-601, after LEGAL-603 merges" },
    { key: "LEGAL-604", why: "next: LEGAL-604, after LEGAL-601 merges" },
    { key: "LEGAL-602", why: "next: LEGAL-602, after LEGAL-604 merges" },
  ]);
  assert.deepEqual([r.skipped, r.failed], [[], []]);
});

test("AC-1: the beat starts nothing while the first is drawn or its PRs are open, and the second once they've merged", async () => {
  const kicked: string[] = [];
  const word: FloorWord = { epic: FOUR, because: "lets start tackling our tickets today", by: "pm", at: AT };
  const beat = () => beatFloors([word], (w) => kickoffEpic(w.epic, {}, io(w.epic, FOUR_ROWS, kicked)));
  // Its Planner is drawing (the kick-off above): it holds every part.
  assert.deepEqual(await beat(), []);
  let l = await kickoffEpic(FOUR, { dry: true }, io(FOUR, FOUR_ROWS, kicked));
  assert.deepEqual(l.running, [{ key: "LEGAL-603", why: "in flight: its plan r1 is waiting on Lannon; holds every part" }]);
  // Approved, its two change sets building and then in review with their PRs open: still in flight.
  approved("LEGAL-603", ["intake"], ["export"]);
  building("LEGAL-603", "pr-open");
  assert.deepEqual(await beat(), []);
  l = await kickoffEpic(FOUR, { dry: true }, io(FOUR, FOUR_ROWS, kicked));
  assert.deepEqual(l.running, [{ key: "LEGAL-603", why: "in flight: 2 of 2 change sets not merged yet; holds export, intake" }]);
  assert.equal(l.next[0].why, "next: LEGAL-601, after LEGAL-603 merges", "LEGAL-601 has no plan: it touches every part, intake and export too");
  // One merged: the other still holds its part, and a ticket with no plan meets it.
  const c = readCrew("LEGAL-603");
  c.plan!.steps!.S1.items[0] = { ...c.plan!.steps!.S1.items[0], state: "merged" };
  saveCrew(c);
  assert.deepEqual(await beat(), []);
  assert.equal((await kickoffEpic(FOUR, { dry: true }, io(FOUR, FOUR_ROWS, kicked))).running[0].why, "in flight: 1 of 2 change sets not merged yet; holds export");
  // Both merged: the next beat starts the second, and only it.
  building("LEGAL-603", "merged");
  assert.deepEqual(await beat(), ["LEGAL-600: LEGAL-601 started: no plan yet, waits on nothing, has a task lead"]);
  assert.deepEqual(kicked, ["LEGAL-601"]);
  l = await kickoffEpic(FOUR, { dry: true }, io(FOUR, FOUR_ROWS, kicked));
  assert.deepEqual([keys(l.running), keys(l.next), l.skipped], [["LEGAL-601"], ["LEGAL-604", "LEGAL-602"], [{ key: "LEGAL-603", why: "its 2 change sets merged: waits on Jira's Done" }]]);
  // Jira's Done takes it off the board's open tickets altogether.
  const done = FOUR_ROWS.map((r) => (r.key === "LEGAL-603" ? { ...r, statusCategory: "done" } : r));
  assert.deepEqual(keys((await kickoffEpic(FOUR, { dry: true }, io(FOUR, done, kicked))).skipped), []);
});

test("AC-1: two approved plans on disjoint north-star parts start together; one sharing a part waits for it", async () => {
  const epic = "LEGAL-700", ks = ["LEGAL-701", "LEGAL-702", "LEGAL-703", "LEGAL-704"];
  saveRoadmap(map(epic, ks.map((k) => row(k))));
  leads(...ks);
  approved("LEGAL-701", ["intake"]);
  approved("LEGAL-702", ["export", "audit"]);
  approved("LEGAL-703", ["search"], ["intake"]);
  const kicked: string[] = [];
  const dry = await kickoffEpic(epic, { dry: true }, io(epic, ks.map((k) => open(k)), kicked));
  assert.deepEqual(dry.started.map((x) => [x.key, x.why]), [
    ["LEGAL-701", "would start: its plan r1 is approved and the parts it builds on (intake) are free: its change sets start on the beat"],
    ["LEGAL-702", "would start: its plan r1 is approved and the parts it builds on (audit, export) are free: its change sets start on the beat"],
  ]);
  assert.deepEqual(dry.next, [
    { key: "LEGAL-703", why: "next: LEGAL-703, after LEGAL-701 merges" },
    { key: "LEGAL-704", why: "next: LEGAL-704, after LEGAL-703 merges" },
  ], "LEGAL-703 shares intake with LEGAL-701; LEGAL-704 has no plan, so it waits on the nearest before it");
  // Not dry: an approved plan's start is its change sets on the beat (the scheduler, gated the same way), never a second kick-off.
  const real = await kickoffEpic(epic, {}, io(epic, ks.map((k) => open(k)), kicked));
  assert.deepEqual([kicked, keys(real.started), real.started[0].why.startsWith("starts: its plan r1 is approved")], [[], ["LEGAL-701", "LEGAL-702"], true]);
  // LEGAL-701's change set starts and merges; LEGAL-703 is free of it, and LEGAL-702 (export, audit) isn't in its way.
  building("LEGAL-701", "pr-open");
  building("LEGAL-702", "building");
  let l = await kickoffEpic(epic, { dry: true }, io(epic, ks.map((k) => open(k)), kicked));
  assert.deepEqual([keys(l.running), keys(l.started), l.next[0].why], [["LEGAL-701", "LEGAL-702"], [], "next: LEGAL-703, after LEGAL-701 merges"]);
  building("LEGAL-701", "merged");
  l = await kickoffEpic(epic, { dry: true }, io(epic, ks.map((k) => open(k)), kicked));
  assert.deepEqual([keys(l.started), l.next], [["LEGAL-703"], [{ key: "LEGAL-704", why: "next: LEGAL-704, after LEGAL-703 merges" }]], JSON.stringify(l.next));
});

test("the repo's hot-part board: another project's ticket holds the parts it names, never every part", async () => {
  const epic = "LEGAL-750", ks = ["LEGAL-751", "LEGAL-752"];
  saveRoadmap(map(epic, ks.map((k) => row(k))));
  leads(...ks);
  approved("LEGAL-751", ["intake"]);
  approved("LEGAL-752", ["export"]);
  const holds: Holder[] = [{ key: "NDA-1", parts: ["intake"], flight: true }, { key: "NDA-2", parts: null, flight: true }];
  const l = await kickoffEpic(epic, { dry: true }, io(epic, ks.map((k) => open(k)), [], { holds }));
  assert.deepEqual([keys(l.started), l.next], [["LEGAL-752"], [{ key: "LEGAL-751", why: "next: LEGAL-751, after NDA-1 merges" }]], "NDA-2 names no part: projects run side by side (#396)");
});

test("blocked-by and the roadmap's after still wait; no task lead is a skip at the front and a note behind it", async () => {
  const epic = "LEGAL-200";
  leads("LEGAL-201", "LEGAL-202", "LEGAL-203");
  const rows = [open("LEGAL-201", ["LEGAL-202"]), open("LEGAL-202"), open("LEGAL-204"), open("LEGAL-203", ["LEGAL-209"]), { key: "LEGAL-209", statusCategory: "done" }];
  const kicked: string[] = [];
  const r = await kickoffEpic(epic, {}, io(epic, rows, kicked));
  assert.equal(r.order, "the board");
  assert.deepEqual(kicked, ["LEGAL-202"], "LEGAL-201 waits on a later ticket, so it steps out of line; LEGAL-202 is first in it");
  assert.deepEqual(r.skipped, [{ key: "LEGAL-201", why: "waits on LEGAL-202, still open" }]);
  assert.deepEqual(r.next, [
    { key: "LEGAL-204", why: "next: LEGAL-204, after LEGAL-202 merges; it has no task lead yet (ops launch LEGAL-204 --task-lead)" },
    { key: "LEGAL-203", why: "next: LEGAL-203, after LEGAL-204 merges" },
  ], "a done blocker waits on nothing");
  // At the front of the line with no task lead, it's skipped with why, and holds its place.
  const front = await kickoffEpic("LEGAL-210", { dry: true }, io("LEGAL-210", [open("LEGAL-211"), open("LEGAL-201")], []));
  assert.deepEqual([front.skipped, front.next], [[{ key: "LEGAL-211", why: "has no task lead: open one first (ops launch LEGAL-211 --task-lead)" }], [{ key: "LEGAL-201", why: "next: LEGAL-201, after LEGAL-211 merges" }]]);
});

test("in flight is in flight wherever it sits: a ticket on the loop, a plan back with its Planner, or one that refused", async () => {
  const epic = "LEGAL-300", ks = ["LEGAL-301", "LEGAL-302", "LEGAL-303", "LEGAL-304"];
  leads(...ks);
  onLoop("LEGAL-303");
  const kicked: string[] = [];
  const r = await kickoffEpic(epic, {}, io(epic, ks.map((k) => open(k)), kicked, { fail: ["LEGAL-301"] }));
  assert.deepEqual(r.running, [{ key: "LEGAL-303", why: "in flight: on the build loop: 1 sub-task not merged; holds every part" }]);
  assert.deepEqual([kicked, r.started, r.failed], [[], [], []], "the loop holds every part: nothing starts beside it");
  assert.equal(r.next[0].why, "next: LEGAL-301, after LEGAL-303 merges");
  // The loop's sub-task merged: the line moves, and a kick-off that refuses is listed.
  const c = readCrew("LEGAL-303");
  c.loop!.items[0].state = "merged";
  saveCrew(c);
  const s = await kickoffEpic(epic, {}, io(epic, ks.map((k) => open(k)), kicked, { fail: ["LEGAL-301"] }));
  assert.deepEqual([s.failed, keys(s.skipped), keys(s.next)], [[{ key: "LEGAL-301", why: "no Mission Control ticket for LEGAL-301" }], ["LEGAL-303"], ["LEGAL-302", "LEGAL-304"]]);
  assert.equal(s.skipped[0].why, ON_THE_LOOP);
});

test("with a roadmap, a ticket it hasn't placed yet waits to be placed; it isn't kicked off", async () => {
  const epic = "LEGAL-500";
  saveRoadmap(map(epic, [row("LEGAL-501")]));
  leads("LEGAL-501", "LEGAL-502");
  const kicked: string[] = [];
  const r = await kickoffEpic(epic, {}, io(epic, [open("LEGAL-502"), open("LEGAL-501")], kicked));
  assert.deepEqual([kicked, r.skipped], [["LEGAL-501"], [{ key: "LEGAL-502", why: "isn't on roadmap r2 yet: place it first (ops roadmap propose)" }]]);
});

test("his word is kept for the beat, the newest per epic, until --stop; a beat that fails says so", async () => {
  keepFloorWord({ epic: "LEGAL-900", because: "go", by: "pm", at: AT });
  keepFloorWord({ epic: "LEGAL-900", because: "go again", by: "workshop", at: AT });
  assert.deepEqual(readFloorWords().map((w) => [w.epic, w.because, w.by]), [["LEGAL-900", "go again", "workshop"]]);
  assert.deepEqual([dropFloorWord("LEGAL-900"), dropFloorWord("LEGAL-900"), readFloorWords()], [true, false, []]);
  const lines = await beatFloors([{ epic: "LEGAL-901", because: "go", by: "pm", at: AT }], async () => { throw new Error("the board on :3010 isn't answering"); });
  assert.deepEqual(lines, ["LEGAL-901: the kick-off didn't run: the board on :3010 isn't answering"]);
});

// Through the real `ops`: the board from the heartbeat's cache, no app and no Jira.
const OPS = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
const base = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "none", OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "", OPS_CHAIN_SCOPE: "", OPS_LAUNCH_JIRA: "" };
const ops = (env: Record<string, string>, ...args: string[]) => {
  try { return { code: 0, out: execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...base, ...env }, cwd: HOME, stdio: ["ignore", "pipe", "pipe"] }), err: "" }; }
  catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: x.stdout, err: x.stderr }; }
};
const board = (rows: { key: string; epic: string; isEpic?: boolean }[]) => saveBoardCache("legal", rows.map((r) => ({ title: r.key, status: "To Do", statusCategory: "new", owner: "", isEpic: false, planStart: "", planEnd: "", blockedBy: [], ...r })), { from: "none", every: 600 });

test("AC-2: ops kickoff --epic X --dry lists one 'would start' and the rest as 'next, after …', and writes nothing", () => {
  const epic = "LEGAL-400", ks = ["LEGAL-401", "LEGAL-402", "LEGAL-403", "LEGAL-404", "LEGAL-405"];
  leads(...ks);
  board([{ key: epic, epic: "", isEpic: true }, ...ks.map((key) => ({ key, epic })), { key: "LEGAL-999", epic: "LEGAL-998" }]);
  const r = ops({}, "kickoff", "--epic", epic, "--because", "lets start tackling our tickets today", "--dry");
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(r.out);
  assert.deepEqual([j.dry, j.order, keys(j.started)], [true, "the board", ["LEGAL-401"]]);
  assert.ok(j.started[0].why.startsWith("would start: "));
  assert.deepEqual(j.next.map((x: { why: string }) => x.why), ["next: LEGAL-402, after LEGAL-401 merges", "next: LEGAL-403, after LEGAL-402 merges", "next: LEGAL-404, after LEGAL-403 merges", "next: LEGAL-405, after LEGAL-404 merges"]);
  assert.equal(j.note, "Nothing started: these would. 4 next: each starts on the beat once the ticket it's after merges.");
  for (const k of ks) assert.equal(readCrew(k).plan, undefined, `${k} is on no plan`);
  assert.ok(!fs.existsSync(path.join(OPS_HOME, "plans", "LEGAL-401.kickoff.json")), "no payload saved");
  assert.ok(!fs.existsSync(floorFile()) || !readFloorWords().some((w) => w.epic === epic), "no word kept: a dry run isn't his word to start");
});

test("only on his word, from the PM of that epic or Lannon's terminal; never a seat or a task lead; --stop ends the beat's starts", () => {
  const go = ["kickoff", "--epic", "LEGAL-400", "--dry"];
  assert.match(ops({}, ...go).err, /only on Lannon's word/);
  const word = [...go, "--because", "go"];
  assert.match(ops({ OPS_SEAT: "seat:LEGAL-401:planner" }, ...word).err, /a seat can't kick off a plan/);
  assert.match(ops({ OPS_ROLE: "manager", OPS_LAUNCH_JIRA: "LEGAL-401" }, ...word).err, /a task lead only kicks off its own ticket/);
  assert.match(ops({ OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "LEGAL-100" }, ...word).err, /a project manager only kicks off its own project's tickets/);
  assert.equal(ops({ OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "LEGAL-400" }, ...word).code, 0);
  assert.match(ops({}, "kickoff", "--epic", "gh#343", "--because", "go").err, /a Mission Control epic/);
  assert.match(ops({}, "kickoff", "--epic", "LEGAL-777", "--because", "go").err, /LEGAL-777 has no tickets on any department's board/);
  keepFloorWord({ epic: "LEGAL-400", because: "go", by: "pm", at: AT });
  const s = ops({}, "kickoff", "--epic", "LEGAL-400", "--stop", "--because", "hold the rest until Monday");
  assert.deepEqual([s.code, JSON.parse(s.out).stopped, readFloorWords()], [0, true, []]);
});

test("the PM's standing line names the command exactly as ops takes it", () => {
  const md = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "agents", "project-manager.md"), "utf8");
  const line = md.match(/^- \*\*"Let's start on our tickets" kicks off the ready ones\.\*\*[\s\S]*?(?=\n- )/m)?.[0].replace(/\s+/g, " ") ?? assert.fail("the PM's line is missing");
  const cmd = line.match(/`\{ops\} (kickoff --epic \{epic\} --because "<his words, quoted>")`/)?.[1] ?? assert.fail(`no command in: ${line}`);
  assert.match(line, /the next open ticket on your roadmap that has no plan yet and isn't waiting on another, one at a time in roadmap order: two run together only when their plans build on different north-star parts/);
  assert.match(line, /`\{ops\} kickoff --epic \{epic\} --stop --because "<his words, quoted>"`/);
  // Run as the brief fills it in: {epic} is the PM's own epic, and his words are one argument.
  const args = [...cmd.replace("{epic}", "LEGAL-400").replace(/ "<his words, quoted>"$/, "").split(" "), "lets start tackling our tickets today"];
  assert.deepEqual(args, ["kickoff", "--epic", "LEGAL-400", "--because", "lets start tackling our tickets today"]);
  const r = ops({ OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "LEGAL-400" }, ...args, "--dry");
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(keys(JSON.parse(r.out).started), ["LEGAL-401"]);
});

test("gh#436: a parked ticket in flight holds no part: the next in line starts, and the parked one is skipped with his words", async () => {
  const E = "LEGAL-790", A = "LEGAL-791", B = "LEGAL-792";
  saveRoadmap(map(E, [row(A), row(B)]));
  leads(A, B);
  approved(A, []); building(A, "in review");
  const c = readCrew(A); c.plan!.parked = { at: AT, because: "one per project, go", by: "project manager, on Lannon's word" }; saveCrew(c);
  const kicked: string[] = [];
  const r = await kickoffEpic(E, {}, io(E, [open(A), open(B)], kicked));
  assert.deepEqual(kicked, [B], JSON.stringify(r));
  assert.match(r.skipped.find((x) => x.key === A)!.why, /^parked: "one per project, go"/);
  assert.deepEqual(keys(r.running), []);
});
