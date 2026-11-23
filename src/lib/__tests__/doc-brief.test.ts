// A doc's brief (#150): it opens on what needs Lannon, what's new since he last looked and what's
// at risk, from what the doc and its projects' docs already hold; the board's table folds when
// shown and never in the stored page; and the doc remembers his last visit, per doc.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-brief-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs"); // never ~/.ops/docs
const docs = await import("../docs.ts");
const kit = await import("../doc-kit.ts");
const { briefOf } = await import("../doc-brief.ts");
type Doc = Parameters<typeof briefOf>[0];
const sec = (id: string, added: string, more: object = {}) => ({ id, title: `Entry ${id}`, kind: "log" as const, chapter: "changes" as const, added, by: "agent", versions: [{ n: 1, at: added, by: "agent", bytes: 1 }], ...more });
const doc = (over: Partial<Doc> = {}): Doc => ({ id: "legal", dept: "legal", title: "Legal", sections: [], ...over });

test("needs you: what its owners said waits on Lannon, a project's item once, from the project", () => {
  const m = doc({ standing: { at: "2026-11-23T10:00:00Z", by: "Director · Legal", waiting: [{ what: "Merge #171", on: "Lannon" }, { what: "Infra #11832", on: "an infra reviewer" }] } });
  const kid = doc({ id: "entapps-292", project: "ENTAPPS-292", title: "LITT", standing: { at: "2026-11-23T09:00:00Z", by: "Project manager · ENTAPPS-292", waiting: [{ what: "Merge #171 today", on: "Lannon" }, { what: "Backups decision", on: "Christen" }] } });
  const b = briefOf(m, [kid], undefined, docs.coveredBy, "2026-11-23");
  assert.deepEqual(b.needs.map((i) => i.text), ["Merge #171 today"]);
  assert.deepEqual(b.needs[0].to, { doc: "legal/entapps-292", chapter: "open" });
  assert.equal(b.needs[0].sub, "Project manager · ENTAPPS-292, Mon 23 Nov", "a project's owner already names it");
  assert.deepEqual(b.others.map((i) => i.text), ["Infra #11832", "Backups decision"]);
  assert.match(b.others[0].sub!, /^waits on an infra reviewer/);
});

test("new since you last looked: entries added or rewritten after his last look, newest first, and the standing once", () => {
  const m = doc({
    sections: [sec("old", "2026-11-18T10:00:00Z"), sec("new", "2026-11-22T10:00:00Z"), sec("redone", "2026-11-18T10:00:00Z", { versions: [{ n: 1, at: "2026-11-18T10:00:00Z", by: "a", bytes: 1 }, { n: 2, at: "2026-11-22T12:00:00Z", by: "lannon", bytes: 1 }] }), sec("gone", "2026-11-22T10:00:00Z", { deleted: "2026-11-22T11:00:00Z" })],
    standing: { at: "2026-11-22T08:00:00Z", by: "Director · Legal" },
  });
  const b = briefOf(m, [], "2026-11-21T00:00:00Z", undefined, "2026-11-23");
  assert.deepEqual(b.fresh.map((i) => [i.text, i.tone]), [["Entry redone", "updated"], ["Entry new", "new"], ["Where things stand, rewritten", "updated"]]);
  assert.deepEqual(b.fresh[1].to, { section: "new" });
  assert.equal(briefOf(m, [], "2026-11-23T00:00:00Z", undefined, "2026-11-23").fresh.length, 0, "nothing since his last look");
  // Never looked: the last week.
  assert.equal(briefOf(m, [], undefined, undefined, "2026-11-23", Date.parse("2026-11-23T00:00:00Z")).fresh.length, 4, "18 Nov is within the week");
});

test("at risk: its owners' outlook with the reason, then open dates past or within a week, soonest first; done ones never", () => {
  const m = doc({
    standing: { at: "2026-11-23T10:00:00Z", by: "Director · Legal", outlook: "at risk", why: "Millennium due today: waiting on Lannon" },
    board: { at: "2026-11-23T09:00:00Z", projects: [{ key: "ENTAPPS-292", title: "LITT", status: "In Progress", due: "2026-11-22", open: 8 }, { key: "ENTAPPS-702", title: "FAR/DFARS", status: "To Do", due: "2026-12-18", open: 1 }], tickets: [{ key: "ENTAPPS-9", title: "Soon", status: "To Do", due: "2026-11-25" }, { key: "ENTAPPS-8", title: "Shipped", status: "Done", due: "2026-11-01" }], done: 11 },
  });
  const kid = doc({ id: "entapps-292", project: "ENTAPPS-292", title: "LITT" });
  const b = briefOf(m, [kid], undefined, undefined, "2026-11-23");
  assert.deepEqual(b.risks.map((i) => [i.text, i.tone ?? "", i.due ?? ""]), [["Millennium due today: waiting on Lannon", "risk", ""], ["LITT", "late", "2026-11-22"], ["Soon", "soon", "2026-11-25"]]);
  assert.deepEqual(b.risks[1].to, { doc: "legal/entapps-292" }, "a project's line opens its own doc");
  assert.deepEqual(b.tickets.map((i) => i.text), ["LITT", "FAR/DFARS", "Soon"], "every open project and ticket, for All tickets");
  assert.equal(b.done, 11);
});

test("the board's table folds under All tickets when shown; an edit saved from the reader stores it unfolded", () => {
  docs.appendSection("legal", { title: "First", html: kit.kitPage({ title: "First", body: "" }), chapter: "changes" });
  docs.setBoard("legal", "legal", { tickets: [{ key: "ENTAPPS-1", title: "One", status: "To Do", due: "2099-01-01" }, { key: "ENTAPPS-2", title: "Two", status: "In Progress" }], done: 1 });
  const stored = docs.sectionHtml("legal", "legal", kit.SUMMARY_ID)!;
  assert.doesNotMatch(stored, /data-mc-fold/, "the stored page is never folded");
  const shown = kit.forReading(kit.withKit(stored), true);
  assert.match(shown, /<section id="mc-tickets"><h2>On the board<\/h2><details class="more" data-mc-fold><summary>All tickets \(2\)<\/summary>/);
  assert.match(shown, /data-mc-read/, "its lines kept to a reading length");
  assert.equal(kit.unfoldBoard(shown).replace(kit.READ_LINE, ""), kit.withKit(stored));
  assert.match(kit.forReading(stored, true, true), /data-mc-fold open>/, "printed open");
  // Another page only gets the reading line; a doc with no board has nothing to fold.
  assert.doesNotMatch(kit.forReading(stored), /data-mc-fold/);
  assert.doesNotMatch(kit.forReading(kit.kitPage({ title: "x", body: `<section id="mc-tickets" hidden></section>` }), true), /data-mc-fold/);
});

test("a page with ink drawn as written stays as written; ink drawn since keeps it for reading, so no page changes under its ink", () => {
  const sid = docs.readDoc("legal", "legal")!.sections[0].id, from = docs.readFrom();
  assert.equal(docs.asWritten("legal", "legal", sid), false, "no ink");
  const mark = (id: string) => ({ id, kind: "pen", s: sid, pts: [[10, 10, 0.5], [20, 20, 0.5]], color: "ink", w: 3, z: 1 });
  docs.saveInk("legal", "legal", [mark("i_after")]);
  assert.equal(docs.asWritten("legal", "legal", sid), false, "drawn on the page for reading");
  // A mark from before: in the log with an earlier time.
  const dir = path.join(process.env.OPS_DOCS!, "legal", "legal");
  fs.appendFileSync(path.join(dir, "ink.log.jsonl"), JSON.stringify({ rev: 0, at: new Date(Date.parse(from) - 86_400_000).toISOString(), added: [mark("i_before")] }) + "\n");
  docs.saveInk("legal", "legal", [mark("i_after"), mark("i_before")]);
  assert.equal(docs.asWritten("legal", "legal", sid), true);
  assert.equal(docs.readFrom(), from, "kept once");
});

test("his visits, per doc: new counts from the visit before this one, and a return after a gap starts a new visit", () => {
  const ref = { dept: "legal", doc: "legal" }, other = { dept: "legal", doc: "nda" };
  const t = (h: number) => new Date(Date.UTC(2026, 10, 23, h)).toISOString();
  docs.touchState(ref, { opened: true }, t(9));
  assert.equal(docs.sinceOf(docs.readState(), ref, t(9)), undefined, "first look ever: nothing to count from");
  docs.touchState(ref, { place: { scroll: 10 } }, t(9));
  assert.equal(docs.sinceOf(docs.readState(), ref, t(13)), t(9), "between visits: since his last look");
  docs.touchState(ref, { opened: true }, t(13));
  assert.equal(docs.sinceOf(docs.readState(), ref, t(13)), t(9), "during the visit, what was new stays marked");
  docs.touchState(ref, { opened: true }, new Date(Date.parse(t(13)) + 10 * 60_000).toISOString());
  assert.equal(docs.sinceOf(docs.readState(), ref, t(13)), t(9), "reopening within the visit doesn't clear it");
  docs.touchState(ref, { seen: true }, t(14));
  assert.equal(docs.sinceOf(docs.readState(), ref, t(14)), t(14), "mark all read");
  assert.equal(docs.sinceOf(docs.readState(), other, t(14)), undefined, "each doc its own");
});

test("his first visit since visits were kept counts from where he left off", () => {
  const ref = { dept: "legal", doc: "old" };
  const s = docs.readState();
  fs.writeFileSync(path.join(process.env.OPS_DOCS!, "state.json"), JSON.stringify({ ...s, places: { ...s.places, "legal/old": { scroll: 0, at: "2026-11-20T00:00:00.000Z" } } }));
  docs.touchState(ref, { opened: true }, "2026-11-23T09:00:00.000Z");
  assert.equal(docs.sinceOf(docs.readState(), ref, "2026-11-23T09:05:00.000Z"), "2026-11-20T00:00:00.000Z");
});
