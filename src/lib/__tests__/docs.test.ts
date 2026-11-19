// Running docs (#108): append adds to the same doc, new archives it, an edit keeps every
// version, agents can't start a doc, the import copies without touching, and ink anchored to a
// section stays on it when a section is added above.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-docs-"));
process.env.OPS_HOME = home;
const docs = await import("../docs.ts");
const ink = await import("../doc-ink.ts");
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

test("ops doc: append, list, and an agent can't start a doc", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const ops = path.join(import.meta.dirname, "../../cli/ops.ts");
  const env = { ...process.env, OPS_HOME: path.join(home, "cli") };
  const f = path.join(home, "p.html");
  fs.writeFileSync(f, page("From the CLI"));
  const run = (args: string[], e = env) => JSON.parse(execFileSync(process.execPath, ["--no-warnings", ops, ...args], { env: e, encoding: "utf8" }));
  run(["doc", "append", "legal", "--chapter", "changes", "--title", "Test", "--html", f]);
  run(["doc", "append", "Legal", "--chapter", "changes", "--title", "Test", "--html", f]);
  const list = run(["doc", "list", "legal"]);
  assert.equal(list.length, 1);
  assert.equal(list[0].sections, 2);
  const r = spawnSync(process.execPath, ["--no-warnings", ops, "doc", "new", "legal"], { env: { ...env, OPS_ROLE: "pm" }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /only Lannon starts a new doc/);
});

test("the import copies the reMarkable folder as archived docs and leaves the originals alone", () => {
  const root = path.join(home, "remarkable");
  fs.mkdirSync(path.join(root, "Legal", "litt"), { recursive: true });
  fs.mkdirSync(path.join(root, "EnterpriseApps", "lms-report"), { recursive: true });
  fs.writeFileSync(path.join(root, "Legal", "litt", "2026-10-01-one.html"), page("One"));
  fs.writeFileSync(path.join(root, "Legal", "litt", "2026-11-02-two.html"), page("Two"));
  fs.writeFileSync(path.join(root, "EnterpriseApps", "lms-report", "2026-09-22-lms.html"), page("LMS"));
  const before = fs.statSync(path.join(root, "Legal", "litt", "2026-10-01-one.html")).mtimeMs;
  const r = docs.importLibrary(root);
  assert.deepEqual(r.imported.map((x) => `${x.dept}/${x.doc}:${x.sections}`).sort(), ["entapps/lms-report-archive:1", "legal/litt-archive:2"]);
  const litt = docs.readDoc("legal", "litt-archive")!;
  assert.equal(litt.status, "archived");
  assert.deepEqual(litt.sections.map((s) => s.title), ["Two", "One"]);
  assert.equal(docs.sectionHtml("legal", "litt-archive", litt.sections[1].id), page("One"));
  assert.equal(fs.statSync(path.join(root, "Legal", "litt", "2026-10-01-one.html")).mtimeMs, before);
  assert.deepEqual(docs.importLibrary(root).imported, [], "a second run imports nothing");
});

test("search finds a word that is only in a sticky note", () => {
  const cur = docs.runningDoc("legal")!;
  docs.saveInk("legal", cur.id, [{ id: "n1", kind: "sticky", s: cur.sections[1].id, box: { x: 10, y: 10, w: 200, h: 100 }, text: "ask Christen about the quokka clause", color: "yellow", z: 1 }]);
  const hits = docs.searchDocs("quokka");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].where, "note");
  assert.equal(hits[0].section, cur.sections[1].id);
});

test("ink on section 2 stays on section 2 when a section is appended above it; an arrow 1→3 survives a reload", () => {
  const { doc } = docs.newDoc("legal", { name: "ink-test" });
  for (const t of ["Three", "Two", "One"].reverse()) docs.appendSection("legal", { doc: "ink-test", title: t, html: page(t), chapter: "changes" });
  let m = docs.readDoc("legal", doc.id)!;
  const ids = Object.fromEntries(m.sections.map((s) => [s.title, s.id]));
  const lay = (secs: { id: string }[]): import("../doc-ink.ts").Layout => { let y = 0; return secs.map((s) => { const l = { id: s.id, top: y, h: 1000 }; y += 1028; return l; }); };
  // Order is newest-top: One, Two, Three... reversed: appended Three, Two, One → One at top.
  let layout = lay(m.sections);
  const top2 = layout.find((l) => l.id === ids.Two)!.top;
  const penAt = ink.anchorAt({ x: 200, y: top2 + 300 }, layout)!;
  const noteAt = ink.anchorAt({ x: 500, y: top2 + 420 }, layout)!;
  assert.equal(penAt.s, ids.Two);
  const from = ink.anchorAt({ x: 100, y: layout.find((l) => l.id === ids.One)!.top + 50 }, layout)!;
  const to = ink.anchorAt({ x: 100, y: layout.find((l) => l.id === ids.Three)!.top + 50 }, layout)!;
  docs.saveInk("legal", doc.id, [
    { id: "p", kind: "pen", s: penAt.s, pts: [[penAt.x, penAt.y, 0.5], [penAt.x + 80, penAt.y + 10, 0.9]], color: "red", w: 3, z: 1 },
    { id: "n", kind: "sticky", s: noteAt.s, box: { x: noteAt.x, y: noteAt.y, w: 200, h: 120 }, text: "here", color: "yellow", z: 2 },
    { id: "a", kind: "arrow", from, to, text: "", color: "blue", z: 3 },
  ]);
  // A new section lands at the top: everything below it moves down a section.
  docs.appendSection("legal", { doc: "ink-test", title: "Zero", html: page("Zero"), chapter: "changes" });
  m = docs.readDoc("legal", doc.id)!;
  layout = lay(m.sections);
  const saved = docs.readInk("legal", doc.id).shapes; // read back from disk: the reload
  const pen = ink.placed(saved.find((s) => s.id === "p")!, layout)!, note = ink.placed(saved.find((s) => s.id === "n")!, layout)!;
  const newTop2 = layout.find((l) => l.id === ids.Two)!.top;
  assert.ok(newTop2 > top2);
  assert.equal(ink.sectionAt((pen as { pts: [number, number, number][] }).pts[0][1], layout), ids.Two);
  assert.equal((pen as { pts: [number, number, number][] }).pts[0][1], newTop2 + 300);
  assert.equal(ink.sectionAt((note as { box: { y: number } }).box.y, layout), ids.Two);
  const arrow = saved.find((s) => s.id === "a")!;
  assert.equal(arrow.kind, "arrow");
  if (arrow.kind === "arrow") { assert.equal(arrow.from.s, ids.One); assert.equal(arrow.to.s, ids.Three); }
  // Every save is in the history log.
  const log = fs.readFileSync(path.join(docs.docDir("legal", doc.id), "ink.log.jsonl"), "utf8").trim().split("\n");
  assert.equal(log.length, 1);
  assert.equal(JSON.parse(log[0]).added.length, 3);
});

test("a doc's ink is kept apart from the flow map's sketch", () => {
  const cur = docs.runningDoc("legal")!;
  assert.ok(fs.existsSync(path.join(docs.docDir("legal", cur.id), "ink.json")));
  assert.ok(!fs.existsSync(path.join(home, "sketch.json")));
  assert.ok(docs.docDir("legal", cur.id).startsWith(path.join(home, "docs")));
});

test("bad ink is cleaned, not saved: unknown kinds, missing sections, bad points", () => {
  const c = ink.cleanInk([{ kind: "pen", s: "Bad Id", pts: [[1, 2]] }, { kind: "laser" }, { id: "ok", kind: "pen", s: "a-b", pts: [[1, 2, 0.4], ["x", 3]], color: "nope", w: 999 }]);
  assert.equal(c.length, 1);
  assert.deepEqual(c[0], { id: "ok", kind: "pen", s: "a-b", pts: [[1, 2, 0.4]], color: "ink", w: 60, z: 0 });
  assert.throws(() => docs.readDoc("../etc", "x") ?? docs.docDir("../etc", "x"));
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

test("a doc's look is laid over a page on the way out; the stored page stays as written", async () => {
  const skin = await import("../doc-skin.ts");
  const cur = docs.runningDoc("legal")!;
  assert.equal(skin.lookOf(cur.look), "own", "a new running doc shows its pages as written");
  const stored = docs.sectionHtml("legal", cur.id, cur.sections[0].id)!;
  const worn = skin.withSkin(stored, "hadrian");
  assert.match(worn, /--h-navy:#002548/);
  assert.ok(worn.indexOf("data-look=\"hadrian\"") > worn.indexOf("h1{color:#b400ff}"), "after the page's own styles");
  assert.equal(skin.withSkin(stored, "own"), stored);
  assert.equal(docs.sectionHtml("legal", cur.id, cur.sections[0].id), stored);
  // Navy only for a page that carries its own dark scheme; any other stays light in a navy doc.
  assert.equal(skin.groundOf("hadrian-navy", stored), "light");
  assert.equal(skin.groundOf("hadrian-navy", "<style>@media (prefers-color-scheme: dark){:root{--bg:#000}}</style>"), "navy");
  assert.equal(skin.groundOf("own", stored), null);
  // A page in the running-doc look goes navy whole: its ground and its ink are both the look's.
  const kit = await import("../doc-kit.ts");
  const page = kit.kitPage({ title: "Notes", body: "<section><h2>x</h2></section>" });
  assert.equal(skin.groundOf("hadrian-navy", page), "navy");
  assert.match(skin.withSkin(page, "hadrian-navy"), /--page:var\(--d-ground\)/);
  docs.setDoc("legal", cur.id, { look: "own" });
  assert.equal(docs.readDoc("legal", cur.id)!.look, "own");
});
