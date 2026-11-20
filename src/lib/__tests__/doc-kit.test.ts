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
  assert.match(summary(), /Nothing has been added to this doc\./);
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

test("chapter 1's summary is rebuilt from the others: a line per section in the order things happened, and every ticket", () => {
  const m = docs.readDoc("mc", "mc")!;
  const id = (t: string) => m.sections.find((s) => s.title === t)!.id;
  assert.match(summary(), /<b>Sections<\/b>4/);
  assert.match(summary(), new RegExp(`<a href="#s=${id("The loop settles")}"><b>The loop settles</b></a><br>Hand-opened PRs settle\\.<span class="k">What changed`));
  assert.ok(summary().indexOf(">Reviews hold<") < summary().indexOf(">The board clears<") && summary().indexOf(">The board clears<", summary().indexOf("mc-timeline")) < summary().indexOf(">The loop settles<", summary().indexOf("mc-timeline")), "oldest first");
  assert.match(summary(), /<td class="key">#112<\/td>.*?<td class="nx"><a href="#s=[^"]+">Reviews hold<\/a><\/td>/);
  // Where things stand is kept across new sections, and so is what Lannon edits on the summary.
  docs.setStand("mc", { html: "<p>Four fixes merged on 18 Nov.</p>", by: "task-lead" });
  docs.editSection("mc", "mc", kit.SUMMARY_ID, summary().replace("<h2>Timeline</h2>", "<h2>Timeline</h2><p>My own note.</p>"));
  docs.appendSection("mc", { title: "Is it on main?", html: page("Is it on main?", "Not yet."), chapter: "open" });
  assert.match(summary(), /Four fixes merged on 18 Nov\./);
  assert.match(summary(), /My own note\./);
  assert.match(summary(), /<b>Sections<\/b>5/);
  // A change that moves nothing on the summary adds no version; a deleted section leaves the timeline.
  const n = docs.readDoc("mc", "mc")!.summary!.versions.length;
  docs.setDoc("mc", "mc", { order: "newest-top" });
  assert.equal(docs.readDoc("mc", "mc")!.summary!.versions.length, n);
  docs.deleteSection("mc", "mc", id("The board clears"));
  assert.doesNotMatch(summary(), /The board clears/);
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
  assert.match(docs.sectionHtml("people-ops", "people-ops", kit.SUMMARY_ID)!, /<b>Sections<\/b>4/);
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
  assert.match(html(), /<b>Projects<\/b>1/);
  assert.match(html(), /<td class="key">ENTAPPS-364<\/td><td>AP Gatekeeper<\/td>.*<a href="#doc=finance\/entapps-364">Open its doc<\/a>/);
  // The project's note is in the department's timeline, by a link to the project's doc: written once.
  const note = docs.readDoc("finance", "entapps-364")!.sections[0];
  assert.match(html(), new RegExp(`<a href="#doc=finance/entapps-364:${note.id}"><b>Notes from the board, 18 Nov</b></a>.*In AP Gatekeeper · Meetings and notes`));
  // An addition to the project's doc reaches the director's summary by itself.
  const n = docs.readDoc("finance", "finance")!.summary!.versions.length;
  docs.appendSection("finance", { doc: "entapps-364", title: "Vendor match shipped", html: page("Vendor match shipped", "It matches vendors."), chapter: "changes", key: "ENTAPPS-370" });
  assert.equal(docs.readDoc("finance", "finance")!.summary!.versions.length, n + 1);
  assert.match(html(), /Vendor match shipped<\/b><\/a><br>It matches vendors\./);
  assert.equal(docs.readDoc("finance", "finance")!.sections.length, 0, "nothing is copied into the department's doc");
  // What Jira's board said, kept on each doc: the department's projects, the project's tickets with status, owner and due date.
  docs.setBoard("finance", "finance", { projects: [{ key: "ENTAPPS-364", title: "AP Gatekeeper", status: "To Do", due: "2027-01-14", open: 6 }], tickets: [], done: 0 });
  docs.setBoard("finance", "entapps-364", { tickets: [{ key: "ENTAPPS-370", title: "Match vendors", status: "In Progress", owner: "Kenny", due: "2026-12-01" }], done: 2 });
  assert.match(html(), /<h2>From the board<\/h2>.*<td class="key">ENTAPPS-364<\/td><td>AP Gatekeeper<\/td><td><span class="chip c-later">To Do<\/span><\/td><td class="due">2027-01-14<\/td><td class="due">6<\/td>/);
  const proj = docs.sectionHtml("finance", "entapps-364", kit.SUMMARY_ID)!;
  assert.match(proj, /<td class="key">ENTAPPS-370<\/td><td>Match vendors<\/td><td><span class="chip c-wait">In Progress<\/span><\/td><td class="nx">Kenny<\/td><td class="due">2026-12-01<\/td><td class="nx"><a href="#s=[^"]+">Vendor match shipped<\/a>/);
  assert.match(proj, /2 done tickets aren't listed\./);
  assert.doesNotMatch(proj, /<h3>Projects<\/h3>/);
});
