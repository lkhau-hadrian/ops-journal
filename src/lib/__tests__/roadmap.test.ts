// An epic's roadmap (gh#195, docs/pm-workshop.md §2.3, §3.3, §5.2): the check, the layout, the diff.
// The example is the wireframes' epic, ENTAPPS-980, on Sat 28 Nov 2026.
import assert from "node:assert/strict";
import test from "node:test";
import { refusal } from "../plan.ts";
import { addWorkdays, checkRoadmap, diffRoadmap, layoutRoadmap, phaseLabel, phasesOf, roadmapToVerify, shift, workdays, type BoardTicket, type DraftRow, type Roadmap, type RoadmapRow, type RowEstimate } from "../roadmap.ts";

const K = (n: number) => `ENTAPPS-${n}`;
const est = (days: number, p25: number | null = null, p75: number | null = null): RowEstimate => ({ days, p25, p75, text: `${days} days`, history: true });
const t = (n: number, statusCategory: string, actualStart = "", actualEnd = ""): BoardTicket => ({ key: K(n), statusCategory, actualStart, actualEnd });
const TICKETS = [
  t(981, "done", "2026-11-16", "2026-11-19"), t(982, "done", "2026-11-18", "2026-11-23"), t(983, "done", "2026-11-20", "2026-11-25"), t(984, "done", "2026-11-23", "2026-11-27"),
  t(985, "inprogress", "2026-11-24"), t(999, "inprogress", "2026-11-27"),
  t(986, "todo"), t(987, "todo"), t(988, "todo"), t(989, "todo"), t(990, "todo"),
];
const CTX = { tickets: TICKETS };
const row = (n: number, start: string, end: string, after: number[], o: Partial<RoadmapRow> = {}): RoadmapRow => ({ key: K(n), after: after.map(K), start, end, why: `why ${n}`, ...o });
const R1 = (): RoadmapRow[] => [
  row(985, "2026-11-24", "2026-12-01", [981]), row(999, "2026-11-27", "2026-12-01", [982]),
  row(986, "2026-12-02", "2026-12-04", [999], { est: est(3, 2, 5) }), row(987, "2026-12-02", "2026-12-07", [985], { set: "pm", est: est(6, 4, 9) }),
  row(988, "2026-12-07", "2026-12-14", [985, 986]), row(989, "2026-12-08", "2026-12-14", [987]), row(990, "2026-12-15", "2026-12-17", [983]),
];
const map = (o: Partial<Roadmap> = {}): Roadmap => ({
  epic: "ENTAPPS-980", dept: "legal", revision: 1, status: "proposed", written: "2026-11-28T23:40:00.000Z", summary: "s",
  window: { start: null, due: "2026-12-18", from: "jira" }, wip: 2, rows: R1(), dropped: [], approved: null, changes: [], ...o,
});
const rules = (f: { rule: string }[]) => f.map((x) => x.rule);
const text = (f: { rule: string; text: string }[], rule: string) => f.filter((x) => x.rule === rule).map((x) => x.text);
const swap = (rows: RoadmapRow[], n: number, o: Partial<RoadmapRow>) => rows.map((r) => (r.key === K(n) ? { ...r, ...o } : r));

test("working days: Monday to Friday, the end counted", () => {
  assert.equal(addWorkdays("2026-11-27", 1), "2026-11-30"); // Fri → Mon
  assert.equal(addWorkdays("2026-11-28", 0), "2026-11-30"); // a Saturday starts Monday
  assert.equal(workdays("2026-11-24", "2026-12-01"), 6);
  assert.equal(shift("2026-12-02", "2026-12-07"), 3);
  assert.equal(shift("2026-12-07", "2026-12-02"), -3);
});

test("the wireframes' r1 checks clean: no errors, no warnings", () => {
  assert.deepEqual(checkRoadmap(map(), CTX), []);
});

test("R-ACYCLIC: a cycle is refused with its path", () => {
  const f = checkRoadmap(map({ rows: swap(R1(), 986, { after: [K(999), K(988)] }) }), CTX);
  assert.deepEqual(text(f, "R-ACYCLIC"), ["the tickets go round in a circle: ENTAPPS-986 → ENTAPPS-988 → ENTAPPS-986"]);
  assert.ok(refusal(f));
});

test("R-ONCE: a ticket placed twice, or placed and dropped, is refused", () => {
  const rows = R1();
  assert.deepEqual(text(checkRoadmap(map({ rows: [...rows, rows[2]] }), CTX), "R-ONCE"), ["ENTAPPS-986 is placed twice"]);
  assert.deepEqual(text(checkRoadmap(map({ dropped: [{ key: K(990), because: "drop withdraw for now" }] }), CTX), "R-ONCE"), ["ENTAPPS-990 is both placed and dropped"]);
});

test("R-STARTED: an in-progress ticket's start can't move, only its end", () => {
  const f = checkRoadmap(map({ rows: swap(R1(), 985, { start: "2026-11-25" }) }), CTX);
  assert.deepEqual(text(f, "R-STARTED"), ["ENTAPPS-985 started 24 Nov: its start can't move, only its end"]);
  assert.deepEqual(text(checkRoadmap(map({ rows: swap(R1(), 985, { end: "2026-12-04" }) }), CTX), "R-STARTED"), [], "a later end is fine");
});

test("R-ORDER: a row can't start on or before what it waits on ends", () => {
  const f = checkRoadmap(map({ rows: swap(R1(), 986, { start: "2026-12-01" }) }), CTX);
  assert.deepEqual(text(f, "R-ORDER"), ["ENTAPPS-986 waits on ENTAPPS-999, which ends 1 Dec, but starts 1 Dec"]);
  // a done ticket waited on counts by its real end
  const g = checkRoadmap(map({ rows: swap(R1(), 990, { start: "2026-11-25", end: "2026-11-27", after: [K(983)] }) }), CTX);
  assert.deepEqual(text(g, "R-ORDER"), ["ENTAPPS-990 waits on ENTAPPS-983, which ends 25 Nov, but starts 25 Nov"]);
});

test("R-MISSING and R-DONE: every open ticket placed or dropped; done ones are never open", () => {
  const without = R1().filter((r) => r.key !== K(990));
  assert.deepEqual(text(checkRoadmap(map({ rows: without }), CTX), "R-MISSING"), ["ENTAPPS-990 is under the epic and isn't on the roadmap: place it, or drop it with his words"]);
  assert.deepEqual(checkRoadmap(map({ rows: without, dropped: [{ key: K(990), because: "drop withdraw for now" }] }), CTX), []);
  // 981–984 are done and not placed: no R-MISSING for them; placing one is refused
  const f = checkRoadmap(map({ rows: [...R1(), row(981, "2026-12-15", "2026-12-16", [])] }), CTX);
  assert.deepEqual(text(f, "R-DONE"), ["ENTAPPS-981 is done: its dates are history, so it isn't placed"]);
});

test("R-FOREIGN, R-AFTER, R-DATES and R-SHAPE give their reasons", () => {
  const f = checkRoadmap(map({ rows: [...R1(), row(702, "2026-12-15", "2026-12-16", [])] }), { tickets: TICKETS, elsewhere: { [K(702)]: "ENTAPPS-700" } });
  assert.deepEqual(text(f, "R-FOREIGN"), ["ENTAPPS-702 isn't under ENTAPPS-980 (its epic is ENTAPPS-700)"]);
  assert.deepEqual(text(checkRoadmap(map({ rows: swap(R1(), 988, { after: [K(985), K(977)] }) }), CTX), "R-AFTER"), ["ENTAPPS-988 waits on ENTAPPS-977, which isn't on this roadmap"]);
  assert.deepEqual(text(checkRoadmap(map({ rows: swap(R1(), 989, { start: "2026-12-15", end: "2026-12-14" }) }), CTX), "R-DATES"), ["ENTAPPS-989 ends 14 Dec, before it starts (15 Dec)"]);
  const bad = checkRoadmap({ ...map({ wip: 5 as 2 }), rows: [{ ...R1()[0], why: " " }] }, CTX);
  assert.deepEqual(text(bad, "R-SHAPE"), ["wip is 5: tickets in flight at once is 1, 2 or 3", "ENTAPPS-985 has no why: say why it's placed there"]);
  assert.deepEqual(rules(checkRoadmap(null, CTX)), ["R-SHAPE"]);
});

test("R-WIP, R-TIGHT and R-WINDOW warn and never refuse", () => {
  const crowded = checkRoadmap(map({ rows: swap(R1(), 990, { start: "2026-12-02", end: "2026-12-04" }) }), CTX);
  assert.deepEqual(text(crowded, "R-WIP"), ["3 tickets in flight on 2 Dec, with wip 2 (and 2 more working days)"]);
  const tight = checkRoadmap(map({ rows: swap(R1(), 986, { start: "2026-12-02", end: "2026-12-02", set: "pm" }) }), CTX);
  assert.deepEqual(text(tight, "R-TIGHT"), ["ENTAPPS-986 has 1 day; similar tickets took 2 to 5"]);
  const late = checkRoadmap(map({ window: { start: null, due: "2026-12-16", from: "lannon" } }), CTX);
  assert.deepEqual(text(late, "R-WINDOW"), ["ENTAPPS-990 ends 17 Dec, after the epic's due date (16 Dec)"]);
  for (const f of [crowded, tight, late]) { assert.ok(f.every((x) => x.level === "warn")); assert.equal(refusal(f), null); }
});

test("layoutRoadmap: the wireframes' r1, from estimates, the PM's order and wip 2", () => {
  const draft: DraftRow[] = [
    { key: K(985), after: [K(981)], why: "w", est: est(6) }, { key: K(999), after: [K(982)], why: "w", est: est(3) },
    { key: K(986), after: [K(999)], why: "w", est: est(3, 2, 5) }, { key: K(987), after: [K(985)], why: "w", est: est(6, 4, 9), set: "pm", start: "2026-12-02", end: "2026-12-07" },
    { key: K(988), after: [K(985), K(986)], why: "w", est: est(6) }, { key: K(989), after: [K(987)], why: "w", est: est(5) },
    { key: K(990), after: [K(983)], why: "w", est: est(3) }, { key: K(981), after: [], why: "done: left out", est: est(2) },
  ];
  // Each on a north-star part of its own, so the floor (gh#397) holds none back and wip 2 decides.
  const laid = layoutRoadmap(draft, { today: "2026-11-28", wip: 2, window: { start: null }, tickets: TICKETS, parts: (k) => [k] });
  assert.deepEqual(laid.map((r) => [r.key.slice(8), r.start, r.end]), [
    ["985", "2026-11-24", "2026-12-01"], ["999", "2026-11-27", "2026-12-01"], ["986", "2026-12-02", "2026-12-04"], ["987", "2026-12-02", "2026-12-07"],
    ["988", "2026-12-07", "2026-12-14"], ["989", "2026-12-08", "2026-12-14"], ["990", "2026-12-15", "2026-12-17"],
  ]);
  assert.equal(laid[0].locked, "2026-11-24", "in progress: its real start, locked");
  assert.deepEqual(checkRoadmap(map({ rows: laid }), CTX), [], "what the layout gives passes the check");
});

test("layoutRoadmap: what a row waits on is placed first; wip 1 runs one at a time; no estimate is the labelled fallback", () => {
  const tickets = [t(1, "todo"), t(2, "todo"), t(3, "todo")];
  const draft: DraftRow[] = [{ key: K(2), after: [K(1)], why: "w", est: est(2) }, { key: K(1), after: [], why: "w", est: est(2) }, { key: K(3), after: [], why: "w" }];
  const laid = layoutRoadmap(draft, { today: "2026-11-30", wip: 1, window: { start: "2026-12-01" }, tickets });
  assert.deepEqual(laid.map((r) => [r.key, r.start, r.end]), [[K(2), "2026-12-03", "2026-12-04"], [K(1), "2026-12-01", "2026-12-02"], [K(3), "2026-12-07", "2026-12-11"]]);
  assert.equal(laid[2].est?.text, "no history: 5 working days");
});

test("layoutRoadmap: an overdue in-progress row ends no earlier than today", () => {
  const laid = layoutRoadmap([{ key: K(985), after: [], why: "w", est: est(2) }], { today: "2026-12-02", wip: 2, window: { start: null }, tickets: TICKETS });
  assert.deepEqual([laid[0].start, laid[0].end], ["2026-11-24", "2026-12-02"]);
});

test("diffRoadmap: exactly the moved rows, against the last approved revision", () => {
  const r2 = map({ revision: 2, window: { start: null, due: "2027-01-15", from: "lannon", words: "Legal moved the deadline to 15 Jan" },
    rows: [...swap(swap(swap(R1(), 985, { end: "2026-12-04" }), 987, { start: "2026-12-07", end: "2026-12-10" }), 989, { start: "2026-12-11", end: "2026-12-17" }).filter((r) => r.key !== K(990)), row(1010, "2026-12-15", "2026-12-21", [988])],
    dropped: [{ key: K(990), because: "drop withdraw for now" }] });
  assert.deepEqual(diffRoadmap(map({ status: "approved" }), r2), {
    moved: [
      { key: K(985), from: { start: "2026-11-24", end: "2026-12-01" }, to: { start: "2026-11-24", end: "2026-12-04" }, startDays: 0, endDays: 3 },
      { key: K(987), from: { start: "2026-12-02", end: "2026-12-07" }, to: { start: "2026-12-07", end: "2026-12-10" }, startDays: 3, endDays: 3 },
      { key: K(989), from: { start: "2026-12-08", end: "2026-12-14" }, to: { start: "2026-12-11", end: "2026-12-17" }, startDays: 3, endDays: 3 },
    ],
    added: [K(1010)],
    dropped: [{ key: K(990), because: "drop withdraw for now" }],
    window: { from: "2026-12-18", to: "2027-01-15" },
  });
  assert.equal(diffRoadmap(null, r2), null, "no approved revision: no ghosts");
});

test("roadmapToVerify: a proposed revision carries the dot; approve clears it", () => {
  assert.deepEqual(roadmapToVerify(map()), { revision: 1, since: "2026-11-28T23:40:00.000Z", words: "Roadmap to verify" });
  assert.equal(roadmapToVerify(map({ status: "approved" })), null);
  assert.equal(roadmapToVerify(map({ status: "changes" })), null);
});

test("R-ORDER on a started ticket (ENTAPPS-292, 30 Nov): its start is history, so it's placed after what it waits on by its end", () => {
  // 999 started 27 Nov and now waits on 985 (ends 1 Dec): its start stays, its end comes after 985's.
  const ok = checkRoadmap(map({ rows: swap(R1(), 999, { after: [K(985)], end: "2026-12-03" }) }), CTX);
  const of999 = (xs: string[]) => xs.filter((x) => x.startsWith("ENTAPPS-999 "));
  assert.deepEqual([of999(text(ok, "R-ORDER")), of999(text(ok, "R-STARTED"))], [[], []]);
  const bad = checkRoadmap(map({ rows: swap(R1(), 999, { after: [K(985)], end: "2026-12-01" }) }), CTX);
  assert.deepEqual(of999(text(bad, "R-ORDER")), ["ENTAPPS-999 waits on ENTAPPS-985, which ends 1 Dec, but ends 1 Dec: a started ticket's rest comes after it, so it ends later"]);
});

test("phases (gh#450): optional, { id, name } when given, one name per id; phasesOf bands them A first, the unphased last", () => {
  const A = { id: "A", name: "Release" }, B = { id: "B", name: "Match the memo" };
  const phased = R1().map((r, i) => (i === 6 ? r : { ...r, phase: i % 2 ? A : B }));
  assert.deepEqual(checkRoadmap(map({ rows: phased }), CTX), [], "a roadmap with phases checks clean");
  assert.deepEqual(text(checkRoadmap(map({ rows: swap(R1(), 986, { phase: { id: "A" } as never }) }), CTX), "R-SHAPE"), ["ENTAPPS-986's phase isn't { id, name }, each with words"]);
  assert.deepEqual(text(checkRoadmap(map({ rows: swap(phased, 988, { phase: { id: "A", name: "Ship" } }) }), CTX), "R-PHASE"), ["phase A is named both “Release” and “Ship” (ENTAPPS-988): give it one name"]);
  const bands = phasesOf(phased);
  assert.deepEqual(bands.map((b) => [phaseLabel(b.phase), b.rows.map((r) => r.key.slice(8)), b.start, b.end]), [
    ["A · Release", ["999", "987", "989"], "2026-11-27", "2026-12-14"],
    ["B · Match the memo", ["985", "986", "988"], "2026-11-24", "2026-12-14"],
    ["Unphased", ["990"], "2026-12-15", "2026-12-17"],
  ]);
  assert.deepEqual(phasesOf(R1()), [], "no phase on any row: no bands, the rows as they always were");
});
