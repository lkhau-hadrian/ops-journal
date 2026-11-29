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
const ink = await import("../doc-ink.ts");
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
  // A page in the running-doc look takes the look's colours and keeps its own type: no serif headings, no gold caps laid over it.
  const kit = await import("../doc-kit.ts");
  const page = kit.kitPage({ title: "Notes", body: "<section><h2>x</h2></section>" });
  assert.equal(skin.groundOf("hadrian-navy", page), "navy");
  assert.match(skin.withSkin(page, "hadrian-navy"), /--page:var\(--d-ground\)/);
  assert.doesNotMatch(skin.withSkin(page, "hadrian-navy"), /Instrument\+Serif|html body h2\{/);
  assert.match(skin.withSkin(stored, "hadrian-navy"), /html body h2\{/, "a page that isn't in the look still wears the whole Hadrian look");
  docs.setDoc("finance", r.doc.id, { look: "hadrian" });
  assert.equal(docs.readDoc("finance", r.doc.id)!.look, "hadrian");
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

// ---- write-ups (gh#227): one living section per subject, his parts kept ----------------------

const fwk = await import("../framework.ts");
const facts = (merged: number) => ({ changes: { line: `${merged} PRs merged`, html: `<ul class="changes"><li data-ink="pr:litt#${400 + merged}">PR ${400 + merged}</li></ul>` }, decisions: { html: `<div class="dec"><div class="panel ask" data-ink="dec:1"><h3>Ship it</h3></div></div>` } });
const wu = (o: Partial<Parameters<typeof docs.upsertWriteup>[1]> = {}) => docs.upsertWriteup("wu", { subject: "project:entapps-292", title: "My Legal Requests", by: "pm:ENTAPPS-292", facts: facts(1), read: ["needs", "changes", "decisions"], words: { stands: { status: "on track", line: "Two of three PRs merged" } }, ...o });

test("upsertWriteup twice for project:ENTAPPS-292 gives one section with 2 versions, by subject, in chapter stand", () => {
  docs.appendSection("wu", { title: "Status table", html: page("Status"), chapter: "stand", living: true });
  const a = wu(), b = wu({ facts: facts(2) });
  assert.equal(a.section.id, "wu-project-entapps-292");
  assert.equal(b.section.id, a.section.id);
  assert.deepEqual([a.made, b.made, b.wrote], [true, false, true]);
  const m = docs.readDoc("wu", "wu")!, s = m.sections.filter((x) => x.subject === "project:ENTAPPS-292");
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].kind, s[0].chapter, s[0].title, s[0].line, s[0].versions.length], ["living", "stand", "My Legal Requests", "Two of three PRs merged", 2]);
  assert.deepEqual(kit.outline(m)[0].sections.map((x) => x.id), [kit.SUMMARY_ID, "wu-project-entapps-292", m.sections.find((x) => x.title === "Status table")!.id], "first in chapter 1, after the summary");
  const html = docs.sectionHtml("wu", "wu", a.section.id)!;
  assert.deepEqual(Object.keys(fwk.partsOf(html)), ["stands", "changes", "decisions"]);
  assert.match(html, /PR 402/);
  assert.deepEqual(s[0].versions[1].parts!.changes.by, "facts");
  assert.deepEqual(s[0].versions[1].parts!.stands.by, "pm:ENTAPPS-292", "unchanged since v1: still its writer's");
});

test("the same facts again write no version", () => {
  const r = wu({ facts: facts(2) });
  assert.deepEqual([r.made, r.wrote], [false, false]);
  assert.equal(r.section.versions.length, 2);
});

test("his edit wins: an agent's update keeps the parts he changed, and updates the rest around them", () => {
  const sid = "wu-project-entapps-292", was = docs.sectionHtml("wu", "wu", sid)!;
  const mine = fwk.withPart(was, "stands", { status: "at risk", line: "Legal hasn't sent the field list" });
  // The browser re-serializes the page: other parts' markup differs, their words don't.
  docs.editSection("wu", "wu", sid, mine.replace(/<li data-ink="pr:litt#402">/, `<li  data-ink='pr:litt#402'>`));
  const own = docs.readDoc("wu", "wu")!.sections.find((x) => x.id === sid)!.versions.at(-1)!.parts!;
  assert.deepEqual([own.stands.by, own.changes.by, own.decisions.by], ["lannon", "facts", "facts"], "markup alone isn't an edit");
  const r = wu({ facts: facts(3), words: { stands: { status: "on track", line: "All merged" } } });
  assert.deepEqual(r.kept, ["stands"]);
  const now = fwk.partsOf(docs.sectionHtml("wu", "wu", sid)!);
  assert.deepEqual(now.stands, { status: "at risk", line: "Legal hasn't sent the field list" });
  assert.match(now.changes!.html!, /PR 403/);
  assert.equal(r.section.versions.at(-1)!.parts!.stands.by, "lannon");
  // A part he deleted stays deleted.
  docs.editSection("wu", "wu", sid, fwk.withPart(docs.sectionHtml("wu", "wu", sid)!, "decisions", ""));
  const again = wu({ facts: facts(3) });
  assert.deepEqual(again.kept, ["stands", "decisions"]);
  assert.equal("decisions" in fwk.partsOf(docs.sectionHtml("wu", "wu", sid)!), false);
});

test("on Lannon's word, a seat's edit is his too; a facts part read empty is removed unless it's his", () => {
  const r0 = docs.upsertWriteup("wu", { subject: "ticket:ENTAPPS-310", title: "ENTAPPS-310 Intake form", by: "task-lead", facts: { needs: { html: "<ul><li>Pick one</li></ul>" }, changes: { html: "<ul><li>PR 1</li></ul>" } }, read: ["needs", "changes"] });
  const sid = r0.section.id;
  docs.editSection("wu", "wu", sid, fwk.withPart(docs.sectionHtml("wu", "wu", sid)!, "changes", { html: "<ul><li>PR 1, and the hotfix</li></ul>" }), "pm:ENTAPPS-292 on Lannon's word");
  const r = docs.upsertWriteup("wu", { subject: "ticket:entapps-310", title: "x", by: "task-lead", facts: {}, read: ["needs", "changes"] });
  assert.deepEqual(r.kept, ["changes"]);
  assert.equal(r.section.versions.at(-2)!.parts!.changes.by, "lannon-word");
  assert.deepEqual(Object.keys(fwk.partsOf(docs.sectionHtml("wu", "wu", sid)!)), ["changes"], "needs had nothing left: removed");
});

test("risks: a fresh dates line keeps the seat's risk words", () => {
  const sub = "ticket:ENTAPPS-311";
  docs.upsertWriteup("wu", { subject: sub, title: "ENTAPPS-311", by: "task-lead", facts: { risks: { line: "Due Fri 4 Dec" } }, words: { risks: { html: "<ul><li>Legal may cut scope</li></ul>" } } });
  const r = docs.upsertWriteup("wu", { subject: sub, title: "ENTAPPS-311", by: "task-lead", facts: { risks: { line: "Due Fri 4 Dec · 2 days late" } } });
  assert.deepEqual(fwk.partsOf(docs.sectionHtml("wu", "wu", r.section.id)!).risks, { line: "Due Fri 4 Dec · 2 days late", html: "<ul><li>Legal may cut scope</li></ul>" });
});

test("two write-ups for one subject: the oldest is updated, with a warning; one he deleted is refused", () => {
  const first = docs.upsertWriteup("wu", { subject: "dept:wu", title: "WU", by: "director", words: { stands: { line: "one" } } });
  docs.changeDoc("wu", "wu", (m) => { m.sections.push({ ...first.section, id: "wu-dept-wu-copy", added: "2999-01-01T00:00:00Z" }); });
  fs.cpSync(path.join(docs.docDir("wu", "wu"), "s", first.section.id), path.join(docs.docDir("wu", "wu"), "s", "wu-dept-wu-copy"), { recursive: true });
  const r = docs.upsertWriteup("wu", { subject: "dept:WU", title: "WU", by: "director", words: { stands: { line: "two" } } });
  assert.equal(r.section.id, first.section.id);
  assert.match(r.warning!, /^2 write-ups for dept:wu: updating the oldest, wu\/wu#s=wu-dept-wu$/);
  docs.deleteSection("wu", "wu", first.section.id); docs.deleteSection("wu", "wu", "wu-dept-wu-copy");
  assert.throws(() => docs.upsertWriteup("wu", { subject: "dept:wu", title: "WU", by: "director", words: { stands: { line: "three" } } }), /Lannon deleted the write-up for dept:wu/);
  assert.throws(() => docs.subjectOf("person:greg"), /ticket:<KEY>, project:<EPIC> or dept:<id>/);
  assert.equal(docs.subjectOf(" ticket:GH#223 "), "ticket:gh#223");
  assert.equal(docs.writeupId("ticket:gh#223"), "wu-ticket-gh-223");
});

// ---- suggested updates (gh#228): his part keeps his words, the agent's text waits beside it --------

const sw = (line: string, o: Partial<Parameters<typeof docs.upsertWriteup>[1]> = {}) => docs.upsertWriteup("sg", { subject: "project:ENTAPPS-292", title: "My Legal Requests", by: "pm:ENTAPPS-292", facts: { changes: { html: "<ul><li>PR 1</li></ul>" } }, read: ["changes"], words: { stands: { status: "on track", line } }, ...o });
const sgSid = () => docs.readDoc("sg", "sg")!.sections.find((x) => x.subject === "project:ENTAPPS-292")!;

test("Lannon edits stands, an agent upserts: stands holds his words and suggested has one stands entry; a second upsert still leaves exactly one", () => {
  const sid = sw("Two of three merged").section.id;
  docs.editSection("sg", "sg", sid, fwk.withPart(docs.sectionHtml("sg", "sg", sid)!, "stands", { status: "at risk", line: "Legal hasn't signed off" }));
  const a = sw("All three merged");
  assert.deepEqual([a.kept, a.suggested, a.wrote], [["stands"], ["stands"], false]);
  assert.deepEqual(fwk.partsOf(docs.sectionHtml("sg", "sg", sid)!).stands, { status: "at risk", line: "Legal hasn't signed off" });
  assert.deepEqual(sgSid().suggested!.map((x) => [x.part, x.status, x.line, x.text, x.by]), [["stands", "on track", "All three merged", "on track All three merged", "pm:ENTAPPS-292"]]);
  sw("All three merged; Legal to sign off Friday");
  assert.deepEqual(sgSid().suggested!.map((x) => [x.part, x.line]), [["stands", "All three merged; Legal to sign off Friday"]], "replaced, never stacked");
  assert.ok(docs.readLog("sg").some((l) => l.did === "suggested" && l.what === "My Legal Requests: stands"));
});

test("Accept writes v+1 by lannon with the suggested text, and hands the part back: the next update goes straight in", () => {
  const s0 = sgSid(), n = s0.versions.at(-1)!.n;
  const s = docs.acceptSuggestion("sg", "sg", s0.id, "stands");
  const v = s.versions.at(-1)!;
  assert.deepEqual([v.n, v.by, v.note, v.parts!.stands.by], [n + 1, "lannon", "accepted pm:ENTAPPS-292's update to stands", "pm:ENTAPPS-292"]);
  assert.equal(s.suggested, undefined);
  assert.equal(fwk.partsOf(docs.sectionHtml("sg", "sg", s.id)!).stands!.line, "All three merged; Legal to sign off Friday");
  const next = sw("Signed off");
  assert.deepEqual([next.kept, next.suggested, next.wrote], [[], [], true]);
  assert.throws(() => docs.acceptSuggestion("sg", "sg", s.id, "stands"), /no suggested update for stands/);
});

test("Dismiss empties suggested, keeps his words, and the same text isn't suggested again; new text is", () => {
  const sid = sgSid().id;
  docs.editSection("sg", "sg", sid, fwk.withPart(docs.sectionHtml("sg", "sg", sid)!, "stands", { status: "blocked", line: "Waits on Box access" }));
  sw("Signed off");
  const n = sgSid().versions.length;
  const s = docs.dismissSuggestion("sg", "sg", sid, "stands");
  assert.equal(s.suggested, undefined);
  assert.equal(s.versions.length, n, "no version: his words were already there");
  assert.equal(fwk.partsOf(docs.sectionHtml("sg", "sg", sid)!).stands!.line, "Waits on Box access");
  assert.deepEqual(sw("Signed off").suggested, []);
  assert.equal(sgSid().suggested, undefined);
  assert.deepEqual(sw("Box access granted").suggested, ["stands"]);
  assert.ok(docs.readLog("sg").some((l) => l.did === "dismissed" && l.what === "My Legal Requests: pm:ENTAPPS-292's update to stands"));
});

test("an agent that comes round to his words clears its own suggestion; facts parts follow the same rule", () => {
  const sid = sgSid().id;
  assert.deepEqual(sw("Waits on Box access", { words: { stands: { status: "blocked", line: "Waits on Box access" } } }).suggested, []);
  assert.equal(sgSid().suggested, undefined, "the stale one is gone");
  docs.editSection("sg", "sg", sid, fwk.withPart(docs.sectionHtml("sg", "sg", sid)!, "changes", { html: "<ul><li>PR 1, and the hotfix</li></ul>" }));
  const r = sw("Waits on Box access", { words: { stands: { status: "blocked", line: "Waits on Box access" } }, facts: { changes: { html: "<ul><li>PR 1</li><li>PR 2</li></ul>" } } });
  assert.deepEqual(r.suggested, ["changes"]);
  assert.deepEqual(sgSid().suggested!.map((x) => [x.part, x.by, x.text]), [["changes", "facts", "PR 1 PR 2"]]);
  assert.equal(fwk.partsOf(docs.sectionHtml("sg", "sg", sid)!).changes!.html, "<ul><li>PR 1, and the hotfix</li></ul>");
});

// ---- Thursday snapshots (gh#229): the version as of Thursday 15:00 Pacific, tagged by name ----------

const PTZ = (iso: string) => new Date(`${iso}-08:00`); // Pacific standard time, late November
const thuDoc = () => docs.readDoc("thu", "thu")!.sections.find((x) => x.subject === "dept:thu")!;
const atVersions = (...ats: string[]) => docs.changeDoc("thu", "thu", (m) => { const s = m.sections.find((x) => x.subject === "dept:thu")!; s.versions.forEach((v, i) => { v.at = PTZ(ats[i]).toISOString(); }); });

test("the last Thursday triage: 15:00 Pacific, before it the week before, in summer time too", () => {
  assert.deepEqual(docs.lastThursday(PTZ("2026-11-26T16:00:00")).tag, "as of Thu 26 Nov");
  assert.equal(docs.lastThursday(PTZ("2026-11-26T16:00:00")).cutoff, PTZ("2026-11-26T15:00:00").getTime());
  assert.equal(docs.lastThursday(PTZ("2026-11-26T14:59:00")).tag, "as of Thu 19 Nov");
  assert.equal(docs.lastThursday(PTZ("2026-11-25T16:00:00")).tag, "as of Thu 19 Nov");
  assert.equal(docs.lastThursday(PTZ("2026-11-30T09:00:00")).tag, "as of Thu 26 Nov");
  assert.equal(docs.lastThursday(new Date("2026-07-09T21:59:00Z")).tag, "as of Thu 2 Jul", "14:59 PDT");
  assert.equal(docs.lastThursday(new Date("2026-07-09T22:00:00Z")).tag, "as of Thu 9 Jul", "15:00 PDT");
});

test("two beats on Thu 16:00 tag once; a Wednesday beat tags nothing; the version tagged is the one that stood at 15:00", () => {
  for (const line of ["Monday's word", "Thursday morning's word", "Thursday evening's word"]) docs.upsertWriteup("thu", { subject: "dept:thu", title: "Thu", by: "director", words: { stands: { line } } });
  atVersions("2026-11-23T10:00:00", "2026-11-26T11:00:00", "2026-11-26T17:30:00");
  assert.deepEqual(docs.tagThursday(PTZ("2026-11-25T16:00:00")), [], "Wednesday: Thu 19 Nov's triage came before any version");
  const first = docs.tagThursday(PTZ("2026-11-26T16:00:00"));
  assert.deepEqual(first.map((t) => [t.doc, t.section, t.n, t.tag]), [["thu/thu", "wu-dept-thu", 2, "as of Thu 26 Nov"]]);
  assert.deepEqual(docs.tagThursday(PTZ("2026-11-26T16:00:00")), [], "the second beat: already tagged");
  assert.deepEqual(docs.tagThursday(PTZ("2026-11-27T09:00:00")), [], "Friday: still the same triage");
  const s = thuDoc();
  assert.deepEqual(s.versions.map((v) => v.tags ?? []), [[], ["as of Thu 26 Nov"], []]);
  assert.equal(s.versions.length, 3, "no version is written to tag");
});

test("a late beat still tags what stood on Thursday; an unchanged write-up's version stands for two Thursdays", () => {
  const late = docs.tagThursday(PTZ("2026-12-07T08:00:00")); // the heartbeat was down from Thu 3 Dec to Mon 7 Dec
  assert.deepEqual(late.filter((t) => t.doc === "thu/thu").map((t) => [t.n, t.tag]), [[3, "as of Thu 3 Dec"]]);
  assert.ok(late.some((t) => t.doc === "wu/wu"), "every running doc's write-ups, not just one");
  docs.tagThursday(PTZ("2026-12-10T15:05:00"));
  assert.deepEqual(thuDoc().versions.at(-1)!.tags, ["as of Thu 3 Dec", "as of Thu 10 Dec"]);
  docs.deleteSection("thu", "thu", "wu-dept-thu");
  assert.deepEqual(docs.tagThursday(PTZ("2026-12-17T16:00:00")).filter((t) => t.doc === "thu/thu"), [], "a write-up he deleted isn't tagged");
});
