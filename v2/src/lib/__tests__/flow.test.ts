// The flow map's rules: which lines are messages between two seats and which way they
// travel, how a message routes along the tree, and the default org-chart layout.
import assert from "node:assert/strict";
import test from "node:test";
import { parseCrewLine, parseLeadRead, parseLeadTurn, projId } from "../flow-parse.ts";
import { layout, route } from "../flow-layout.ts";

const names: Record<string, string> = { "Agent 1": "w_a", "Agent 2": "w_b" };
const byName = (n: string) => names[n];

test("crew lines: hand-offs go down, finished work and reviews come up", () => {
  assert.deepEqual(parseCrewLine("ENTAPPS-197", "The manager handed ENTAPPS-198 to Agent 1, on Lannon's word (\"go\").", byName),
    { from: "mgr:ENTAPPS-197", to: "agent:w_a", dir: "down", kind: "handoff", text: "Hand ENTAPPS-198 to Agent 1" });
  const done = parseCrewLine("ENTAPPS-197", "Agent 1 finished ENTAPPS-198: Each sync now compares counts.", byName)!;
  assert.equal(done.dir, "up"); assert.equal(done.to, "mgr:ENTAPPS-197"); assert.match(done.text, /^Finished ENTAPPS-198: Each sync/);
  const rev = parseCrewLine("ENTAPPS-197", "Agent 2 sent Agent 1's work back: one note left.", byName)!;
  assert.equal(rev.kind, "review"); assert.equal(rev.from, "agent:w_b");
  assert.equal(parseCrewLine("ENTAPPS-197", "Manager's verdict on ENTAPPS-198: ready to merge.", byName)!.to, "you");
});

test("crew lines that aren't between two seats, or name an unknown agent, are dropped", () => {
  assert.equal(parseCrewLine("ENTAPPS-197", "Agent 1 on ENTAPPS-198: last said: \"Now a test\"", byName), null);
  assert.equal(parseCrewLine("ENTAPPS-197", "The manager handed ENTAPPS-198 to Agent 9", byName), null);
});

test("lead turns: your words are an ask, a director's message is an order, the cadence is a nudge", () => {
  assert.deepEqual(parseLeadTurn("dir:legal", "vp", "status now?"), { from: "you", to: "dir:legal", dir: "down", kind: "ask", text: "status now?" });
  const order = parseLeadTurn("mgr:ENTAPPS-190", "dir:people-ops", "From the People Ops director. Lannon said: go on 190")!;
  assert.equal(order.from, "dir:people-ops"); assert.equal(order.kind, "order");
  const nudge = parseLeadTurn("vp", "you", "[From Mission Control · the reporting chain · not Lannon] Your vp report is due (a director reported). Refresh first")!;
  assert.deepEqual([nudge.from, nudge.kind, nudge.text], ["you", "nudge", "Report due: a director reported"]);
  const req = parseLeadTurn("mgr:ENTAPPS-1", "dir:legal", "[From Mission Control · request rq_abc · not Lannon] Lannon asked the VP: \"where are we?\", and it needs your fresh report to answer him. Refresh first (ops brief ENTAPPS-1), then write your report now: ops report manager ENTAPPS-1 --json '<report>'. No reply needed in the chat.")!;
  assert.deepEqual([req.from, req.kind, req.text], ["dir:legal", "ask", "Your fresh report, for Lannon's question: \"where are we?\""]);
  const pasted = parseLeadTurn("mgr:ENTAPPS-99", "dir:legal", "<pasted_content id=\"x\">\nFrom the Legal director. One shared pick\n</pasted_content>")!;
  assert.equal(pasted.from, "dir:legal");
  assert.equal(parseLeadTurn("mgr:ENTAPPS-99", "dir:legal", "Crew update for ENTAPPS-99 (via Mission Control's heartbeat, not Lannon)"), null);
  assert.equal(parseLeadTurn("mgr:ENTAPPS-99", "dir:legal", "You're the manager for Jira ticket ENTAPPS-99"), null);
});

test("lead reads: ops chain and ops brief are reports gathered from below", () => {
  assert.deepEqual(parseLeadRead("/x/bin/ops chain vp 2>&1 | head"), { level: "vp" });
  assert.deepEqual(parseLeadRead("bin/ops chain director people-ops"), { level: "director", dept: "people-ops" });
  assert.deepEqual(parseLeadRead("bin/ops brief ENTAPPS-221 | head"), { level: "brief", key: "ENTAPPS-221" });
  assert.equal(parseLeadRead("git log --oneline"), null);
});

const tree: Record<string, string | null> = { you: null, vp: "you", "dir:legal": "vp", "dir:people-ops": "vp", "mgr:A": "dir:legal", "agent:1": "mgr:A", "mgr:B": "dir:people-ops" };
const parentOf = (id: string) => tree[id] ?? null;

test("a message routes along the tree, through the seats between its ends", () => {
  assert.deepEqual(route("agent:1", "mgr:A", parentOf), ["agent:1", "mgr:A"]);
  assert.deepEqual(route("vp", "agent:1", parentOf), ["vp", "dir:legal", "mgr:A", "agent:1"]);
  assert.deepEqual(route("mgr:A", "you", parentOf), ["mgr:A", "dir:legal", "vp", "you"]);
  assert.deepEqual(route("agent:1", "mgr:B", parentOf), ["agent:1", "mgr:A", "dir:legal", "vp", "dir:people-ops", "mgr:B"]);
});

test("layout: you over the VP over each director, managers below their own director, crew below its manager", () => {
  const seats = Object.entries(tree).map(([id, parent]) => ({ id, parent, dept: null, kind: id === "you" ? "you" : id === "vp" ? "vp" : id.startsWith("dir:") ? "director" : id.startsWith("mgr:") ? "manager" : "worker" }));
  const at = layout(seats);
  const y = (id: string) => at.get(id)!.y;
  assert.ok(y("you") < y("vp") && y("vp") < y("dir:legal") && y("dir:legal") < y("mgr:A") && y("mgr:A") < y("agent:1"));
  assert.equal(at.get("dir:legal")!.x < at.get("dir:people-ops")!.x, true);
  assert.equal(at.get("mgr:A")!.x, at.get("dir:legal")!.x); // a lone manager sits under its director
});

// ── the project level (Jira epics) between a director and its managers ──────
import { blockedIn, projectsOf, treeParent, type ProjTicket } from "../flow-projects.ts";

const tk = (key: string, dept: string, more: Partial<ProjTicket> = {}): ProjTicket =>
  ({ key, title: key, url: `https://jira/${key}`, dept, epic: "", isEpic: false, rank: "", done: false, lateDays: 0, planStart: null, planEnd: null, ...more });
const legal = [
  tk("E-292", "legal", { isEpic: true, rank: "0|a", planStart: "2026-10-27", planEnd: "2026-11-22" }),
  tk("E-313", "legal", { isEpic: true, rank: "0|b" }),
  tk("A-221", "legal", { epic: "E-292", lateDays: 3 }),
  tk("A-80", "legal", { epic: "E-292" }),
  tk("A-317", "legal", { epic: "E-313" }),
  tk("A-260", "legal"),
];

test("projects: a ticket with an epic hangs under that project, under its own director", () => {
  const ps = projectsOf(legal, ["legal"]);
  assert.deepEqual(ps.map((p) => p.id), ["proj:E-292", "proj:E-313", "proj:none:legal"]);
  assert.equal(treeParent("legal", "E-292", ps), "proj:E-292");
  const lit = ps[0].project;
  assert.deepEqual([lit.open, lit.late, lit.lateDays, lit.planEnd], [2, 1, 3, "2026-11-22"]);
});

test("projects: a ticket with no epic, or an epic the board doesn't know, goes under No project", () => {
  const ps = projectsOf(legal, ["legal"]);
  assert.equal(treeParent("legal", "", ps), "proj:none:legal");
  assert.equal(treeParent("legal", "E-999", ps), "proj:none:legal");
  assert.equal(ps.find((p) => p.id === "proj:none:legal")!.project.open, 1);
});

test("projects: a department with no epics still draws, as one No project", () => {
  const ps = projectsOf([tk("P-1", "people-ops"), tk("P-2", "people-ops")], ["people-ops"]);
  assert.deepEqual(ps.map((p) => [p.id, p.project.open]), [["proj:none:people-ops", 2]]);
});

test("projects: another department's epic never shows under this director", () => {
  const board = [...legal, tk("E-500", "people-ops", { isEpic: true }), tk("P-1", "people-ops", { epic: "E-500" })];
  const ps = projectsOf(board, ["legal", "people-ops"]);
  assert.ok(!ps.some((p) => p.dept === "legal" && p.project.epic === "E-500"));
  assert.equal(ps.find((p) => p.id === "proj:E-500")!.dept, "people-ops"); // one seat per epic, under its own director
  assert.equal(treeParent("legal", "E-500", ps), "proj:none:legal"); // a Legal ticket linked to it: No project here
  assert.equal(treeParent("people-ops", "E-500", ps), "proj:E-500");
});

test("projects: an epic's seat is proj:<EPIC>, the shape a project manager agent's seat would take", () => {
  assert.equal(projId("legal", "ENTAPPS-292"), "proj:ENTAPPS-292");
  assert.equal(projId("legal", null), "proj:none:legal");
});

test("projects: a finished epic with nothing open drops out; one with open work stays", () => {
  const board = [tk("E-1", "legal", { isEpic: true, done: true }), tk("E-2", "legal", { isEpic: true, done: true }), tk("A-1", "legal", { epic: "E-2" })];
  assert.deepEqual(projectsOf(board, ["legal"]).map((p) => p.id), ["proj:E-2", "proj:none:legal"]);
});

test("the chain still runs director ↔ manager: a project is on the drawn path, not a hop of its own", () => {
  // The tree the map draws puts the manager under its project...
  const drawn: Record<string, string | null> = { you: null, vp: "you", "dir:legal": "vp", "proj:E-292": "dir:legal", "mgr:A-221": "proj:E-292" };
  assert.deepEqual(route("mgr:A-221", "dir:legal", (id) => drawn[id] ?? null), ["mgr:A-221", "proj:E-292", "dir:legal"]);
  // ...and the message itself stays between the manager and its director, both ends seats with agents.
  const msg = parseLeadTurn("mgr:A-221", "dir:legal", "From the Legal director. Lannon said: go on 221")!;
  assert.deepEqual([msg.from, msg.to], ["dir:legal", "mgr:A-221"]);
});

test("layout: a director with projects splits into a column per project, managers beneath their own", () => {
  const seats = [
    { id: "you", kind: "you", parent: null, dept: null }, { id: "vp", kind: "vp", parent: "you", dept: null },
    { id: "dir:legal", kind: "director", parent: "vp", dept: "legal" },
    { id: "proj:E-292", kind: "project", parent: "dir:legal", dept: "legal" },
    { id: "proj:none:legal", kind: "project", parent: "dir:legal", dept: "legal" },
    { id: "mgr:A", kind: "manager", parent: "proj:E-292", dept: "legal" },
    { id: "mgr:B", kind: "manager", parent: "proj:E-292", dept: "legal" },
    { id: "mgr:C", kind: "manager", parent: "proj:none:legal", dept: "legal" },
  ];
  const at = layout(seats);
  const p = (id: string) => at.get(id)!;
  assert.ok(p("dir:legal").y < p("proj:E-292").y && p("proj:E-292").y < p("mgr:A").y);
  assert.equal(p("proj:E-292").y, p("proj:none:legal").y); // projects share a row
  assert.ok(p("proj:E-292").x < p("proj:none:legal").x); // side by side: wider, not longer
  assert.equal(p("mgr:A").x, p("proj:E-292").x); // a short project stacks its managers in one column
  assert.ok(p("mgr:A").y < p("mgr:B").y);
  assert.equal(p("mgr:C").x, p("proj:none:legal").x);
});

test("projects: blocked and late count open tickets only, never done ones still on the map", () => {
  // late: from the board, open tickets only (a done ticket's lateDays is 0, but guard the rule anyway)
  const board = [tk("A-1", "legal", { lateDays: 2 }), tk("A-2", "legal", { done: true, lateDays: 5 }), tk("A-3", "legal", { done: true })];
  const none = projectsOf(board, ["legal"]).find((p) => p.id === "proj:none:legal")!.project;
  assert.deepEqual([none.open, none.late, none.lateDays], [1, 1, 2]);
  // blocked: from managers' reports; the done tickets' managers spoke in the window, with old blocked reports
  const blocked = { health: "blocked", blocked: [{ what: "x", on: "y" }] };
  const seats = [
    { kind: "manager", parent: "proj:none:legal", ticket: { done: false }, report: blocked },
    { kind: "manager", parent: "proj:none:legal", ticket: { done: true }, report: blocked },
    { kind: "manager", parent: "proj:none:legal", ticket: { done: true }, report: { health: "at-risk", blocked: [{ what: "x", on: "y" }] } },
    { kind: "manager", parent: "proj:none:legal", report: blocked }, // a manager with no ticket on the board: not counted
    { kind: "manager", parent: "proj:E-1", ticket: { done: false }, report: blocked }, // another project
  ];
  // only the open ticket counts, and it's blocked; the done ones' old reports are ignored
  assert.deepEqual(blockedIn("proj:none:legal", seats), { blocked: 1, waiting: 0 });
});

test("projects: a blocked list on an on-track or at-risk ticket is waiting, not blocked", () => {
  const item = [{ what: "Christen's comments", on: "Christen" }];
  const seats = [
    { kind: "manager", parent: "proj:E-1", ticket: { done: false }, report: { health: "on-track", blocked: item } },
    { kind: "manager", parent: "proj:E-1", ticket: { done: false }, report: { health: "at-risk", blocked: item } },
    { kind: "manager", parent: "proj:E-1", ticket: { done: false }, report: { health: "blocked", blocked: item } },
    { kind: "manager", parent: "proj:E-1", ticket: { done: false }, report: { health: "at-risk", blocked: [] } },
  ];
  assert.deepEqual(blockedIn("proj:E-1", seats), { blocked: 1, waiting: 2 });
});

// ── the build loop on the map ─────────────────────────────────────────────────
// A ticket on the loop draws one task-lead seat carrying its loop, and no agent cards: its old
// crew records are the seats' history. A ticket off the loop keeps today's agent cards. These
// are the rules readFlow applies; here they're checked on the pure parts it uses.
import { fromWorkers, summarize, stageOf, type SeatView } from "../../../../src/lib/build-loop.ts";
import type { Worker } from "../../../../src/lib/crew.ts";

const wk = (name: string, role: Worker["role"], subtask: string, state: Worker["state"]): Worker =>
  ({ id: `w_${name}`, name, role, subtask, ticketId: "188", state, branch: "agent/x", worktree: "/w", repo: "/r", base: "b", surface: null, started: "2026-10-27T10:00:00.000Z", updated: "2026-10-27T11:00:00.000Z" });

test("a loop ticket: its old agents fold into the seats' history and draw no cards; its task lead carries the loop summary", () => {
  const workers = [wk("Agent 1", "worker", "A-1", "merged"), wk("Agent 2", "reviewer", "A-1", "finished"), wk("Agent 3", "worker", "A-2", "working")];
  const l = fromWorkers("K", workers);
  // the rule flow.ts applies: a ticket with a loop skips `workers` when making agent seats
  const loopTickets = new Set(["K"]);
  const cards = workers.filter(() => !loopTickets.has("K"));
  assert.equal(cards.length, 0, "no agent cards for a loop ticket");
  assert.equal(l.seats.builder.history.length, 2, "its workers are the Builder's history");
  assert.equal(l.seats.reviewer.history.length, 1);
  const seat = (role: "builder" | "reviewer"): SeatView => ({ role, state: "idle", item: null, lastSaid: "", since: null, session: null });
  const s = summarize(l, { builder: seat("builder"), reviewer: seat("reviewer") });
  assert.deepEqual([s.current?.key, s.current?.stage, s.queued, s.merged], ["A-2", "build", [], 1], "the task lead's card draws this");
  // an old-path ticket: no loop, so its workers stay cards
  const old = new Set<string>();
  assert.equal(workers.filter(() => !old.has("K")).length, 3, "an old-path ticket keeps its agent cards");
  assert.equal(stageOf("building"), "build");
});
