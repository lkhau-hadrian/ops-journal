// The service's writes and refusals, ported from LITT's pm/backend/tracker
// plan_test.go, status_test.go, create_test.go, children_test.go and
// comments_test.go (Hadrian-MTV/litt @ 19d4b1c), over one in-memory Jira.
// The refusals matter most: the token must never be pointed off the board.
import assert from "node:assert/strict";
import test from "node:test";
import { Client, JiraError, normalize, Unauthorized, type Issue, type Transition } from "../jira.ts";
import { BOARD_LABEL, Refused, Service } from "../service.ts";
import { DEFAULT_FIELD_IDS as IDS, GENERAL_ID } from "../task.ts";

const today = Date.UTC(2026, 9, 12, 15);
const mk = (key: string, cat: string, more: Record<string, unknown> = {}): Issue =>
  normalize({ key, fields: { summary: "t", status: { name: cat, statusCategory: { key: cat } }, created: "2026-10-06T00:00:00.000+0000", updated: "2026-10-06T00:00:00.000+0000", ...more } as never });

/** A Jira that records every write and answers from a map of issues. Methods stand in for Client's. */
class FakeJira {
  issues = new Map<string, Issue>();
  board: string[] = [];
  editable: Record<string, boolean> = { duedate: true };
  updates: Record<string, Record<string, unknown>> = {};
  transitionsList: Transition[] = [];
  moved: string[] = []; ranked: string[] = []; created: string[] = []; deleted: string[] = []; added: string[] = [];
  searchErr: unknown = null; searches = 0;
  stripTheme = false; rejectUser = false;

  add(is: Issue, onBoard = true) { this.issues.set(is.key, is); if (onBoard) this.board.push(is.key); return this; }
  browseURL(k: string) { return `https://jira/browse/${k}`; }
  async search(jql: string): Promise<Issue[]> {
    if (jql.startsWith("key in (")) return [...this.issues.values()].filter((i) => jql.includes(i.key + ",") || jql.includes(i.key + ")"));
    this.searches++;
    if (this.searchErr) throw this.searchErr;
    return this.board.map((k) => this.issues.get(k)!).filter(Boolean);
  }
  async get(key: string): Promise<Issue> {
    if (this.deleted.includes(key) || !this.issues.has(key)) throw new JiraError(404, "jira GET: HTTP 404: Issue Does Not Exist");
    const is = structuredClone(this.issues.get(key)!);
    Object.assign(is.fields, this.updates[key] ?? {});
    if (this.stripTheme && is.fields.labels) is.fields.labels = is.fields.labels.filter((l) => !l.startsWith("pm-theme-"));
    return is;
  }
  async editableFields() { return this.editable; }
  async updateFields(key: string, fields: Record<string, unknown>) {
    if (this.rejectUser && "assignee" in fields) throw new Error("HTTP 400: user does not exist");
    this.updates[key] = { ...this.updates[key], ...fields }; // merge, as Jira does
    if (this.stripTheme && Array.isArray(fields.labels) && (fields.labels as string[]).length === 2 && (fields.labels as string[])[0] === BOARD_LABEL) {
      // the automation fires once, after the first edit
    } else if (Array.isArray(fields.labels)) this.stripTheme = false;
  }
  async createRequest(rt: { serviceDesk: string; requestType: string }, summary: string, description: string, onBehalf: string) {
    this.created.push(`${rt.serviceDesk}/${rt.requestType}|${onBehalf}|${summary}|${description}`);
    this.add(mk("ENTAPPS-900", "new", { labels: [BOARD_LABEL] }), false);
    return "ENTAPPS-900";
  }
  async transitions() { return this.transitionsList; }
  async transition(key: string, id: string) {
    this.moved.push(`${key}→${id}`);
    const to = this.transitionsList.find((t) => t.id === id)!;
    this.issues.get(key)!.fields.status = { name: to.to.name, statusCategory: { key: to.to.statusCategory.key } };
  }
  async rank(key: string, anchor: string, before: boolean) { this.ranked.push(`${key} ${before ? "before" : "after"} ${anchor}`); }
  async assignableUsers() { return [{ name: "greg@x", displayName: "Greg" }, { name: "monica@hadrian.co", displayName: "Monica Callas" }]; }
  filed: Record<string, unknown>[] = [];
  async createIssue(fields: Record<string, unknown>) {
    this.filed.push(fields);
    this.add(mk("ENTAPPS-950", "new", { issuetype: { name: "Epic", subtask: false }, labels: fields.labels as string[] }), false);
    return "ENTAPPS-950";
  }
  async createSubtask(_p: string, parent: string, _t: string, summary: string, labels: string[], assignee: string) {
    if (assignee === "ghost@x") throw new Error("HTTP 400: user does not exist");
    this.created.push(`${parent}|${summary}|${labels.join(",")}|${assignee}`);
    return "ENTAPPS-300";
  }
  async deleteIssue(key: string) { this.deleted.push(key); }
  async comments() { return [{ id: "1", author: { name: "g", displayName: "Greg Harezlak" }, body: "see https://x", renderedBody: `<p>see <a href="https://x">https://x</a></p>`, created: "2026-10-06T00:00:00.000+0000", updated: "2026-10-06T00:00:00.000+0000" }]; }
  async addComment(key: string, body: string) { this.added.push(`${key}|${body}`); return { id: "9", author: { name: "l", displayName: "Lannon Khau" }, body, renderedBody: `<p>${body}</p>`, created: "2026-10-06T00:00:00.000+0000", updated: "2026-10-06T00:00:00.000+0000" }; }
}

const tr = (id: string, name: string, cat: string): Transition => ({ id, to: { name, statusCategory: { key: cat } } });
function svc(j: FakeJira) { const s = new Service(j as unknown as Client); s.now = () => today; s.settleMs = 0; return s; }
const open = () => new FakeJira().add(mk("ENTAPPS-77", "indeterminate")).add(mk("ENTAPPS-82", "done"));

test("board: cached, then served stale with a reason when Jira fails", async () => {
  const j = open(); const s = svc(j); let now = today; s.now = () => now;
  await s.board(); await s.board();
  assert.equal(j.searches, 1);
  now += 60_000; j.searchErr = new Unauthorized();
  assert.equal((await s.board()).stale, false, "past its minute, the last board at once; the refetch runs behind it");
  await new Promise((r) => setTimeout(r, 0));
  const b = await s.board();
  assert.deepEqual([b.stale, b.error, b.tasks.length, j.searches], [true, "Jira token rejected — it may have expired", 2, 2]);
});

test("board: a first-load failure is an error", async () => {
  const j = open(); j.searchErr = new Error("dial tcp: timeout");
  await assert.rejects(svc(j).board());
});

test("board: theme order, then Jira rank, unlabelled under General, all eight themes listed", async () => {
  const j = new FakeJira()
    .add(mk("A-1", "new", { duedate: "2026-11-01" }))
    .add(mk("A-2", "new", { labels: ["pm-theme-3"], duedate: "2026-11-01" }))
    .add(mk("A-3", "new", { labels: ["pm-theme-1"], [IDS.rank]: "0|i000b0:", duedate: "2026-10-15" }))
    .add(mk("A-4", "new", { labels: ["pm-theme-1"], [IDS.rank]: "0|i000a0:", duedate: "2026-11-01" }))
    .add(mk("A-5", "new", { issuetype: { name: "Sub-task", subtask: true } }));
  const b = await svc(j).board();
  assert.deepEqual(b.tasks.map((t) => t.key), ["A-4", "A-3", "A-2", "A-1"]); // sub-task A-5 never becomes a row
  assert.deepEqual(b.themes.map((t) => t.id), ["pm-theme-1", "pm-theme-2", "pm-theme-3", "pm-theme-4", "pm-theme-5", "pm-theme-6", "pm-theme-7", "pm-theme-8"]);
  assert.equal(b.tasks[3].theme, GENERAL_ID);
});

test("board: projects are the epics tickets link to, on the board or fetched by key, in rank order", async () => {
  const j = new FakeJira()
    .add(mk("E-1", "indeterminate", { issuetype: { name: "Epic", subtask: false }, [IDS.rank]: "0|b" }))
    .add(mk("E-2", "new", { issuetype: { name: "Epic", subtask: false }, [IDS.rank]: "0|a" }), false) // off the board's search
    .add(mk("A-1", "new", { [IDS.epicLink]: "E-1" }))
    .add(mk("A-2", "new", { [IDS.epicLink]: "E-2" }))
    .add(mk("A-3", "new"));
  const b = await svc(j).board();
  assert.deepEqual(b.epics.map((e) => [e.key, e.isEpic]), [["E-2", true], ["E-1", true]]);
  assert.deepEqual(b.tasks.map((t) => [t.key, t.epic]).sort(), [["A-1", "E-1"], ["A-2", "E-2"], ["A-3", ""], ["E-1", ""]]);
});

test("board: without its off-board epics it fails or serves the last full copy stale, never a partial board", async () => {
  const j = new FakeJira()
    .add(mk("E-2", "new", { issuetype: { name: "Epic", subtask: false } }), false)
    .add(mk("A-1", "new", { [IDS.epicLink]: "E-2" }));
  const realSearch = j.search.bind(j); let fail = true;
  j.search = async (jql: string) => { if (fail && jql.startsWith("key in (")) throw new Error("HTTP 503"); return realSearch(jql); };
  let now = today; const s = svc(j); s.now = () => now;
  await assert.rejects(s.board());
  fail = false;
  assert.deepEqual((await s.board()).epics.map((e) => e.key), ["E-2"]);
  now += 60_000; fail = true;
  await s.board(); await new Promise((r) => setTimeout(r, 0)); // served at once; the refetch fails behind it
  const b = await s.board();
  assert.deepEqual([b.stale, b.epics.map((e) => e.key)], [true, ["E-2"]]);
});

test("board: epics in rank order, unranked last", async () => {
  const ep = (k: string, rank?: string) => mk(k, "new", { issuetype: { name: "Epic", subtask: false }, ...(rank ? { [IDS.rank]: rank } : {}) });
  const j = new FakeJira().add(ep("E-1")).add(ep("E-2", "0|b")).add(ep("E-3", "0|a")).add(ep("E-4"));
  assert.deepEqual((await svc(j).board()).epics.map((e) => e.key), ["E-3", "E-2", "E-1", "E-4"]);
});

test("epic: sets the Epic Link and ranks; out of a project clears it; refuses what isn't ours", async () => {
  const j = new FakeJira()
    .add(mk("E-1", "indeterminate", { issuetype: { name: "Epic", subtask: false } }))
    .add(mk("A-1", "new", { [IDS.epicLink]: "E-1" }))
    .add(mk("A-2", "new"))
    .add(mk("X-9", "new"), false);
  const s = svc(j);
  await s.setEpic("A-2", { epic: "E-1", before: "A-1" });
  assert.deepEqual([j.updates["A-2"], j.ranked], [{ [IDS.epicLink]: "E-1" }, ["A-2 before A-1"]]);
  await s.setEpic("A-1", { epic: "" });
  assert.deepEqual(j.updates["A-1"], { [IDS.epicLink]: null });
  await s.setEpic("A-1", { epic: "", after: "A-2" }); // same project: only a rerank
  assert.equal(Object.keys(j.updates).length, 2);
  for (const bad of [["X-9", "E-1"], ["A-2", "NOPE-1"], ["E-1", "E-1"]] as const) await assert.rejects(s.setEpic(bad[0], { epic: bad[1] }), Refused);
});

test("project: files a Legal epic with Epic Name, the board label and its dates", async () => {
  const j = new FakeJira(); j.editable = { [IDS.targetStart]: true, [IDS.targetEnd]: true, duedate: true };
  const res = await svc(j).createProject({ title: "Contract repository", description: "why", start: "2026-11-02", end: "2026-11-30" });
  assert.equal(res.key, "ENTAPPS-950");
  assert.deepEqual(j.filed[0], { project: { key: "ENTAPPS" }, issuetype: { id: "10000" }, summary: "[Legal] Contract repository", [IDS.epicName]: "Contract repository", labels: [BOARD_LABEL], description: "why" });
  assert.deepEqual(j.updates["ENTAPPS-950"], { [IDS.targetStart]: "2026-11-02", [IDS.targetEnd]: "2026-11-30", duedate: "2026-11-30" });
  assert.equal(res.partial, undefined);
  assert.equal(res.task?.isEpic, true);
});

test("project: tags once, puts the board label back if automation drops it, refuses bad forms", async () => {
  const j = new FakeJira(); const s = svc(j);
  const realGet = j.get.bind(j); let dropped = false;
  j.get = async (k: string) => { const is = await realGet(k); if (k === "ENTAPPS-950" && !dropped) { dropped = true; is.fields.labels = ["keep-me"]; } return is; };
  await s.createProject({ title: "[Legal] Already tagged", description: "", start: "", end: "" });
  assert.equal(j.filed[0].summary, "[Legal] Already tagged");
  assert.deepEqual(j.updates["ENTAPPS-950"], { labels: ["keep-me", BOARD_LABEL] });
  for (const bad of [{ title: " " }, { title: "x", start: "2026-11-02" }, { title: "x", start: "2026-11-09", end: "2026-11-02" }, { title: "x", end: "soon" }])
    await assert.rejects(s.createProject({ description: "", start: "", end: "", ...bad }), Refused);
});

test("create: a ticket in a project gets its Epic Link; an unknown project is refused", async () => {
  const j = new FakeJira().add(mk("E-1", "indeterminate", { issuetype: { name: "Epic", subtask: false } }));
  const s = svc(j);
  await s.create("me@x", { title: "t", description: "", theme: "", epic: "E-1", priority: "", owner: "", start: "", end: "" });
  assert.equal(j.updates["ENTAPPS-900"][IDS.epicLink], "E-1");
  await assert.rejects(s.create("me@x", { title: "t", description: "", theme: "", epic: "NOPE-1", priority: "", owner: "", start: "", end: "" }), Refused);
});

test("plan: saves the end when the start isn't on the edit screen", async () => {
  const j = open();
  const res = await svc(j).setPlan("ENTAPPS-77", { start: "2026-10-14", end: "2026-10-30" });
  assert.deepEqual(j.updates["ENTAPPS-77"], { duedate: "2026-10-30" });
  assert.deepEqual(res.saved, ["end"]); assert.ok(res.skipped?.start);
});

test("plan: writes targets and due date when editable", async () => {
  const j = open(); j.editable = { duedate: true, [IDS.targetStart]: true, [IDS.targetEnd]: true };
  const res = await svc(j).setPlan("ENTAPPS-77", { start: "2026-10-14", end: "2026-10-30" });
  assert.deepEqual(j.updates["ENTAPPS-77"], { [IDS.targetStart]: "2026-10-14", [IDS.targetEnd]: "2026-10-30", duedate: "2026-10-30" });
  assert.deepEqual(res, { saved: ["start", "end"] });
});

test("plan: writes the Planned line when the targets are locked", async () => {
  const j = open(); j.editable = { duedate: true, description: true };
  j.issues.get("ENTAPPS-77")!.fields.description = "Include Steps 11-19";
  await svc(j).setPlan("ENTAPPS-77", { start: "2026-10-14", end: "2026-10-30" });
  assert.equal(j.updates["ENTAPPS-77"].description, "Planned: 2026-10-14 → 2026-10-30\n\nInclude Steps 11-19");
});

test("plan: due false (a roadmap's Approve, gh#195) writes the targets and never Due date", async () => {
  const j = open(); j.editable = { duedate: true, [IDS.targetStart]: true, [IDS.targetEnd]: true };
  const res = await svc(j).setPlan("ENTAPPS-77", { start: "2026-10-14", end: "2026-10-30" }, { due: false });
  assert.deepEqual(j.updates["ENTAPPS-77"], { [IDS.targetStart]: "2026-10-14", [IDS.targetEnd]: "2026-10-30" });
  assert.deepEqual(res, { saved: ["start", "end"] });
  // targets locked: the Planned line, still no Due date, and the result says the line took it
  const k = open(); k.editable = { duedate: true, description: true };
  const line = await svc(k).setPlan("ENTAPPS-77", { start: "2026-10-14", end: "2026-10-30" }, { due: false });
  assert.equal("duedate" in k.updates["ENTAPPS-77"], false);
  assert.deepEqual(line, { saved: ["start", "end"], line: true });
  // only Due date on the screen: nothing to write, and the end is said to be skipped
  const m = open();
  const none = await svc(m).setPlan("ENTAPPS-77", { start: "2026-10-14", end: "2026-10-30" }, { due: false });
  assert.deepEqual([m.updates["ENTAPPS-77"], none.saved, !!none.skipped?.end], [undefined, [], true]);
});

test("plan: refuses bad dates, done tickets and tickets off the board, before calling Jira", async () => {
  for (const [key, p] of [["ENTAPPS-77", { start: "2026-10-30", end: "2026-10-14" }], ["ENTAPPS-77", { start: "soon", end: "2026-10-14" }], ["ENTAPPS-82", { start: "2026-10-14", end: "2026-10-30" }], ["HR-1", { start: "2026-10-14", end: "2026-10-30" }]] as const) {
    const j = open();
    await assert.rejects(svc(j).setPlan(key, p), Refused);
    assert.deepEqual(j.updates, {});
  }
});

test("people: the EntApps team without the App Council", async () => {
  assert.deepEqual(await svc(open()).people(), [{ name: "greg@x", display: "Greg" }]);
});

test("update: assigns, starts and schedules, owner first", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-200", "new")); j.transitionsList = [tr("11", "In Progress", "indeterminate"), tr("21", "Done", "done")];
  const { task, plan } = await svc(j).update("ENTAPPS-200", { status: "inprogress", owner: "greg@x", end: "2026-10-30" });
  assert.deepEqual(j.updates["ENTAPPS-200"].assignee, { name: "greg@x" });
  assert.equal(j.updates["ENTAPPS-200"].duedate, "2026-10-30");
  assert.deepEqual(j.moved, ["ENTAPPS-200→11"]);
  assert.equal(task?.statusCategory, "inprogress");
  assert.deepEqual(plan?.saved, ["end"]);
});

test("update: a status it's already in is not an error; no transition is", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-200", "indeterminate")); j.transitionsList = [tr("31", "To Do", "new"), tr("41", "Done", "done")];
  await svc(j).update("ENTAPPS-200", { status: "inprogress" });
  assert.deepEqual(j.moved, []);
  j.transitionsList = [];
  await assert.rejects(svc(j).update("ENTAPPS-200", { status: "done" }), (e: Refused) => e.kind === "transition");
  await assert.rejects(svc(j).update("ENTAPPS-200", { status: "blocked" }), Refused);
  await assert.rejects(svc(j).update("HR-1", { status: "done" }), Refused);
});

test("update: unassign sends an explicit null", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-200", "new"));
  await svc(j).update("ENTAPPS-200", { owner: "" });
  assert.ok("assignee" in j.updates["ENTAPPS-200"]); assert.equal(j.updates["ENTAPPS-200"].assignee, null);
});

test("update: mark done saves the dates before the status flips", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-200", "indeterminate")); j.transitionsList = [tr("31", "To Do", "new"), tr("41", "Done", "done")];
  const { task } = await svc(j).update("ENTAPPS-200", { status: "done", end: "2026-10-12" });
  assert.deepEqual([j.moved, task?.statusCategory, j.updates["ENTAPPS-200"].duedate], [["ENTAPPS-200→41"], "done", "2026-10-12"]);
});

test("update: reopen picks the in-progress transition and still takes the dates", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-200", "done")); j.transitionsList = [tr("51", "Reopen", "new"), tr("61", "Reopen and start progress", "indeterminate")];
  const s = svc(j); await s.board();
  const { task } = await s.update("ENTAPPS-200", { status: "inprogress", end: "2026-10-20" });
  assert.deepEqual([j.moved, task?.statusCategory, j.updates["ENTAPPS-200"].duedate], [["ENTAPPS-200→61"], "inprogress", "2026-10-20"]);
});

test("update: a sub-task of a board ticket can be ticked", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-200", "new")).add(mk("ENTAPPS-201", "new", { parent: { key: "ENTAPPS-200" } }), false);
  j.transitionsList = [tr("21", "Done", "done")];
  await svc(j).update("ENTAPPS-201", { status: "done" });
  assert.deepEqual(j.moved, ["ENTAPPS-201→21"]);
});

test("create: files through portal 18 as the caller, then labels, prioritises, assigns and dates in one edit", async () => {
  const j = new FakeJira();
  const res = await svc(j).create("christen@hadrian.co", { title: "  Ironclad intake form ", description: "why", theme: "pm-theme-2", priority: "P2", owner: "lannon.khau@hadrian.co", start: "", end: "2026-10-30" });
  assert.deepEqual(j.created, ["18/484|christen@hadrian.co|Ironclad intake form|why"]);
  const up = j.updates["ENTAPPS-900"];
  assert.deepEqual(up.labels, [BOARD_LABEL, "pm-theme-2"]);
  assert.deepEqual([up.duedate, up.priority, up.assignee], ["2026-10-30", { name: "P2" }, { name: "lannon.khau@hadrian.co" }]);
  assert.deepEqual([res.key, res.task?.theme, res.partial], ["ENTAPPS-900", "pm-theme-2", undefined]);
});

test("create: an owner Jira rejects is dropped and reported; the ticket stays", async () => {
  const j = new FakeJira(); j.rejectUser = true;
  const res = await svc(j).create("me@x", { title: "t", description: "", theme: "pm-theme-1", priority: "", owner: "nobody@x", start: "", end: "" });
  assert.ok(!("assignee" in j.updates["ENTAPPS-900"])); assert.ok(j.updates["ENTAPPS-900"].labels);
  assert.deepEqual(res.partial, ["owner"]);
});

test("create: refuses bad forms before filing anything", async () => {
  const base = { description: "", theme: "", priority: "" as const, owner: "", start: "", end: "" };
  for (const req of [{ title: "   " }, { title: "x".repeat(251) }, { title: "t", theme: "pm-theme-9" }, { title: "t", priority: "urgent" }, { title: "t", start: "2026-10-30", end: "2026-10-20" }, { title: "t", start: "2026-10-20" }, { title: "t", end: "soon" }]) {
    const j = new FakeJira();
    await assert.rejects(svc(j).create("me@x", { ...base, ...req } as never), Refused, JSON.stringify(req));
    assert.deepEqual(j.created, []);
  }
});

test("move: swaps only the theme label, ranks beside the neighbour; '' means General", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-200", "new", { labels: [BOARD_LABEL, "keep-me", "pm-theme-2"] })).add(mk("ENTAPPS-201", "new"));
  const s = svc(j);
  await s.setTheme("ENTAPPS-200", { theme: "pm-theme-5", before: "ENTAPPS-201" });
  assert.deepEqual(j.updates["ENTAPPS-200"].labels, [BOARD_LABEL, "keep-me", "pm-theme-5"]);
  assert.deepEqual(j.ranked, ["ENTAPPS-200 before ENTAPPS-201"]);
  await s.setTheme("ENTAPPS-200", { theme: "", after: "ENTAPPS-201" });
  assert.deepEqual(j.updates["ENTAPPS-200"].labels, [BOARD_LABEL, "keep-me", GENERAL_ID]);
  for (const [key, req] of [["ENTAPPS-200", { theme: "pm-theme-9" }], ["HR-1", { theme: "pm-theme-1" }], ["ENTAPPS-200", { theme: "pm-theme-1", before: "HR-1" }], ["ENTAPPS-200", { theme: "pm-theme-1", before: "ENTAPPS-201", after: "ENTAPPS-201" }]] as const) {
    await assert.rejects(s.setTheme(key, req), Refused);
  }
});

test("move: the same theme only reranks", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-200", "new", { labels: [BOARD_LABEL, "keep-me", "pm-theme-2"] })).add(mk("ENTAPPS-201", "new"));
  await svc(j).setTheme("ENTAPPS-200", { theme: "pm-theme-2", after: "ENTAPPS-201" });
  assert.equal(j.updates["ENTAPPS-200"], undefined);
  assert.deepEqual(j.ranked, ["ENTAPPS-200 after ENTAPPS-201"]);
});

function family() {
  const kid = (key: string, title: string, cat: string, labels: string[] = []) =>
    mk(key, cat, { summary: title, labels, parent: { key: "ENTAPPS-200" }, assignee: { name: "g", displayName: "Greg Harezlak" }, attachment: [{ id: "1", filename: "spec.docx", size: 10, mimeType: "", content: "", author: { name: "g", displayName: "Greg" }, created: "2026-10-06T00:00:00.000+0000" }] });
  const kids = [kid("ENTAPPS-201", "Build the thing", "new"), kid("ENTAPPS-202", "Christen signs off wording", "done", ["requirement"]), kid("ENTAPPS-203", "Legal provides template", "new", ["requirement"])];
  const j = new FakeJira().add(mk("ENTAPPS-200", "new", { subtasks: kids.map((k) => ({ key: k.key, fields: { summary: k.fields.summary, status: k.fields.status } })) }));
  for (const k of kids) j.add(k, false);
  return j;
}

test("detail: requirements first, counted, each with owner and file count", async () => {
  const d = await svc(family()).detail("ENTAPPS-200");
  assert.deepEqual([d.met, d.total], [1, 2]);
  assert.deepEqual(d.children.map((c) => c.requirement), [true, true, false]);
  assert.deepEqual([d.children[0].owner, d.children[0].files], ["Greg Harezlak", 1]);
});

test("sub-tasks: no board label, the adder owns it when the parent has no owner, unknown users fall back to unassigned", async () => {
  const j = family(); const s = svc(j);
  const c = await s.addChild("ENTAPPS-200", "  Legal provides NDA template ", true, "me@x");
  assert.deepEqual([c.key, c.requirement, j.created[0]], ["ENTAPPS-300", true, "ENTAPPS-200|Legal provides NDA template|requirement|me@x"]);
  await s.addChild("ENTAPPS-200", "From the stub", false, "ghost@x");
  assert.equal(j.created[1], "ENTAPPS-200|From the stub||");
  await assert.rejects(s.addChild("ENTAPPS-200", "  ", false, "me@x"), Refused);
  await assert.rejects(s.addChild("HR-1", "x", false, "me@x"), Refused);
});

test("sub-tasks: inherit the parent's owner", async () => {
  const j = family(); j.issues.get("ENTAPPS-200")!.fields.assignee = { name: "lannon@x", displayName: "Lannon Khau" };
  const c = await svc(j).addChild("ENTAPPS-200", "Row explainers", false, "christen@x");
  assert.equal(c.owner, "Lannon Khau"); assert.ok(j.created[0].endsWith("|lannon@x"));
});

test("sub-tasks: flipping kind keeps other labels; rename trims", async () => {
  const j = family(); j.issues.get("ENTAPPS-201")!.fields.labels = ["keep-me"]; const s = svc(j);
  await s.editChild("ENTAPPS-201", { requirement: true });
  assert.deepEqual(j.updates["ENTAPPS-201"].labels, ["keep-me", "requirement"]);
  await s.editChild("ENTAPPS-202", { requirement: false });
  assert.deepEqual(j.updates["ENTAPPS-202"].labels, []);
  await s.editChild("ENTAPPS-201", { title: "  Renamed  " });
  assert.equal(j.updates["ENTAPPS-201"].summary, "Renamed");
});

test("delete: a sub-task only through the child route, a ticket only through the task route", async () => {
  const j = family(); const s = svc(j);
  await assert.rejects(s.deleteChild("ENTAPPS-200"), Refused);
  await assert.rejects(s.deleteTask("ENTAPPS-201"), Refused);
  await assert.rejects(s.deleteTask("HR-1"), Refused);
  await s.deleteChild("ENTAPPS-201");
  assert.deepEqual(j.deleted, ["ENTAPPS-201"]);
});

test("delete: a deleted ticket stays off the board while Jira's search lags", async () => {
  const j = family(); const s = svc(j); let now = today; s.now = () => now;
  assert.equal((await s.board()).tasks.length, 1);
  await s.deleteTask("ENTAPPS-200");
  assert.equal((await s.board()).tasks.length, 0); // the fake search still returns it
  now += 3 * 60_000; s.invalidate();
  assert.equal((await s.board()).tasks.length, 1);
});

test("comments: rendered, refused off the board, posted trimmed", async () => {
  const j = open(); const s = svc(j);
  const got = await s.comments("ENTAPPS-77");
  assert.equal(got[0].author, "Greg Harezlak"); assert.ok(got[0].html.includes("<a href"));
  await assert.rejects(s.comments("HR-1"), Refused);
  await assert.rejects(s.addComment("HR-1", "hi"), Refused);
  await assert.rejects(s.addComment("ENTAPPS-77", "   "), Refused);
  const out = await s.addComment("ENTAPPS-77", "  Looks good, ship it  ");
  assert.deepEqual([j.added, out.html], [["ENTAPPS-77|Looks good, ship it"], "<p>Looks good, ship it</p>"]);
});

// ── People Ops: one list, no theme labels ───────────────────────────────────
import { PEOPLE_OPS_JQL, PEOPLE_OPS_THEMES } from "../service.ts";
function people(j: FakeJira) { const s = svc(j); s.jql = PEOPLE_OPS_JQL; s.themes = PEOPLE_OPS_THEMES; s.titleTag = "[People Ops] - "; return s; }

test("people ops: one group, whatever labels a ticket carries, and no theme flag", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-98", "indeterminate", { labels: [BOARD_LABEL, "pm-theme-1", "pm-theme-2"] })).add(mk("ENTAPPS-19", "indeterminate"));
  const b = await people(j).board();
  assert.deepEqual(b.themes.map((t) => t.name), ["People Ops"]);
  assert.deepEqual(b.tasks.map((t) => t.theme), ["", ""]);
  assert.ok(!(b.tasks[0].missing ?? []).includes("one theme only"));
});

test("people ops: a new ticket is tagged [People Ops] and gets the board label only", async () => {
  const j = new FakeJira();
  const res = await people(j).create("me@x", { title: "LMS: filter archived courses", description: "", theme: "", priority: "", owner: "", start: "", end: "" });
  assert.equal(j.created[0], "18/484|me@x|[People Ops] - LMS: filter archived courses|");
  assert.deepEqual(j.updates["ENTAPPS-900"].labels, [BOARD_LABEL]);
  assert.equal(res.task?.theme, "");
});

test("people ops: a title that already carries the tag isn't tagged twice; a theme is refused", async () => {
  const j = new FakeJira(); const s = people(j);
  await s.create("me@x", { title: "[People Ops] - Kylie sign-off", description: "", theme: "", priority: "", owner: "", start: "", end: "" });
  assert.equal(j.created[0], "18/484|me@x|[People Ops] - Kylie sign-off|");
  await assert.rejects(s.create("me@x", { title: "t", description: "", theme: "pm-theme-1", priority: "", owner: "", start: "", end: "" }), Refused);
});

test("people ops: dragging a row only reranks; labels are never touched", async () => {
  const j = new FakeJira().add(mk("ENTAPPS-98", "new", { labels: [BOARD_LABEL, "keep-me"] })).add(mk("ENTAPPS-19", "new"));
  await people(j).setTheme("ENTAPPS-98", { theme: "", before: "ENTAPPS-19" });
  assert.equal(j.updates["ENTAPPS-98"], undefined);
  assert.deepEqual(j.ranked, ["ENTAPPS-98 before ENTAPPS-19"]);
});

test("people ops JQL: green board work only, never Recruiting or Nexus", () => {
  assert.match(PEOPLE_OPS_JQL, /labels = "feature-req-entapps"/);
  assert.match(PEOPLE_OPS_JQL, /summary !~ "Recruiting"/);
  assert.match(PEOPLE_OPS_JQL, /summary !~ "Nexus"/);
  assert.match(PEOPLE_OPS_JQL, /subTaskIssueTypes/);
});

// ── departments by label: every department page is a slice of the one board ─────────────
import { departmentsOnBoard as _unused } from "../service.ts";
void _unused;
test("a department's page keeps only its own tickets: by title tag, else a department label; Legal keeps its markers", async () => {
  const j = new FakeJira();
  const add = (key: string, summary: string, labels: string[] = [], components: string[] = []) =>
    j.add(normalize({ key, fields: { summary, labels: ["feature-req-entapps", ...labels], components: components.map((name) => ({ name })), issuetype: { name: "Task", subtask: false }, status: { name: "To Do", statusCategory: { key: "new" } } } } as never));
  add("E-1", "[Finance] - AP Shared Inbox", ["finance"]);
  add("E-2", "[People Ops] - Manager PTO");
  add("E-3", "[QM] Web UI refetch");
  add("E-4", "Clause library", ["pm-theme-1"]);
  add("E-5", "NDA wording", [], ["Internal Legal Ops"]);
  add("E-6", "[Legal] Intake");
  add("E-7", "Untagged and unlabelled");
  const board = async (dept: string) => { const s = svc(j); s.dept = dept; s.themes = { themes: [{ id: "", name: dept, summary: "" }], generalId: "", labelled: false }; return (await s.board()).tasks.map((t) => t.key); };
  assert.deepEqual(await board("finance"), ["E-1"]);
  assert.deepEqual(await board("people-ops"), ["E-2"]);
  assert.deepEqual(await board("qm"), ["E-3"], "a found department's own board");
  assert.deepEqual((await board("legal")).sort(), ["E-4", "E-5", "E-6"], "Legal: its tag, its theme labels, its components");
  assert.deepEqual(await board("entapps"), [], "a ticket that names no department isn't anyone's");
});

test("the departments' pages share one board search when they load together", async () => {
  const j = new FakeJira();
  j.add(normalize({ key: "S-1", fields: { summary: "[Finance] - AP", labels: ["feature-req-entapps"], issuetype: { name: "Task", subtask: false }, status: { name: "To Do", statusCategory: { key: "new" } } } } as never));
  j.add(normalize({ key: "S-2", fields: { summary: "[QM] Web UI", labels: ["feature-req-entapps"], issuetype: { name: "Task", subtask: false }, status: { name: "To Do", statusCategory: { key: "new" } } } } as never));
  const one = (dept: string) => { const s = svc(j); s.dept = dept; s.themes = { themes: [{ id: "", name: dept, summary: "" }], generalId: "", labelled: false }; return s; };
  const before = j.searches;
  const [a, b, c] = await Promise.all([one("finance").board(), one("qm").board(), one("legal").board()]);
  assert.deepEqual([a.tasks.map((t) => t.key), b.tasks.map((t) => t.key), c.tasks.length], [["S-1"], ["S-2"], 0]);
  assert.equal(j.searches - before, 1, "three departments, one search");
  const s = one("finance"); s.invalidate();
  await s.board();
  assert.equal(j.searches - before, 2, "an edit's invalidate makes the next load search again");
});

// ── ordering a project's tickets: a Jira Blocks link, same project only, never a circle ──
test("order: then waits on first, both in one project; a repeat does nothing; a circle or another project is refused", async () => {
  const j = new FakeJira();
  const links: [string, string][] = [];
  (j as unknown as { linkBlocks: (a: string, b: string) => Promise<void> }).linkBlocks = async (a, b) => { links.push([a, b]); };
  const add = (key: string, epic: string, blockedBy: string[] = [], done = false) =>
    j.add(mk(key, done ? "done" : "new", { summary: `[Finance] - ${key}`, labels: ["feature-req-entapps"], issuetype: { name: "Task", subtask: false },
      [IDS.epicLink]: epic, issuelinks: blockedBy.map((k) => ({ type: { name: "Blocks" }, inwardIssue: { key: k } })) }));
  add("O-365", "O-364"); add("O-366", "O-364", ["O-365"]); add("O-367", "O-364"); add("O-900", "O-999"); add("O-901", "O-364", [], true);
  const s = svc(j); s.dept = "finance"; s.themes = { themes: [{ id: "", name: "Finance", summary: "" }], generalId: "", labelled: false };
  const b = await s.board();
  assert.deepEqual(b.tasks.find((t) => t.key === "O-366")!.blockedBy, ["O-365"], "the board reads Blocks links");
  assert.deepEqual(await s.order("O-366", "O-367").then((r) => r.linked), true);
  assert.deepEqual(links, [["O-366", "O-367"]]);
  assert.equal((await s.order("O-365", "O-366")).linked, false, "already linked: nothing written");
  await assert.rejects(s.order("O-366", "O-365"), /circle/, "365 → 366 exists, so 366 → 365 would loop");
  await assert.rejects(s.order("O-365", "O-900"), /same project/);
  await assert.rejects(s.order("O-365", "O-901"), /done/);
  assert.equal(links.length, 1, "nothing refused was written");
});
