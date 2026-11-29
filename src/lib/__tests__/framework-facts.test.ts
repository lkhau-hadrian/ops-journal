// The facts behind each write-up part (gh#225): a ticket with a plan, 2 PRs and 3 decisions has
// exactly those facts; no plan means no plan or design; a project, a department and an issue read
// their own scope; Jira down leaves the dates out with the reason, and nothing is invented. Every
// reader is played by the test, against a scratch ~/.ops.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-facts-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs");
const f = await import("../framework-facts.ts");
import type { FactReaders } from "../framework-facts.ts";
import type { Ticket, PrLine } from "../report-on.ts";
import type { Decision } from "../decisions.ts";
import type { Plan } from "../plan.ts";

const TODAY = "2026-11-30"; // a Monday: the last triage was Thu 26 Nov
const T_ = (key: string, o: Partial<Ticket> = {}): Ticket => ({ key, title: key, status: "In Progress", done: false, owner: "", epic: "", isEpic: false, due: "", created: "2026-11-01T00:00:00Z", updated: "2026-11-20T00:00:00Z", ...o });
const BOARD: Ticket[] = [
  T_("ENTAPPS-292", { title: "My Legal Requests", isEpic: true, due: "2026-12-18" }),
  T_("ENTAPPS-310", { title: "Intake form", epic: "ENTAPPS-292", due: "2026-11-25" }),
  T_("ENTAPPS-311", { title: "Status emails", epic: "ENTAPPS-292", due: "2026-12-04" }),
  T_("ENTAPPS-312", { title: "Old export", epic: "ENTAPPS-292", status: "Done", done: true, due: "2026-11-01" }),
];
const PR = (key: string, number: number, state: PrLine["state"], at: string): PrLine => ({ key, repo: "Hadrian-MTV/litt", number, title: `${key} change ${number}`, url: `https://github.com/Hadrian-MTV/litt/pull/${number}`, state, at });
const PRS: PrLine[] = [PR("ENTAPPS-310", 401, "merged", "2026-11-20T18:00:00Z"), PR("ENTAPPS-310", 412, "open", "2026-11-28T18:00:00Z"), PR("ENTAPPS-310", 399, "closed", "2026-11-10T18:00:00Z"), PR("ENTAPPS-311", 415, "merged", "2026-11-27T18:00:00Z"), PR("ENTAPPS-311", 380, "merged", "2026-11-12T18:00:00Z")];
const D = (key: string, id: string, ts: string): Decision => ({ ts, key, id, question: `Which ${id}?`, options: ["a", "b"], recommend: 0, choice: 0, answer: `(a) ${id}`, by: "Lannon", from: "task-lead" });
const DECISIONS: Record<string, Decision[]> = {
  "ENTAPPS-310": [D("ENTAPPS-310", "q1", "2026-11-20T10:00:00Z"), D("ENTAPPS-310", "q2", "2026-11-21T10:00:00Z"), D("ENTAPPS-310", "q3", "2026-11-22T10:00:00Z")],
  "ENTAPPS-292": [D("ENTAPPS-292", "scope", "2026-11-19T10:00:00Z")],
};
const PLAN: Plan = {
  key: "ENTAPPS-310", revision: 2, status: "approved", written: "2026-11-18T10:00:00Z", summary: "Intake form in three steps",
  steps: [
    { id: "S1", title: "Form schema", depends_on: [] }, { id: "S2", title: "Form page", depends_on: ["S1"] }, { id: "S3", title: "Emails", depends_on: ["S2"] },
  ] as unknown as Plan["steps"],
  design: { parts: [{ id: "form" }, { id: "api" }], links: [{ from: "form", to: "api" }], machines: [] } as unknown as Plan["design"],
  questions: [], approved: { at: "2026-11-18T12:00:00Z", revision: 2, words: "go" }, changes: [],
};

function readers(o: Partial<FactReaders> = {}): FactReaders & { asked: string[][] } {
  const asked: string[][] = [];
  return {
    asked,
    depts: async () => ["legal"],
    board: async () => BOARD,
    prs: async (keys, since) => { asked.push(keys); return PRS.filter((p) => keys.includes(p.key) && (p.state === "open" || p.at.slice(0, 10) >= since)); },
    doc: () => ({ standing: { at: "2026-11-27T20:00:00Z", by: "pm:ENTAPPS-292", outlook: "at risk", why: "intake waits on Legal's field list", waiting: [{ what: "Legal's field list for ENTAPPS-310", on: "Lannon" }, { what: "Pick the email sender", on: "Lannon" }, { what: "Done already", on: "Lannon" }, { what: "Legal reviews ENTAPPS-310's copy", on: "Christen" }] }, cleared: [{ what: "Done already", on: "Lannon", at: "2026-11-28T00:00:00Z", by: "lannon", said: "2026-11-27T20:00:00Z", seat: "pm" }] }),
    pings: () => [{ id: "p1", ts: "2026-11-29T01:00:00Z", kind: "question", key: "ENTAPPS-310", dept: "legal", title: "ENTAPPS-310 asks: which form library?" }, { id: "p2", ts: "2026-11-28T01:00:00Z", kind: "complete", key: "ENTAPPS-310", dept: "legal", title: "seen", seen: "2026-11-28T02:00:00Z" }, { id: "p3", ts: "2026-11-28T03:00:00Z", kind: "complete", key: "ENTAPPS-310", dept: "legal", title: "ENTAPPS-310 complete · report ready" }, { id: "p4", ts: "2026-11-20T03:00:00Z", kind: "stuck", key: "ENTAPPS-310", dept: "legal", title: "ENTAPPS-310 stuck before the triage" }],
    plan: (key) => (key === "ENTAPPS-310" ? PLAN : null),
    crew: () => ({ log: [] }),
    decisions: (key) => DECISIONS[key] ?? [],
    changelog: (key) => (key === "ENTAPPS-310" ? [{ id: "c1", ts: "2026-11-19T10:00:00Z", kind: "commit", text: "Form schema", ref: "abc1234def" }, { id: "c2", ts: "2026-11-20T18:00:00Z", kind: "pr.merged", text: "PR #401 merged", ref: "401" }] : []),
    history: () => null,
    ...o,
  };
}

test("a ticket with a plan, 2 PRs and 3 decisions has plan, changes and decisions with exactly those facts", async () => {
  const x = await f.factsFor({ kind: "ticket", id: "entapps-310" }, readers(), TODAY);
  assert.equal(x.subject.id, "ENTAPPS-310");
  assert.equal(x.dept, "legal");
  assert.deepEqual(x.plan && { key: x.plan.key, revision: x.plan.revision, status: x.plan.status, steps: x.plan.steps }, { key: "ENTAPPS-310", revision: 2, status: "approved", steps: 3 });
  assert.deepEqual(x.design, { key: "ENTAPPS-310", revision: 2, parts: 2, links: 1 });
  assert.deepEqual(x.changes!.prs.map((p) => p.number), [412, 401], "the open and the merged PR, newest first; the closed one left out");
  assert.deepEqual(x.changes!.commits, [{ sha: "abc1234", text: "Form schema", at: "2026-11-19T10:00:00Z" }], "commits only: the PR events are already in the PRs");
  assert.deepEqual(x.decisions!.map((d) => d.id), ["q3", "q2", "q1"]);
  assert.deepEqual(x.missing, []);
});

test("a ticket's stands is left to its task lead; its needs: the items on Lannon naming it, and unseen questions and stuck pings since the triage", async () => {
  const x = await f.factsFor({ kind: "ticket", id: "ENTAPPS-310" }, readers(), TODAY);
  assert.equal(x.stands, undefined, "the project's standing is not the ticket's");
  assert.deepEqual(x.needs!.map((n) => [n.from, n.what]), [["doc", "Legal's field list for ENTAPPS-310"], ["ping", "ENTAPPS-310 asks: which form library?"]]);
});

test("a ticket with no plan has no plan or design part", async () => {
  const x = await f.factsFor({ kind: "ticket", id: "ENTAPPS-311" }, readers(), TODAY);
  assert.equal(x.plan, undefined);
  assert.equal(x.design, undefined);
  assert.equal(x.decisions, undefined, "no decisions: left out, not empty");
  assert.deepEqual(x.changes!.prs.map((p) => p.number), [415, 380]);
});

test("dates: planned end and days late from the board; a done ticket is never late", async () => {
  assert.deepEqual((await f.factsFor({ kind: "ticket", id: "ENTAPPS-310" }, readers(), TODAY)).dates, { key: "ENTAPPS-310", status: "In Progress", done: false, due: "2026-11-25", late: 5 });
  assert.equal((await f.factsFor({ kind: "ticket", id: "ENTAPPS-312" }, readers(), TODAY)).dates!.late, 0);
});

test("Jira down: no dates and no board scope, the reason in missing, nothing invented", async () => {
  const x = await f.factsFor({ kind: "ticket", id: "ENTAPPS-310" }, readers({ depts: async () => { throw new Error("Jira 503"); } }), TODAY);
  assert.equal(x.dates, undefined);
  assert.deepEqual(x.missing, [{ part: "risks", why: "Jira didn't answer: Jira 503" }]);
  assert.ok(x.plan, "the plan file doesn't need Jira");
});

test("gh down: changes left out with the reason", async () => {
  const x = await f.factsFor({ kind: "ticket", id: "ENTAPPS-310" }, readers({ prs: async () => { throw new Error("rate limited"); } }), TODAY);
  assert.equal(x.changes, undefined);
  assert.deepEqual(x.missing, [{ part: "changes", why: "gh didn't answer: rate limited" }]);
});

test("a project: its standing, its tickets' PRs since the last triage, its and its tickets' decisions, its own dates, no plan yet", async () => {
  const r = readers(), x = await f.factsFor({ kind: "project", id: "ENTAPPS-292" }, r, TODAY);
  assert.deepEqual(x.stands, { outlook: "at risk", why: "intake waits on Legal's field list", by: "pm:ENTAPPS-292", at: "2026-11-27T20:00:00Z" });
  assert.deepEqual(x.needs!.filter((n) => n.from === "doc").map((n) => n.what), ["Legal's field list for ENTAPPS-310", "Pick the email sender"], "what he marked Done is gone");
  assert.deepEqual(r.asked[0], ["ENTAPPS-292", "ENTAPPS-310", "ENTAPPS-311", "ENTAPPS-312"]);
  assert.deepEqual(x.changes!.prs.map((p) => p.number), [412, 415], "since Thu 26 Nov, and every open one");
  assert.deepEqual(x.decisions!.map((d) => d.id), ["q3", "q2", "q1", "scope"]);
  assert.equal(x.dates!.due, "2026-12-18");
  assert.equal(x.plan, undefined, "a project's plan part is its roadmap (195-2)");
  assert.equal(x.score, undefined);
});

test("a department: its standing, its board's PRs; no decisions, dates or plan of its own", async () => {
  const x = await f.factsFor({ kind: "dept", id: "Legal" }, readers(), TODAY);
  assert.equal(x.subject.id, "legal");
  assert.equal(x.stands!.outlook, "at risk");
  assert.deepEqual(x.changes!.prs.map((p) => p.number), [412, 415]);
  assert.equal(x.decisions, undefined);
  assert.equal(x.dates, undefined);
  assert.deepEqual(x.missing, []);
});

test("one of Mission Control's issues: mc, no Jira asked, no dates, nothing missing", async () => {
  let jira = 0;
  const x = await f.factsFor({ kind: "ticket", id: "GH#225" }, readers({ depts: async () => { jira++; return ["legal"]; }, plan: () => null }), TODAY);
  assert.equal(x.subject.id, "gh#225");
  assert.equal(x.dept, "mc");
  assert.equal(jira, 0);
  assert.equal(x.dates, undefined);
  assert.deepEqual(x.missing, []);
});

test("the blocks: a placeholder per live picture, an ink key per PR, commit, decision and score row", () => {
  assert.equal(f.livePlaceholder("plan", "ENTAPPS-310", 2), `<div data-mc-live="plan:ENTAPPS-310" data-rev="2"></div>`);
  const ch = f.changesHtml({ prs: [PRS[1]], commits: [{ sha: "abc1234", text: "Form <schema>", at: "x" }] });
  assert.match(ch, /data-ink="pr:Hadrian-MTV\/litt#412"/);
  assert.match(ch, /data-ink="commit:abc1234"><code>abc1234<\/code> Form &lt;schema&gt;/);
  assert.match(f.decisionsHtml(DECISIONS["ENTAPPS-310"].slice(0, 1)), /data-ink="dec:2026-11-20T10:00:00Z"><h3>\(a\) q1<\/h3><p class="q">Which q1\? \(Lannon, Fri 20 Nov\)/);
  assert.equal(f.datesLine({ key: "ENTAPPS-310", status: "In Progress", done: false, due: "2026-11-25", late: 5 }), "Due Wed 25 Nov · 5 days late");
  assert.equal(f.datesLine({ key: "ENTAPPS-312", status: "Done", done: true, due: "2026-11-01", late: 0 }), "ENTAPPS-312 is done");
  assert.match(f.needsHtml([{ what: "Pick <it>", on: "Lannon", from: "doc" }]), /<strong>Pick &lt;it&gt;<\/strong><span class="chip c-warn">Waits on Lannon<\/span>/);
});

const fw = await import("../framework.ts");
const ids = (p: object) => fw.PARTS.map((x) => x.id).filter((id) => id in p);

test("as parts: a ticket with a plan, 2 PRs and 3 decisions gives plan, changes and decisions with exactly those facts", async () => {
  const p = f.factParts(await f.factsFor({ kind: "ticket", id: "ENTAPPS-310" }, readers(), TODAY));
  assert.deepEqual(ids(p), ["needs", "plan", "design", "changes", "decisions", "risks"], "no stands (the task lead's words) and no score (nothing through the loop)");
  assert.match(p.plan!.html!, /^<div data-mc-live="plan:ENTAPPS-310" data-rev="2"><\/div><p>Intake form in three steps<\/p>$/);
  assert.equal(p.design!.html, `<div data-mc-live="design:ENTAPPS-310" data-rev="2"></div>`);
  assert.deepEqual([...p.changes!.html!.matchAll(/data-ink="pr:[^#]+#(\d+)"/g)].map((m) => m[1]), ["412", "401"]);
  assert.equal(p.changes!.line, "2 PRs, 1 merged · 1 commit");
  assert.deepEqual([...p.decisions!.html!.matchAll(/data-ink="dec:([^"]+)"/g)].map((m) => m[1]), ["2026-11-22T10:00:00Z", "2026-11-21T10:00:00Z", "2026-11-20T10:00:00Z"]);
  assert.equal(p.risks!.line, "Due Wed 25 Nov · 5 days late");
  assert.equal(p.risks!.html, undefined, "risks' words are the agent's, never written here");
});

test("as parts: a ticket with no plan has no plan or design part, and the rendered page has neither", async () => {
  const p = f.factParts(await f.factsFor({ kind: "ticket", id: "ENTAPPS-311" }, readers({ pings: () => [] }), TODAY));
  assert.equal(p.plan, undefined);
  assert.equal(p.design, undefined);
  const html = fw.renderWriteup({ subject: { kind: "ticket", id: "ENTAPPS-311" }, parts: p });
  assert.deepEqual([...html.matchAll(/data-part="([a-z]+)"/g)].map((m) => m[1]), ["changes", "risks"]);
  assert.deepEqual(Object.keys(fw.partsOf(html)), ["changes", "risks"]);
});

test("as parts: a project's stands is its owner's outlook and why, unchanged", async () => {
  const p = f.factParts(await f.factsFor({ kind: "project", id: "ENTAPPS-292" }, readers(), TODAY));
  assert.deepEqual(p.stands, { status: "at risk", line: "intake waits on Legal's field list" });
});

test("score: an unplanned ticket's build loop gives the scoreboard line and one row per item, keyed for ink", async () => {
  const bl = await import("../build-loop.ts");
  const loop = bl.newLoop("ENTAPPS-311", { repo: "/r", worktree: "/w", base: "abc" });
  bl.enqueue(loop, "ENTAPPS-313", undefined, "2026-11-05T08:00:00Z");
  bl.done(loop, "ENTAPPS-313", { summary: "s" }, "2026-11-05T10:00:00Z");
  bl.review(loop, "ENTAPPS-313", "approved", "ok", "2026-11-05T11:00:00Z");
  bl.openPr(loop, "ENTAPPS-313", { number: 112, url: "https://github.com/Hadrian-MTV/litt/pull/112" }, undefined, "2026-11-05T12:00:00Z");
  const x = await f.factsFor({ kind: "ticket", id: "ENTAPPS-311" }, readers({ crew: (key) => (key === "ENTAPPS-311" ? { log: [], loop } : { log: [] }) }), TODAY);
  assert.equal(x.score!.rows.length, 1);
  assert.match(x.score!.line, /^1 item, 0 merged/);
  const p = f.factParts(x);
  assert.match(p.score!.html!, /<tr data-ink="row:ENTAPPS-313"><td><a href="https:\/\/github.com\/Hadrian-MTV\/litt\/pull\/112">ENTAPPS-313<\/a>/);
});

test("score: a ticket with nothing through the loop has no score part", async () => {
  assert.equal((await f.factsFor({ kind: "ticket", id: "ENTAPPS-311" }, readers(), TODAY)).score, undefined);
});

test("score: an approved, running plan gives the plan's scoreboard, a row per step, not the build loop's", async () => {
  const bl = await import("../build-loop.ts");
  const T = (h: number) => new Date(Date.parse("2026-11-25T09:00:00.000Z") + h * 3600_000).toISOString();
  const step = (id: string) => ({ id, title: `Step ${id}`, subtask: `ENTAPPS-31${id.slice(1)}`, changes: [], depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est: "M" as const, loc: 300 } });
  const plan: Plan = { ...PLAN, key: "ENTAPPS-320", steps: [step("S1"), step("S2")] as Plan["steps"] };
  const l = bl.newLoop("ENTAPPS-320", { repo: "/r", worktree: "/w-S1", base: "b" }, "S1");
  l.items.push({ key: "ENTAPPS-311", state: "merged", queued: T(0), updated: T(9), started: T(0), rounds: [{ n: 1, at: T(3), verdict: "approved" }], pr: { number: 81, url: "https://github.com/o/r/pull/81", merged: T(9) } } as never);
  const hist = { created: T(5), merged: T(9), size: { add: 340, del: 20, files: 4, generated: 0, over: false }, heads: [{ oid: "h1", at: T(5), ci: "success" as const }], labelled: 0 };
  const r = readers({ plan: (k) => (k === "ENTAPPS-320" ? plan : null), crew: () => ({ log: [], plan: { since: T(0), because: "go", steps: { S1: l } } }), history: () => hist, board: async () => [...BOARD, T_("ENTAPPS-320")] });
  const x = await f.factsFor({ kind: "ticket", id: "ENTAPPS-320" }, r, TODAY);
  assert.deepEqual(x.score!.rows.map((row) => [row.key, row.state]), [["ENTAPPS-311", "merged"], ["ENTAPPS-312", "queued"]], "S2 not started yet");
  assert.match(x.score!.line, /^1 of 2 steps started/);
  assert.match(f.factParts(x).score!.html!, /<tr data-ink="row:ENTAPPS-311"><td><a href="https:\/\/github.com\/o\/r\/pull\/81">ENTAPPS-311<\/a><\/td><td>merged<\/td>/);
});

test("writeupOf: an epic is a project, a key under it a ticket filed under it, a name a department, gh#N an issue in mc", async () => {
  const p = await f.writeupOf("entapps-292", readers(), { by: "pm", today: TODAY });
  assert.deepEqual([p.subject, p.dept, p.title, p.project, p.key, p.facts!.stands!.status], ["project:ENTAPPS-292", "legal", "My Legal Requests", "ENTAPPS-292", "ENTAPPS-292", "at risk"]);
  const t = await f.writeupOf("ENTAPPS-310", readers(), { by: "task-lead", words: { stands: { status: "on track", line: "PR 412 in review" } }, today: TODAY });
  assert.deepEqual([t.subject, t.title, t.project], ["ticket:ENTAPPS-310", "ENTAPPS-310 Intake form", "ENTAPPS-292"]);
  assert.equal(t.facts!.stands, undefined, "a ticket's stands is its task lead's words");
  assert.deepEqual(t.words, { stands: { status: "on track", line: "PR 412 in review" } });
  assert.deepEqual(t.read, ["needs", "plan", "design", "changes", "decisions", "score"]);
  const d = await f.writeupOf("Legal", readers(), { by: "director", today: TODAY });
  assert.deepEqual([d.subject, d.title, d.key], ["dept:legal", "Legal", undefined]);
  const i = await f.writeupOf("GH#227", readers({ plan: () => null }), { by: "pm", issueTitle: async (n) => `One living write-up (${n})`, today: TODAY });
  assert.deepEqual([i.subject, i.dept, i.title], ["ticket:gh#227", "mc", "gh#227 One living write-up (227)"]);
});

test("writeupOf: a source that didn't answer isn't read, so its part keeps what it had; an unknown key needs --ticket or --project", async () => {
  const w = await f.writeupOf("ENTAPPS-310", readers({ prs: async () => { throw new Error("rate limited"); } }), { by: "task-lead", today: TODAY });
  assert.equal(w.read!.includes("changes"), false);
  await assert.rejects(f.writeupOf("ENTAPPS-999", readers(), { by: "x", today: TODAY }), /isn't on any department's board: say --ticket or --project/);
});
