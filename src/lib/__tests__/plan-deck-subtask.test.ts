// gh#408: a ticket that is itself a Jira sub-task (ENTAPPS-831, under ENTAPPS-744 on Legal's board) is on
// no board, so its deck read found nothing and Approve wrote no dates. Its deck's one sub is now the ticket
// itself, framed by its parent's row, and Approve sets its own Target start and end once (the plan's first
// start to its last end), never Due date. Through the real tracker service over a stubbed Jira.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-deck-sub-"));
import type { Crew } from "../crew.ts";
import type { Box, Plan, PlanStep } from "../plan.ts";
import type { Client, Issue } from "../pm/jira.ts";
const { owed } = await import("../plan-deck.ts");
const { writeDates } = await import("../plan-cli.ts");
const { deckJiraOf } = await import("../plan-deck-read.ts");
const { JiraError, normalize } = await import("../pm/jira.ts");
const { Service } = await import("../pm/service.ts");
const { DEFAULT_FIELD_IDS: IDS } = await import("../pm/task.ts");

const SELF = "ENTAPPS-831", PARENT = "ENTAPPS-744";
const mk = (key: string, cat: string, more: Record<string, unknown> = {}): Issue =>
  normalize({ key, fields: { summary: key, status: { name: cat, statusCategory: { key: cat } }, created: "2026-11-01T00:00:00.000+0000", updated: "2026-11-01T00:00:00.000+0000", ...more } as never });
/** Legal's board holds 744; 831 and 832 are its sub-tasks. Every field asked to be written is kept. */
class StubJira {
  issues = new Map<string, Issue>(); writes: { key: string; fields: Record<string, unknown> }[] = [];
  constructor() {
    this.issues.set(PARENT, mk(PARENT, "indeterminate", { subtasks: [{ key: SELF }, { key: "ENTAPPS-832" }], [IDS.targetStart]: "2026-11-30", [IDS.targetEnd]: "2026-12-18" }));
    for (const k of [SELF, "ENTAPPS-832"]) this.issues.set(k, mk(k, "new", { parent: { key: PARENT }, issuetype: { name: "Sub-task", subtask: true } }));
  }
  browseURL(k: string) { return `https://jira/browse/${k}`; }
  async search(jql: string) {
    const m = jql.match(/^key in \(([^)]*)\)/);
    return m ? m[1].split(",").map((k) => this.issues.get(k.trim())).filter((x): x is Issue => !!x && !/duedate is not EMPTY/.test(jql)) : [this.issues.get(PARENT)!];
  }
  async get(key: string) { const is = this.issues.get(key); if (!is) throw new JiraError(404, "Issue Does Not Exist"); return structuredClone(is); }
  async editableFields() { return { duedate: true, description: true, [IDS.targetStart]: true, [IDS.targetEnd]: true }; }
  async updateFields(key: string, fields: Record<string, unknown>) { this.writes.push({ key, fields }); }
}

test("AC-1: readDeckJira gives the sub-task ticket itself as its one sub, framed by its parent's row", async () => {
  const svc = new Service(new StubJira() as unknown as Client);
  const r = await deckJiraOf(SELF, ["legal"], () => svc);
  assert.ok(r, "found through its parent");
  assert.deepEqual(r!.subs.map((s) => s.key), [SELF], "itself, not its parent's other sub-tasks");
  assert.deepEqual([r!.dept, r!.frame, r!.planStart, r!.planEnd], ["legal", PARENT, "2026-11-30", "2026-12-18"]);
  assert.equal(await deckJiraOf("HR-9", ["legal"], () => svc), null, "off every board, and its parent too: nothing");
  assert.equal((await deckJiraOf(PARENT, ["legal"], () => svc))!.subs.length, 2, "a board ticket reads as before");
});

const step = (id: string, depends_on: string[]): PlanStep => ({ id, title: id, subtask: SELF, changes: [], depends_on, criteria: ["ok"], size: { est: "S" } }) as PlanStep;
const PLAN = { key: SELF, revision: 1, status: "approved", written: "", summary: "", steps: [step("S1", []), step("S2", ["S1"]), step("S3", ["S1"])], design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: "", revision: 1, words: "yes" }, changes: [] } as Plan;
const DATES = { S1: { start: "2026-12-01", end: "2026-12-02", started: false }, S2: { start: "2026-12-03", end: "2026-12-07", started: false }, S3: { start: "2026-12-03", end: "2026-12-04", started: false } };
const box = (state: Box["state"]): Box => ({ state, word: state });

test("owed: a key on several change sets is one write, the first start to the last end, once every one not done is placed", () => {
  const states = { S1: box("ready"), S2: box("waiting"), S3: box("waiting") };
  const subs = [{ key: SELF, title: "", status: "To Do", open: true }];
  assert.deepEqual(owed(PLAN, states, { subs, dates: DATES }).write, [{ sub: SELF, step: "S1", start: "2026-12-01", end: "2026-12-07" }]);
  assert.deepEqual(owed(PLAN, states, { subs, dates: { S1: DATES.S1, S3: DATES.S3 } }).skip, [{ sub: SELF, why: "unplaced" }], "S2 unplaced: nothing yet");
  assert.deepEqual(owed(PLAN, { S1: box("done"), S2: box("done"), S3: box("done") }, { subs, dates: DATES }).skip, [{ sub: SELF, why: "done" }]);
});

test("AC-1: the dates write sets its own Target start and end once, never Due date; a second press writes nothing", async () => {
  const j = new StubJira(), svc = new Service(j as unknown as Client);
  let file = structuredClone(PLAN);
  const io = { read: () => structuredClone(file), save: (x: Plan) => { file = structuredClone(x); }, now: () => "2026-11-30T20:00:00.000Z",
    deck: async () => { const r = await deckJiraOf(SELF, ["legal"], () => svc); return r ? { deck: { subs: r.subs, dates: DATES }, states: { S1: box("ready"), S2: box("waiting"), S3: box("waiting") } } : null; },
    setDates: (sub: string, p: { start: string; end: string }) => svc.setSubtaskPlan(sub, p) };
  const c: Crew = { key: SELF, workers: [], log: [] };
  const r = await writeDates(c, io);
  assert.deepEqual(r.wrote, [SELF]);
  assert.deepEqual(j.writes, [{ key: SELF, fields: { [IDS.targetStart]: "2026-12-01", [IDS.targetEnd]: "2026-12-07" } }], "once, Target start and end only: no Due date");
  assert.deepEqual((await writeDates(c, io)).wrote, [], "nothing owed the second time");
  assert.equal(j.writes.length, 1);
});
