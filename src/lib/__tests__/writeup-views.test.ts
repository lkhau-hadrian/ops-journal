// One ticket's write-up, everywhere it shows (gh#232, 192-9): `ops writeup <KEY> --dry` (writeupPreview),
// its doc section as the doc serves it, and the Workshop's and ticket page's pane (findWriteup: the
// same section, at its newest version, through the same route) carry the same parts in PARTS order.
// One renderer, one page.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-wu-views-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs");
const docs = await import("../docs.ts");
const kit = await import("../doc-kit.ts");
const fw = await import("../framework.ts");
const { expandLive } = await import("../plan-live.ts");

const ids = (html: string) => [...html.matchAll(/<section data-part="([a-z]+)"/g)].map((m) => m[1]);
/** The doc's page as its section route serves it (v2 …/s/[sid]/route.ts), less the frame's helper. */
const served = (dept: string, doc: string, sid: string, n?: number) => kit.forReading(kit.withKit(expandLive(docs.sectionHtml(dept, doc, sid, n)!, true)));
const input = (stands: string): import("../docs.ts").WriteupInput => ({
  subject: "ticket:ENTAPPS-459", title: "ENTAPPS-459 Data service charts", by: "seat:ENTAPPS-459:task-lead", key: "ENTAPPS-459", project: "ENTAPPS-411",
  facts: {
    changes: { line: "1 PR, 1 merged", html: `<ul class="changes"><li data-ink="pr:Hadrian-MTV/charts#15630">charts #15630 merged</li></ul>` },
    risks: { line: "Due Fri 4 Dec" },
    score: { line: "1 item · 2 rounds", html: `<table class="cases"><tbody><tr data-ink="row:ENTAPPS-459"><td>ENTAPPS-459</td></tr></tbody></table>` },
  },
  read: ["needs", "plan", "design", "changes", "decisions", "score"],
  words: { stands: { status: "done", line: stands, html: "<p>Charts are live on staging.</p>" }, risks: { html: "<ul><li>The API is next</li></ul>" } },
});

docs.newDoc("entapps", { title: "EntApps" });

test("--dry, the doc section and the Workshop pane give the same parts, in the same order", () => {
  const dry = docs.writeupPreview("entapps", input("Merged and on staging"));
  assert.equal(dry.section, null, "nothing written yet: --dry shows the first version");
  const r = docs.upsertWriteup("entapps", input("Merged and on staging"));
  const at = docs.findWriteup("ticket:ENTAPPS-459")!;
  assert.deepEqual([at.dept, at.doc, at.section, at.n], ["entapps", r.doc.id, r.section.id, 1], "the pane loads that section, at its newest version");
  const want = ["stands", "changes", "risks", "score"];
  assert.deepEqual(ids(dry.html), want);
  assert.deepEqual(ids(served("entapps", r.doc.id, r.section.id)), want, "the doc's section, as served");
  assert.deepEqual(ids(served(at.dept, at.doc, at.section, at.n)), want, "the Workshop's pane: the same route, the same page");
  assert.deepEqual(want, fw.PARTS.map((p) => p.id).filter((id) => want.includes(id)), "PARTS order");
  assert.equal(dry.html, docs.sectionHtml("entapps", r.doc.id, r.section.id), "--dry printed the page that went in");
});

test("the completion report is the write-up's next version: the pane follows it, and --dry shows it before it's written", () => {
  const before = docs.findWriteup("ticket:ENTAPPS-459")!;
  const dry = docs.writeupPreview("entapps", input("Done: charts shipped to production"));
  assert.equal(dry.section, before.section);
  assert.equal(dry.changed, true);
  assert.equal(docs.findWriteup("ticket:ENTAPPS-459")!.n, before.n, "--dry writes nothing");
  docs.upsertWriteup("entapps", input("Done: charts shipped to production"));
  const after = docs.findWriteup("ticket:ENTAPPS-459")!;
  assert.equal(after.section, before.section, "one section");
  assert.equal(after.n, before.n + 1);
  assert.equal(fw.partsOf(docs.sectionHtml(after.dept, after.doc, after.section, after.n)!).stands!.line, "Done: charts shipped to production");
  assert.deepEqual(ids(docs.sectionHtml(after.dept, after.doc, after.section, after.n)!), ids(dry.html));
});

test("findWriteup finds a subject in any running doc, gh#N as written, and never a deleted one", () => {
  const mc = docs.newDoc("mc", { title: "Mission Control" }).doc;
  docs.upsertWriteup("mc", { subject: "ticket:GH#232", title: "#232 Write-up everywhere", by: "you", doc: mc.id, words: { stands: { line: "In progress" } } });
  assert.equal(docs.findWriteup("ticket:gh#232")?.doc, mc.id);
  const s = docs.findWriteup("ticket:gh#232")!;
  docs.deleteSection("mc", mc.id, s.section);
  assert.equal(docs.findWriteup("ticket:gh#232"), null);
  assert.equal(docs.findWriteup("ticket:ENTAPPS-1"), null);
});
