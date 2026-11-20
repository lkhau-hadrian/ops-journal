// Running docs (#108): append adds to the same doc, new archives it, an edit keeps every
// version, and every section is filed in one of five chapters.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-docs-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs"); // never ~/.ops/docs, even when OPS_DOCS is set outside
const docs = await import("../docs.ts");
const kit = await import("../doc-kit.ts");
const page = (h1: string) => `<!doctype html><html><head><title>${h1}</title><style>h1{color:#b400ff}</style></head><body><h1>${h1}</h1><p>Body of ${h1}.</p></body></html>`;

test("two appends land in the same running doc, newest at the top", () => {
  const a = docs.appendSection("legal", { title: "Test", html: page("Test"), chapter: "changes" });
  const b = docs.appendSection("legal", { title: "Second", html: page("Second"), chapter: "changes" });
  assert.equal(a.doc.id, b.doc.id);
  const rows = docs.listDocs("legal");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "running");
  assert.equal(rows[0].count, 2);
  assert.deepEqual(docs.readDoc("legal", "legal")!.sections.map((s) => s.title), ["Second", "Test"]);
  // A section is the page as written: its own styles kept.
  assert.equal(docs.sectionHtml("legal", "legal", a.section.id), page("Test"));
});

test("new archives the running doc (still readable) and starts an empty one; appends go to the new one", () => {
  const { doc, archived } = docs.newDoc("legal");
  assert.equal(archived?.id, "legal");
  assert.equal(docs.readDoc("legal", "legal")!.status, "archived");
  assert.equal(docs.readDoc("legal", "legal")!.sections.length, 2);
  assert.equal(doc.sections.length, 0);
  assert.notEqual(doc.id, "legal");
  const r = docs.appendSection("legal", { title: "After", html: page("After"), chapter: "changes" });
  assert.equal(r.doc.id, doc.id);
  assert.equal(docs.listDocs("legal").filter((d) => d.status === "running").length, 1);
});

test("an edit is a new version; the old text stays and restoring it adds another", () => {
  const cur = docs.runningDoc("legal")!;
  const sid = cur.sections[0].id;
  docs.editSection("legal", cur.id, sid, page("After, edited"));
  assert.match(docs.sectionHtml("legal", cur.id, sid)!, /After, edited/);
  assert.match(docs.sectionHtml("legal", cur.id, sid, 1)!, /<h1>After<\/h1>/);
  const s = docs.restoreVersion("legal", cur.id, sid, 1);
  assert.deepEqual(s.versions.map((v) => v.n), [1, 2, 3]);
  assert.equal(s.versions[2].note, "restored version 1");
  assert.equal(docs.sectionHtml("legal", cur.id, sid), docs.sectionHtml("legal", cur.id, sid, 1));
});

test("a living section is updated in place, a log section is appended again", () => {
  docs.appendSection("legal", { title: "Where the NDA Portal stands", html: page("v1"), living: true, chapter: "changes" });
  docs.appendSection("legal", { title: "Where the NDA Portal stands", html: page("v2"), living: true, chapter: "changes" });
  const r = docs.appendSection("legal", { title: "Where the NDA Portal stands", html: page("v3"), living: true, chapter: "changes" });
  assert.equal(r.updated, true);
  assert.equal(r.section.versions.length, 3, "updated 2 times");
  assert.match(docs.sectionHtml("legal", r.doc.id, r.section.id, 1)!, /v1/);
  assert.equal(docs.runningDoc("legal")!.sections.filter((s) => s.title === "Where the NDA Portal stands").length, 1);
});

test("delete hides a section and keeps it; reorder moves it", () => {
  const cur = docs.runningDoc("legal")!;
  const [first, second] = cur.sections.map((s) => s.id);
  docs.deleteSection("legal", cur.id, first);
  assert.ok(docs.readDoc("legal", cur.id)!.sections.find((s) => s.id === first)!.deleted);
  assert.equal(docs.listDocs("legal").find((d) => d.id === cur.id)!.count, cur.sections.length - 1);
  docs.deleteSection("legal", cur.id, first, true);
  docs.reorderSections("legal", cur.id, [second, first]);
  assert.deepEqual(docs.readDoc("legal", cur.id)!.sections.slice(0, 2).map((s) => s.id), [second, first]);
});

test("Start on a card makes the doc with its waiting page as the first section; No makes nothing", () => {
  const dir = path.join(home, "docs", "_pending");
  fs.mkdirSync(dir, { recursive: true });
  const card = (t: string) => `<!doctype html><html><head><title>Notes from the board, 18 Nov</title></head><body><h1>Notes from the board, 18 Nov</h1><div class="card"><h2>${t}</h2><p>…</p></div></body></html>`;
  fs.writeFileSync(path.join(dir, "entapps-ENTAPPS-533.html"), card("Procurement Request (RFPO / P2P)"));
  fs.writeFileSync(path.join(dir, "entapps-ENTAPPS-411.html"), card("EntApps Data Service"));
  fs.writeFileSync(path.join(dir, "qm.html"), card("QM"));
  const p = docs.suggestDoc({ dept: "entapps", title: "EntApps Data Service", why: "board notes", by: "pm" });
  const q = docs.suggestDoc({ dept: "qm", title: "QM", why: "board notes", by: "pm" });
  const n = docs.suggestDoc({ dept: "nexus", title: "Nexus", why: "board notes", by: "pm" });
  const d = docs.answerSuggestion(p.id, true)!;
  assert.equal(d.sections.length, 1);
  assert.equal(d.sections[0].key, "ENTAPPS-411", "the two EntApps pages are told apart by their headings");
  assert.match(docs.sectionHtml("entapps", d.id, d.sections[0].id)!, /EntApps Data Service/);
  assert.equal(docs.answerSuggestion(q.id, true)!.sections.length, 1);
  assert.equal(docs.answerSuggestion(n.id, false), null);
  assert.equal(docs.listDocs("nexus").length, 0);
  assert.deepEqual(docs.readSuggestions(), []);
  assert.ok(fs.existsSync(path.join(dir, "qm.html")), "the waiting page itself is left alone");
});

test("Lannon's own addition goes into the doc he has open, archived or not, as a new section at the top", () => {
  const s = docs.addSection("legal", "legal", { title: "From the chat", html: page("From the chat"), chapter: "notes", note: "added from the chat" });
  const m = docs.readDoc("legal", "legal")!;
  assert.equal(m.status, "archived");
  assert.equal(m.sections[0].id, s.id);
  assert.equal(m.sections[0].by, "lannon");
  assert.equal(m.sections[0].versions[0].note, "added from the chat");
});

test("every section is filed in one of the five chapters, and the doc always reads as all five", () => {
  assert.throws(() => docs.appendSection("legal", { title: "Nowhere", html: page("Nowhere"), chapter: "misc" as never }), /which chapter/);
  const cur = docs.runningDoc("legal")!;
  const ch = kit.outline(cur);
  assert.deepEqual(ch.map((c) => c.id), ["stand", "decisions", "changes", "notes", "open"]);
  assert.equal(ch[0].sections[0].id, kit.SUMMARY_ID, "chapter 1 opens on the summary");
  assert.equal(ch[1].sections.length, 0, "an empty chapter still shows");
  assert.throws(() => docs.deleteSection("legal", cur.id, kit.SUMMARY_ID), /can be edited, not deleted/);
});

test("search finds a section's text and a word only in a sticky note; a bad id is refused", () => {
  const cur = docs.runningDoc("legal")!;
  const sid = cur.sections[0].id;
  fs.writeFileSync(path.join(docs.docDir("legal", cur.id), "ink.json"), JSON.stringify({ rev: 1, shapes: [{ id: "n1", kind: "sticky", s: sid, text: "ask Christen about the quokka clause" }] }));
  const hits = docs.searchDocs("quokka");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].where, "note");
  assert.equal(hits[0].section, sid);
  assert.ok(docs.searchDocs("Body of After").some((h) => h.where === "text"));
  assert.throws(() => docs.readDoc("../etc", "x") ?? docs.docDir("../etc", "x"));
});

test("a doc's look is laid over a page on the way out; the stored page stays as written", async () => {
  const skin = await import("../doc-skin.ts");
  const r = docs.appendSection("finance", { title: "Look test", html: "<!doctype html><html><head><style>h1{color:#b400ff}</style></head><body><h1>x</h1></body></html>", chapter: "changes" });
  const stored = docs.sectionHtml("finance", r.doc.id, r.section.id)!;
  assert.equal(skin.lookOf(r.doc.look), "own", "a new running doc shows its pages as written");
  const worn = skin.withSkin(stored, "hadrian");
  assert.match(worn, /--h-navy:#002548/);
  assert.ok(worn.indexOf('data-look="hadrian"') > worn.indexOf("h1{color:#b400ff}"), "after the page's own styles");
  assert.equal(skin.withSkin(stored, "own"), stored);
  assert.equal(docs.sectionHtml("finance", r.doc.id, r.section.id), stored);
  assert.equal(skin.groundOf("hadrian-navy", stored), "light");
  assert.equal(skin.groundOf("hadrian-navy", "<style>@media (prefers-color-scheme: dark){:root{--bg:#000}}</style>"), "navy");
  docs.setDoc("finance", r.doc.id, { look: "hadrian" });
  assert.equal(docs.readDoc("finance", r.doc.id)!.look, "hadrian");
});
