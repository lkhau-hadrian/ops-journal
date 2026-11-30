// Awaiting your approval (gh#404): a plan, a north star, a roadmap and a must-ask, seeded in a scratch
// ~/.ops, each listed with its kind and the revision its button names; a PR ready for his merge where merging
// is his; a click approves only its own key and revision; and a Needs you line opens its row.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-approve-"));
process.env.OPS_HOME = HOME;
const { readApprovals, deptOfKey } = await import("../../../../src/lib/approvals.ts");
const { approveHref, approveRowOf, rowId } = await import("../../../../src/lib/approve-id.ts");
const { savePlan } = await import("../../../../src/lib/plan-store.ts");
const { proposalOfRow, revWord } = await import("../proposal.ts");
type Pr = import("../../../../src/lib/prs.ts").Pr;
type Plan = import("../../../../src/lib/plan.ts").Plan;

const put = (rel: string, v: unknown) => { const f = path.join(HOME, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const plan = (key: string, revision: number, status: Plan["status"], written: string): Plan => ({
  key, revision, status, written, summary: `${key}'s plan`, steps: [{ id: "S1", title: "One", subtask: null, depends_on: [] }] as unknown as Plan["steps"],
  design: { parts: [], links: [], machines: [] }, questions: [], approved: null, changes: [],
});

// ENTAPPS-831: a sub-task's plan, on no board, its r1 proposed. ENTAPPS-746: approved, so not listed.
put("plans/ENTAPPS-831.json", plan("ENTAPPS-831", 1, "proposed", "2026-11-30T19:23:00.000Z"));
put("plans/ENTAPPS-831.kickoff.json", { key: "ENTAPPS-831", ticket: { key: "ENTAPPS-831", title: "[Legal] V2 · Dev tool: View as each Okta group", status: "To Do", due: null, url: "https://jira/ENTAPPS-831", description: "" }, subtasks: [], pm: { epic: "ENTAPPS-292" } });
put("plans/ENTAPPS-746.json", plan("ENTAPPS-746", 2, "approved", "2026-11-30T19:30:00.000Z"));
// ENTAPPS-292's north star v2 and roadmap r3, both proposed.
put("roadmaps/ENTAPPS-292.northstar.json", { epic: "ENTAPPS-292", dept: "legal", version: 2, status: "proposed", written: "2026-11-30T18:00:00.000Z", repo: "litt", read_from: { commit: "abc", date: "2026-11-30" },
  design: { parts: [], links: [], machines: [] }, outside: [], history: [{ version: 2, at: "2026-11-30T18:00:00.000Z", by: "ENTAPPS-292 PM", words: "", what: "+1 part: the dev tool" }] });
put("roadmaps/ENTAPPS-292.json", { epic: "ENTAPPS-292", dept: "legal", revision: 3, status: "proposed", written: "2026-11-30T17:00:00.000Z", summary: "831 before 832",
  window: { start: null, due: null, from: "jira" }, wip: 1, rows: [{ key: "ENTAPPS-831" }], dropped: [], approved: null, changes: [] });
// A must-ask on ENTAPPS-500's Planner; a question with a default on ENTAPPS-501, which isn't one.
const ask = (id: string, mustAsk: boolean) => ({ id, question: `Spend money on ${id}?`, options: ["Yes", "No"], recommend: 1, because: "it costs", default: mustAsk ? null : 1, by: mustAsk ? null : "2026-12-01T00:00:00Z", ...(mustAsk ? { mustAsk } : {}), asked: "2026-11-30T16:00:00.000Z", from: "the Planner" });
put("crew/ENTAPPS-500.json", { key: "ENTAPPS-500", workers: [], log: [], plan: { ask: ask("q_must", true) } });
put("crew/ENTAPPS-501.json", { key: "ENTAPPS-501", workers: [], log: [], plan: { ask: ask("q_dflt", false) } });

const pr = (repo: string, number: number, over: Partial<Pr> = {}): Pr => ({
  repo, number, title: `PR ${number}`, url: `https://github.com/${repo}/pull/${number}`, branch: "b", base: "main", draft: false, state: "open", ci: "success", failing: [], review: null, reviewer: null,
  conflict: false, merge: "clean", created: "2026-11-30T10:00:00.000Z", updated: "2026-11-30T15:00:00.000Z", merged: null, size: { add: 1, del: 0, files: 1, generated: 0, over: false }, ticket: "ENTAPPS-831", labels: [],
  waits: { on: "you", why: "Checks green: ready for your review" }, ...over,
});
// Merging is his only where merge-is-his.json says so: infra and charts. LITT's PMs merge their own, so its green PR isn't listed; a red one waits on the agent.
put("merge-is-his.json", ["Hadrian-MTV/infra", "Hadrian-MTV/charts"]);
const prs = [pr("Hadrian-MTV/infra", 12), pr("Hadrian-MTV/litt", 13), pr("Hadrian-MTV/charts", 14, { ci: "failure", waits: { on: "agent", why: "Checks failing" } })];

test("every kind is listed, newest first, each with its kind, its key and the revision its button names", () => {
  const rows = readApprovals({ prs });
  assert.deepEqual(rows.map((r) => [r.kind, r.key, r.what]), [
    ["plan", "ENTAPPS-831", "Plan r1"],
    ["northstar", "ENTAPPS-292", "North star v2"],
    ["roadmap", "ENTAPPS-292", "Roadmap r3"],
    ["ask", "ENTAPPS-500", "Must-ask"],
    ["merge", "ENTAPPS-831", "Merge PR #12"],
  ]);
  const buttons = rows.map((r) => { const p = proposalOfRow(r); return p && `Approve ${revWord(p)}`; });
  assert.deepEqual(buttons, ["Approve r1", "Approve v2", "Approve r3", null, null]);
  const p831 = rows[0];
  assert.equal(p831.title, "[Legal] V2 · Dev tool: View as each Okta group");
  assert.equal(p831.dept, "legal"); // from its title's tag: it has no ~/.ops ticket
  assert.equal(p831.epic, "ENTAPPS-292");
  assert.equal(p831.by, "The Planner");
  assert.equal(p831.open, "/approve/ENTAPPS-831");
  assert.equal(rows[3].ask?.id, "q_must");
  assert.equal(rows[3].planner, true);
  assert.equal(rows[4].open, "https://github.com/Hadrian-MTV/infra/pull/12");
});

test("a click approves only its own key and revision; approved, the row leaves and the others stay as they were", async () => {
  const before = readApprovals({ prs });
  const sent: { url: string; body: unknown }[] = [];
  const was = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => { sent.push({ url, body: JSON.parse(String(init.body)) }); return new Response("{}", { status: 200 }); }) as typeof fetch;
  try {
    for (const r of before.slice(0, 3)) await proposalOfRow(r)!.approve(r.revision!);
  } finally { globalThis.fetch = was; }
  assert.deepEqual(sent, [
    { url: "/api/plan/ENTAPPS-831", body: { action: "approve", revision: 1 } },
    { url: "/api/roadmap/ENTAPPS-292", body: { action: "northstar-approve", version: 2 } },
    { url: "/api/roadmap/ENTAPPS-292", body: { action: "approve", revision: 3 } },
  ]);
  // The click on 831's row posts 831 r1, never ENTAPPS-746's (the wrong-click of 30 Nov).
  assert.ok(sent.every((s) => !s.url.includes("ENTAPPS-746")));
  savePlan({ ...plan("ENTAPPS-831", 1, "approved", "2026-11-30T19:23:00.000Z"), approved: { at: "2026-11-30T19:40:00.000Z", revision: 1, words: "Lannon pressed Approve" } });
  const after = readApprovals({ prs });
  assert.deepEqual(after, before.filter((r) => r.id !== rowId("plan", "ENTAPPS-831", "r1")));
  savePlan(plan("ENTAPPS-831", 1, "proposed", "2026-11-30T19:23:00.000Z"));
});

test("whose merge it is is said, never inferred: no file or a bad one means no merge rows", () => {
  const f = path.join(HOME, "merge-is-his.json"), was = fs.readFileSync(f, "utf8");
  try {
    fs.rmSync(f);
    assert.deepEqual(readApprovals({ prs }).filter((r) => r.kind === "merge"), []);
    fs.writeFileSync(f, "{ not json");
    assert.deepEqual(readApprovals({ prs }).filter((r) => r.kind === "merge"), []);
    fs.writeFileSync(f, JSON.stringify(["hadrian-mtv/LITT"]));
    assert.deepEqual(readApprovals({ prs }).filter((r) => r.kind === "merge").map((r) => r.what), ["Merge PR #13"]); // case doesn't matter
  } finally { fs.writeFileSync(f, was); }
});

test("a Needs you line for a plan or a must-ask opens its row on /approve; anything else keeps its own page", () => {
  assert.equal(approveRowOf({ kind: "manager", key: "ENTAPPS-831", title: "The plan for ENTAPPS-831 waits on you: r1, 4 steps, 2 at once" }), "/approve#plan-ENTAPPS-831-r1");
  assert.equal(approveRowOf({ kind: "question", key: "ENTAPPS-500", title: "The Planner has a question", body: "Spend money?\nMust ask: it waits for you" }), "/approve");
  assert.equal(approveRowOf({ kind: "complete", key: "ENTAPPS-831", title: "ENTAPPS-831 complete · report ready" }), null);
  assert.equal(approveRowOf({ kind: "question", key: "ENTAPPS-501", title: "The Builder has a question", body: "Goes with (b) at 3pm" }), null);
  assert.equal(readApprovals()[0].id, "plan-ENTAPPS-831-r1"); // the same id the row carries
});

test("a key's own link resolves for a sub-task and an issue, with no board", () => {
  assert.equal(approveHref("ENTAPPS-831"), "/approve/ENTAPPS-831");
  assert.equal(approveHref("gh#404"), "/approve/gh%23404");
  assert.equal(deptOfKey("gh#404"), "mc");
  assert.equal(deptOfKey("ENTAPPS-999", null), null);
});
