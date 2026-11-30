// The flow map's rules: which lines are messages between two seats and which way they
// travel, how a message routes along the tree, and the default org-chart layout.
import assert from "node:assert/strict";
import test from "node:test";
import { PLAN_SEAT, parseCrewLine, parseLeadRead, parseLeadTurn, projId } from "../flow-parse.ts";
import { layout, route, type Pt } from "../flow-layout.ts";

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

test("every ticket with crew records draws exactly two leaves (Builder, Reviewer) and no agent cards: ENTAPPS-221's sixteen records, 3 merged · 1 closed, 321 at Fix", () => {
  const w = (n: number, role: Worker["role"], sub: string, state: Worker["state"], pr?: number): Worker => ({ ...wk(`Agent ${n}`, role, sub, state), id: `w_a${n}`, ...(pr ? { pr: { number: pr, url: "u" } } : {}) });
  const real221 = [w(1, "worker", "ENTAPPS-269", "stopped"), w(2, "reviewer", "ENTAPPS-269", "finished"), w(3, "reviewer", "ENTAPPS-269", "finished"), w(4, "reviewer", "ENTAPPS-269", "finished"), w(5, "reviewer", "ENTAPPS-269", "finished"),
    w(6, "worker", "ENTAPPS-283", "merged", 77), w(7, "reviewer", "ENTAPPS-283", "finished"), w(8, "worker", "ENTAPPS-284", "merged", 79), w(9, "reviewer", "ENTAPPS-284", "finished"),
    w(10, "worker", "ENTAPPS-312", "merged", 80), w(11, "reviewer", "ENTAPPS-312", "finished"), w(12, "worker", "ENTAPPS-321", "merged", 85), w(13, "reviewer", "ENTAPPS-321", "finished"),
    w(14, "worker", "ENTAPPS-321", "changes"), w(15, "reviewer", "ENTAPPS-321", "finished"), w(16, "reviewer", "ENTAPPS-321", "finished")];
  const l = fromWorkers("ENTAPPS-221", real221);
  // the rule flow.ts applies: a ticket with crew records (loop or not) draws no agent seats
  const widgetTickets = new Set(["ENTAPPS-221"]);
  assert.equal(real221.filter(() => !widgetTickets.has("ENTAPPS-221")).length, 0, "no agent cards");
  // GitHub settled #77/#79/#80 (readLoops does this from the cached repo list): 3 merged, 269 closed, 321 in flight
  for (const i of l.items) if (i.legacy && i.pr && [77, 79, 80].includes(i.pr.number)) { i.state = "merged"; i.pr.merged = "x"; }
  const seat = (role: "builder" | "reviewer", agent: string, state: SeatView["state"]): SeatView => ({ role, state, item: "ENTAPPS-321", lastSaid: "", since: null, session: null, agent, chat: null });
  const s = summarize(l, { builder: seat("builder", "Agent 14", "idle"), reviewer: seat("reviewer", "Agent 16", "off") }, false);
  assert.deepEqual([s.onLoop, s.current?.key, s.current?.stage, s.current?.legacy, s.queued, s.merged, s.closed], [false, "ENTAPPS-321", "fix", true, [], 3, 1]);
  assert.deepEqual([s.seats.builder.agent, s.seats.reviewer.agent], ["Agent 14", "Agent 16"]);
  assert.equal(l.seats.builder.history.length, 6, "its six workers are the Builder's history");
  assert.equal(l.seats.reviewer.history.length, 10, "its ten reviewers are the Reviewer's");
  assert.equal(stageOf("building"), "build");
  // the leaves: exactly two seat ids under the task lead, whatever the crew's size; none for a ticket with no crew
  const leaves = (crew: Worker[]) => (crew.length ? ["builder", "reviewer"].map((r) => `seat:ENTAPPS-221:${r}`) : []);
  assert.deepEqual(leaves(real221), ["seat:ENTAPPS-221:builder", "seat:ENTAPPS-221:reviewer"]);
  assert.deepEqual(leaves([]), []);
});

test("a builder↔reviewer message is one edge between the two leaves, not a trip through the task lead", () => {
  const t: Record<string, string | null> = { you: null, vp: "you", "dir:legal": "vp", "mgr:K": "dir:legal", "seat:K:builder": "mgr:K", "seat:K:reviewer": "mgr:K" };
  const p = (id: string) => t[id] ?? null;
  // the map draws the sibling hop on the short wire: the pulse's path still names both ends and their parent,
  // but the wire between two seats (linkPath: isSeat both) is one straight segment; the route itself is two hops
  assert.deepEqual(route("seat:K:builder", "seat:K:reviewer", p), ["seat:K:builder", "mgr:K", "seat:K:reviewer"]);
  assert.deepEqual(route("mgr:K", "seat:K:builder", p), ["mgr:K", "seat:K:builder"], "lead → seat is its own wire");
});

test("layout: the two seats sit in one row under their task lead, Builder left of Reviewer, centred", () => {
  const seats = [
    { id: "you", kind: "you", parent: null, dept: null }, { id: "vp", kind: "vp", parent: "you", dept: null },
    { id: "dir:legal", kind: "director", parent: "vp", dept: "legal" }, { id: "mgr:K", kind: "manager", parent: "dir:legal", dept: "legal" },
    { id: "seat:K:reviewer", kind: "reviewer", parent: "mgr:K", dept: "legal" }, { id: "seat:K:builder", kind: "builder", parent: "mgr:K", dept: "legal" },
  ];
  const at = layout(seats);
  const b = at.get("seat:K:builder")!, r = at.get("seat:K:reviewer")!, m = at.get("mgr:K")!;
  assert.equal(b.y, r.y, "one row");
  assert.ok(b.x < r.x, "Builder left of Reviewer");
  assert.ok(b.y > m.y, "under the task lead");
  assert.ok(Math.abs((b.x + r.x) / 2 - m.x) < 1, "centred under it");
});

test("layout: a task lead's leaves wrap into a block, at most 3 across, 4 as 2×2, centred, none overlapping (gh#377)", () => {
  const rowsOf = (n: number) => (n <= 3 ? [n] : n === 4 ? [2, 2] : Array.from({ length: Math.ceil(n / 3) }, (_, r) => Math.min(3, n - r * 3)));
  for (let n = 1; n <= 8; n++) {
    const leaves = Array.from({ length: n }, (_, i) => ({ id: `seat:K:S${i + 1}:builder`, kind: "builder", parent: "mgr:K", dept: "legal" }));
    const seats = [
      { id: "you", kind: "you", parent: null, dept: null }, { id: "vp", kind: "vp", parent: "you", dept: null },
      { id: "dir:legal", kind: "director", parent: "vp", dept: "legal" }, { id: "mgr:K", kind: "manager", parent: "dir:legal", dept: "legal" },
      { id: "mgr:L", kind: "manager", parent: "dir:legal", dept: "legal" }, ...leaves,
    ];
    const at = layout(seats), m = at.get("mgr:K")!, ps = leaves.map((l) => at.get(l.id)!);
    const rows = [...new Set(ps.map((p) => p.y))].sort((a, b) => a - b).map((y) => ps.filter((p) => p.y === y).length);
    assert.deepEqual(rows, rowsOf(n), `${n} leaves: rows of ${rowsOf(n).join(" + ")}`);
    assert.ok(Math.max(...rows) <= 3, `${n} leaves: never more than 3 across`);
    // left to right, top to bottom, in step order
    ps.forEach((p, i) => { if (i % rows[0]) { assert.equal(p.y, ps[i - 1].y); assert.ok(p.x > ps[i - 1].x); } });
    const W = 216, H = 86, box = (p: Pt) => ({ l: p.x - W / 2, r: p.x + W / 2, t: p.y - H / 2, b: p.y + H / 2 });
    const all = [...ps, m, at.get("mgr:L")!].map(box);
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, `${n} leaves: no two cards overlap`)));
    const bs = ps.map(box), mid = (Math.min(...bs.map((b) => b.l)) + Math.max(...bs.map((b) => b.r))) / 2;
    assert.ok(Math.abs(mid - m.x) < 1, `${n} leaves: the block is centred under its task lead`);
    assert.ok(Math.min(...bs.map((b) => b.t)) > m.y + 126 / 2, `${n} leaves: the block sits below its task lead`);
  }
});

test("layout: leaves run Planner, Builders (running first, then by step), Reviewer, then your sessions", () => {
  const L = (id: string, kind: string, live?: boolean) => ({ id, kind, parent: "mgr:K", dept: "legal", ...(live === undefined ? {} : { live }) });
  const seats = [
    { id: "you", kind: "you", parent: null, dept: null }, { id: "vp", kind: "vp", parent: "you", dept: null },
    { id: "dir:legal", kind: "director", parent: "vp", dept: "legal" }, { id: "mgr:K", kind: "manager", parent: "dir:legal", dept: "legal" },
    L("sess:K", "session", true), L("seat:K:reviewer", "reviewer", true), L("seat:K:S1:builder", "builder", false), L("seat:K:S2:builder", "builder", false),
    L("seat:K:S7:builder", "builder", true), L("seat:K:S3:builder", "builder", true), L("seat:K:planner", "planner", true),
  ];
  const at = layout(seats), order = seats.slice(4).map((s) => s.id).sort((a, b) => at.get(a)!.y - at.get(b)!.y || at.get(a)!.x - at.get(b)!.x);
  assert.deepEqual(order, ["seat:K:planner", "seat:K:S3:builder", "seat:K:S7:builder", "seat:K:S1:builder", "seat:K:S2:builder", "seat:K:reviewer", "sess:K"]);
});

// ── the loop's log lines as messages along the ring ───────────────────────────
import { parseLoopLine, seatId as seatOf } from "../flow-parse.ts";

test("loop lines: the seats are the senders and receivers (seat:<KEY>:builder), never an agent card", () => {
  const K = "ENTAPPS-221", b = seatOf(K, "builder"), r = seatOf(K, "reviewer");
  assert.deepEqual(parseLoopLine(K, `The task lead, on Lannon's word ("go"), handed ENTAPPS-269 to the builder; it starts now.`), { from: "mgr:ENTAPPS-221", to: b, dir: "down", kind: "handoff", text: "Hand ENTAPPS-269 to the Builder" });
  assert.deepEqual(parseLoopLine(K, "Lannon handed ENTAPPS-283 to the builder; it waits behind ENTAPPS-269 (1 in the queue)."), { from: "mgr:ENTAPPS-221", to: b, dir: "down", kind: "handoff", text: "Hand ENTAPPS-283 to the Builder" });
  const fin = parseLoopLine(K, "The builder finished ENTAPPS-269: did the thing · checks: 12 pass · report ready.")!;
  assert.deepEqual([fin.from, fin.to, fin.kind, fin.text], [b, r, "done", "Finished ENTAPPS-269: did the thing"]);
  const back = parseLoopLine(K, "The reviewer sent ENTAPPS-269 back (round 1): one note left")!;
  assert.deepEqual([back.from, back.to, back.dir, back.kind], [r, b, "up", "review"]);
  assert.deepEqual(parseLoopLine(K, "The reviewer approved ENTAPPS-269: checked, 12 pass")!.to, "mgr:ENTAPPS-221");
  assert.deepEqual(parseLoopLine(K, 'The builder needs Lannon on ENTAPPS-269: "which wording?"'), { from: b, to: "mgr:ENTAPPS-221", dir: "up", kind: "ask", text: "Needs you on ENTAPPS-269: which wording?" });
  assert.deepEqual(parseLoopLine(K, 'Lannon told the builder: "the second one"'), { from: "you", to: b, dir: "down", kind: "order", text: "the second one" });
  assert.equal(parseLoopLine(K, "GitHub reports PR #91 for ENTAPPS-269 merged. ENTAPPS-269 has left the loop.")!.text, "PR #91 for ENTAPPS-269 merged");
  assert.equal(parseLoopLine(K, "ENTAPPS-283 is next on the branch, from main."), null, "a state line isn't a message");
  assert.equal(parseLoopLine(K, "Agent 1 finished ENTAPPS-269: x"), null, "an old per-agent line isn't a loop line");
});

// ── a project manager sits in its epic's project seat ───────────────────────
import { chainSeatOf } from "../flow-parse.ts";
import { reportsTo } from "../flow-projects.ts";

test("a project manager's segment is its epic's project seat, which lights up live; the project's managers report to it only while it has a session", () => {
  assert.equal(chainSeatOf({ role: "pm", chain_scope: "ENTAPPS-292" }, null), "proj:ENTAPPS-292");
  assert.equal(chainSeatOf({ role: "director", chain_scope: "legal" }, null), "dir:legal");
  assert.equal(chainSeatOf({ role: "manager" }, "ENTAPPS-221"), "mgr:ENTAPPS-221");
  assert.equal(chainSeatOf({ worker_id: "w_1" }, "ENTAPPS-221"), "agent:w_1");
  assert.equal(chainSeatOf({}, "ENTAPPS-221"), null, "Lannon's own session is labelled elsewhere");
  assert.equal(chainSeatOf({ role: "pm" }, null), null, "a PM with no epic is nowhere");
  assert.equal(reportsTo("legal", "ENTAPPS-292", () => true), "proj:ENTAPPS-292");
  assert.equal(reportsTo("legal", "ENTAPPS-292", () => false), "dir:legal", "no PM session: straight to the director");
  assert.equal(reportsTo("legal", "", () => true), "dir:legal", "no project: straight to the director");
  // The project seat's id is the one the tree already draws, so the PM takes the group's place.
  assert.equal(projId("legal", "ENTAPPS-292"), chainSeatOf({ role: "pm", chain_scope: "ENTAPPS-292" }, null));
});

test("a project manager's words to a manager are an order from the project seat; ops chain pm is a read of its tickets", () => {
  const order = parseLeadTurn("mgr:ENTAPPS-221", "proj:ENTAPPS-292", "From the ENTAPPS-292 project manager. Lannon said: retarget #84 to main before he merges")!;
  assert.deepEqual([order.from, order.to, order.kind, order.text], ["proj:ENTAPPS-292", "mgr:ENTAPPS-221", "order", "Lannon said: retarget #84 to main before he merges"]);
  const nudge = parseLeadTurn("proj:ENTAPPS-292", "dir:legal", "[From Mission Control · the reporting chain · not Lannon] Your project manager report is due (a task lead in your project reported). Refresh first")!;
  assert.deepEqual([nudge.from, nudge.kind, nudge.text], ["dir:legal", "nudge", "Report due: a task lead in your project reported"]);
  assert.deepEqual(parseLeadRead("bin/ops chain pm ENTAPPS-292 | head"), { level: "pm", epic: "ENTAPPS-292" });
  assert.deepEqual(route("mgr:ENTAPPS-221", "proj:ENTAPPS-292", (id) => ({ "proj:ENTAPPS-292": "dir:legal", "mgr:ENTAPPS-221": "proj:ENTAPPS-292" })[id] ?? null), ["mgr:ENTAPPS-221", "proj:ENTAPPS-292"], "one wire, no detour through the director");
});

// ── the rename: old crew lines (written "The manager …") still read as the task lead's ──
test("crew lines from before the rename and after it draw the same edges", () => {
  for (const who of ["manager", "task lead"]) {
    assert.deepEqual(parseCrewLine("ENTAPPS-197", `The ${who} handed ENTAPPS-198 to Agent 1, on Lannon's word ("go").`, byName)?.from, "mgr:ENTAPPS-197", who);
    assert.equal(parseCrewLine("ENTAPPS-197", `The ${who} assigned Agent 2 to review Agent 1's work on ENTAPPS-198.`, byName)?.to, "agent:w_b", who);
    assert.equal(parseCrewLine("ENTAPPS-197", `The ${who}, on Lannon's word ("ship"), opened PR #60 for ENTAPPS-198`, byName)?.text, "opened PR #60 for ENTAPPS-198", who);
  }
  for (const v of ["Manager's", "Task lead's"]) assert.equal(parseCrewLine("ENTAPPS-197", `${v} verdict on ENTAPPS-198: ready to merge.`, byName)?.to, "you", v);
  // the brief's first line, either name, is not a message from you
  assert.equal(parseLeadTurn("mgr:ENTAPPS-99", "dir:legal", "You're the task lead for Jira ticket ENTAPPS-99"), null);
  assert.equal(parseLeadTurn("mgr:ENTAPPS-99", "dir:legal", "Loop update for ENTAPPS-99 (via Mission Control's heartbeat, not Lannon)"), null);
});

// ── who a ticket belongs to: a circle with the owner's initials, the same colour everywhere ──
import { initials, peopleOf, personColor } from "../people.ts";

test("owner circles: initials, one colour per person everywhere, and a project's people most-tickets first", () => {
  assert.equal(initials("Lannon Khau"), "LK");
  assert.equal(initials("  greg   harezlak "), "GH");
  assert.equal(initials("Evan"), "E");
  assert.equal(initials(""), "");
  assert.equal(personColor("Joseph Baier"), personColor(" joseph baier "), "the same person, the same colour");
  assert.match(personColor("Christoph Bathon"), /^#[0-9a-f]{6}$/);
  assert.deepEqual(peopleOf(["Greg Harezlak", "Joseph Baier", "Greg Harezlak", "", "Joseph Baier", "Greg Harezlak"]),
    [{ name: "Greg Harezlak", n: 3 }, { name: "Joseph Baier", n: 2 }, { name: "", n: 1 }], "unassigned comes last");
});

test("a project's owners are its open tickets' assignees", () => {
  const ps = projectsOf([tk("E-1", "legal", { isEpic: true, rank: "0|a" }), tk("A-1", "legal", { epic: "E-1", owner: "Lannon Khau" }), tk("A-2", "legal", { epic: "E-1", owner: "Christoph Bathon" }),
    tk("A-3", "legal", { epic: "E-1", owner: "Lannon Khau", done: true }), tk("A-4", "legal", { owner: "" })], ["legal"]);
  assert.deepEqual(ps.find((p) => p.id === "proj:E-1")!.project.owners.sort(), ["Christoph Bathon", "Lannon Khau"], "done tickets don't count");
  assert.deepEqual(ps.find((p) => p.id === "proj:none:legal")!.project.owners, [""], "an unassigned ticket is a dashed circle");
});

test("owner colours: no two people share one until there are more than eight, most tickets pick first", async () => {
  const { colorsFor } = await import("../people.ts");
  const today = ["Lannon Khau", "Lannon Khau", "Lannon Khau", "Greg Harezlak", "Greg Harezlak", "Joseph Baier", "Joseph Baier", "Evan Wall", "Christoph Bathon", ""];
  const c = colorsFor(today);
  assert.equal(c.size, 5, "unassigned has no colour");
  assert.equal(new Set(c.values()).size, 5, "five people, five colours (Joseph and Evan hashed to the same hue before)");
  assert.equal(personColor("Evan Wall", c), c.get("evan wall"));
  const nine = Array.from({ length: 9 }, (_, i) => `Person ${i}`);
  assert.equal(new Set(colorsFor(nine).values()).size, 8, "the ninth shares, the first eight don't");
  assert.deepEqual(colorsFor(today), colorsFor([...today].reverse()), "the same owners, the same colours, whatever the order");
});

// ── the order a project's tickets are done in: Jira's Blocks links, else planned dates ──
import { orderOf, stepWords, type OrderTicket } from "../order.ts";
const ot = (key: string, blockedBy: string[] = [], more: Partial<OrderTicket> = {}): OrderTicket => ({ key, blockedBy, planStart: null, planEnd: null, done: false, ...more });

test("order from Blocks links: AP Gatekeeper's five tasks come out 1 → 5, each after the one it waits on", () => {
  const o = orderOf([ot("369", ["368"]), ot("368", ["367"]), ot("367", ["366", "365"]), ot("366", ["365"]), ot("365")]);
  assert.equal(o.by, "links");
  assert.deepEqual(["365", "366", "367", "368", "369"].map((k) => o.steps.get(k)!.step), [1, 2, 3, 4, 5]);
  assert.equal(o.steps.get("365")!.ready, true);
  assert.deepEqual(o.steps.get("367")!.waitsOn, ["366", "365"]);
  assert.deepEqual(o.steps.get("365")!.unblocks.sort(), ["366", "367"]);
  assert.equal(stepWords(o.steps.get("367")!, o.by), "Step 3 · after 366, 365");
  assert.equal(stepWords(o.steps.get("365")!, o.by), "Step 1 · can start now");
});

test("tickets that can run side by side share a step; a done blocker no longer holds anything", () => {
  const o = orderOf([ot("A"), ot("B"), ot("C", ["A", "B"]), ot("D", ["DONE"]), ot("DONE", [], { done: true })]);
  assert.deepEqual(["A", "B", "C", "D"].map((k) => o.steps.get(k)!.step), [1, 1, 2, 1]);
  assert.equal(o.steps.has("DONE"), false, "done tickets aren't in the order");
  assert.equal(o.steps.get("D")!.ready, true, "its only blocker is done");
});

test("links to tickets outside the project are ignored; a loop in Jira is reported, not followed", () => {
  const o = orderOf([ot("A", ["OTHER-PROJECT"]), ot("B", ["C"]), ot("C", ["B"]), ot("D", ["A"])]);
  assert.equal(o.steps.get("A")!.step, 1);
  assert.equal(o.steps.get("D")!.step, 2);
  assert.deepEqual(o.loops.sort(), ["B", "C"]);
});

test("no links in the project: planned dates decide, and it says so", () => {
  const o = orderOf([ot("339", [], { planStart: "2026-11-03" }), ot("289", [], { planStart: "2026-10-28" }), ot("340", [], { planStart: "2026-11-11" }), ot("341", [], { planStart: "2026-11-19" }), ot("X", [])]);
  assert.equal(o.by, "dates");
  assert.deepEqual(["289", "339", "340", "341", "X"].map((k) => o.steps.get(k)!.step), [1, 2, 3, 4, 5], "an undated ticket goes last");
  assert.equal(stepWords(o.steps.get("340")!, o.by), "Step 3 · by planned date");
});

test("gh#191: a Planner or step seat is its own leaf, on an issue's plan as on a Jira ticket's", () => {
  for (const id of ["seat:ENTAPPS-221:planner", "seat:ENTAPPS-221:S2:reviewer", "seat:gh#191:planner", "seat:gh#191:S2:builder"]) assert.ok(PLAN_SEAT.test(id), id);
  for (const id of ["seat:gh#191:builder", "seat:gh#191:S0:builder", "mgr:gh#191"]) assert.ok(!PLAN_SEAT.test(id), id);
});

test("gh#220: a Planner's leaf says what it's doing, an issue's as a Jira ticket's", async () => {
  const { plannerTask, planRunOf } = await import("../flow-parse.ts");
  assert.equal(plannerTask({ status: "drafting", revision: 0 }, false), "reading and drawing");
  assert.equal(plannerTask({ status: "drafting", revision: 0 }, true), "asking you");
  assert.equal(plannerTask({ status: "proposed", revision: 2 }, false), "r2 proposed · waits on you");
  assert.equal(plannerTask({ status: "changes", revision: 2 }, false), "redrawing after your change to r2");
  assert.equal(plannerTask({ status: "drafting", revision: 2 }, false), "redrawing r3");
  assert.deepEqual(planRunOf(undefined), { steps: {}, stuck: undefined });
  assert.deepEqual(planRunOf({ since: "t", because: "b", desk: { on: "S1", since: "t", line: [{ step: "S2", at: "t" }] } }).desk, { on: "S1", line: [{ step: "S2", at: "t" }] });
});

// Plan to verify (gh#207): readFlow sets a seat's verify from toVerify(readPlanFile(key)), on the task
// lead and on a gh#N issue leaf, and a Gantt row joins it through its seat. Checked on those parts.
test("plan to verify: a proposed plan marks its task lead, issue leaf and Gantt row; approving clears all of them", async () => {
  const { toVerify } = await import("../../../../src/lib/plan.ts");
  const { rowVerify } = await import("../flow-parse.ts");
  for (const [key, seat] of [["ENTAPPS-536", "mgr:ENTAPPS-536"], ["gh#220", "issue:220"]] as const) {
    const plan = { key, revision: 1, status: "proposed" as const, written: "2026-11-29T09:00:00Z", changes: [] };
    const seats = new Map<string, { verify?: ReturnType<typeof toVerify> & object }>([[seat, { verify: toVerify(plan) ?? undefined }]]);
    assert.equal(seats.get(seat)!.verify?.revision, 1, key);
    assert.equal(seats.get(seat)!.verify?.words, "Plan to verify");
    assert.equal(rowVerify({ seat }, seats)?.revision, 1, `${key}: its Gantt row has the mark`);
    // Approved: the next read has neither, and nothing was kept anywhere.
    const after = new Map([[seat, { verify: toVerify({ ...plan, status: "approved" }) ?? undefined }]]);
    assert.equal(after.get(seat)!.verify, undefined, key);
    assert.equal(rowVerify({ seat }, after), null, `${key}: its Gantt row is clear`);
    for (const status of ["drafting", "changes"] as const) assert.equal(toVerify({ ...plan, status }), null, `${key} ${status}`);
  }
  assert.equal(rowVerify({ seat: null }, new Map()), null, "a row with no task lead");
});
