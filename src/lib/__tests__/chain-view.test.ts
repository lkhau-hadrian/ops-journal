// The reporting chain as one framework (gh#427): on seeded reports, task lead → PM → director → VP for one
// epic, every level's page is the same seven sections in order, each line drills one level down, a level
// older than the newest below by more than 90 min is stale and nudged once a stretch, Since you last looked
// is only what's after his marker, and a live task lead on no board is asked for its first report.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-chain-view-"));
const { readReport, render, writeReport, freshness } = await import("../chain.ts");
const { SECTIONS, childrenOf, levelPage, pageText, seenAsCmd, pageHref } = await import("../chain-view.ts");
const { markSeen, seenOf } = await import("../chain-world.ts");
const { beatChain } = await import("../chain-beat.ts");
import type { Level, Report } from "../chain.ts";
import type { Row, World } from "../chain-view.ts";

const T0 = "2026-11-30T16:00:00.000Z";
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();
const rep = (level: Level, scope: string, min: number, over: Partial<Report> = {}): Report => ({
  level, scope, at: at(min), by: "agent", health: "on-track", headline: `${scope} fine`, moved: [], next: [], blocked: [], needsLannon: [], ...over,
});
const ROWS: Row[] = [
  { key: "ENTAPPS-292", title: "LITT as Legal's platform", isEpic: true, epic: "" },
  { key: "ENTAPPS-746", title: "Requests added to a matter", epic: "ENTAPPS-292", statusCategory: "inprogress", children: 4, childrenDone: 1 },
  { key: "ENTAPPS-744", title: "Legal View", epic: "ENTAPPS-292", statusCategory: "done", children: 3, childrenDone: 3 },
  { key: "ENTAPPS-9", title: "No project", epic: "", statusCategory: "inprogress" },
];
const world = (): World => ({
  depts: [{ id: "legal", name: "Legal" }, { id: "finance", name: "Finance" }],
  rows: (d) => (d === "legal" ? ROWS : []),
  report: (l, s) => readReport(l, s),
  managers: ["ENTAPPS-746", "ENTAPPS-744", "ENTAPPS-9", "ENTAPPS-831"].map((k) => readReport("manager", k)).filter((r): r is Report => !!r),
  homeOf: (k) => (k === "ENTAPPS-831" ? "ENTAPPS-744" : null),
});

// The seeded chain: 746's task lead at 10 min, 831 (a sub-task ticket on no board) under 744, the PM at 20, the director at 30, the VP at 40.
writeReport(rep("manager", "ENTAPPS-746", 10, { health: "at-risk", due: "2026-12-04", headline: "S1 in review", moved: ["S1's PR #213 opened"], next: ["S2 after #213 merges, the Builder"], blocked: [{ what: "PR #213 review", on: "CodeRabbit" }], needsLannon: ["Approve S2's plan"] }));
writeReport(rep("manager", "ENTAPPS-831", 12, { headline: "S3 building" }));
writeReport(rep("pm", "ENTAPPS-292", 20, { health: "at-risk", due: "2026-12-04", moved: ["ENTAPPS-746: S1 in review"], next: ["ENTAPPS-746: S2 after #213"], needsLannon: ["ENTAPPS-746: Approve S2's plan"] }));
writeReport(rep("director", "legal", 30, { health: "at-risk", needsLannon: ["ENTAPPS-292: Approve S2's plan on 746"], next: ["ENTAPPS-292 runs one task lead at a time"] }));
writeReport(rep("vp", "all", 40, { health: "at-risk", needsLannon: ["legal: approve 746's S2 plan"], next: ["Legal's release after the demo"] }));

test("AC-1: VP, department, epic and ticket each show the seven sections in order, and every line links one level down", () => {
  const w = world();
  const pages = [levelPage("vp", "all", w, { at: at(50), marker: null }), levelPage("director", "legal", w, { at: at(50), marker: null }),
    levelPage("pm", "ENTAPPS-292", w, { at: at(50), marker: null }), levelPage("manager", "ENTAPPS-746", w, { at: at(50), marker: null, leaves: [{ step: "S1", key: "ENTAPPS-818", state: "changes", pr: { number: 213, url: "https://github.com/x/litt/pull/213" } }] })];
  for (const pg of pages) {
    const heads = pageText(pg).split("\n").filter((l) => l.startsWith("## ")).map((l) => l.slice(3));
    assert.deepEqual(heads, [...SECTIONS], pg.title);
  }
  const [vp, legal, epic, ticket] = pages;
  // Down one level each: VP → legal → ENTAPPS-292 → ENTAPPS-746 → its PR.
  assert.deepEqual(vp.needs.map((l) => l.href), ["/chain/director/legal"]);
  assert.ok(vp.stand.below.some((l) => l.href === "/chain/director/legal"));
  assert.deepEqual(legal.needs.map((l) => l.href), ["/chain/pm/ENTAPPS-292"]);
  assert.deepEqual(legal.next.map((l) => l.href), ["/chain/pm/ENTAPPS-292"]);
  assert.deepEqual(childrenOf("director", "legal", w).map((c) => `${c.level} ${c.scope}`), ["pm ENTAPPS-292"], "the PM stands for its tickets; ENTAPPS-9 has no report, so nothing");
  assert.deepEqual(epic.needs.map((l) => l.href), ["/chain/task-lead/ENTAPPS-746"]);
  assert.ok(epic.stand.below.some((l) => l.href === "/chain/task-lead/ENTAPPS-831" && /under ENTAPPS-744/.test(l.text)), "831, on no board, sits under the ticket it works for");
  assert.deepEqual(ticket.blocked.map((l) => l.href), ["https://github.com/x/litt/pull/213"]);
  assert.deepEqual(ticket.stand.below.map((l) => l.href), ["https://github.com/x/litt/pull/213"]);
  assert.deepEqual(ticket.up.map((u) => u.href), ["/chain", "/chain/director/legal", "/chain/pm/ENTAPPS-292"]);
  // At risk names the ticket and its date; the progress line is the board's real counts.
  assert.ok(epic.risk.lines.some((l) => l.text.startsWith("ENTAPPS-746") && l.due === "2026-12-04"));
  assert.equal(epic.risk.worst, "at-risk");
  assert.equal(epic.stand.progress[0], "ENTAPPS-292: tickets 1/2; sub-tasks 4/7");
  // Each level here is at least as fresh as the one below it.
  for (const pg of pages.slice(0, 3)) assert.equal(pg.fresh.stale, false, pg.title);
});

test("AC-2: a level older than the newest below by more than 90 min says so, in its page and in ops chain", () => {
  writeReport(rep("pm", "ENTAPPS-292", 140, { health: "at-risk" })); // two hours after the director's
  const w = world();
  const legal = levelPage("director", "legal", w, { at: at(150), marker: null });
  assert.equal(legal.fresh.stale, true);
  assert.equal(legal.fresh.line, "stale: 1 report below not absorbed");
  const f = freshness(readReport("director", "legal"), [readReport("pm", "ENTAPPS-292")]);
  assert.match(render(readReport("director", "legal"), "Director · Legal", f), /⚠ stale: 1 report below not absorbed/);
  // 89 minutes newer is not stale yet.
  assert.equal(freshness(rep("director", "x", 0), [rep("pm", "y", 89)]).stale, false);
  assert.equal(freshness(null, [rep("pm", "y", 1)]).stale, true, "no report at all with reports below is stale");
});

test("AC-2: the beat nudges a stale level once a stretch, PM → director and director → VP alike", () => {
  const told: string[] = [];
  const nudged = new Map<string, string>();
  const io = (min: number) => ({
    deptKeys: (d: string) => (d === "legal" ? ["ENTAPPS-746", "ENTAPPS-744"] : []), depts: ["legal"],
    epicOf: (k: string) => (k.startsWith("ENTAPPS-74") ? "ENTAPPS-292" : null),
    window: (l: string, s: string) => (({ "pm:ENTAPPS-292": "tmux:pm", "director:legal": "tmux:dir", "vp:all": "tmux:vp" } as Record<string, string>)[`${l}:${s}`] ?? null),
    tell: (s: string, text: string) => { told.push(`${s} ${text}`); return true; },
    asked: new Map<string, string>(), nudged, at: at(min),
  });
  const a = beatChain(io(150), "ops");
  assert.ok(a.nudged.includes("director legal"), a.nudged.join());
  assert.match(told.find((t) => t.startsWith("tmux:dir"))!, /Your director report is stale: 1 report below not absorbed.*ops chain director legal.*ops report director legal --json/);
  // Next beat: the same stretch, not nudged again.
  const b = beatChain(io(160), "ops");
  assert.ok(!b.nudged.includes("director legal"));
  // The director reports; the VP is now more than 90 min behind it: the VP is nudged, once.
  writeReport(rep("director", "legal", 170));
  const c = beatChain(io(175), "ops");
  assert.deepEqual(c.nudged, ["vp"]);
  assert.match(told.at(-1)!, /^tmux:vp .*Your VP report is stale: 1 report below not absorbed.*ops chain vp/);
  assert.deepEqual(beatChain(io(185), "ops").nudged, []);
});

test("AC-3: Since you last looked is only what came after his marker for that level, and opening the page clears it", () => {
  const w = world();
  assert.equal(seenOf("pm", "ENTAPPS-292"), null);
  const first = levelPage("pm", "ENTAPPS-292", w, { at: at(200), marker: seenOf("pm", "ENTAPPS-292") });
  assert.ok(first.since.lines.some((l) => l.text.startsWith("ENTAPPS-746")), "first visit: the past day");
  markSeen("pm", "ENTAPPS-292", first.at);
  const again = levelPage("pm", "ENTAPPS-292", w, { at: at(210), marker: seenOf("pm", "ENTAPPS-292") });
  assert.deepEqual(again.since.lines, []);
  writeReport(rep("manager", "ENTAPPS-746", 220, { headline: "S1 merged" }));
  const after = levelPage("pm", "ENTAPPS-292", world(), { at: at(230), marker: seenOf("pm", "ENTAPPS-292") });
  assert.deepEqual(after.since.lines.map((l) => [l.text, l.href]), [["ENTAPPS-746 · Requests added to a matter: S1 merged", "/chain/task-lead/ENTAPPS-746"]]);
  assert.equal(seenOf("director", "legal"), null, "one marker per level");
  markSeen("pm", "ENTAPPS-292", at(1)); // never moves back
  assert.equal(seenOf("pm", "ENTAPPS-292"), at(200));
});

test("AC-4: each level's seen-as is the ops chain command its agent reads", () => {
  assert.equal(seenAsCmd("vp", "all"), "ops chain vp");
  assert.equal(seenAsCmd("director", "legal"), "ops chain director legal");
  assert.equal(seenAsCmd("pm", "ENTAPPS-292"), "ops chain pm ENTAPPS-292");
  assert.equal(seenAsCmd("manager", "ENTAPPS-746"), "ops chain task-lead ENTAPPS-746");
  assert.equal(pageHref("manager", "ENTAPPS-746"), "/chain/task-lead/ENTAPPS-746");
});

test("AC-5: a ticket that becomes a task lead's, on no board, is asked for its first report on the next beat", () => {
  const told: string[] = [];
  const r = beatChain({
    deptKeys: () => [], depts: ["legal"], leads: ["ENTAPPS-1001"],
    window: (l: string, s: string) => (l === "manager" && s === "ENTAPPS-1001" ? "tmux:1001" : null),
    tell: (s: string, text: string) => { told.push(`${s} ${text}`); return true; },
    asked: new Map<string, string>(), nudged: new Map<string, string>(), at: at(300),
  }, "ops");
  assert.ok(r.asked.includes("manager ENTAPPS-1001"), r.asked.join());
  assert.match(told[0], /^tmux:1001 .*you haven't reported yet.*ops report task-lead ENTAPPS-1001/);
});
