// Meeting mode (#126 c): the stickies written in a meeting go one section per doc when it ends,
// an untied one is listed and not sent, Cancel (the preview alone) changes no doc, and the board
// is saved under the meeting's name. Against a copy of the docs (OPS_DOCS), never ~/.ops/docs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-meeting-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs");
const docs = await import("../../../../src/lib/docs.ts");
const { docFor } = await import("../doc-add.ts");
const { cleanMeeting, lasted, meetingPages, meetingPlan, meetingTitle } = await import("../meeting.ts");
const { clean } = await import("../sketch.ts");
const { archiveBoard, listBoards, readBoard } = await import("../sketch-archive.ts");
type Shape = import("../sketch.ts").Shape;
type Sticky = import("../meeting.ts").Sticky;

// Thu 26 Nov 2026, 10:00 to 10:47 local.
const started = new Date(2026, 10, 26, 10, 0).toISOString(), ended = new Date(2026, 10, 26, 10, 47);
const m = { name: "EntApps Intake Triage", started };
const sticky = (id: string, text: string, y: number, extra: Partial<Sticky> = {}): Shape => ({ id, kind: "sticky", box: { x: 0, y, w: 200, h: 160 }, text, color: "yellow", z: y, meet: started, ...extra });
const board = (): Shape[] => [
  sticky("a1", "Christen wants dated NDAs first\n- before the 1 Dec cut", 10, { tag: { dept: "legal", project: "ENTAPPS-313", seat: "pm:ENTAPPS-313" } }),
  sticky("b1", "FAR/DFARS clause list is ready for review", 20, { tag: { dept: "legal", project: "ENTAPPS-702", seat: "pm:ENTAPPS-702" } }),
  sticky("a2", "Portal sign-in moves to Okta groups", 30, { tag: { dept: "legal", project: "ENTAPPS-313", seat: "pm:ENTAPPS-313" } }),
  sticky("u1", "Ask Greg about the data service", 40),
  sticky("old", "From last week, not this meeting", 50, { meet: undefined, tag: { dept: "legal", project: "ENTAPPS-313" } }),
  sticky("e1", "   ", 60, { tag: { dept: "legal", project: "ENTAPPS-313" } }),
  { id: "r1", kind: "rect", box: { x: 0, y: 0, w: 100, h: 100 }, text: "Box", color: "blue", z: 1 },
  { id: "c1", kind: "arrow", from: { to: "a1" }, to: { to: "pm:ENTAPPS-313" }, text: "", color: "grey", z: 70 },
];
const refOf = () => { const rows = docs.listDocs(); return (t: { dept: string; project: string | null }) => docFor({ docs: rows.filter((d) => d.dept === t.dept) }, { dept: t.dept, epic: t.project }); };
const snapshot = () => JSON.stringify(docs.listDocs().map((d) => [d.dept, d.id, docs.readDoc(d.dept, d.id)!.sections.map((s) => [s.id, s.versions.length])]));

docs.newDoc("legal");
docs.newDoc("legal", { name: "nda-portal", title: "NDA Portal", project: "ENTAPPS-313" });
docs.newDoc("legal", { name: "far-dfars", title: "FAR/DFARS", project: "ENTAPPS-702" });

test("the meeting's title is its name and the day it started; how long it ran reads plainly", () => {
  assert.equal(meetingTitle(m), "EntApps Intake Triage, Thu 26 Nov");
  assert.equal(meetingTitle({ name: "  ", started }), "EntApps Intake Triage, Thu 26 Nov");
  assert.equal(lasted(new Date(started), ended), "47 min");
  assert.equal(lasted(new Date(started), new Date(2026, 10, 26, 11, 12)), "1 h 12 min");
  assert.equal(cleanMeeting({ name: "x", started: "not a date" }), null);
  assert.deepEqual(cleanMeeting(m), m);
});

test("the plan groups the meeting's tied stickies by card, lists the untied one, and leaves other notes out", () => {
  const p = meetingPlan(board(), m);
  assert.deepEqual(p.groups.map((g) => [g.key, g.ids]), [["legal/ENTAPPS-313", ["a1", "a2"]], ["legal/ENTAPPS-702", ["b1"]]]);
  assert.deepEqual(p.untied.map((u) => u.id), ["u1"]);
  assert.deepEqual(p.sent, []);
  // Sent from its icon during the meeting: not sent again.
  const sentOne = board().map((s) => (s.id === "b1" && s.kind === "sticky" ? { ...s, doc: { dept: "legal", doc: "far-dfars", section: "x" } } : s));
  assert.deepEqual(meetingPlan(sentOne, m).groups.map((g) => g.key), ["legal/ENTAPPS-313"]);
  assert.deepEqual(meetingPlan(sentOne, m).sent.map((s) => s.id), ["b1"]);
});

test("a sticky's meeting mark is kept in sketch.json and in a saved board", () => {
  const back = clean(JSON.parse(JSON.stringify(board())));
  assert.equal(back.filter((s) => s.kind === "sticky" && s.meet === started).length, 5);
  assert.equal("meet" in clean([{ ...board()[0], meet: "garbage" }])[0], false, "a bad mark is dropped");
});

test("Cancel at the preview changes no doc: the preview alone writes nothing", () => {
  const before = snapshot();
  const { pages, missing } = meetingPages(meetingPlan(board(), m).groups, refOf(), m, ended);
  assert.equal(pages.length, 2);
  assert.deepEqual(missing, []);
  assert.equal(pages[0].title, "EntApps Intake Triage, Thu 26 Nov");
  assert.match(pages[0].html, /Christen wants dated NDAs first/);
  assert.match(pages[0].html, /Portal sign-in moves to Okta groups/);
  assert.match(pages[0].html, /10:00am to 10:47am \(47 min\)/);
  assert.doesNotMatch(pages[0].html, /Ask Greg|From last week/);
  assert.equal(snapshot(), before);
});

test("ending a meeting with stickies on two projects adds one section to each project's doc, under Meetings and notes", () => {
  const { pages } = meetingPages(meetingPlan(board(), m).groups, refOf(), m, ended);
  for (const p of pages) docs.addSection(p.ref.dept, p.ref.doc, { title: p.title, html: p.html, chapter: "notes", line: p.line, note: "from a meeting" });
  const nda = docs.readDoc("legal", "nda-portal")!.sections.filter((s) => s.chapter === "notes");
  const far = docs.readDoc("legal", "far-dfars")!.sections.filter((s) => s.chapter === "notes");
  assert.deepEqual([nda.length, far.length], [1, 1]);
  assert.equal(nda[0].title, "EntApps Intake Triage, Thu 26 Nov");
  assert.equal(far[0].title, "EntApps Intake Triage, Thu 26 Nov");
  assert.equal(docs.readDoc("legal", "legal")!.sections.filter((s) => s.chapter === "notes").length, 0, "the department's own doc is untouched");
  assert.doesNotMatch(docs.sectionHtml("legal", "nda-portal", nda[0].id)!, /Ask Greg/, "the untied sticky isn't sent");
});

test("two projects without their own doc share their department's doc as one section; a department with no doc is reported, not sent", () => {
  const groups = [
    { tag: { dept: "legal", project: "ENTAPPS-999" }, ids: ["x"], texts: ["One"] },
    { tag: { dept: "legal", project: null }, ids: ["y"], texts: ["Two"] },
    { tag: { dept: "people-ops", project: null }, ids: ["z"], texts: ["Three"] },
  ];
  const { pages, missing } = meetingPages(groups, refOf(), m, ended);
  assert.deepEqual(pages.map((p) => [p.ref.doc, p.ids]), [["legal", ["x", "y"]]]);
  assert.deepEqual(missing.map((t) => t.dept), ["people-ops"]);
});

test("the board is saved under the meeting's name and comes back whole", () => {
  const dir = path.join(home, "sketch-archive");
  const out = archiveBoard(dir, board(), ended, meetingTitle(m));
  const row = listBoards(dir).find((b) => b.name === out.name)!;
  assert.equal(row.title, "EntApps Intake Triage, Thu 26 Nov");
  assert.equal(readBoard(dir, out.name)!.length, board().length);
  assert.match(fs.readFileSync(path.join(dir, `${out.name}.md`), "utf8"), /^# EntApps Intake Triage, Thu 26 Nov: flow map notes/);
  // A board put away without a meeting keeps no title.
  const plain = archiveBoard(dir, board(), ended).name;
  assert.equal(listBoards(dir).find((b) => b.name === plain)!.title, undefined);
});
