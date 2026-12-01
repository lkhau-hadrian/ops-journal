// The PM's Workshop Gantt (gh#195 195-3): rows in roadmap order with done tickets kept green, the
// progress line, and the day axis. The wireframes' epic, ENTAPPS-980, on Thu 10 Dec with r2 approved.
import assert from "node:assert/strict";
import test from "node:test";
import { ganttRows, layoutGantt, movedLine, progressOf, treeSteps, type GanttTicket, type GLine, type GRow, type RoadmapData } from "../roadmap-gantt.ts";
import type { Roadmap, RoadmapRow } from "../../../../src/lib/roadmap.ts";

const K = (n: number) => `ENTAPPS-${n}`;
const tk = (n: number, statusCategory: string, o: Partial<GanttTicket> = {}): GanttTicket => ({ key: K(n), title: `Ticket ${n}`, url: `https://jira/${n}`, statusCategory, actualStart: "", actualEnd: "", planStart: "", planEnd: "", blockedBy: [], ...o });
const row = (n: number, start: string, end: string, after: number[] = []): RoadmapRow => ({ key: K(n), after: after.map(K), start, end, why: `why ${n}` });
const R2: Roadmap = {
  epic: "ENTAPPS-980", dept: "legal", revision: 2, status: "approved", written: "2026-12-02T19:20:00Z", summary: "", wip: 2,
  window: { start: null, due: "2027-01-15", from: "lannon" }, approved: { at: "2026-12-02T20:00:00Z", revision: 2, words: "yes" }, changes: [],
  rows: [row(985, "2026-11-24", "2026-12-04", [981]), row(986, "2026-12-02", "2026-12-04", [999]), row(987, "2026-12-07", "2026-12-10", [985]), row(988, "2026-12-07", "2026-12-14", [985, 986]), row(989, "2026-12-11", "2026-12-17", [987]), row(1010, "2026-12-15", "2026-12-21", [988])],
  dropped: [{ key: K(990), because: "drop withdraw for now" }],
};
// 981 has left the board (its 90 days are up): only the kept record has it.
const DATA = (o: Partial<RoadmapData> = {}): RoadmapData => ({
  at: "2026-12-10T18:00:00Z", today: "2026-12-10",
  epic: { key: "ENTAPPS-980", title: "My Legal Requests, phase 2", dept: "legal", url: "", planStart: "", planEnd: "2026-12-18" },
  roadmap: R2, base: R2, findings: [], verify: null, plans: { [K(1010)]: { revision: 1, since: "2026-12-09T10:00:00Z", words: "Plan to verify" } },
  tickets: [
    tk(982, "done", { actualStart: "2026-11-18", actualEnd: "2026-11-23" }), tk(983, "done", { actualStart: "2026-11-20", actualEnd: "2026-11-25" }), tk(984, "done", { actualStart: "2026-11-23", actualEnd: "2026-11-27" }),
    tk(999, "done", { actualStart: "2026-11-27", actualEnd: "2026-12-01" }), tk(985, "done", { actualStart: "2026-11-24", actualEnd: "2026-12-03" }),
    tk(986, "done", { actualStart: "2026-12-02", actualEnd: "2026-12-04" }), tk(987, "done", { actualStart: "2026-12-07", actualEnd: "2026-12-09" }),
    tk(988, "inprogress", { actualStart: "2026-12-07" }), tk(989, "inprogress", { actualStart: "2026-12-10" }), tk(1010, "todo"), tk(990, "todo"),
  ],
  kept: {
    [K(981)]: { title: "Request form fields", start: "2026-11-16", end: "2026-11-19", seen: "2026-11-19T20:00:00Z" },
    [K(999)]: { title: "Ticket 999", start: "2026-11-27", end: "2026-12-01", seen: "2026-12-02T19:20:00Z", planned: { start: "2026-11-27", end: "2026-12-01" } },
    [K(985)]: { title: "Ticket 985", start: "2026-11-24", end: "2026-12-03", seen: "2026-12-03T20:00:00Z", planned: { start: "2026-11-24", end: "2026-12-04" } },
  },
  ...o,
});
const rowsOf = (l: GLine[]) => l.filter((x): x is GRow => "key" in x);
const view = (l: GLine[]) => l.map((x) => ("key" in x ? `${x.key.slice(8)} ${x.state}${x.word ? ` · ${x.word}` : ""}` : `# ${x.group}`));

test("ganttRows: done tickets stay, where they stood; the rest in roadmap order, dropped and unplaced listed", () => {
  assert.deepEqual(view(ganttRows(DATA())), [
    "# Done before this roadmap", "982 done · done", "983 done · done", "984 done · done", "981 done · done",
    "# The roadmap · r2 approved", "999 done · done · on time", "985 done · done · 1 d early", "986 done · done · on time", "987 done · done · 1 d early",
    "988 doing · in progress", "989 doing · in progress", "1010 planned",
    "# Dropped", "990 dropped · dropped: “drop withdraw for now”",
  ]);
  const r = rowsOf(ganttRows(DATA()));
  assert.deepEqual([r.find((x) => x.key === K(981))?.start, r.find((x) => x.key === K(981))?.title], ["2026-11-16", "Request form fields"], "kept only: its dates from the record");
  assert.deepEqual([r.find((x) => x.key === K(989))?.start, r.find((x) => x.key === K(1010))?.dot?.words], ["2026-12-10", "Plan to verify"], "in progress from its real start; a ticket's own plan dot");
});

test("ganttRows: blocked when its start has passed and what it waits on is open; over when past its end", () => {
  const tickets = DATA().tickets.map((t) => (t.key === K(987) ? { ...t, statusCategory: "inprogress", actualEnd: "" } : t));
  const r = rowsOf(ganttRows(DATA({ tickets, today: "2026-12-14" })));
  assert.equal(r.find((x) => x.key === K(987))?.word, "2 d over");
  const late = rowsOf(ganttRows(DATA({ tickets: tickets.map((t) => (t.key === K(989) ? { ...t, statusCategory: "todo", actualStart: "" } : t)), today: "2026-12-14" })));
  assert.deepEqual([late.find((x) => x.key === K(989))?.state, late.find((x) => x.key === K(989))?.word], ["blocked", "blocked by ENTAPPS-987"]);
});

test("ganttRows: an open ticket the roadmap hasn't placed is listed; with no roadmap, the board as it is", () => {
  const extra = DATA({ tickets: [...DATA().tickets, tk(1011, "todo", { planEnd: "2026-12-20", planStart: "2026-12-16" })] });
  assert.deepEqual(view(ganttRows(extra)).slice(-2), ["# Under the epic, not on the roadmap", "1011 unplanned · Jira's dates · not on the roadmap"]);
  const none = ganttRows(DATA({ roadmap: null, base: null, kept: {} }));
  assert.deepEqual(view(none).filter((x) => x.startsWith("#")), ["# Done", "# Under the epic · no roadmap yet"]);
});

test("progressOf: every ticket once, the kept one counted, dropped not; the finish against the due date", () => {
  const p = progressOf(DATA(), ganttRows(DATA()));
  assert.deepEqual([p.count, p.verdict, p.finish, p.late], ["8 of 11 done · 2 in progress", "on track for Fri 15 Jan", "2026-12-21", false]);
  const tight = DATA({ roadmap: { ...R2, window: { ...R2.window, due: "2026-12-16" } } });
  assert.equal(progressOf(tight, ganttRows(tight)).verdict, "3 working days late for 16 Dec");
  const open = DATA({ roadmap: { ...R2, window: { ...R2.window, due: null } }, epic: { ...DATA().epic, planEnd: "" } });
  assert.equal(progressOf(open, ganttRows(open)).verdict, "finishing 21 Dec · no due date");
  const none = DATA({ roadmap: null, base: null });
  assert.equal(progressOf(none, ganttRows(none)).verdict, "due Fri 18 Dec · no roadmap yet");
});

test("layoutGantt: a Monday-to-Sunday axis, weekends, bars at their dates, arrows end to start, today and the due line", () => {
  const lines = ganttRows(DATA({ roadmap: { ...R2, window: { ...R2.window, due: "2026-12-18" } } }));
  const l = layoutGantt(lines, { width: 700, today: "2026-12-10", due: "2026-12-18", rowH: 26, groupH: 20 });
  // 16 Nov (Mon) to 27 Dec (Sun): 6 weeks, 42 days, so 700/42 px a day
  assert.equal(new Date(l.range.from).toISOString().slice(0, 10), "2026-11-16");
  assert.equal(l.range.cols.length, 42);
  assert.deepEqual([l.days.length, l.ticks.map((t) => t.label)], [12, ["16 Nov", "23 Nov", "30 Nov", "7 Dec", "14 Dec", "21 Dec"]]);
  const day = 700 / 42, at = (d: number) => Math.round(d * day * 10) / 10;
  const line = (k: number) => l.lines.find((x) => x.row?.key === K(k))!;
  // 985 done 24 Nov – 3 Dec (days 8 to 17), planned to 4 Dec: the plan outline under the green bar
  assert.deepEqual(line(985).bars.map((b) => [b.cls, Math.round(b.x * 10) / 10, Math.round(b.w * 10) / 10]), [["plan", at(8), at(11)], ["done", at(8), at(10)]]);
  // 988 in progress since 7 Dec, to 14 Dec: hatched to its end, solid to today (10 Dec)
  assert.deepEqual(line(988).bars.map((b) => b.cls), ["est", "work"]);
  assert.equal(Math.round(line(988).bars[1].w * 10) / 10, at(4));
  // 987 → 989: from the end of 987's real bar (after 9 Dec) to 989's start (10 Dec)
  const a = l.arrows.find((x) => x.from === K(987) && x.to === K(989))!;
  assert.match(a.d, new RegExp(`^M${at(24)},`));
  assert.equal(Math.round(l.today.x * 10) / 10, Math.round((24 + 0.5) * day * 10) / 10);
  assert.deepEqual([Math.round(l.due!.x * 10) / 10, l.due!.label], [at(33), "due Fri 18 Dec"]);
});

test("layoutGantt: narrow weeks tick every second or fourth Monday", () => {
  const l = layoutGantt(ganttRows(DATA()), { width: 200, today: "2026-12-10", due: null, rowH: 26, groupH: 20 });
  assert.deepEqual(l.ticks.map((t) => t.label), ["16 Nov", "30 Nov", "14 Dec"]);
});

test("layoutGantt: a due date far past the work is left off the axis (the header still says it)", () => {
  const l = layoutGantt(ganttRows(DATA({ roadmap: { ...R2, window: { ...R2.window, due: "2027-09-01" } } })), { width: 700, today: "2026-12-10", due: "2027-09-01", rowH: 26, groupH: 20 });
  assert.equal(l.due, null);
});

// Wed 2 Dec: Lannon's change — "Legal moved the deadline to 15 Jan. Add the FAR clause picker, and drop withdraw for now." r2 is proposed; r1 is approved.
const R1: Roadmap = { ...R2, revision: 1, window: { start: null, due: "2026-12-18", from: "jira" }, dropped: [], approved: { at: "2026-11-29T00:02:00Z", revision: 1, words: "yes" },
  rows: [row(985, "2026-11-24", "2026-12-01", [981]), row(999, "2026-11-27", "2026-12-01", [982]), row(986, "2026-12-02", "2026-12-04", [999]), row(987, "2026-12-02", "2026-12-07", [985]), row(988, "2026-12-07", "2026-12-14", [985, 986]), row(989, "2026-12-08", "2026-12-14", [987]), row(990, "2026-12-15", "2026-12-17", [983])] };
const CHANGED = (): RoadmapData => DATA({
  today: "2026-12-02", base: R1,
  roadmap: { ...R2, status: "proposed", approved: R1.approved, changes: [{ at: "2026-12-02T19:00:00Z", revision: 1, note: "Legal moved the deadline to 15 Jan", because: "Legal moved the deadline to 15 Jan" }] },
  tickets: DATA().tickets.map((t) => (["985", "986", "987"].includes(t.key.slice(8)) ? { ...t, statusCategory: t.key === K(985) ? "inprogress" : "todo", actualEnd: "", actualStart: t.key === K(985) ? "2026-11-24" : "" } : ["988", "989"].includes(t.key.slice(8)) ? { ...t, statusCategory: "todo", actualStart: "" } : t)),
  kept: { [K(999)]: DATA().kept[K(999)] },
});

test("what moved (195-4): a ghost at each old date, the shift at the new bar, new and dropped, against the approved r1", () => {
  const r = rowsOf(ganttRows(CHANGED())), at = (n: number) => r.find((x) => x.key === K(n))!;
  assert.deepEqual([at(985).ghost, at(985).word], [{ start: "2026-11-24", end: "2026-12-01" }, "end +3 d · start kept · in progress"]);
  assert.deepEqual([at(987).ghost, at(987).word, at(989).word], [{ start: "2026-12-02", end: "2026-12-07" }, "+3 d", "+3 d"]);
  assert.deepEqual([at(986).ghost, at(988).ghost], [undefined, undefined], "986 and 988 didn't move");
  assert.deepEqual([at(1010).tag, at(1010).word, at(1010).ghost], ["new", "new", undefined]);
  assert.deepEqual([at(990).state, at(990).ghost], ["dropped", { start: "2026-12-15", end: "2026-12-17" }]);
  assert.equal(movedLine(CHANGED()), "vs r1: 3 moved · 1 added · 1 dropped · due 18 Dec → 15 Jan · because “Legal moved the deadline to 15 Jan”");
  const l = layoutGantt(ganttRows(CHANGED()), { width: 900, today: "2026-12-02", due: "2027-01-15", wasDue: "2026-12-18", rowH: 26, groupH: 20 });
  const line = (n: number) => l.lines.find((x) => x.row?.key === K(n))!;
  assert.deepEqual([line(987).bars[0].cls, line(990).bars.map((b) => b.cls)], ["ghost", ["ghost"]]);
  assert.equal(l.was?.label, "was due 18 Dec");
  // the same revision approved, or none approved yet: no ghosts
  const none = rowsOf(ganttRows({ ...CHANGED(), base: null }));
  assert.ok(none.every((x) => !x.ghost && !x.tag));
  assert.equal(movedLine({ ...CHANGED(), base: null }), null);
});

test("treeSteps: done tickets are green leaves with their date; edges only between tickets on the tree", () => {
  const t = treeSteps(ganttRows(DATA())), at = (n: number) => t.find((x) => x.id === K(n))!;
  // Done and in progress are Jira's statuses, labelled so (gh#399): never read as the agents' work.
  assert.deepEqual(at(987).box, { state: "done", word: "Jira: done 9 Dec" });
  assert.deepEqual([at(988).box, at(1010).box], [{ state: "building", word: "Jira: in progress" }, { state: "waiting", word: "after 988" }]);
  assert.equal(treeSteps(ganttRows(DATA()), "GitHub").find((x) => x.id === K(988))!.box.word, "GitHub: in progress", "a gh#N epic's are GitHub's");
  assert.deepEqual(at(985).depends_on, [K(981)], "981 is done before the roadmap, kept on the tree: the edge stays");
  assert.ok(t.every((x) => x.depends_on.every((d) => t.some((y) => y.id === d))));
  assert.equal(t.some((x) => x.id === K(990)), false, "dropped tickets aren't on the tree");
  const c = treeSteps(ganttRows(CHANGED()));
  assert.deepEqual([c.find((x) => x.id === K(987))!.box.word, c.find((x) => x.id === K(1010))!.box.word], ["Δ after 985", "new · after 988"]);
});

test("the floor (gh#397): a roadmap the forecast lays draws the project's tickets end to end, each bar after the one before", async () => {
  const { layoutRoadmap } = await import("../../../../src/lib/roadmap.ts");
  const ks = [1101, 1102, 1103, 1104], est = { days: 3, p25: 2, p75: 4, text: "3 d", history: true };
  const tickets = ks.map((n) => tk(n, "todo"));
  const rows = layoutRoadmap(ks.map((n) => ({ key: K(n), after: [], why: `why ${n}`, est })), { today: "2026-11-30", wip: 3, window: { start: null }, tickets: tickets.map((t) => ({ ...t, statusCategory: "new" })) });
  const d = DATA({ roadmap: { ...R2, rows, dropped: [] }, base: null, tickets, kept: {}, plans: {}, today: "2026-11-30" });
  const r = rowsOf(ganttRows(d)).filter((x) => ks.map(K).includes(x.key));
  assert.deepEqual(r.map((x) => [x.key.slice(8), x.start, x.end]), [["1101", "2026-11-30", "2026-12-02"], ["1102", "2026-12-03", "2026-12-07"], ["1103", "2026-12-08", "2026-12-10"], ["1104", "2026-12-11", "2026-12-15"]]);
  const bars = layoutGantt(ganttRows(d), { width: 900, today: "2026-11-30", due: null, rowH: 26, groupH: 20 }).lines.filter((l) => l.row && ks.map(K).includes(l.row.key)).map((l) => l.bars.find((b) => b.cls !== "ghost")!);
  for (let i = 1; i < bars.length; i++) assert.ok(bars[i].x >= bars[i - 1].x + bars[i - 1].w, `bar ${i + 1} starts after bar ${i} ends`);
});

test("phases (gh#450): the roadmap's rows under phase bands, A first, the unphased last; each head names its phase and its tickets' span", () => {
  const A = { id: "A", name: "Release" }, B = { id: "B", name: "Match the memo" };
  const at: Record<string, typeof A> = { [K(988)]: A, [K(1010)]: A, [K(985)]: B, [K(987)]: B, [K(989)]: B };
  const phased = { ...R2, rows: R2.rows.map((r) => (at[r.key] ? { ...r, phase: at[r.key] } : r)) };
  const lines = ganttRows(DATA({ roadmap: phased, base: phased }));
  assert.deepEqual(view(lines), [
    "# Done before this roadmap", "982 done · done", "983 done · done", "984 done · done", "981 done · done",
    "# The roadmap · r2 approved",
    "# A · Release", "988 doing · in progress", "1010 planned",
    "# B · Match the memo", "985 done · done · 1 d early", "987 done · done · 1 d early", "989 doing · in progress",
    "# Unphased", "999 done · done · on time", "986 done · done · on time",
    "# Dropped", "990 dropped · dropped: “drop withdraw for now”",
  ]);
  const heads = lines.filter((x): x is Extract<GLine, { group: string }> => !("key" in x) && !!x.band).map((x) => x.band);
  assert.deepEqual(heads.map((b) => [b!.phase?.id ?? null, b!.start, b!.end, b!.n]), [["A", "2026-12-07", "2026-12-21", 2], ["B", "2026-11-24", "2026-12-17", 3], [null, "2026-11-27", "2026-12-04", 2]]);
  assert.deepEqual(rowsOf(lines).find((x) => x.key === K(985))?.phase, B, "a done row keeps its phase");
  const l = layoutGantt(lines, { width: 700, today: "2026-12-10", due: "2026-12-18", rowH: 26, groupH: 20 });
  assert.deepEqual(l.bands.map((b) => [b.h, b.label, b.none]), [[20 + 2 * 26, "7 Dec – 21 Dec · 11 d", false], [20 + 3 * 26, "24 Nov – 17 Dec · 18 d", false], [20 + 2 * 26, "27 Nov – 4 Dec · 6 d", true]]);
  const b = l.bands[0], row1010 = l.lines.find((x) => x.row?.key === K(1010))!;
  assert.ok(b.x1! < b.x2! && b.y + b.h === row1010.y + row1010.h, "A's band runs from its head to its last row's foot");
  assert.deepEqual(layoutGantt(ganttRows(DATA()), { width: 700, today: "2026-12-10", due: null, rowH: 26, groupH: 20 }).bands, [], "no phases: no bands");
});
