// The task lead's lower deck (gh#328): five change sets as five Gantt rows, each label listing its
// sub-tasks, framed by the PM's row; and Approve's Jira step, which writes Target start and end to
// each open sub-task and never Due date, against a stubbed Jira. The worked example is deck-fixture.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
const HOME = (process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-deck-")));
import type { Crew } from "../crew.ts";
import type { Box, Plan } from "../plan.ts";
import type { Deck } from "../plan-deck.ts";
import type { DeckIo } from "../plan-cli.ts";
import type { Forecast, Row } from "../plan-time.ts";
import type { Client, Issue } from "../pm/jira.ts";
import type { GRow } from "../../../v2/src/lib/roadmap-gantt.ts";
const { boxFoot, boxLines, deckDates, deckLine, deckNote, deckRows, frameFinding, owed, writesOf } = await import("../plan-deck.ts");
const { Refused, writeDates } = await import("../plan-cli.ts");
const { frameOf } = await import("../plan-deck-read.ts");
const { normalize } = await import("../pm/jira.ts");
const { Service } = await import("../pm/service.ts");
const { DEFAULT_FIELD_IDS: IDS } = await import("../pm/task.ts");
const { layoutGantt } = await import("../../../v2/src/lib/roadmap-gantt.ts");
const { EPIC, K, KEY, plan, ROADMAP, SUBS } = await import("./deck-fixture.ts");

// Sun 29 Nov, 09:40 PT. S1 is in review from the loop (started Wed 25 Nov); the rest wait or can start.
const NOW = "2026-11-29T17:40:00.000Z", at = (iso: string) => Date.parse(iso);
const box = (state: Box["state"], word: string = state): Box => ({ state, word });
const STATES: Record<string, Box> = { S1: box("in review"), S2: box("ready", "starts on approval"), S3: box("waiting", "waits on S1"), S4: box("ready", "starts on approval"), S5: box("waiting", "waits on S2, S3") };
const row = (id: string, start: string, end: string, started?: string): Row => ({ id, kind: "step", lane: 1, start: at(start), built: null, end: at(end), whisker: null, actual: started ? { started } : {}, waits: false, text: "" });
// PT days: S1 25 → 30 Nov, S2 30 Nov → 3 Dec, S3 1 → 4 Dec, S4 7 → 8 Dec, S5 8 → 11 Dec (merged marks at his pace).
const F: Pick<Forecast, "rows" | "mergedAt" | "ready"> = {
  rows: [row("S1", "2026-11-25T18:00:00Z", "2026-11-30T18:00:00Z", "2026-11-25T18:00:00Z"), row("S2", "2026-11-30T18:00:00Z", "2026-12-02T18:00:00Z"), row("S3", "2026-12-01T18:00:00Z", "2026-12-03T18:00:00Z"),
    row("S4", "2026-12-07T18:00:00Z", "2026-12-08T18:00:00Z"), row("S5", "2026-12-08T18:00:00Z", "2026-12-10T18:00:00Z")],
  mergedAt: { S1: at("2026-11-30T20:00:00Z"), S2: at("2026-12-03T20:00:00Z"), S3: at("2026-12-04T20:00:00Z"), S4: at("2026-12-08T20:00:00Z"), S5: at("2026-12-11T20:00:00Z") },
  ready: at("2026-12-11T18:00:00Z"),
};
const FRAME = { start: "2026-11-17", end: "2026-11-27", from: "roadmap" as const, epic: EPIC, revision: 2 };
const deck = (o: Partial<Deck> = {}): Deck => ({ today: "2026-11-29", subs: SUBS, from: "jira", frame: FRAME, dates: deckDates(plan(), F, STATES), ready: "2026-12-11", ...o });
const rowsOf = (l: ReturnType<typeof deckRows>) => l.filter((x): x is GRow => "key" in x);

test("deckDates: each change set's Pacific days, from its forecast start to its merged mark; a started one keeps its real start", () => {
  assert.deepEqual(deckDates(plan(), F, STATES), {
    S1: { start: "2026-11-25", end: "2026-11-30", started: true }, S2: { start: "2026-11-30", end: "2026-12-03", started: false }, S3: { start: "2026-12-01", end: "2026-12-04", started: false },
    S4: { start: "2026-12-07", end: "2026-12-08", started: false }, S5: { start: "2026-12-08", end: "2026-12-11", started: false },
  });
  // Without his pace (fewer than 5 merges measured), the approved mark.
  assert.equal(deckDates(plan(), { rows: F.rows }, STATES).S5.end, "2026-12-10");
});

test("AC-1: five change sets are five Gantt rows, each label listing its sub-tasks, under the PM's row as the frame", () => {
  const lines = deckRows(plan(), STATES, deck()), rows = rowsOf(lines);
  assert.deepEqual(lines.filter((x) => "group" in x).map((x) => (x as { group: string }).group), ["Done before the plan", "Change sets · plan r1"]);
  const sets = rows.filter((x) => /^S\d$/.test(x.key));
  assert.equal(sets.length, 5, "one row per change set");
  assert.deepEqual(sets.map((x) => [x.title, x.keys]), [
    ["Survives a restart", ["843"]], ["Stages 3 and 4 read plainly", ["839", "840", "841", "842", "844"]], ["The official text, checked and current", ["537", "492", "516"]],
    ["Box labels a file ITAR or CUI", ["570"]], ["Stage 5: compliance and pushback", ["846"]],
  ]);
  assert.deepEqual(sets.map((x) => `${x.state} ${x.start}→${x.end}${x.word ? ` · ${x.word}` : ""}`), [
    "doing 2026-11-25→2026-11-30 · in review", "planned 2026-11-30→2026-12-03", "planned 2026-12-01→2026-12-04", "planned 2026-12-07→2026-12-08", "planned 2026-12-08→2026-12-11",
  ]);
  assert.deepEqual(sets.map((x) => x.after), [[], [], ["S1"], [], ["S2", "S3"]], "the arrows are depends_on");
  assert.equal(sets[1].ask, "2026-12-04", "the ◇: the earliest Due date Legal set among its sub-tasks");
  // 701 merged before the plan: its row stays, green, at its real dates.
  assert.deepEqual(rows.filter((x) => !/^S\d$/.test(x.key)).map((x) => [x.key, x.state, x.start, x.end, x.word, x.keys]), [[K(701), "done", "2026-11-20", "2026-11-21", "done 21 Nov", ["701"]]]);

  // Laid out by the PM's own layoutGantt: the frame's two ends sit at 17 Nov's left edge and 27 Nov's right edge, today and the finish on the axis.
  const l = layoutGantt(lines, { width: 1000, today: "2026-11-29", due: null, rowH: 26, groupH: 20, top: 48, frame: FRAME, finish: "2026-12-11" });
  const from = l.range.from, dx = 1000 / l.range.cols.length, x = (d: string) => ((at(`${d}T00:00:00Z`) - from) / 86_400_000) * dx;
  assert.equal(new Date(from).toISOString().slice(0, 10), "2026-11-16", "the axis starts the Monday before 701's start");
  assert.deepEqual([Math.round(l.frame!.x1), Math.round(l.frame!.x2), l.frame!.label], [Math.round(x("2026-11-17")), Math.round(x("2026-11-28")), "17 Nov → 27 Nov"]);
  assert.deepEqual(l.finish && [Math.round(l.finish.x), l.finish.label], [Math.round(x("2026-12-12")), "all PRs ready Fri 11 Dec"]);
  assert.equal(l.lines.filter((y) => y.row && /^S\d$/.test(y.row.key)).length, 5);
  const bars = (k: string) => l.lines.find((y) => y.row?.key === k)!.bars.map((b) => b.cls);
  assert.deepEqual([bars(K(701)), bars("S1"), bars("S2")], [["done"], ["est", "work"], ["est"]], "solid for done, solid to today then hatched for at work, hatched for planned");
  assert.ok(l.lines.find((y) => y.row?.key === "S2")!.ask! > 0);
});

test("the canvas carries no step id: a row's label, keys and word, and a box's sub-task lines and foot are words and Jira keys", () => {
  const rows = rowsOf(deckRows(plan(), STATES, deck()));
  for (const r of rows) for (const t of [r.title, r.word, ...(r.keys ?? [])]) assert.doesNotMatch(t, /\bS\d\b|\bP-[A-Z]/, `"${t}" on row ${r.key}`);
  const s2 = plan().steps[1];
  assert.deepEqual(boxLines(s2, SUBS).slice(0, 2), ["839  Contract applicability explains itself", "840  Stage 3 says what it found"]);
  assert.deepEqual(plan().steps.map(boxFoot), ["waits on nothing", "waits on nothing", "waits on S1", "waits on nothing", "waits on S2, S3"]);
  assert.deepEqual(boxLines(s2, []), ["839", "840", "841", "842", "844"], "offline with no kick-off copy: the keys alone");
});

test("the frame in words: the note, the progress line, and P-FRAME when the plan ends past the PM's row", () => {
  assert.equal(deckNote(deck()), "a box per change set: its id, its sub-tasks, what it waits on · the PM's row for this ticket: 17 Nov → 27 Nov; this plan's PRs are ready Fri 11 Dec, past it");
  assert.deepEqual(deckLine(plan(), STATES, deck()), { count: "5 change sets to build · 11 sub-tasks", ready: "all PRs ready Fri 11 Dec", late: "past the PM's row (27 Nov)" });
  const f = frameFinding(deck());
  assert.deepEqual([f?.rule, f?.level], ["P-FRAME", "warn"]);
  assert.match(f!.text, /^The plan ends Fri 11 Dec, 10 working days after the PM's row \(27 Nov\)/);
  assert.equal(frameFinding(deck({ ready: "2026-11-27" })), null, "inside the row: nothing to say");
  assert.equal(frameFinding(deck({ frame: null })), null);
});

test("frameOf: the approved roadmap's row for the ticket, else the board's Target dates", async () => {
  const home = HOME;
  {
    fs.mkdirSync(path.join(home, "roadmaps"), { recursive: true });
    // r3 is proposed and moves 536; r2, the approved one, is the frame.
    fs.writeFileSync(path.join(home, "roadmaps", `${EPIC}.json`), JSON.stringify({ ...ROADMAP, revision: 3, status: "proposed", rows: [{ ...ROADMAP.rows[0], end: "2026-12-11" }] }));
    fs.writeFileSync(path.join(home, "roadmaps", `${EPIC}.r2.json`), JSON.stringify(ROADMAP));
    assert.deepEqual(frameOf(KEY, EPIC), { start: "2026-11-17", end: "2026-11-27", from: "roadmap", epic: EPIC, revision: 2 });
    assert.deepEqual(frameOf(KEY, null), { start: "2026-11-17", end: "2026-11-27", from: "roadmap", epic: EPIC, revision: 2 }, "found by the roadmap that places it");
    assert.deepEqual(frameOf("ENTAPPS-999", null, { planStart: "2026-12-01", planEnd: "2026-12-05" }), { start: "2026-12-01", end: "2026-12-05", from: "jira", epic: null });
    assert.equal(frameOf("ENTAPPS-999", null, null), null);
  }
});

test("owed: each open sub-task of each change set not done, at its change set's dates; done, written and unchanged ones skipped", () => {
  const states = { ...STATES, S4: box("done", "merged #210") };
  const d = deck({ subs: SUBS.map((s) => (s.key === K(537) ? { ...s, target: { start: "2026-12-01", end: "2026-12-04" } } : s.key === K(516) ? { ...s, open: false, status: "Closed" } : s)) });
  const { write, skip } = owed({ ...plan("approved"), jira: { [K(492)]: { start: "2026-12-01", end: "2026-12-04", revision: 1, at: NOW, how: "fields" } } }, states, d);
  assert.deepEqual(write.map((w) => `${w.sub.slice(8)} ${w.start}→${w.end}`), ["843 2026-11-25→2026-11-30", "839 2026-11-30→2026-12-03", "840 2026-11-30→2026-12-03", "841 2026-11-30→2026-12-03", "842 2026-11-30→2026-12-03", "844 2026-11-30→2026-12-03", "846 2026-12-08→2026-12-11"]);
  assert.deepEqual(skip.map((s) => `${s.sub.slice(8)} ${s.why}`), ["537 unchanged", "492 written", "516 done", "570 done"]);
  assert.match(writesOf(plan(), STATES, deck(), "S2"), /^Target start 30 Nov and Target end 3 Dec on each of its 5 sub-tasks\. Due date is left alone\.$/);
  assert.match(writesOf(plan(), STATES, deck(), "S1"), /^Target start 25 Nov \(its real start\)/);
});

// ── Approve's write, through the real tracker service over a stubbed Jira ──
const mk = (key: string, cat: string, more: Record<string, unknown> = {}): Issue =>
  normalize({ key, fields: { summary: key, status: { name: cat, statusCategory: { key: cat } }, created: "2026-11-01T00:00:00.000+0000", updated: "2026-11-01T00:00:00.000+0000", ...more } as never });
/** A Jira with 536 on the board and its sub-tasks under it; it records every field it's asked to write. */
class StubJira {
  issues = new Map<string, Issue>(); board = [KEY]; writes: { key: string; fields: Record<string, unknown> }[] = []; refuse = new Set<string>();
  editable: Record<string, boolean> = { duedate: true, description: true, [IDS.targetStart]: true, [IDS.targetEnd]: true };
  constructor() {
    this.issues.set(KEY, mk(KEY, "indeterminate"));
    for (const s of SUBS) this.issues.set(s.key, mk(s.key, s.open ? "new" : "done", { parent: { key: KEY }, issuetype: { name: "Sub-task", subtask: true } }));
  }
  browseURL(k: string) { return `https://jira/browse/${k}`; }
  async search(jql: string) { return jql.startsWith("key in (") ? [] : this.board.map((k) => this.issues.get(k)!); }
  async get(key: string) { const is = this.issues.get(key); if (!is) throw new Error("404"); return structuredClone(is); }
  async editableFields() { return this.editable; }
  async updateFields(key: string, fields: Record<string, unknown>) { if (this.refuse.has(key)) throw new Error("HTTP 400: Jira refused it"); this.writes.push({ key, fields }); }
}
function deckWorld(p: Plan, j: StubJira, states = STATES) {
  let file: Plan = structuredClone(p);
  const svc = new Service(j as unknown as Client); svc.settleMs = 0;
  const io: DeckIo = { read: () => structuredClone(file), save: (x) => { file = structuredClone(x); }, now: () => NOW,
    deck: async () => ({ deck: deck(), states }), setDates: (sub, d) => svc.setSubtaskPlan(sub, d) };
  return { io, file: () => file };
}
const crew = (): Crew => ({ key: KEY, workers: [], log: [] });

test("AC-2: Approve writes Target start and end on each open sub-task, never Due date; a second press writes nothing", async () => {
  const j = new StubJira();
  // Before Approve: refused, and Jira is never asked.
  const before = deckWorld(plan("proposed"), j);
  await assert.rejects(writeDates(crew(), before.io), Refused);
  assert.equal(j.writes.length, 0, "0 writes before Approve");

  const w = deckWorld(plan("approved"), j), c = crew();
  const r = await writeDates(c, w.io);
  const open = SUBS.filter((s) => s.open).map((s) => s.key);
  assert.deepEqual(r.wrote.sort(), [...open].sort(), "one write per open sub-task");
  assert.deepEqual([r.failed, j.writes.length], [[], open.length]);
  for (const x of j.writes) {
    assert.deepEqual(Object.keys(x.fields).sort(), [IDS.targetEnd, IDS.targetStart].sort(), `${x.key}: Target start and Target end only`);
    assert.equal("duedate" in x.fields, false, `${x.key}: never Due date`);
  }
  const s2 = j.writes.filter((x) => ["839", "840", "841", "842", "844"].includes(x.key.slice(8)));
  assert.ok(s2.length === 5 && s2.every((x) => x.fields[IDS.targetStart] === "2026-11-30" && x.fields[IDS.targetEnd] === "2026-12-03"), "a change set's sub-tasks share its dates");
  assert.deepEqual(w.file().jira?.[K(843)], { start: "2026-11-25", end: "2026-11-30", revision: 1, at: NOW, how: "fields" }, "recorded as written");
  assert.match(c.log.at(-1)!.text, /11 of 11 sub-tasks written\. Due dates left alone\./);

  // A second press: nothing owed, nothing written.
  const again = await writeDates(crew(), w.io);
  assert.deepEqual([again.wrote, j.writes.length], [[], open.length], "0 writes on a second Approve");
  assert.ok(again.skipped.filter((s) => open.includes(s.sub)).every((s) => s.why === "written"));
});

test("a refused write leaves that sub-task unrecorded and the rest go on; the retry writes only what's missing; no target fields, the Planned line, still no Due date", async () => {
  const j = new StubJira(); j.refuse.add(K(840));
  const w = deckWorld(plan("approved"), j);
  const r = await writeDates(crew(), w.io);
  assert.deepEqual([r.wrote.length, r.failed.map((f) => f.sub)], [10, [K(840)]]);
  assert.equal(w.file().jira?.[K(840)], undefined);
  j.refuse.clear();
  const retry = await writeDates(crew(), w.io);
  assert.deepEqual(retry.wrote, [K(840)]);

  const k = new StubJira(); k.editable = { duedate: true, description: true };
  const line = deckWorld(plan("approved"), k);
  await writeDates(crew(), line.io);
  assert.ok(k.writes.length === 11 && k.writes.every((x) => Object.keys(x.fields).join() === "description" && /^Planned: /.test(String(x.fields.description))));
  assert.equal(line.file().jira?.[K(843)]?.how, "line");
});

test("the service refuses a done sub-task, one off the board, and bad dates, before writing", async () => {
  const j = new StubJira(), svc = new Service(j as unknown as Client);
  j.issues.set("HR-9", mk("HR-9", "new", { parent: { key: "HR-1" } }));
  for (const [k, p] of [[K(701), { start: "2026-12-01", end: "2026-12-02" }], ["HR-9", { start: "2026-12-01", end: "2026-12-02" }], [K(843), { start: "2026-12-02", end: "2026-12-01" }]] as const)
    await assert.rejects(svc.setSubtaskPlan(k, p), (e: Error) => e.constructor.name === "Refused");
  assert.equal(j.writes.length, 0);
});

test("Jira unreadable at Approve: nothing is written, and it says how to write it later", async () => {
  const j = new StubJira(), w = deckWorld(plan("approved"), j);
  await assert.rejects(writeDates(crew(), { ...w.io, deck: async () => null }), /ops plan write ENTAPPS-536/);
  assert.equal(j.writes.length, 0);
});
