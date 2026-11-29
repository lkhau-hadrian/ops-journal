// The Director's Workshop (gh#260): what an issue waits on, read from its "Depends on" line; every
// epic as a lane on one Gantt, with links drawn across lanes; a PM's roadmap taking its lane over
// once it has one; the PMs waiting on Lannon; and #258's blueprint read as a design picture.
import assert from "node:assert/strict";
import test from "node:test";
import type { Roadmap } from "../../../../src/lib/roadmap.ts";
import { blueprintDesign, codeOf, dependsOn, directorLines, laneOf, resolveDeps, waitingPms, atWork, type DirectorData, type DIssue } from "../director-workshop.ts";
import { layoutGantt, type GRow } from "../roadmap-gantt.ts";

test("Depends on: #N and piece codes, never what's in parentheses (a PR, a merge note)", () => {
  assert.deepEqual(dependsOn("Sub-task 3 of #257. Depends on #208 (F6b, the Workshop shell), #243 (195-3, the PM Workshop) and 257-1.\n- more"), ["#208", "#243", "257-1"]);
  assert.deepEqual(dependsOn("**Depends on:** 195-1 (merged in #280)"), ["195-1"]);
  assert.deepEqual(dependsOn("**Depends on:** 190-7, F6b (so the Workshop is the view that gets it)"), ["190-7", "F6b"]);
  assert.deepEqual(dependsOn("**Depends on:** none (it uses F2's `data-part` convention)"), []);
  assert.deepEqual(dependsOn("Nothing to wait on here, after all."), []);
  assert.equal(codeOf("[190-10] The PDF follows the blocks"), "190-10");
  assert.equal(codeOf("Plain title"), null);
});

test("codes resolve by the title that carries them; unknown names and the issue itself drop", () => {
  const deps = resolveDeps([
    { number: 208, title: "[F6b] The Workshop shell", body: "" },
    { number: 258, title: "[257-1] The master blueprint", body: "Depends on:** none" },
    { number: 260, title: "[257-3] The Director's Workshop", body: "Depends on #208 (F6b), 257-1, 257-3 and 999-9" },
  ]);
  assert.deepEqual(deps.get(260), [208, 258]);
  assert.deepEqual(deps.get(258), []);
});

const T = "2026-11-30";
const iss = (n: number, epic: number | null, o: Partial<DIssue> = {}): DIssue => ({ n, title: `Issue ${n}`, url: `https://github.com/x/y/issues/${n}`, open: true, epic, created: "2026-11-20T10:00:00Z", closed: null, started: null, after: [], ...o });
const data = (o: Partial<DirectorData> = {}): DirectorData => ({
  at: `${T}T18:00:00Z`, today: T, plans: {}, blueprint: null, blueprintNote: "",
  epics: [
    { n: 190, title: "Ink", url: "u", done: 1, total: 3, roadmap: null, base: null, kept: {}, verify: null },
    { n: 192, title: "Write-ups", url: "u", done: 0, total: 2, roadmap: null, base: null, kept: {}, verify: null },
  ],
  issues: [
    iss(212, 190, { open: false, closed: "2026-11-25T10:00:00Z", started: "2026-11-22T09:00:00Z" }),
    iss(216, 190, { started: "2026-11-28T09:00:00Z", after: [212] }),
    iss(217, 190, { after: [216, 231] }), // 231 sits in the other epic: a link across lanes
    iss(231, 192, { started: "2026-11-29T09:00:00Z" }),
    iss(232, 192, { after: [189] }), // 189 is off every lane (a closed epic's piece)
  ],
  ...o,
});
const rows = (d: DirectorData) => directorLines(d).filter((x): x is GRow => "key" in x);

test("a lane per epic: its head, done at its real dates, started ones from their first session, the rest not started", () => {
  const lines = directorLines(data());
  assert.deepEqual(lines.map((x) => ("key" in x ? x.key : `[${x.group}]`)), ["[gh#190]", "gh#212", "gh#216", "gh#217", "[gh#192]", "gh#231", "gh#232"]);
  const r = new Map(rows(data()).map((x) => [x.key, x]));
  assert.deepEqual([r.get("gh#212")!.state, r.get("gh#212")!.start, r.get("gh#212")!.end], ["done", "2026-11-22", "2026-11-25"]);
  assert.deepEqual([r.get("gh#216")!.state, r.get("gh#216")!.start], ["doing", "2026-11-28"]);
  assert.equal(r.get("gh#217")!.state, "unplanned");
});

test("a link to another epic's issue is drawn across lanes; one off every lane, and a done row's, are not", () => {
  const d = data(), lines = directorLines(d), lane = laneOf(lines), r = new Map(rows(d).map((x) => [x.key, x]));
  assert.deepEqual(r.get("gh#217")!.after, ["gh#216", "gh#231"]);
  assert.notEqual(lane.get("gh#217"), lane.get("gh#231"));
  assert.deepEqual(r.get("gh#232")!.after, [], "gh#189 isn't on the Gantt");
  assert.deepEqual(r.get("gh#212")!.after, []);
});

test("a PM's roadmap takes its lane over (its order, its dates), and lights its PM while it waits on him", () => {
  const roadmap: Roadmap = { epic: "gh#190", dept: "mc", revision: 2, status: "proposed", written: `${T}T17:00:00Z`, summary: "", window: { start: null, due: null, from: "jira" }, wip: 1,
    rows: [{ key: "gh#217", after: [], start: "2026-12-01", end: "2026-12-03", why: "first" }, { key: "gh#216", after: ["gh#217"], start: "2026-12-04", end: "2026-12-08", why: "then" }], dropped: [], approved: null, changes: [] };
  const verify = { revision: 2, since: roadmap.written, words: "Plan to verify" };
  const d = data({ epics: [{ ...data().epics[0], roadmap, verify }, data().epics[1]] });
  const lane190 = rows(d).filter((x) => laneOf(directorLines(d)).get(x.key) === "gh#190").map((x) => [x.key, x.state]);
  assert.deepEqual(lane190.filter(([, s]) => s !== "done"), [["gh#217", "planned"], ["gh#216", "doing"]], "a started issue stays in progress on the roadmap, as on the PM's");
  assert.deepEqual(waitingPms(d).map((e) => e.n), [190]);
  assert.deepEqual(waitingPms(data()), []);
});

test("the issues at work: an epic's sub-issue, open and already started", () => {
  assert.deepEqual(atWork(data()), ["gh#216", "gh#231"]);
});

test("#258's blueprint: its own design, each part touched by the sub-issues its touched_by names; none is null", () => {
  const raw = { version: 1, read_from: { commit: "054b3ce", date: "2026-11-29" },
    design: { parts: [{ id: "store", label: "Store and data model", kind: "store" }, { id: "flowmap", label: "The flow map", kind: "ui" }], links: [{ from: "flowmap", to: "store", label: "reads" }], machines: [] },
    parts: [{ id: "flowmap", touched_by: [{ epic: 257, n: 260, code: "257-3", state: "open" }, { epic: 190, n: 216, code: "190-7", state: "open" }] }] };
  const b = blueprintDesign(raw)!;
  assert.deepEqual(b.parts.map((p) => [p.id, p.steps]), [["store", []], ["flowmap", ["gh#260", "gh#216"]]]);
  assert.deepEqual(b.links, raw.design.links);
  assert.equal(blueprintDesign({ name: "no design" }), null);
  assert.equal(blueprintDesign(null), null);
});

test("pending: a row with no bar yet still shows what it waits on, ending at today on its row; without it, as the PM's Gantt draws", () => {
  const lines = directorLines(data());
  const o = { width: 700, today: T, due: null, rowH: 26, groupH: 26 };
  const keys = (l: ReturnType<typeof layoutGantt>) => l.arrows.map((a) => `${a.from}>${a.to}`);
  assert.deepEqual(keys(layoutGantt(lines, o)), ["gh#212>gh#216"]);
  assert.deepEqual(keys(layoutGantt(lines, { ...o, pending: true })), ["gh#212>gh#216", "gh#216>gh#217", "gh#231>gh#217"]);
});
