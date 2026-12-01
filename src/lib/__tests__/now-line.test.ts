// The Now line (gh#451): on seeded data (one ticket running, two parked, the roadmap's order) the
// floor card, the project page, the department page and `ops chain pm` say the same Now and Next;
// a parked ticket is never Now, even with a step at work. A scratch OPS_HOME; nothing reaches Jira.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-now-line-")), OPS_HOME = path.join(HOME, ".ops");
process.env.OPS_HOME = OPS_HOME;
const BOARD = "http://127.0.0.1:9";
const { readCrew, saveCrew } = await import("../crew.ts");
const { savePlan } = await import("../plan-store.ts");
const { saveRoadmap } = await import("../roadmap-store.ts");
const { createTicket, saveTicket } = await import("../store.ts");
const { saveBoardCache } = await import("../board-cache.ts");
const { emptyPlan } = await import("../plan.ts");
const { itemNow, nowParts, nextParts, nowText, partsText, shortWhat } = await import("../now-line.ts");
const { readNow } = await import("../now-read.ts");
import type { Item, Loop } from "../build-loop.ts";
import type { Plan, PlanStep } from "../plan.ts";
import type { Roadmap } from "../roadmap.ts";

const AT = "2026-11-30T23:00:00.000Z", EPIC = "ENTAPPS-292";
const step = (id: string, sub: string, title = `Step ${id}`): PlanStep => ({ id, title, subtask: sub, changes: [], depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est: "M" } });
const seg = (id: string, key: string, role: "manager" | undefined = "manager") => ({ id, started_at: AT, ended_at: null, session_id: null, term_id: null, surface_id: null, session_ref: null, cwd: null, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, jira_key: key, role });
function lead(key: string) { const t = createTicket({ title: key, aliases: [key] }); t.segments.push(seg(`seg-${key}`, key)); saveTicket(t); }
/** An approved plan; `items`: each started step's one item. */
function planned(key: string, steps: PlanStep[], items: Record<string, Partial<Item>>, o: { parked?: string } = {}) {
  const p: Plan = { ...emptyPlan(key, AT), revision: 1, status: "approved", approved: { at: AT, revision: 1, words: "go" }, steps };
  savePlan(p);
  const c = readCrew(key);
  c.plan = { since: AT, because: "go", ...(o.parked ? { parked: { at: AT, because: o.parked, by: "pm" } } : {}),
    started: Object.fromEntries(Object.keys(items).map((id) => [id, { at: AT, revision: 1, step: steps.find((s) => s.id === id)! }])),
    steps: Object.fromEntries(Object.entries(items).map(([id, i]) => [id, { branch: `agent/${key}-${id}`, items: [{ key: `${key}-${id}`, queued: AT, updated: AT, rounds: [], ...i }] } as unknown as Loop])) };
  saveCrew(c);
}

// The project: the roadmap puts a parked ticket first; ENTAPPS-746 runs S1 (round 3, pushed after the review); two parked; two next.
const rows = [
  { key: "ENTAPPS-737", title: "Retire the intake shim", statusCategory: "indeterminate", blockedBy: [] },
  { key: "ENTAPPS-746", title: "Request to Be Added (items 79–80)", statusCategory: "indeterminate", blockedBy: [] },
  { key: "ENTAPPS-293", title: "Box folders", statusCategory: "indeterminate", blockedBy: [] },
  { key: "ENTAPPS-742", title: "Matter list", statusCategory: "indeterminate", blockedBy: [] },
  { key: "ENTAPPS-738", title: "Reviewer view", statusCategory: "indeterminate", blockedBy: [] },
  { key: "ENTAPPS-221", title: "Intake form", statusCategory: "done", blockedBy: [] },
];
const r = (key: string) => ({ key, after: [], start: "2026-12-01", end: "2026-12-05", why: "placed" });
const map: Roadmap = { epic: EPIC, dept: "legal", revision: 2, status: "approved", written: AT, summary: "", window: { start: null, due: null, from: "jira" }, wip: 1,
  rows: ["ENTAPPS-737", "ENTAPPS-746", "ENTAPPS-293", "ENTAPPS-742", "ENTAPPS-738"].map(r), dropped: [], approved: { at: AT, revision: 2, words: "go" }, changes: [] };
saveRoadmap(map);
const SINCE = "2026-12-01T00:43:00.000Z"; // 4:43 PM PT on 30 Nov
planned("ENTAPPS-746", [step("S1", "ENTAPPS-791", "Request to be added"), step("S2", "ENTAPPS-792", "Retire the purge template, once it has run")], {
  S1: { state: "pr-open", updated: SINCE, pr: { number: 213, url: "https://github.com/x/y/pull/213" },
    rounds: [1, 2, 3].map((n) => ({ n, at: "2026-12-01T00:40:00.000Z", verdict: n === 3 ? "approved" as const : "changes" as const })),
    github: [{ at: SINCE, key: "pushed:213:0f76c35", kind: "pushed", text: "Pushed the reviewed fix to PR #213 at 0f76c35.", sha: "0f76c35aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }] },
});
// Parked with a step building: it holds no part and is never Now.
planned("ENTAPPS-737", [step("S1", "ENTAPPS-801")], { S1: { state: "building" } }, { parked: "finish 746 first" });
planned("ENTAPPS-293", [step("S1", "ENTAPPS-802")], {}, { parked: "one per project, go" });
lead("ENTAPPS-746"); lead("ENTAPPS-742");
// The board as the heartbeat caches it, so `ops chain pm` reads the same rows with no app up.
saveBoardCache("legal", [{ key: EPIC, title: "LITT as Legal's platform", status: "In Progress", statusCategory: "indeterminate", owner: "", epic: "", isEpic: true, planStart: "", planEnd: "", blockedBy: [] },
  ...rows.map((x) => ({ ...x, status: "In Progress", owner: "", epic: EPIC, isEpic: false, planStart: "", planEnd: "" }))], { from: BOARD, every: 3600 });

const href = (k: string) => `/t/legal/${k}`;

test("one ticket running, two parked, in the roadmap's order: Now is the running one, Next the line, parked named and never Now", () => {
  const n = readNow(EPIC, rows, href);
  assert.equal(n.now?.key, "ENTAPPS-746", "the parked ENTAPPS-737 sits first on the roadmap with a step building, and still isn't Now");
  assert.deepEqual(n.parked, ["ENTAPPS-737", "ENTAPPS-293"]);
  assert.deepEqual(n.also, [], "a parked ticket isn't in flight either");
  assert.equal(n.now?.href, "/t/legal/ENTAPPS-746", "one click opens its task lead's Workshop");
  assert.deepEqual(n.next.map((x) => [x.key, x.step, x.who]), [["ENTAPPS-746", "S2", "its task lead"], ["ENTAPPS-742", null, "its task lead"]]);
  assert.equal(n.more, 1);
  assert.deepEqual(nowText(n, AT), [
    "Now: ENTAPPS-746 · Request to Be Added (items 79–80) · its task lead · step S1, review round 3 approved, pushed 0f76c35 · PR #213 · waiting on: CodeRabbit and CI on 0f76c35 · since 4:43 PM PT",
    "Next: ENTAPPS-746 S2, retire the purge template (its task lead), then ENTAPPS-742 (its task lead), and 1 more · parked: ENTAPPS-737, ENTAPPS-293",
  ]);
  // The PR links to GitHub, the key to the Workshop: the parts carry the links the pages draw.
  assert.deepEqual(nowParts(n, AT).filter((p) => p.href).map((p) => [p.t, p.href]), [["ENTAPPS-746", "/t/legal/ENTAPPS-746"], ["PR #213", "https://github.com/x/y/pull/213"]]);
  assert.equal(partsText(nextParts(n)), nowText(n, AT)[1].slice("Next: ".length));
});

test("the floor card's rows (done read off the board's done flag) give the very same lines", () => {
  const card = rows.map((x) => ({ key: x.key, title: x.title, statusCategory: x.statusCategory === "done" ? "done" : "indeterminate", blockedBy: x.blockedBy }));
  assert.deepEqual(nowText(readNow(EPIC, card, href), AT), nowText(readNow(EPIC, rows, href), AT));
});

test("ops chain pm opens with the same Now and Next lines", () => {
  const out = execFileSync("node", ["--no-warnings", path.join(import.meta.dirname, "..", "..", "cli", "ops.ts"), "chain", "pm", EPIC], { encoding: "utf8", env: { ...process.env, OPS_HOME, OPS_BOARD_URL: BOARD, OPS_ROLE: "", OPS_CHAIN_SCOPE: "" }, stdio: ["ignore", "pipe", "pipe"] });
  const head = out.split("\n").slice(0, 6).join("\n");
  for (const line of nowText(readNow(EPIC, rows, href))) assert.ok(head.includes(line), `ops chain pm's top has: ${line}\n---\n${head}`);
  assert.ok(out.indexOf("Now: ") < out.indexOf(`## ${EPIC}`), "before the project's section");
});

test("a sub-task ticket's plan working under a board key is in flight under it, and that key isn't Next", () => {
  // ENTAPPS-831 works under ENTAPPS-742 (its segments name 831, its alias the board key 742).
  const t = createTicket({ title: "ENTAPPS-742", aliases: ["ENTAPPS-742"] }); t.segments.push({ ...seg("seg-831", "ENTAPPS-831"), role: undefined }); saveTicket(t);
  planned("ENTAPPS-831", [step("S1", "ENTAPPS-833"), step("S2", "ENTAPPS-834", "Retire the purge template")], { S1: { state: "in review", pushed: { at: AT, sha: "82a808e0000" } } });
  const n = readNow(EPIC, rows, href);
  assert.equal(n.now?.key, "ENTAPPS-746", "the roadmap's order: 746 before 742");
  assert.deepEqual(n.also.map((x) => [x.key, x.under, x.step, x.waits]), [["ENTAPPS-831", "ENTAPPS-742", "step S1, review round 1 (Reviewer checking 82a808e)", "the Reviewer"]]);
  assert.deepEqual(n.next.map((x) => `${x.key}${x.step ? ` ${x.step}` : ""}`), ["ENTAPPS-746 S2", "ENTAPPS-831 S2"], "742 is in flight under 831, so the line after it is the next ticket");
  assert.match(nowText(n, AT)[1], /^Also in flight: ENTAPPS-831 \(under ENTAPPS-742\) · step S1, review round 1/);
  fs.rmSync(path.join(OPS_HOME, "crew", "ENTAPPS-831.json"));
});

test("an item's words: who it waits on at each state", () => {
  const i = (x: Partial<Item>): Item => ({ key: "K-1", state: "building", queued: AT, updated: AT, rounds: [], ...x });
  assert.deepEqual(itemNow("S1", i({})), { step: "step S1, building", waits: "its Builder", waitsYou: false });
  assert.equal(itemNow("S1", i({ state: "changes", rounds: [{ n: 1, at: AT, verdict: "changes" }] })).step, "step S1, fixing review round 1");
  assert.equal(itemNow("S1", i({ state: "in review", rounds: [{ n: 1, at: AT, verdict: "approved" }] })).waits, "its Builder to open the PR");
  const back = itemNow("S1", i({ state: "pr-open", rounds: [{ n: 1, at: AT, verdict: "approved" }], github: [{ at: "2026-12-01T01:00:00.000Z", key: "r", kind: "review", text: "coderabbitai requested changes on PR #213" }] }));
  assert.deepEqual([back.step, back.waits], ["step S1, PR sent back (coderabbitai requested changes on PR #213)", "its Builder"]);
  assert.equal(itemNow(null, i({ state: "pr-open" })).step, "sub-task K-1, PR open");
  assert.equal(shortWhat("Retire the purge template once it has run, so new tables don't break"), "retire the purge template once it has run");
});
