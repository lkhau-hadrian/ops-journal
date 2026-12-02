// "Report on…" (#126 d): a department lists each project with its Jira status, due date and
// latest notes, and Add puts one section in its doc; a project and a person each get one; a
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

test("Report on EntApps lists each project with its Jira status, due date and latest notes; building it changes no doc", async () => {
  const before = snapshot();
  const draft = await r.buildReport("entapps", { readers, ask, rules, today: "2026-11-25" });
  assert.equal(snapshot(), before, "a draft is not a change: Cancel leaves every doc as it was");
  assert.equal(draft.title, "Report on EntApps, Wed 25 Nov");
  assert.equal(draft.since, "2026-11-19");
  assert.deepEqual(draft.targets.map((t) => `${t.dept}/${t.doc}`), ["entapps/entapps"]);
  assert.deepEqual(draft.groups.map((g) => [g.key, g.status, g.due]), [["ENTAPPS-411", "In Progress", "2026-12-18"], ["ENTAPPS-500", "In Progress", "2026-11-30"], [null, "", ""]]);
  const h = draft.html;
  for (const want of ["EntApps Data Service", "Grist one-pager", "In Progress", "due Fri 18 Dec", "due Mon 30 Nov", "Notes from the board, 18 Nov", "Grist intake", "Merge the /teams PR", "charts #15630"]) assert.ok(h.includes(want), `the page has ${want}`);
  assert.ok(!h.includes("Cleared already"), "what he marked done is left out");
  assert.ok(h.includes("To Do</span> → <b>In Progress") || /ENTAPPS-459<\/a>\s+To Do → <b>In Progress/.test(h), "what moved since the triage");
  // The model's lines: weekday fixed, an unknown key out, the banned name rewritten.
  assert.ok(h.includes("moved on Tue 24 Nov"));
  assert.ok(!h.includes("ENTAPPS-999"));
  assert.ok(h.includes("Legal asked for the sign-in fix"));
  assert.deepEqual(d.broken(d.textOf(h), rules.never), []);
  assert.match(prompts.find((p) => p.startsWith('You write "Report on EntApps'))!, /No Legal names on the card/, "rules.md's lines go to the model");
});

test("Add puts one section under Meetings and notes in entapps/entapps, once", async () => {
  const draft = await r.buildReport("EntApps", { readers, ask, rules, today: "2026-11-25" });
  const res = r.addReport(draft.id);
  assert.equal(res.added.length, 1);
  const m = docs.readDoc("entapps", "entapps")!, s = m.sections.filter((x) => x.title === "Report on EntApps, Wed 25 Nov");
  assert.equal(s.length, 1);
  assert.equal(kit.chapterOf(s[0]), "notes");
  assert.equal(s[0].by, "ops report");
  assert.equal(docs.sectionHtml("entapps", "entapps", s[0].id), draft.html, "the page he previewed is the page that went in");
  assert.throws(() => r.addReport(draft.id), /already added/);
  // A report is not a note: the next report's "latest notes" never lists the last report.
  const next = await r.buildReport("entapps", { readers, ask, rules, today: "2026-11-25" });
  assert.ok(!/<span class="d">[^<]+<\/span><p>Report on EntApps/.test(next.html));
});

test("a project gets its own doc's report; a person's goes to each department they work in", async () => {
  const p = await r.buildReport("ENTAPPS-411", { readers, ask, rules, today: "2026-11-25" });
  assert.equal(p.subject.kind, "project");
  assert.deepEqual(p.targets.map((t) => `${t.dept}/${t.doc}`), ["entapps/entapps-411"]);
  assert.deepEqual(p.groups.map((g) => g.key), ["ENTAPPS-411"]);
  assert.ok(p.html.includes("Rippling first"));
  assert.deepEqual(d.broken(d.textOf(p.html), rules.never), [], "a banned name in a ticket's title is masked");

  const g = await r.buildReport("Greg", { readers, ask, rules, today: "2026-11-25" });
  assert.equal(g.subject.name, "Greg Harezlak");
  assert.deepEqual(g.targets.map((t) => `${t.dept}/${t.doc}`).sort(), ["entapps/entapps", "people-ops/people-ops"]);
  assert.deepEqual(g.groups.map((x) => x.key).sort(), ["ENTAPPS-411", "ENTAPPS-706"]);
  assert.ok(!g.html.includes("Draft the one-pager"), "only the person's own tickets");
  assert.deepEqual(d.broken(d.textOf(g.html), rules.never), []);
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
