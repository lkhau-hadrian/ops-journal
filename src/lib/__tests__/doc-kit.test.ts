// The running-doc look and its framework (#124): a page in the look stands alone; every doc is
// the same five chapters, always, in order; a section goes in exactly one; nothing renames,
// reorders or removes a chapter; and chapter 1's summary is rebuilt from the others.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-kit-"));
process.env.OPS_HOME = home;
const docs = await import("../docs.ts");
const kit = await import("../doc-kit.ts");
const { CHAPTERS } = await import("../docs-types.ts");
const page = (title: string, lede: string) => kit.kitPage({ title, eyebrow: "Mission Control · what changed", lede, facts: [["When", "18 Nov"]], body: `<section><h2>Steps</h2><ol class="steps"><li><strong>Open it</strong><p>It opens.</p><button type="button" data-tick="open">Done</button></li></ol></section>` });
const summary = (doc = "mc") => docs.sectionHtml("mc", doc, kit.SUMMARY_ID)!;
const FIVE = ["Where things stand", "Decisions", "What changed", "Meetings and notes", "Open and next"];
const titles = (m: Parameters<typeof kit.outline>[0]) => kit.outline(m).map((c) => c.title);
const under = (m: Parameters<typeof kit.outline>[0], id: string) => kit.outline(m).find((c) => c.id === id)!.sections.map((s) => s.title);

test("a page in the look carries its own styles, its facts, and the tick script only when it has steps to tick", () => {
  const html = page("The board clears", "One click puts every note away.");
  assert.match(html, /--hadrian:#002548/);
  assert.match(html, /"DM Sans"/);
  assert.match(html, /<b>When<\/b>18 Nov/);
  assert.match(html, /mc-ticks:/);
  assert.doesNotMatch(kit.kitPage({ title: "A & B", body: "<section><h2>Plain</h2></section>" }), /mc-ticks:/);
  assert.match(kit.kitPage({ title: "A & B", body: "" }), /<h1>A &amp; B<\/h1>/);
  assert.equal(kit.lineOfHtml(html), "One click puts every note away.");
  assert.match(kit.chip("Done"), /c-ok/);
  assert.match(kit.chip("Waits on Lannon"), /c-warn/);
  assert.match(kit.chip("In review"), /c-wait/);
  assert.match(kit.chip("To do"), /c-later/);
});

test("a new doc shows all five chapters, in order, before anything is added; so does one started from a card", () => {
  const { doc } = docs.newDoc("mc");
  assert.deepEqual(CHAPTERS.map((c) => c.title), FIVE);
  assert.deepEqual(titles(doc), FIVE);
  assert.deepEqual(kit.outline(doc).map((c) => c.sections.length), [1, 0, 0, 0, 0], "chapter 1 opens on its summary; the rest are empty and still there");
  assert.equal(docs.readDoc("mc", "mc")!.summary?.versions.length, 1, "the summary is made with the doc");
  assert.match(summary(), /Nothing has been added to this doc yet\./);
  assert.match(summary(), /<section id="mc-stand" class="unwritten">.*Nobody has written this yet\./);
  const card = docs.suggestDoc({ dept: "nexus", title: "Nexus roadmap", why: "notes are waiting", by: "pm" });
  assert.deepEqual(titles(docs.answerSuggestion(card.id, true)!), FIVE);
});

test("a section goes in exactly one chapter: none or a made-up one is refused and adds nothing", () => {
  const html = page("Reviews hold", "A blocking review holds the item.");
  // @ts-expect-error the chapter is required
  assert.throws(() => docs.appendSection("mc", { title: "No chapter", html }), /which chapter\? .*stand \| decisions \| changes \| notes \| open/);
  // @ts-expect-error not one of the five
  assert.throws(() => docs.appendSection("mc", { title: "Made up", html, chapter: "appendix" }), /which chapter/);
  // @ts-expect-error Lannon's own addition names one too
  assert.throws(() => docs.addSection("mc", "mc", { title: "From the chat", html }), /which chapter/);
  assert.equal(docs.readDoc("mc", "mc")!.sections.length, 0);
  const a = docs.appendSection("mc", { title: "Reviews hold", html, chapter: "decisions", key: "#112" });
  assert.equal(a.section.chapter, "decisions");
  assert.deepEqual(under(a.doc, "decisions"), ["Reviews hold"]);
  assert.deepEqual(kit.outline(a.doc).map((c) => c.sections.length), [1, 1, 0, 0, 0]);
});

test("inside a chapter the newest is first; the doc reads chapter by chapter, whatever order things were added in", () => {
  docs.appendSection("mc", { title: "The board clears", html: page("The board clears", "One click puts every note away."), chapter: "changes" });
  docs.appendSection("mc", { title: "Triage, 19 Nov", html: page("Triage, 19 Nov", "What was said."), chapter: "notes" });
  docs.appendSection("mc", { title: "The loop settles", html: page("The loop settles", "A PR opened by hand settles."), chapter: "changes", line: "Hand-opened PRs settle." });
  const m = docs.readDoc("mc", "mc")!;
  assert.deepEqual(under(m, "changes"), ["The loop settles", "The board clears"]);
  assert.deepEqual(kit.pagesOf(m).map((s) => s.title), ["Where things stand", "Reviews hold", "The loop settles", "The board clears", "Triage, 19 Nov"]);
  assert.equal(docs.listDocs("mc")[0].count, 4, "the summary isn't counted as a section");
});

test("no command removes, renames or reorders a chapter", () => {
  const before = docs.readDoc("mc", "mc")!;
  for (const c of CHAPTERS) {
    assert.throws(() => docs.deleteSection("mc", "mc", c.id), /no section/, `deleting ${c.id}`);
    assert.throws(() => docs.editSection("mc", "mc", c.id, "<p>renamed</p>"), /no section/, `editing ${c.id}`);
    assert.throws(() => docs.restoreVersion("mc", "mc", c.id, 1), /no version/, `restoring ${c.id}`);
  }
  assert.throws(() => docs.deleteSection("mc", "mc", kit.SUMMARY_ID), /can be edited, not deleted/);
  // A reorder that names chapters, or puts a note before the decisions, moves no chapter and no section out of its own.
  docs.reorderSections("mc", "mc", ["open", "notes", "changes", "decisions", "stand"]);
  docs.reorderSections("mc", "mc", [...before.sections].reverse().map((s) => s.id));
  // @ts-expect-error a doc has no chapters of its own to set
  docs.setDoc("mc", "mc", { chapters: [{ id: "appendix", title: "Appendix" }], title: "Mission Control" });
  docs.setDoc("mc", "mc", { order: "newest-bottom" });
  const m = docs.readDoc("mc", "mc")!;
  assert.deepEqual(titles(m), FIVE);
  assert.deepEqual(under(m, "decisions"), ["Reviews hold"]);
  assert.deepEqual(under(m, "notes"), ["Triage, 19 Nov"]);
  assert.deepEqual(new Set(under(m, "changes")), new Set(["The loop settles", "The board clears"]));
  assert.ok(Object.isFrozen(CHAPTERS), "the list itself can't be added to or reordered while the app runs");
  docs.setDoc("mc", "mc", { order: "newest-top" });
});

test("chapter 1's summary is rebuilt from the others: where things stand first, then the latest entries, newest first", () => {
  const m = docs.readDoc("mc", "mc")!;
  const id = (t: string) => m.sections.find((s) => s.title === t)!.id;
  const at = (t: string) => summary().indexOf(`>${t}<`, summary().indexOf("mc-timeline"));
  assert.ok(summary().indexOf('id="mc-stand"') < summary().indexOf('id="mc-timeline"'), "where things stand leads the page");
  assert.match(summary(), new RegExp(`<a href="#s=${id("The loop settles")}"><b>The loop settles</b></a><br>Hand-opened PRs settle\\.<span class="k">What changed`));
  assert.ok(at("The loop settles") < at("The board clears") && at("The board clears") < at("Reviews hold"), "newest first");
  assert.match(summary(), /<section id="mc-tickets" hidden>/, "no board read, no table: the entries are under Latest");
  assert.match(summary(), /<div class="glance" id="mc-glance" hidden>/, "a lone count of entries isn't shown");
  // Where things stand is kept across new sections, and so is what Lannon edits on the summary.
  docs.setStand("mc", { html: "<p>Four fixes merged on 18 Nov.</p>", by: "task-lead" });
  assert.match(summary(), /<section id="mc-stand"><h2>Where things stand<\/h2><p>Four fixes merged on 18 Nov\.<\/p><p class="by" id="mc-by">task-lead, [^<]+<\/p><\/section>/);
  docs.editSection("mc", "mc", kit.SUMMARY_ID, summary().replace("<h2>Latest</h2>", "<h2>Latest</h2><p>My own note.</p>"));
  docs.appendSection("mc", { title: "Is it on main?", html: page("Is it on main?", "Not yet."), chapter: "open" });
  assert.match(summary(), /Four fixes merged on 18 Nov\./);
  assert.match(summary(), /My own note\./);
  assert.ok(at("Is it on main?") < at("The loop settles"));
  // A change that moves nothing on the summary adds no version; a deleted section leaves the list.
  const n = docs.readDoc("mc", "mc")!.summary!.versions.length;
  docs.setDoc("mc", "mc", { order: "newest-top" });
  assert.equal(docs.readDoc("mc", "mc")!.summary!.versions.length, n);
  docs.deleteSection("mc", "mc", id("The board clears"));
  assert.doesNotMatch(summary(), /The board clears/);
});

test("a long list folds: the latest five entries and the first six tickets show, the rest sit under one line that says how many", () => {
  for (let k = 1; k <= 7; k++) docs.appendSection("data", { title: `Entry ${k}`, html: page(`Entry ${k}`, `Line ${k}.`), chapter: "changes" });
  const html = () => docs.sectionHtml("data", "data", kit.SUMMARY_ID)!;
  const [shown, rest] = html().split('<details class="more"><summary>2 earlier entries</summary>');
  assert.ok(rest, "the fold says how many it holds");
  assert.deepEqual([...shown.matchAll(/<b>(Entry \d)<\/b>/g)].map((x) => x[1]), ["Entry 7", "Entry 6", "Entry 5", "Entry 4", "Entry 3"]);
  assert.deepEqual([...rest.matchAll(/<b>(Entry \d)<\/b>/g)].map((x) => x[1]), ["Entry 2", "Entry 1"]);
  // Tickets: past due first (and counted, in red), then by due date; nine tickets show six and fold three.
  const t = (n: number, due?: string) => ({ key: `D-${n}`, title: `Ticket ${n}`, status: "In Progress", owner: "Greg", due });
  docs.setBoard("data", "data", { tickets: [t(1, "2099-03-01"), t(2), t(3, "2001-01-05"), t(4, "2099-01-01"), t(5), t(6), t(7), t(8), t(9)], done: 4 });
  const board = html().slice(html().indexOf('id="mc-tickets"'));
  assert.deepEqual([...board.matchAll(/>Ticket (\d)</g)].map((x) => x[1]).slice(0, 3), ["3", "4", "1"]);
  assert.match(board, /<td class="due late">5 Jan<\/td>/);
  assert.match(board, /<details class="more"><summary>3 more tickets<\/summary>/);
  assert.match(html(), /<div class="late"><b>1<\/b><span>past due<\/span><\/div>/);
  assert.match(html(), /<div><b>9<\/b><span>open tickets<\/span><\/div>.*<div><b>4<\/b><span>done<\/span><\/div>/);
  assert.match(html(), /<b>Jira read<\/b>/);
});

test("a summary written in the earlier layout is laid out again, keeping where things stand and what was added to it", () => {
  const old = `<!doctype html><html lang="en"><head><title>X</title><style>:root{--hadrian:#002548;--page:#f3f3f3}body{background:var(--page) linear-gradient(red,red)}</style></head><body><header class="mast"><div class="in"><div class="brand"><i></i> Hex · running doc</div><h1 id="mc-title">Hex</h1><div class="facts" id="mc-facts"><span><b>Sections</b>0</span></div></div></header>`
    + `<main><section id="mc-stand"><h2>Where things stand</h2><p>Hex is waiting on a licence.</p></section><section id="mc-tickets" hidden></section><section><h2>Timeline</h2><p class="lede">Everything added.</p><ol class="panel tl" id="mc-timeline"><li>old</li></ol></section><section><h2>Risks</h2><p>His own section.</p></section></main></body></html>`;
  const m = docs.newDoc("hex").doc;
  const next = kit.summaryPage(m, "Hex", old);
  assert.match(next, /<section id="mc-stand"><h2>Where things stand<\/h2><p>Hex is waiting on a licence\.<\/p><\/section>/);
  assert.match(next, /<section><h2>Risks<\/h2><p>His own section\.<\/p><\/section><\/main>/);
  assert.match(next, /<h2>Latest<\/h2>/);
  assert.doesNotMatch(next, /<h2>Timeline<\/h2>|class="brand"|linear-gradient/);
  // In the new layout already: only its kept-current parts are touched.
  assert.equal(kit.summaryPage(m, "Hex", next), next);
});

test("a stored page in the look is shown in the look as it is now, and the stored page is not rewritten", () => {
  const before = `<!doctype html><html><head><title>Old</title><style>:root{--hadrian:#002548;--page:#f3f3f3}.panel{border:1px solid red}</style></head><body><header class="head"><h1>Old</h1></header></body></html>`;
  const worn = kit.withKit(before);
  assert.match(worn, /<style data-mc-kit>:root\{--hadrian:#002548;/);
  assert.doesNotMatch(worn, /border:1px solid red/);
  assert.match(worn, /<header class="head"><h1>Old<\/h1><\/header>/);
  assert.equal(kit.withKit(worn), worn, "wearing it twice changes nothing");
  // A page that isn't in the look (an imported report, a digest) is left exactly as written.
  const other = `<!doctype html><style>:root{--bg:#f7f4f3}</style><h1>Digest</h1>`;
  assert.equal(kit.withKit(other), other);
  const r = docs.appendSection("hex", { title: "Old page", html: before, chapter: "notes" });
  assert.equal(docs.sectionHtml("hex", "hex", r.section.id), before);
});

test("a department's doc with several projects groups a chapter's entries under each; a project's own doc doesn't", () => {
  docs.appendSection("legal", { title: "Never stop people short", html: page("Never stop people short", "x"), chapter: "changes", project: "NDA Portal", key: "ENTAPPS-648" });
  docs.appendSection("legal", { title: "Accept requests up front", html: page("Accept requests up front", "x"), chapter: "changes", project: "My Legal Requests" });
  const r = docs.appendSection("legal", { title: "One question per step", html: page("One question per step", "x"), chapter: "changes", project: "NDA Portal" });
  const changes = kit.outline(r.doc).find((c) => c.id === "changes")!;
  assert.deepEqual(changes.groups.map((g) => [g.project, g.sections.map((s) => s.title)]), [["NDA Portal", ["One question per step", "Never stop people short"]], ["My Legal Requests", ["Accept requests up front"]]]);
  assert.deepEqual(changes.sections.map((s) => s.title), ["One question per step", "Never stop people short", "Accept requests up front"]);
  assert.deepEqual(kit.outline({ ...r.doc, project: "ENTAPPS-313" }).find((c) => c.id === "changes")!.groups, []);
});

test("docs from before chapters read under the right ones with nothing rewritten: digests and imported reports are changes, notes are notes", () => {
  // Legal's doc as the test build left it: three sections with no chapter, and no summary.
  const dir = path.join(home, "docs", "people-ops", "people-ops");
  const old = (id: string, title: string, by = "you") => ({ id, title, kind: "log", added: "2026-11-18T20:29:00.000Z", by, versions: [{ n: 1, at: "2026-11-18T20:29:00.000Z", by, bytes: 10 }] });
  const secs = [old("notes", "Notes from the board, 18 Nov: NDA Portal, dated / undated NDAs"), old("never", "Never stop people short"), old("accept", "Accept requests up front"), old("imported", "Notes on routing", "import")];
  for (const s of secs) { fs.mkdirSync(path.join(dir, "s", s.id), { recursive: true }); fs.writeFileSync(path.join(dir, "s", s.id, "v1.html"), `<h1>${s.title}</h1>`); }
  fs.writeFileSync(path.join(dir, "doc.json"), JSON.stringify({ id: "people-ops", dept: "people-ops", title: "People Ops", status: "running", order: "newest-top", created: "2026-11-18T20:00:00.000Z", sections: secs }));
  const raw = fs.readFileSync(path.join(dir, "doc.json"), "utf8");
  const m = docs.readDoc("people-ops", "people-ops")!;
  assert.deepEqual(titles(m), FIVE);
  assert.deepEqual(under(m, "changes"), ["Never stop people short", "Accept requests up front", "Notes on routing"]);
  assert.deepEqual(under(m, "notes"), ["Notes from the board, 18 Nov: NDA Portal, dated / undated NDAs"]);
  // Its summary is shown from what the doc holds; reading it stores nothing.
  assert.equal((docs.sectionHtml("people-ops", "people-ops", kit.SUMMARY_ID)!.match(/<li class="(now|past)">/g) ?? []).length, 4);
  assert.equal(fs.readFileSync(path.join(dir, "doc.json"), "utf8"), raw);
  assert.equal(fs.existsSync(path.join(dir, "s", kit.SUMMARY_ID)), false);
  // The next change files each section where it already read, and leaves every stored page byte for byte.
  docs.appendSection("people-ops", { title: "PTO decided", html: page("PTO decided", "x"), chapter: "decisions" });
  const after = docs.readDoc("people-ops", "people-ops")!;
  assert.deepEqual(Object.fromEntries(after.sections.map((s) => [s.id.replace(/^\d{4}-\d\d-\d\d-/, ""), s.chapter])), { "pto-decided": "decisions", notes: "notes", never: "changes", accept: "changes", imported: "changes" });
  for (const s of secs) assert.equal(fs.readFileSync(path.join(dir, "s", s.id, "v1.html"), "utf8"), `<h1>${s.title}</h1>`);
});

test("ops doc: append refuses without --chapter and names the five; with one the section is filed there; a --body page needs its chapter's block", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const ops = path.join(import.meta.dirname, "../../cli/ops.ts");
  const env = { ...process.env, OPS_HOME: path.join(home, "cli"), OPS_BOARD_URL: "none", OPS_ROLE: "", OPS_SEAT: "", OPS_WORKER: "" };
  const f = path.join(home, "p.html"), body = path.join(home, "b.html");
  fs.writeFileSync(f, "<!doctype html><title>From the CLI</title><h1>From the CLI</h1>");
  const cli = (args: string[]) => spawnSync(process.execPath, ["--no-warnings", ops, "doc", ...args], { env, encoding: "utf8" });
  const made = JSON.parse(execFileSync(process.execPath, ["--no-warnings", ops, "doc", "new", "legal"], { env, encoding: "utf8" }));
  assert.deepEqual(made.chapters, FIVE.map((t, k) => `${k + 1}. ${t}`));
  const none = cli(["append", "legal", "--title", "Test", "--html", f]);
  assert.notEqual(none.status, 0);
  for (const c of CHAPTERS) assert.match(none.stderr, new RegExp(`${c.id} \\(${c.title}\\)`));
  assert.match(none.stderr, /Nothing was added/);
  assert.notEqual(cli(["append", "legal", "--chapter", "appendix", "--title", "Test", "--html", f]).status, 0);
  const show = () => JSON.parse(cli(["show", "legal"]).stdout).chapters as { chapter: string; entries: { title: string }[] }[];
  assert.deepEqual(show().map((c) => c.entries.length), [1, 0, 0, 0, 0]);
  const ok = cli(["append", "legal", "--chapter", "decisions", "--title", "Test", "--html", f]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(JSON.parse(ok.stdout).open, /#s=\d{4}-\d\d-\d\d-test$/);
  assert.deepEqual(show().find((c) => c.chapter === "decisions")!.entries.map((e) => e.title), ["Test"]);
  // Each chapter has its own block: a decisions page without decision cards is refused.
  fs.writeFileSync(body, `<section><h2>Decided</h2><p>We decided.</p></section>`);
  const bare = cli(["append", "legal", "--chapter", "decisions", "--title", "Bare", "--body", body]);
  assert.notEqual(bare.status, 0);
  assert.match(bare.stderr, /class="dec"/);
  fs.writeFileSync(body, `<section><h2>Decided</h2><div class="dec"><div class="panel ask"><h3>Ship it</h3><p>Yes.</p></div></div></section>`);
  assert.equal(cli(["append", "legal", "--chapter", "decisions", "--title", "Carded", "--body", body]).status, 0);
  assert.match(cli(["kit", "open"]).stdout, /class="panel open"/);
});

test("start-all: a doc for every department and every project that has none, once; the cards' notes go in under Meetings and notes", () => {
  const scopes = [{ dept: "finance", name: "Finance", epics: [{ key: "ENTAPPS-364", title: "AP Gatekeeper" }] }, { dept: "govslack", name: "GovSlack", epics: [] }, { dept: "mc", epics: [] }];
  // A waiting page for the project, with its card, and one for the department.
  const pending = path.join(home, "docs", "_pending");
  fs.mkdirSync(pending, { recursive: true });
  fs.writeFileSync(path.join(pending, "finance-ENTAPPS-364.html"), page("Notes from the board, 18 Nov", "AP notes."));
  fs.writeFileSync(path.join(pending, "govslack.html"), page("Notes from the board, 18 Nov", "GovSlack notes."));
  docs.suggestDoc({ dept: "finance", title: "AP Gatekeeper", why: "notes are waiting", by: "you" });
  docs.suggestDoc({ dept: "govslack", title: "GovSlack", why: "notes are waiting", by: "you" });
  const dry = docs.startDocs(scopes, true);
  assert.deepEqual(dry.map((d) => d.doc), ["finance/finance", "finance/entapps-364", "govslack/govslack"], "mc has its doc already");
  assert.deepEqual(docs.filePending(true, dry).map((n) => n.doc), ["finance/entapps-364", "govslack/govslack"]);
  assert.equal(docs.listDocs("finance").length, 0, "a dry run starts nothing");
  assert.deepEqual(docs.startDocs(scopes).map((d) => d.doc), dry.map((d) => d.doc));
  assert.deepEqual(docs.startDocs(scopes), [], "a second run starts none");
  assert.equal(docs.readDoc("govslack", "govslack")!.title, "GovSlack");
  for (const d of [docs.readDoc("finance", "finance")!, docs.readDoc("finance", "entapps-364")!]) assert.deepEqual(titles(d), FIVE);
  assert.equal(docs.readDoc("finance", "entapps-364")!.project, "ENTAPPS-364");
  // The notes: the project's page into the project's doc, the department's into its own; the cards are cleared and the pages kept.
  assert.deepEqual(docs.filePending().map((n) => n.doc), ["finance/entapps-364", "govslack/govslack"]);
  assert.deepEqual(under(docs.readDoc("finance", "entapps-364")!, "notes"), ["Notes from the board, 18 Nov"]);
  assert.deepEqual(under(docs.readDoc("govslack", "govslack")!, "notes"), ["Notes from the board, 18 Nov"]);
  assert.equal(docs.readSuggestions().filter((s) => ["finance", "govslack"].includes(s.dept)).length, 0);
  assert.deepEqual(fs.readdirSync(path.join(pending, "added")).sort(), ["finance-ENTAPPS-364.html", "govslack.html"]);
  assert.deepEqual(docs.filePending(), [], "run again, nothing is added twice");
});

test("a director's doc lists each project with a link to its doc and picks up a line from it; the board's facts show in both", () => {
  const html = () => docs.sectionHtml("finance", "finance", kit.SUMMARY_ID)!;
  assert.match(html(), /<section id="mc-tickets"><h2>Projects<\/h2>.*<td><a href="#doc=finance\/entapps-364">AP Gatekeeper<\/a><span class="k">ENTAPPS-364<\/span><\/td>/);
  // The project's note is in the department's list, by a link to the project's doc: written once.
  const note = docs.readDoc("finance", "entapps-364")!.sections[0];
  assert.match(html(), new RegExp(`<a href="#doc=finance/entapps-364:${note.id}"><b>Notes from the board, 18 Nov</b></a>.*AP Gatekeeper · Meetings and notes`));
  // An addition to the project's doc reaches the director's summary by itself.
  const was = docs.readDoc("finance", "finance")!.summary!.versions.at(-1)!.at;
  docs.appendSection("finance", { doc: "entapps-364", title: "Vendor match shipped", html: page("Vendor match shipped", "It matches vendors."), chapter: "changes", key: "ENTAPPS-370" });
  assert.ok(docs.readDoc("finance", "finance")!.summary!.versions.at(-1)!.at >= was, "the director's summary was refreshed");
  assert.match(html(), /Vendor match shipped<\/b><\/a><br>It matches vendors\./);
  assert.equal(docs.readDoc("finance", "finance")!.sections.length, 0, "nothing is copied into the department's doc");
  // What Jira's board said, kept on each doc: the department's projects, the project's tickets with status, owner and due date.
  docs.setBoard("finance", "finance", { projects: [{ key: "ENTAPPS-364", title: "AP Gatekeeper", status: "To Do", owner: "Lannon", due: "2099-01-14", open: 6 }], tickets: [], done: 0 });
  docs.setBoard("finance", "entapps-364", { tickets: [{ key: "ENTAPPS-370", title: "Match vendors", status: "In Progress", owner: "Kenny", due: "2099-12-01" }], done: 2 });
  assert.match(html(), /<h2>On the board<\/h2><h3>Projects<\/h3>.*<td><a href="#doc=finance\/entapps-364">AP Gatekeeper<\/a><span class="k">ENTAPPS-364 · Lannon<\/span><\/td><td class="go"><span class="none">Not written<\/span><\/td><td><span class="chip c-later">To Do<\/span><\/td><td class="due">14 Jan<\/td><td class="due">6<\/td>/);
  assert.match(html(), /<div><b>1<\/b><span>project<\/span><\/div><div><b>6<\/b><span>open tickets<\/span><\/div>/);
  const proj = docs.sectionHtml("finance", "entapps-364", kit.SUMMARY_ID)!;
  assert.match(proj, /<h3>Open tickets<\/h3>.*<td>Match vendors<span class="k">ENTAPPS-370 · Kenny<\/span><\/td><td><span class="chip c-wait">In Progress<\/span><\/td><td class="due">1 Dec<\/td>/);
  assert.match(proj, /<div><b>2<\/b><span>done<\/span><\/div>/);
  assert.doesNotMatch(proj, /<h3>Projects<\/h3>/);
});

test("where things stand names who wrote it and when, says how it's going, and flags entries added since", () => {
  const html = () => docs.sectionHtml("recruiting", "recruiting", kit.SUMMARY_ID)!;
  docs.newDoc("recruiting");
  assert.equal(docs.standings("recruiting")[0].state, "not written");
  // Anything but "on track" needs its reason; an empty standing and a made-up outlook are refused.
  assert.throws(() => docs.setStand("recruiting", { html: "<p>Slipping.</p>", outlook: "at risk" }), /needs its reason/);
  assert.throws(() => docs.setStand("recruiting", { html: "<p> </p>" }), /can't be empty/);
  // @ts-expect-error not one of the three
  assert.throws(() => docs.setStand("recruiting", { html: "<p>x</p>", outlook: "fine" }), /on track \| at risk \| blocked/);
  assert.equal(docs.readDoc("recruiting", "recruiting")!.standing, undefined);
  docs.setStand("recruiting", { html: "<p>Evan is the first user; Ashby locations are loading.</p>", outlook: "at risk", why: "waiting on Ashby's API key", by: "Director · Recruiting" });
  assert.match(html(), /<p>Evan is the first user; Ashby locations are loading\.<\/p><p class="by" id="mc-by"><span class="chip c-warn">At risk<\/span> <span class="why">waiting on Ashby(&#39;|')s API key<\/span> · /);
  assert.match(html(), /Director · Recruiting, \w{3} \d+ \w{3}, \d+:\d\d[ap]m<\/p>/);
  assert.doesNotMatch(html(), /added since/);
  assert.deepEqual(docs.standings("recruiting").map((x) => [x.state, x.since, x.outlook]), [["current", 0, "at risk"]]);
  // Two entries later the page says so, and the words stay as written.
  docs.appendSection("recruiting", { title: "Ashby key arrived", html: page("Ashby key arrived", "It works."), chapter: "changes" });
  docs.appendSection("recruiting", { title: "Triage, 19 Nov", html: page("Triage, 19 Nov", "Notes."), chapter: "notes" });
  assert.match(html(), /<span class="stale">2 entries added since<\/span>/);
  assert.match(html(), /Evan is the first user; Ashby locations are loading\./);
  assert.deepEqual(docs.standings("recruiting").map((x) => [x.state, x.since]), [["behind", 2]]);
  // Written again, it's current, and the outlook can move to on track with no reason needed.
  docs.setStand("recruiting", { html: "<p>The key arrived; locations load.</p>", outlook: "on track", by: "Director · Recruiting" });
  assert.match(html(), /<span class="chip c-ok">On track<\/span> · Director · Recruiting/);
  assert.doesNotMatch(html(), /added since|Evan is the first user/);
  assert.equal(docs.standings("recruiting")[0].state, "current");
});

test("a director's project table says how each project is going, from that project's own standing", () => {
  const html = () => docs.sectionHtml("finance", "finance", kit.SUMMARY_ID)!;
  assert.match(html(), /<th>How it's going<\/th><th>Jira<\/th>/);
  assert.match(html(), /<td class="go"><span class="none">Not written<\/span><\/td>/);
  // The project manager writes the project's standing: the director's doc picks it up, nothing written twice.
  docs.setStand("finance", { doc: "entapps-364", html: "<p>Phase 0 demo is built.</p>", outlook: "blocked", why: "needs AP's sample invoices", by: "Project manager · ENTAPPS-364" });
  assert.match(html(), /<td class="go"><span class="chip c-bad">Blocked<\/span> <span class="why">needs AP(&#39;|')s sample invoices<\/span><\/td><td><span class="chip c-later">To Do<\/span><\/td>/);
  docs.setStand("finance", { doc: "entapps-364", html: "<p>Invoices arrived.</p>", by: "Project manager · ENTAPPS-364" });
  assert.match(html(), /<td class="go"><span class="none">No outlook given<\/span><\/td>/);
  // Docs that owe a standing come first: not written, then behind, then current.
  assert.deepEqual(docs.standings("finance").map((x) => [x.doc, x.owner, x.state]), [["finance/finance", "director", "not written"], ["finance/entapps-364", "project manager", "current"]]);
});

test("the summary's history holds what people wrote: Mission Control's own refreshes rewrite one version, not one each", () => {
  docs.newDoc("govslack-mcp");
  const versions = () => docs.readDoc("govslack-mcp", "govslack-mcp")!.summary!.versions.map((v) => [v.n, v.by]);
  const add = (k: number) => docs.appendSection("govslack-mcp", { title: `Entry ${k}`, html: page(`Entry ${k}`, `Line ${k}.`), chapter: "changes" });
  add(1); add(2); add(3);
  assert.deepEqual(versions(), [[1, "mission-control"], [2, "mission-control"]], "the first, then one refresh rewritten in place");
  assert.match(docs.sectionHtml("govslack-mcp", "govslack-mcp", kit.SUMMARY_ID)!, /Entry 3/);
  assert.doesNotMatch(docs.sectionHtml("govslack-mcp", "govslack-mcp", kit.SUMMARY_ID, 1)!, /Entry 1/, "version 1 is the empty doc, as it was");
  // A written standing is a version of its own, and so is his edit; refreshes after each collapse into one.
  docs.setStand("govslack-mcp", { html: "<p>Two tools are live.</p>", by: "Director · GovSlack MCP" });
  add(4); add(5);
  const mine = docs.sectionHtml("govslack-mcp", "govslack-mcp", kit.SUMMARY_ID)!.replace("<h2>Latest</h2>", "<h2>Latest</h2><p>My note.</p>");
  docs.editSection("govslack-mcp", "govslack-mcp", kit.SUMMARY_ID, mine);
  add(6); add(7); add(8);
  assert.deepEqual(versions(), [[1, "mission-control"], [2, "mission-control"], [3, "Director · GovSlack MCP"], [4, "mission-control"], [5, "lannon"], [6, "mission-control"]]);
  // What a person wrote is never rewritten: version 3 still reads as the director left it, version 5 as Lannon did.
  assert.doesNotMatch(docs.sectionHtml("govslack-mcp", "govslack-mcp", kit.SUMMARY_ID, 3)!, /Entry 4/);
  assert.equal(docs.sectionHtml("govslack-mcp", "govslack-mcp", kit.SUMMARY_ID, 5), mine);
  assert.match(docs.sectionHtml("govslack-mcp", "govslack-mcp", kit.SUMMARY_ID)!, /My note\.[\s\S]*Entry 8/, "his note is still there, with the newest entry under it");
});

test("a director's or a project manager's report writes its doc's standing; a task lead's or one with no doc writes nothing", () => {
  const html = (doc: string) => docs.sectionHtml("finance", doc, kit.SUMMARY_ID)!;
  const pm = docs.standFromReport({ level: "pm", scope: "ENTAPPS-364", health: "at-risk", headline: "Phase 0 demo is built; AP hasn't sent sample invoices.", next: ["Kenny: wire the vendor match (ENTAPPS-370)"], blocked: [{ what: "ENTAPPS-371: sample invoices", on: "Michael in AP" }], needsLannon: ["Ask Michael for <ten> invoices"] }, "Project manager · ENTAPPS-364")!;
  assert.equal(`${pm.dept}/${pm.id}`, "finance/entapps-364");
  assert.deepEqual([pm.standing!.outlook, pm.standing!.why, pm.standing!.by], ["at risk", "ENTAPPS-371: sample invoices: waiting on Michael in AP", "Project manager · ENTAPPS-364"]);
  assert.match(html("entapps-364"), /<p>Phase 0 demo is built; AP hasn(&#39;|')t sent sample invoices\.<\/p><p class="by" id="mc-by"><span class="chip c-warn">At risk<\/span>[^\n]*?<\/p><h3>Needs Lannon<\/h3><ul><li>Ask Michael for &lt;ten&gt; invoices<\/li><\/ul><h3>Blocked<\/h3><ul><li>ENTAPPS-371: sample invoices \(waiting on Michael in AP\)<\/li><\/ul><h3>Next<\/h3>/);
  // The director's doc shows the project's word at once, and takes the director's own report the same way.
  assert.match(html("finance"), /<td class="go"><span class="chip c-warn">At risk<\/span> <span class="why">ENTAPPS-371: sample invoices: waiting on Michael in AP<\/span><\/td>/);
  const dir = docs.standFromReport({ level: "director", scope: "finance", health: "on-track", headline: "AP Gatekeeper is the only project; its demo is built." }, "Director · Finance")!;
  assert.deepEqual([dir.id, dir.standing!.outlook, dir.standing!.why], ["finance", "on track", undefined]);
  assert.match(html("finance"), /<p>AP Gatekeeper is the only project; its demo is built\.<\/p><p class="by" id="mc-by"><span class="chip c-ok">On track<\/span> · Director · Finance/);
  // "done" reads as on track; a blocked report with nothing listed gives its own sentence as the reason.
  assert.equal(docs.standFromReport({ level: "pm", scope: "ENTAPPS-364", health: "done", headline: "Shipped." }, "PM")!.standing!.outlook, "on track");
  assert.equal(docs.standFromReport({ level: "pm", scope: "ENTAPPS-364", health: "blocked", headline: "Nothing can move until the contract is signed." }, "PM")!.standing!.why, "Nothing can move until the contract is signed.");
  // No doc for that scope, or a level that has no doc of its own: nothing is written, and no doc is started.
  const before = docs.listDocs().length;
  assert.equal(docs.standFromReport({ level: "pm", scope: "ENTAPPS-999", health: "on-track", headline: "x" }, "PM"), null);
  assert.equal(docs.standFromReport({ level: "director", scope: "no-such-dept", health: "on-track", headline: "x" }, "D"), null);
  assert.equal(docs.standFromReport({ level: "manager", scope: "ENTAPPS-370", health: "on-track", headline: "x" }, "TL"), null);
  assert.equal(docs.standFromReport({ level: "vp", scope: "all", health: "on-track", headline: "x" }, "VP"), null);
  // The heartbeat's own roll-up isn't anyone's words, and a report older than the standing doesn't replace it.
  const at = docs.readDoc("finance", "finance")!.standing!.at;
  assert.equal(docs.standFromReport({ level: "director", scope: "finance", health: "on-track", headline: "2 tickets reporting: 2 on track.", by: "rollup" }, "Director · Finance"), null);
  assert.equal(docs.standFromReport({ level: "director", scope: "finance", health: "blocked", headline: "An old one.", by: "agent", at: "2026-01-01T00:00:00.000Z" }, "Director · Finance"), null);
  assert.equal(docs.readDoc("finance", "finance")!.standing!.at, at);
  assert.equal(docs.listDocs().length, before);
});
