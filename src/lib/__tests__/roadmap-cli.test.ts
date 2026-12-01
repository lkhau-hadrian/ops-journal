// `ops roadmap`'s rules (gh#195, docs/pm-workshop.md §4): propose and change never write Jira; Approve
// writes each changed open row once, never Due date; a retry writes only what's missing. The board,
// the store and Jira are stood in for, and every write is counted. The wireframes' epic, ENTAPPS-980.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Decision } from "../decisions.ts";
import { approve, change, liveRoadmapIo, propose, readBoard, Refused, show, write, type EpicBoard, type EpicTicket, type RoadmapIo } from "../roadmap-cli.ts";
import { keepDone, type Kept, type Roadmap, type RowEstimate } from "../roadmap.ts";

const K = (n: number) => `ENTAPPS-${n}`;
const est = (days: number): RowEstimate => ({ days, p25: null, p75: null, text: `${days} days`, history: true });
const tk = (n: number, statusCategory: string, o: Partial<EpicTicket> = {}): EpicTicket => ({ key: K(n), title: `Ticket ${n}`, statusCategory, actualStart: "", actualEnd: "", planStart: "", planEnd: "", children: 2, ...o });
const board = (): EpicBoard => ({
  dept: "legal", deptName: "Legal", epic: { key: "ENTAPPS-980", title: "My Legal Requests, phase 2", planStart: "", planEnd: "2026-12-18" }, pool: [],
  tickets: [
    tk(981, "done", { actualStart: "2026-11-16", actualEnd: "2026-11-19" }), tk(982, "done", { actualStart: "2026-11-18", actualEnd: "2026-11-23" }),
    tk(983, "done", { actualStart: "2026-11-20", actualEnd: "2026-11-25" }), tk(984, "done", { actualStart: "2026-11-23", actualEnd: "2026-11-27" }),
    tk(985, "inprogress", { actualStart: "2026-11-24" }), tk(999, "inprogress", { actualStart: "2026-11-27", planStart: "2026-11-27", planEnd: "2026-12-01" }),
    tk(986, "todo", { blockedBy: [K(999)] }), tk(987, "todo"), tk(988, "todo"), tk(989, "todo"), tk(990, "todo"),
  ],
});
const R1_DRAFT = { summary: "Assign and filter first, then the views.", wip: 2, rows: [
  { key: K(985), after: [K(981)], why: "in progress", est: est(6) }, { key: K(999), after: [K(982)], why: "in progress", est: est(3) },
  { key: K(986), why: "after the filter (from Jira's Blocks link)", est: est(3) },
  { key: K(987), after: [K(985)], why: "Legal want the export for their 9 Dec review", est: est(6), set: "pm", start: "2026-12-02", end: "2026-12-07" },
  { key: K(988), after: [K(985), K(986)], why: "reads the assignee and the saved searches", est: est(6) },
  { key: K(989), after: [K(987)], why: "logs the export", est: est(5) }, { key: K(990), after: [K(983)], why: "needs the status emails", est: est(3) },
] };

/** A fake world: the roadmap and its revisions in memory, a board to change, and every Jira write counted. */
function world(at = "2026-11-28T23:40:00.000Z") {
  let cur: Roadmap | null = null, kept: Kept = {};
  const revs = new Map<number, Roadmap>(), writes: { key: string; start: string; end: string }[] = [], decided: Omit<Decision, "ts">[] = [], fail = new Set<string>(), told: string[] = [];
  const b = board(), clock = { at };
  const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  const io: RoadmapIo = {
    now: () => clock.at,
    read: () => (cur ? copy(cur) : null),
    revision: (n) => (cur?.revision === n ? copy(cur) : revs.has(n) ? copy(revs.get(n)!) : null),
    save: (r) => { if (cur && cur.revision < r.revision) revs.set(cur.revision, copy(cur)); cur = copy(r); },
    kept: () => copy(kept), keep: (k) => { kept = copy(k); },
    board: async () => b,
    estimate: () => est(5),
    parts: (k) => [k], // each on a north-star part of its own: the floor (gh#397) holds none back, so wip decides
    setPlan: async (_dept, key, p) => { if (fail.has(key)) throw new Error("Jira said 500"); writes.push({ key, ...p }); return {}; },
    decide: (d) => decided.push(d),
    tellPm: (text) => told.push(text),
  };
  return { io, b, writes, decided, fail, told, clock, cur: () => cur, kept: () => kept };
}
const span = (r: Roadmap) => r.rows.map((x) => [x.key.slice(8), x.start, x.end]);

test("propose: the draft laid out and checked, saved as r1 proposed, with no Jira write", async () => {
  const w = world();
  const { roadmap } = await propose("ENTAPPS-980", R1_DRAFT, w.io);
  assert.deepEqual([roadmap.revision, roadmap.status, roadmap.wip, roadmap.window], [1, "proposed", 2, { start: null, due: "2026-12-18", from: "jira" }]);
  assert.deepEqual(span(roadmap), [["985", "2026-11-24", "2026-12-01"], ["999", "2026-11-27", "2026-12-01"], ["986", "2026-12-02", "2026-12-04"], ["987", "2026-12-02", "2026-12-07"], ["988", "2026-12-07", "2026-12-14"], ["989", "2026-12-08", "2026-12-14"], ["990", "2026-12-15", "2026-12-17"]]);
  assert.deepEqual(roadmap.rows[2].after, [K(999)], "an after left out comes from Jira's Blocks links");
  assert.equal(w.writes.length, 0);
});

test("propose: a refused draft saves nothing; an approved roadmap needs a change first", async () => {
  const w = world();
  const cyc = { ...R1_DRAFT, rows: R1_DRAFT.rows.map((r) => (r.key === K(986) ? { ...r, after: [K(999), K(988)] } : r)) };
  await assert.rejects(propose("ENTAPPS-980", cyc, w.io), (e: Error) => e instanceof Refused && /go round in a circle: ENTAPPS-986 → ENTAPPS-988 → ENTAPPS-986/.test(e.message));
  await assert.rejects(propose("ENTAPPS-980", { ...R1_DRAFT, rows: R1_DRAFT.rows.filter((r) => r.key !== K(990)) }, w.io), /ENTAPPS-990 is under the epic and isn't on the roadmap/);
  assert.equal(w.cur(), null);
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  await approve("ENTAPPS-980", 1, "yes", w.io);
  await assert.rejects(propose("ENTAPPS-980", R1_DRAFT, w.io), /r1 is approved: a change comes first/);
});

test("approve: one write per changed open row, Due date never asked for; a second approve writes nothing", async () => {
  const w = world();
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  await assert.rejects(approve("ENTAPPS-980", 2, "yes", w.io), /r2 isn't the roadmap on the map: r1 is/);
  const first = await approve("ENTAPPS-980", 1, "Lannon pressed Approve r1", w.io);
  // 999 already has these dates in Jira: no write. The four done tickets aren't rows.
  assert.deepEqual(w.writes.map((x) => x.key.slice(8)), ["985", "986", "987", "988", "989", "990"]);
  assert.deepEqual(first.skipped, [{ key: K(999), why: "unchanged" }]);
  assert.deepEqual([w.cur()!.status, w.cur()!.approved?.revision, Object.keys(w.cur()!.jira ?? {}).length], ["approved", 1, 6]);
  const again = await approve("ENTAPPS-980", 1, "again", w.io);
  assert.deepEqual([w.writes.length, again.wrote.length], [6, 0]);
});

test("change, then r2: his words in the decision log, no write until Approve r2, then only the rows that moved", async () => {
  const w = world();
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  await approve("ENTAPPS-980", 1, "yes", w.io);
  w.writes.length = 0;
  // Wed 2 Dec: 999 merged and is done; Legal moved the deadline, added the FAR clauses, and withdraw is dropped.
  w.clock.at = "2026-12-02T19:20:00.000Z";
  Object.assign(w.b.tickets.find((t) => t.key === K(999))!, { statusCategory: "done", actualEnd: "2026-12-01" });
  w.b.tickets.push(tk(1010, "todo", { children: 5 }));
  assert.throws(() => change("ENTAPPS-980", " ", w.io), /say his words/);
  const words = "Legal moved the deadline to 15 Jan. Add the FAR clause picker, and drop withdraw for now.";
  const c = change("ENTAPPS-980", words, w.io);
  assert.deepEqual([c.status, w.decided.length, w.decided[0].key, w.decided[0].answer, w.decided[0].by, w.writes.length], ["changes", 1, "ENTAPPS-980", words, "Lannon", 0]);
  await assert.rejects(approve("ENTAPPS-980", 1, "yes", w.io), /back with the PM/);
  const r2 = { summary: "Deadline 15 Jan; FAR clauses added.", wip: 2, window: { start: null, due: "2027-01-15", words },
    dropped: [{ key: K(990), because: "drop withdraw for now" }], rows: [
      { key: K(985), after: [K(981)], why: "its task lead: two more days", est: est(6), set: "pm", end: "2026-12-04" },
      { key: K(986), after: [K(999)], why: "after the filter", est: est(3) }, { key: K(987), after: [K(985)], why: "after assign", est: est(4) },
      { key: K(988), after: [K(985), K(986)], why: "reads both", est: est(6) }, { key: K(989), after: [K(987)], why: "logs the export", est: est(5) },
      { key: K(1010), after: [K(988)], why: "the FAR clauses, in his words" },
    ] };
  const { roadmap } = await propose("ENTAPPS-980", r2, w.io);
  assert.deepEqual(span(roadmap), [["985", "2026-11-24", "2026-12-04"], ["986", "2026-12-02", "2026-12-04"], ["987", "2026-12-07", "2026-12-10"], ["988", "2026-12-07", "2026-12-14"], ["989", "2026-12-11", "2026-12-17"], ["1010", "2026-12-15", "2026-12-21"]]);
  assert.deepEqual([roadmap.revision, roadmap.approved?.revision, roadmap.window.from, roadmap.rows[5].est?.text, w.writes.length], [2, 1, "lannon", "5 days", 0]);
  const s = await show("ENTAPPS-980", w.io);
  assert.match(("text" in s && s.text) || "", /what moved since r1: ENTAPPS-985 end \+3 d; ENTAPPS-987 start \+3 d · end \+3 d; ENTAPPS-989 start \+3 d · end \+3 d; ENTAPPS-1010 added; ENTAPPS-990 dropped \("drop withdraw for now"\); due 18 Dec → 15 Jan/);
  const a = await approve("ENTAPPS-980", 2, "yes", w.io);
  assert.deepEqual(w.writes.map((x) => x.key.slice(8)), ["985", "987", "989", "1010"], "986 and 988 didn't move: Jira already has them");
  assert.deepEqual(a.skipped.map((x) => [x.key.slice(8), x.why]), [["986", "written"], ["988", "written"]]);
  // 999 is kept as done, with what r1 planned for it
  assert.deepEqual(w.kept()[K(999)], { title: "Ticket 999", start: "2026-11-27", end: "2026-12-01", seen: "2026-12-02T19:20:00.000Z", planned: { start: "2026-11-27", end: "2026-12-01" } });
});

test("his words in the PM's chat (195-6): one decision line, the redraw is r+1, a moved in-progress start is refused, the start held says why", async () => {
  const w = world();
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  w.clock.at = "2026-12-02T19:20:00.000Z";
  const words = "Legal moved the deadline to 12 Dec";
  change("ENTAPPS-980", words, w.io);
  assert.deepEqual(w.decided.map((d) => [d.key, d.answer, d.by, d.from]), [["ENTAPPS-980", words, "Lannon", "pm"]]);
  assert.deepEqual([w.cur()!.status, w.cur()!.changes.map((c) => [c.revision, c.because]), w.writes.length, w.told.length], ["changes", [[1, words]], 0, 0]);
  // The PM's redraw moves 985, in progress since 24 Nov, to start 1 Dec: refused, and r1 stays as it was.
  const due = { start: null, due: "2026-12-12", words };
  const moved = { ...R1_DRAFT, window: due, rows: R1_DRAFT.rows.map((r) => (r.key === K(985) ? { ...r, set: "pm", start: "2026-12-01", end: "2026-12-04" } : r)) };
  await assert.rejects(propose("ENTAPPS-980", moved, w.io), (e: Error) => e instanceof Refused && /ENTAPPS-985 started 24 Nov: its start can't move, only its end/.test(e.message));
  assert.deepEqual([w.cur()!.revision, w.cur()!.status, w.writes.length], [1, "changes", 0]);
  // Moving only its end (987 now laid out after it): r2, proposed, with the start held at 24 Nov and the reason on its row.
  const endOnly = moved.rows.map((r) => (r.key === K(985) ? { ...r, start: undefined } : r.key === K(987) ? { ...r, set: undefined, start: undefined, end: undefined } : r));
  const { roadmap } = await propose("ENTAPPS-980", { ...moved, rows: endOnly }, w.io);
  const r985 = roadmap.rows.find((x) => x.key === K(985))!;
  assert.deepEqual([roadmap.revision, roadmap.status, roadmap.window.due, roadmap.changes.map((c) => c.revision), w.writes.length], [2, "proposed", "2026-12-12", [1], 0]);
  assert.deepEqual([r985.start, r985.end, r985.locked], ["2026-11-24", "2026-12-04", "2026-11-24"]);
  const s = await show("ENTAPPS-980", w.io);
  assert.match(("text" in s && s.text) || "", /ENTAPPS-985 {2}24 Nov – 4 Dec {2}after ENTAPPS-981 {2}· in progress since 24 Nov/);
});

test("who hears: Lannon's Change from the Workshop reaches the PM's inbox; the PM's own doesn't; Approve tells it what was written", async () => {
  const w = world();
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  change("ENTAPPS-980", "the PM ran this on his words", w.io);
  assert.deepEqual([w.decided.length, w.decided[0].from, w.told.length], [1, "pm", 0]);
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  change("ENTAPPS-980", "Legal moved the deadline to 15 Jan", w.io, "lannon");
  assert.deepEqual([w.decided.length, w.decided[1].from, w.told.length], [2, "Lannon, in the PM's Workshop", 1]);
  assert.match(w.told[0], /sent ENTAPPS-980's roadmap r2 back with a change: "Legal moved the deadline to 15 Jan"/);
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  await approve("ENTAPPS-980", 3, "yes", w.io);
  assert.equal(w.told.length, 2);
  assert.match(w.told[1], /approved ENTAPPS-980's roadmap r3\. Jira: 6 tickets written \(Target start and Target end; Due date left alone\)/);
  await approve("ENTAPPS-980", 3, "again", w.io);
  assert.equal(w.told.length, 2, "a second approve tells no one");
});

test("a failed write: that row stays owed, the rest are written; write then sends only it; done tickets get none", async () => {
  const w = world();
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  w.fail.add(K(988));
  const a = await approve("ENTAPPS-980", 1, "yes", w.io);
  assert.deepEqual([a.wrote.length, a.failed], [5, [{ key: K(988), why: "Jira said 500" }]]);
  assert.equal(w.cur()!.jira?.[K(988)], undefined);
  w.fail.clear();
  Object.assign(w.b.tickets.find((t) => t.key === K(990))!, { statusCategory: "done", actualStart: "2026-12-01", actualEnd: "2026-12-02" });
  w.writes.length = 0;
  const r = await write("ENTAPPS-980", w.io);
  assert.deepEqual(w.writes.map((x) => x.key), [K(988)]);
  assert.ok(r.skipped.some((x) => x.key === K(990) && x.why === "done"));
});

test("show with no roadmap: a seed draft from the board's open tickets, their Blocks links and the date rule", async () => {
  const w = world();
  const s = await show("ENTAPPS-980", w.io);
  assert.ok("seed" in s && s.seed);
  assert.deepEqual(s.seed.rows.map((r) => r.key.slice(8)), ["985", "999", "986", "987", "988", "989", "990"]);
  assert.deepEqual(s.seed.rows[2].after, [K(999)]);
  assert.deepEqual(Object.keys(w.kept()).sort(), [K(981), K(982), K(983), K(984)], "the done tickets are kept from the first look");
});

test("keepDone: added once, reopened marked, done again updated", () => {
  const t = (statusCategory: string, actualEnd = "") => ({ key: K(1), title: "One", statusCategory, actualStart: "2026-12-01", actualEnd });
  const a = keepDone({}, [t("done", "2026-12-03")], [{ key: K(1), start: "2026-12-01", end: "2026-12-04" }], "T1");
  assert.deepEqual([a.changed, a.kept[K(1)]], [true, { title: "One", start: "2026-12-01", end: "2026-12-03", seen: "T1", planned: { start: "2026-12-01", end: "2026-12-04" } }]);
  assert.equal(keepDone(a.kept, [t("done", "2026-12-03")], null, "T2").changed, false);
  const b = keepDone(a.kept, [t("inprogress")], null, "T3");
  assert.equal(b.kept[K(1)].reopened, "T3");
  const c = keepDone(b.kept, [t("done", "2026-12-09")], null, "T4");
  assert.deepEqual([c.kept[K(1)].end, c.kept[K(1)].reopened, c.kept[K(1)].seen, c.kept[K(1)].planned?.end], ["2026-12-09", undefined, "T1", "2026-12-04"]);
});

test("ops roadmap approve from a PM (OPS_ROLE) exits 1 before anything is read", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "roadmap-cli-"));
  const ops = path.join(import.meta.dirname, "../../cli/ops.ts");
  const r = spawnSync(process.execPath, ["--no-warnings", ops, "roadmap", "approve", "E", "--revision", "1"], { env: { ...process.env, OPS_HOME: home, OPS_ROLE: "pm", OPS_SEAT: "", OPS_WORKER: "" }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /approving a roadmap is Lannon's word/);
  assert.equal(fs.existsSync(path.join(home, "roadmaps")), false);
});

// gh#317: a Mission Control epic (gh#N) reads its board from GitHub, and is never written.
const ghBoard = (): EpicBoard => ({
  dept: "mc", deptName: "Mission Control", epic: { key: "gh#195", title: "The PM's Workshop", planStart: "", planEnd: "" }, pool: [],
  tickets: [{ key: "gh#242", title: "rules", statusCategory: "done", actualStart: "2026-11-18", actualEnd: "2026-11-24", planStart: "", planEnd: "", children: 0 },
    { key: "gh#245", title: "on the map", statusCategory: "new", actualStart: "", actualEnd: "", planStart: "", planEnd: "", blockedBy: ["gh#242"], children: 0 },
    { key: "gh#246", title: "in the chat", statusCategory: "new", actualStart: "", actualEnd: "", planStart: "", planEnd: "", children: 0 }],
});

test("readBoard: gh#N reads GitHub and never Jira; a Jira key reads Jira and never GitHub", async () => {
  const asked: string[] = [];
  const readers = { jira: async (dept?: string) => { asked.push(`jira ${dept ?? "any"}`); return board(); }, github: async (n: number) => { asked.push(`github ${n}`); return ghBoard(); } };
  assert.equal((await readBoard("gh#195", "mc", readers)).epic.key, "gh#195");
  assert.equal((await readBoard("ENTAPPS-980", "legal", readers)).epic.key, "ENTAPPS-980");
  assert.deepEqual(asked, ["github 195", "jira legal"]);
});

test("liveRoadmapIo: a gh#N epic has no write at all; a Jira epic keeps Jira's setPlan", async () => {
  assert.equal("setPlan" in await liveRoadmapIo("gh#195"), false);
  assert.equal(typeof (await liveRoadmapIo("ENTAPPS-980")).setPlan, "function");
});

test("a gh#N roadmap: proposed and approved in ~/.ops, nothing written anywhere; the PM hears GitHub isn't written", async () => {
  const w = world(), b = ghBoard();
  w.io.board = async () => b;
  delete w.io.setPlan;
  const p = await propose("gh#195", { wip: 1, rows: [{ key: "GH#246", why: "after the map" }, { key: "gh#245", why: "first" }] }, w.io);
  assert.deepEqual(p.roadmap.rows.map((r) => [r.key, r.after]), [["gh#246", []], ["gh#245", ["gh#242"]]], "keys in their one form; Depends on fills after");
  const a = await approve("gh#195", 1, "Lannon pressed Approve r1", w.io);
  assert.deepEqual([a.wrote, a.skipped, a.failed, w.writes.length, w.cur()!.status, w.cur()!.jira], [[], [], [], 0, "approved", undefined]);
  assert.match(w.told.at(-1)!, /approved gh#195's roadmap r1\. The dates stay in Mission Control \(~\/\.ops\); GitHub isn't written\./);
  const s = await show("gh#195", w.io);
  assert.match("text" in s ? s.text ?? "" : "", /gh#245 .* · open on GitHub/, "show says where it stands on GitHub, not Jira");
});

test("phases (gh#450): a draft with phases proposes and approves, keeping each row's; show lists the rows under them, A first, the unphased last", async () => {
  const w = world(), P = { A: { id: "A", name: "Release" }, B: { id: "B", name: "Match the memo" } };
  const at = { [K(985)]: P.B, [K(999)]: P.A, [K(986)]: P.A, [K(988)]: P.B, [K(989)]: P.B };
  const draft = { ...R1_DRAFT, rows: R1_DRAFT.rows.map((r) => (at[r.key] ? { ...r, phase: at[r.key] } : r)) };
  const { roadmap } = await propose("ENTAPPS-980", draft, w.io);
  assert.deepEqual(roadmap.rows.map((r) => [r.key.slice(8), r.phase?.id ?? null]), [["985", "B"], ["999", "A"], ["986", "A"], ["987", null], ["988", "B"], ["989", "B"], ["990", null]]);
  await approve("ENTAPPS-980", 1, "yes", w.io);
  assert.deepEqual([w.cur()!.status, w.cur()!.rows[1].phase], ["approved", P.A], "approved with its phases");
  const s = await show("ENTAPPS-980", w.io);
  assert.ok("text" in s && s.text);
  const heads = s.text.split("\n").filter((l) => /^ {2}\S/.test(l)), under = s.text.split("\n").filter((l) => /^ {4}ENTAPPS/.test(l)).map((l) => l.trim().slice(8, 11));
  assert.deepEqual(heads, ["  A · Release  27 Nov – 4 Dec · 6 working days · 2 tickets", "  B · Match the memo  24 Nov – 14 Dec · 15 working days · 3 tickets", "  Unphased  2 Dec – 17 Dec · 12 working days · 2 tickets"]);
  assert.deepEqual(under, ["999", "986", "985", "988", "989", "987", "990"]);
  await assert.rejects(propose("ENTAPPS-981", { ...draft, rows: draft.rows.map((r) => (r.key === K(990) ? { ...r, phase: "C" } : r)) }, world().io), /ENTAPPS-990's phase isn't \{ id, name \}/);
});

test("phases (gh#450): a draft without them shows as it always has, one line a row", async () => {
  const w = world();
  await propose("ENTAPPS-980", R1_DRAFT, w.io);
  const s = await show("ENTAPPS-980", w.io);
  assert.ok("text" in s && s.text);
  assert.ok(w.cur()!.rows.every((r) => !("phase" in r)));
  assert.deepEqual(s.text.split("\n").filter((l) => l.startsWith("  ")).map((l) => l.slice(0, 13)), R1_DRAFT.rows.map((r) => `  ${r.key}`));
});
