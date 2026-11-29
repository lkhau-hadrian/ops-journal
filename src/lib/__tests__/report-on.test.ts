// "Report on…" (#126 d): a department's or a project's fills its write-up (192-8: the model's
// checked lines in stands, the rest from the facts, a new version each run); a person's is still a
// dated section in each doc; a
// phrase rules.md bans never reaches the page; building (and Cancel) changes no doc. Against a
// scratch ~/.ops with Jira, gh and the model played by the test; never the real docs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-report-on-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs");
process.env.OPS_DIGESTS = path.join(home, "digests");
process.env.OPS_REPORTS_ON = path.join(home, "reports-on");
const r = await import("../report-on.ts");
const docs = await import("../docs.ts");
const kit = await import("../doc-kit.ts");
const d = await import("../digest.ts");
const fw = await import("../framework.ts");
fs.mkdirSync(process.env.OPS_DIGESTS!, { recursive: true });
fs.copyFileSync(path.join(import.meta.dirname, "fixtures", "digest", "rules.md"), path.join(process.env.OPS_DIGESTS!, "rules.md"));
const rules = d.readRules();
const page = (title: string, text: string) => kit.kitPage({ title, body: `<section><p>${text}</p></section>` });

// The board: two EntApps projects, a ticket in none, and People Ops work Greg also holds.
const T = (key: string, o: Partial<import("../report-on.ts").Ticket>): import("../report-on.ts").Ticket => ({ key, title: key, status: "To Do", done: false, owner: "", epic: "", isEpic: false, due: "", created: "2026-11-01T10:00:00Z", updated: "2026-11-20T10:00:00Z", ...o });
const BOARDS: Record<string, import("../report-on.ts").Ticket[]> = {
  entapps: [
    T("ENTAPPS-411", { title: "EntApps Data Service", status: "In Progress", isEpic: true, owner: "Greg Harezlak", due: "2026-12-18" }),
    T("ENTAPPS-459", { title: "Data service charts", status: "In Progress", epic: "ENTAPPS-411", owner: "Greg Harezlak", due: "2026-12-04" }),
    T("ENTAPPS-460", { title: "Christen's sign-in fix", status: "To Do", epic: "ENTAPPS-411", owner: "Greg Harezlak", created: "2026-11-23T18:00:00Z" }),
    T("ENTAPPS-500", { title: "Grist one-pager", status: "In Progress", isEpic: true, owner: "Joseph Baier", due: "2026-11-30" }),
    T("ENTAPPS-501", { title: "Draft the one-pager", status: "In Review", epic: "ENTAPPS-500", owner: "Joseph Baier" }),
    T("ENTAPPS-628", { title: "/teams off switch", status: "In Progress", owner: "Lannon Khau" }),
  ],
  "people-ops": [
    T("ENTAPPS-706", { title: "LMS dashboard standards", status: "To Do", isEpic: true, owner: "Kylie Javier Ashton", due: "2026-12-11" }),
    T("ENTAPPS-707", { title: "Dashboard paging", status: "In Progress", epic: "ENTAPPS-706", owner: "Greg Harezlak" }),
  ],
};
let reads = 0;
const readers: import("../report-on.ts").Readers = {
  depts: async () => Object.keys(BOARDS),
  board: async (dept) => { reads++; return BOARDS[dept] ?? []; },
  moves: async (keys) => [{ key: "ENTAPPS-459", at: "2026-11-24T17:00:00Z", field: "status" as const, from: "To Do", to: "In Progress" }].filter((m) => keys.includes(m.key)),
  prs: async (keys) => [{ key: "ENTAPPS-459", repo: "Hadrian-MTV/charts", number: 15630, title: "entapps-data-service app", url: "https://github.com/Hadrian-MTV/charts/pull/15630", state: "merged" as const, at: "2026-11-23T20:00:00Z" }].filter((p) => keys.includes(p.key)),
};
// The model: three lines a project, one with a key it may not name, a wrong weekday and a banned name.
const prompts: string[] = [];
const ask = async (p: string) => {
  prompts.push(p);
  if (p.startsWith("Rewrite each line")) return JSON.stringify({ lines: ["Legal asked for the sign-in fix"] });
  const ids = [...p.matchAll(/^### id: (\S+)/gm)].map((m) => m[1]);
  return JSON.stringify({ projects: ids.map((id) => ({ id, lines: [`${id} moved on Tue 24 Nov (ENTAPPS-459)`, "Charts merged; the API is next (ENTAPPS-999)", "Christen asked for the sign-in fix."] })) });
};

docs.newDoc("entapps", { title: "EntApps" });
docs.newDoc("entapps", { name: "ENTAPPS-411", title: "EntApps Data Service", project: "ENTAPPS-411" });
docs.newDoc("people-ops", { title: "People Ops" });
docs.appendSection("entapps", { doc: "entapps-411", title: "Notes from the board, 18 Nov", html: page("Notes from the board, 18 Nov", "Rippling first; Ashby and ChartHop next."), chapter: "notes", by: "lannon", line: "Rippling first; Ashby and ChartHop next" });
docs.appendSection("entapps", { title: "Grist intake", html: page("Grist intake", "Joseph to write it up."), chapter: "notes", project: "ENTAPPS-500", by: "lannon" });
docs.setStand("entapps", { html: "<p>EntApps is on track.</p>", by: "Director · EntApps", outlook: "on track", waiting: [{ what: "Merge the /teams PR (ENTAPPS-628)", on: "Lannon" }, { what: "Cleared already", on: "Lannon" }] });
docs.clearWaiting("entapps", "entapps", { what: "Cleared already" });
const snapshot = () => JSON.stringify(docs.listDocs().map((x) => [x.dept, x.id, docs.readDoc(x.dept, x.id)!.sections.map((s) => [s.id, s.versions.length])]));

test("the last triage is the Thursday before today", () => {
  assert.equal(r.lastTriage("2026-11-25"), "2026-11-19");
  assert.equal(r.lastTriage("2026-11-26"), "2026-11-19");
  assert.equal(r.lastTriage("2026-11-27"), "2026-11-26");
  assert.equal(r.lastTriage("2026-12-01"), "2026-11-26");
});

test("Report on EntApps fills its write-up: the checked lines in stands, the other parts from the facts; building it changes no doc", async () => {
  const before = snapshot();
  const draft = await r.buildReport("entapps", { readers, ask, rules, today: "2026-11-25" });
  assert.equal(snapshot(), before, "a draft is not a change: Cancel leaves every doc as it was");
  assert.equal(draft.title, "Report on EntApps, Wed 25 Nov");
  assert.equal(draft.since, "2026-11-19");
  assert.deepEqual(draft.targets.map((t) => `${t.dept}/${t.doc}`), ["entapps/entapps"]);
  assert.equal(draft.into, "new");
  assert.equal(draft.writeup?.subject, "dept:entapps");
  assert.deepEqual(draft.groups.map((g) => [g.key, g.status, g.due]), [["ENTAPPS-411", "In Progress", "2026-12-18"], ["ENTAPPS-500", "In Progress", "2026-11-30"], [null, "", ""]]);
  const h = draft.html, parts = fw.partsOf(h);
  assert.deepEqual(Object.keys(parts), ["stands", "needs", "changes"], "the write-up's parts, in PARTS order");
  for (const want of ["EntApps Data Service", "Grist one-pager", "In Progress", "due Fri 18 Dec", "due Mon 30 Nov"]) assert.ok(parts.stands!.html!.includes(want), `stands has ${want}`);
  assert.match(parts.stands!.line!, /^2 projects since Thu 19 Nov/);
  assert.match(parts.needs!.html!, /Merge the \/teams PR/);
  assert.ok(!h.includes("Cleared already"), "what he marked done is left out");
  assert.match(parts.changes!.html!, /charts #15630/);
  // The model's lines, checked as before (linesOf): weekday fixed, an unknown key out, the banned name rewritten.
  assert.ok(parts.stands!.html!.includes("moved on Tue 24 Nov"));
  assert.ok(!h.includes("ENTAPPS-999"));
  assert.ok(parts.stands!.html!.includes("Legal asked for the sign-in fix"));
  assert.deepEqual(d.broken(d.textOf(h), rules.never), []);
  const prompt = prompts.find((p) => p.startsWith('You write "Report on EntApps'))!;
  assert.match(prompt, /No Legal names on the card/, "rules.md's lines go to the model");
  assert.match(prompt, /Notes from the board, 18 Nov/, "the model still reads the docs' notes");
});

test("Update writes one write-up in Where things stand; twice gives one section with 2 versions; dated reports stay as they were", async () => {
  const old = docs.addSection("entapps", "entapps", { title: "Report on EntApps, Thu 19 Nov", html: page("Report on EntApps, Thu 19 Nov", "The old dated report."), chapter: "notes", by: "ops report", note: "Report on…" });
  const oldHtml = docs.sectionHtml("entapps", "entapps", old.id);
  const first = await r.buildReport("EntApps", { readers, ask, rules, today: "2026-11-25" });
  const res = r.addReport(first.id);
  assert.equal(res.added.length, 1);
  assert.equal(res.wrote, true);
  const ofSubject = () => docs.readDoc("entapps", "entapps")!.sections.filter((x) => x.subject === "dept:entapps");
  assert.equal(ofSubject().length, 1);
  const s = ofSubject()[0];
  assert.equal(kit.chapterOf(s), "stand");
  assert.equal(s.kind, "living");
  assert.equal(res.added[0].section, s.id);
  assert.equal(docs.sectionHtml("entapps", "entapps", s.id), first.html, "the page he previewed is the page that went in");
  assert.throws(() => r.addReport(first.id), /already added/);

  const second = await r.buildReport("entapps", { readers, ask, rules, today: "2026-11-27" });
  assert.equal(second.into, "version");
  assert.deepEqual(second.targets.map((t) => `${t.dept}/${t.doc}`), ["entapps/entapps"]);
  r.addReport(second.id);
  assert.equal(ofSubject().length, 1, "one section, not two");
  assert.equal(ofSubject()[0].versions.length, 2, "with two versions");
  assert.match(fw.partsOf(docs.sectionHtml("entapps", "entapps", s.id)!).stands!.line!, /since Thu 26 Nov/);
  // The dated report from before is left exactly as it was, and no report is anyone's "latest note".
  const after = docs.readDoc("entapps", "entapps")!.sections.find((x) => x.id === old.id)!;
  assert.equal(after.versions.length, 1);
  assert.equal(docs.sectionHtml("entapps", "entapps", old.id), oldHtml);
  assert.doesNotMatch(prompts.findLast((x) => x.startsWith('You write "Report on EntApps'))!, /Report on EntApps, /);
});

test("his own words in stands are kept: the preview says so, and Update leaves them", async () => {
  const s = docs.readDoc("entapps", "entapps")!.sections.find((x) => x.subject === "dept:entapps")!;
  const html = docs.sectionHtml("entapps", "entapps", s.id)!, mine = fw.withPart(html, "stands", { status: "On track", line: "Lannon's own line on EntApps" });
  docs.editSection("entapps", "entapps", s.id, mine, "lannon");
  const draft = await r.buildReport("entapps", { readers, ask, rules, today: "2026-11-28" });
  assert.ok(draft.warnings.includes("Where it stands: suggested beside your words. Update keeps yours; Accept or Dismiss it in the doc"));
  assert.equal(fw.partsOf(draft.html).stands!.line, "Lannon's own line on EntApps", "the preview shows what Update will leave");
  assert.equal(docs.readDoc("entapps", "entapps")!.sections.find((x) => x.id === s.id)!.suggested, undefined, "a preview suggests nothing yet");
  const res = r.addReport(draft.id);
  assert.deepEqual(res.kept, ["stands"]);
  assert.deepEqual(res.suggested, ["stands"]);
  assert.equal(fw.partsOf(docs.sectionHtml("entapps", "entapps", s.id)!).stands!.line, "Lannon's own line on EntApps");
  const sug = docs.readDoc("entapps", "entapps")!.sections.find((x) => x.id === s.id)!.suggested!;
  assert.deepEqual(sug.map((x) => [x.part, x.by]), [["stands", "ops report"]], "the report's stands, one suggestion beside his");
  assert.match(sug[0].html!, /EntApps Data Service/);
  // The same report again: his words stay, and the same text isn't suggested twice.
  const again = await r.buildReport("entapps", { readers, ask, rules, today: "2026-11-28" });
  assert.ok(again.warnings.includes("Where it stands: your words stay, and this text is already suggested or you dismissed it"));
  assert.deepEqual(r.addReport(again.id).suggested, []);
  assert.equal(docs.readDoc("entapps", "entapps")!.sections.find((x) => x.id === s.id)!.suggested!.length, 1);
});

test("a project fills its own doc's write-up; a person's stays a dated section in each department they work in", async () => {
  const p = await r.buildReport("ENTAPPS-411", { readers, ask, rules, today: "2026-11-25" });
  assert.equal(p.subject.kind, "project");
  assert.equal(p.writeup?.subject, "project:ENTAPPS-411");
  assert.deepEqual(p.targets.map((t) => `${t.dept}/${t.doc}`), ["entapps/entapps-411"]);
  assert.deepEqual(p.groups.map((g) => g.key), ["ENTAPPS-411"]);
  assert.match(prompts.findLast((x) => x.startsWith('You write "Report on EntApps Data Service'))!, /Rippling first/, "its own doc's notes go to the model");
  assert.deepEqual(d.broken(d.textOf(p.html), rules.never), [], "a banned name in a ticket's title is masked");
  r.addReport(p.id);
  assert.equal(docs.readDoc("entapps", "entapps-411")!.sections.filter((x) => x.subject === "project:ENTAPPS-411").length, 1);

  const g = await r.buildReport("Greg", { readers, ask, rules, today: "2026-11-25" });
  assert.equal(g.subject.name, "Greg Harezlak");
  assert.equal(g.writeup, undefined, "a person is no write-up's subject (note Q5)");
  assert.deepEqual(g.targets.map((t) => `${t.dept}/${t.doc}`).sort(), ["entapps/entapps", "people-ops/people-ops"]);
  assert.deepEqual(g.groups.map((x) => x.key).sort(), ["ENTAPPS-411", "ENTAPPS-706"]);
  assert.ok(!g.html.includes("Draft the one-pager"), "only the person's own tickets");
  assert.ok(g.html.includes("Rippling first"), "the dated page as before: notes and all");
  assert.deepEqual(d.broken(d.textOf(g.html), rules.never), []);
  const added = r.addReport(g.id).added;
  assert.equal(added.length, 2);
  for (const a of added) { const sec = docs.readDoc(a.dept, a.doc)!.sections.find((x) => x.id === a.section)!; assert.equal(kit.chapterOf(sec), "notes"); assert.equal(sec.title, "Report on Greg Harezlak, Wed 25 Nov"); }
});

test("marks drawn on the preview go onto the section the report went into, on the same block; the doc's own ink stays", async () => {
  const at = { k: "main>div:0>h3:0", t: "0a1b2c3d", q: "EntApps Data Service", bx: 10, by: 4, bw: 300, bh: 28, w: "EntApps Data Service" };
  const pen = { id: "i_prev1", kind: "pen", s: "preview", pts: [[20, 30, 0.5], [180, 34, 0.5]], color: "red", w: 3, z: 1, at };
  const box = { id: "i_prev2", kind: "rect", s: "preview", box: { x: 12, y: 60, w: 200, h: 40 }, text: "", color: "blue", z: 2, at: { ...at, k: "main>div:1>h3:0", q: "Grist one-pager", w: undefined } };
  docs.saveInk("entapps", "entapps", [{ id: "i_theirs", kind: "pen", s: "where-things-stand", pts: [[1, 1, 0.5], [2, 2, 0.5]], color: "ink", w: 3, z: 1 }]);
  const draft = await r.buildReport("entapps", { readers, ask, rules, today: "2026-11-29" });
  const res = r.addReport(draft.id, { ink: [pen, box] });
  assert.equal(res.inked, 2);
  const wu = res.added[0].section, ink = docs.readInk("entapps", "entapps").shapes, sOf = (m: (typeof ink)[number]) => (m.kind === "arrow" ? m.from.s : m.s);
  const on = ink.filter((m) => sOf(m) === wu);
  assert.deepEqual(on.map((m) => m.kind), ["pen", "rect"]);
  assert.deepEqual(on.map((m) => (m.kind === "arrow" ? null : m.at?.q)), ["EntApps Data Service", "Grist one-pager"], "each on the words it was drawn on");
  assert.ok(on.every((m) => m.id !== "i_prev1" && m.id !== "i_prev2"), "new marks, not the preview's");
  assert.ok(ink.some((m) => m.id === "i_theirs"), "the doc's own ink stays");
  assert.equal(r.addReport((await r.buildReport("entapps", { readers, ask, rules, today: "2026-11-30" })).id).inked, 0, "no marks, nothing carried");

  // A person's report: the marks go onto each dated section it went into.
  const g = await r.buildReport("Greg", { readers, ask, rules, today: "2026-11-29" });
  const gr = r.addReport(g.id, { ink: [pen] });
  assert.equal(gr.inked, 2);
  for (const a of gr.added) assert.equal(docs.readInk(a.dept, a.doc).shapes.filter((m) => sOf(m) === a.section).length, 1);
});

test("a banned person, an unknown word or a bad --since writes nothing", async () => {
  BOARDS.entapps.push(T("ENTAPPS-800", { owner: "Christen Romero", title: "Review" }));
  const before = snapshot(), files = fs.readdirSync(process.env.OPS_REPORTS_ON!).length;
  await assert.rejects(r.buildReport("Christen Romero", { readers, ask, rules }), /never list/);
  await assert.rejects(r.buildReport("nobody at all", { readers, ask, rules }), /no department, project or ticket owner/);
  await assert.rejects(r.buildReport("entapps", { readers, ask, rules, since: "19 Nov" }), /YYYY-MM-DD/);
  await assert.rejects(r.buildReport("ENTAPPS-628", { readers, ask, rules }), /isn't a project/);
  assert.equal(snapshot(), before);
  assert.equal(fs.readdirSync(process.env.OPS_REPORTS_ON!).length, files);
  BOARDS.entapps.pop();
});

test("masked takes out a banned phrase as a whole word only", () => {
  assert.equal(r.masked("Christen's review, Christensen stays", ["Christen"]), "…'s review, Christensen stays");
  assert.ok(reads > 0);
});
