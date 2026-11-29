// ops digest week (#126 d): the card is the 20 Nov post's exactly, the week and its weekdays come
// from the calendar, keys the sources don't name come out, a quiet project says so, and the
// build refuses a card Teams would refuse. Against a scratch ~/.ops; never the real docs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-digest-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs");
process.env.OPS_DIGESTS = path.join(home, "digests");
process.env.JIRA_URL = "https://jira.atlassian.hadrian.co"; process.env.JIRA_TOKEN = "test"; // never called: tests pass their own search
const d = await import("../digest.ts");
const docs = await import("../docs.ts");
const kit = await import("../doc-kit.ts");
const FIX = path.join(import.meta.dirname, "fixtures", "digest");
const content = JSON.parse(fs.readFileSync(path.join(FIX, "content-2026-11-19.json"), "utf8"));
const posted = JSON.parse(fs.readFileSync(path.join(FIX, "card-2026-11-19.json"), "utf8"));
const noJira = () => [];
fs.mkdirSync(process.env.OPS_DIGESTS!, { recursive: true });
fs.copyFileSync(path.join(FIX, "rules.md"), path.join(process.env.OPS_DIGESTS!, "rules.md")); // the build reads it from where the real one lives
const page = (title: string, text: string) => kit.kitPage({ title, body: `<section><p>${text}</p></section>` });

test("the 20 Nov content builds the card that was posted, byte for byte, at the size Teams measured", () => {
  const card = d.buildCard(content);
  assert.deepEqual(card, posted);
  assert.equal(d.teamsSize(card), 28092);
  const rows = (card.body as { type: string }[]).filter((b) => b.type === "Container");
  assert.equal(rows.length, 11); // ten projects and the incidents row
  assert.doesNotMatch(JSON.stringify(card), /Open in Jira|tickets? (open|done)/i);
});

test("the week is Fri to Thu, its label checked against the calendar", () => {
  assert.equal(d.weekOf("2026-11-19").label, "Fri 13 – Thu 19 Nov 2026");
  assert.equal(d.weekOf(undefined, "2026-11-23").thu, "2026-11-19");
  assert.equal(d.weekOf(undefined, "2026-11-19").thu, "2026-11-19");
  assert.equal(d.weekOf("2026-12-03").label, "Fri 27 Nov – Thu 3 Dec 2026");
  assert.equal(d.weekOf("2027-01-07").label, "Fri 1 – Thu 7 Jan 2027");
  assert.equal(d.weekOf("2026-12-31").label, "Fri 25 – Thu 31 Dec 2026");
  assert.throws(() => d.weekOf("2026-11-20"), /is a Fri/);
});

test("a wrong weekday is corrected and a key the sources don't name comes out", () => {
  const w = d.weekOf("2026-11-19");
  assert.equal(d.fixWeekdays("demo Tue 23 Nov, rollout Mon 1 Dec", w), "demo Mon 23 Nov, rollout Tue 1 Dec");
  assert.equal(d.checkKeys("Routes each request (ENTAPPS-528)", new Set(["ENTAPPS-528"])), "Routes each request (ENTAPPS-528)");
  assert.equal(d.checkKeys("Routes each request (ENTAPPS-999)", new Set()), "Routes each request");
  assert.equal(d.checkKeys("Templates shipped (ENTAPPS-573, ENTAPPS-999)", new Set(["ENTAPPS-573"])), "Templates shipped (ENTAPPS-573)");
});

test("a row is the model's words, checked; a reply with nothing in it is a quiet row", () => {
  const w = d.weekOf("2026-11-19"), spec = { name: "Hex", owners: "Greg Harezlak" };
  const r = d.rowOf(spec, w, { status: "Ready to release", tone: "Warning", done: ["Through security review."], flight: [{ when: "Wed 24 Nov", text: "Release (ENTAPPS-597, ENTAPPS-1)" }], decided: [] }, new Set(["ENTAPPS-597"]));
  assert.deepEqual(r.flight, [{ when: "Tue 24 Nov", text: "Release (ENTAPPS-597)" }]);
  assert.deepEqual(r.done, ["Through security review"]);
  assert.equal(d.rowOf(spec, w, { done: [], flight: [] }, new Set()).status, d.NO_CHANGE);
});

test("a project with nothing new this week shows No change this week, not an empty row", async () => {
  const w = d.weekOf("2026-11-19");
  const card = d.buildCard({ week: w, rows: [d.quietRow({ name: "Hex", owners: "Greg Harezlak" })], incidents: [] });
  const row = (card.body as Record<string, unknown>[])[3] as { items: { items?: { text?: string }[]; columns?: { items: { text: string }[] }[] }[] };
  assert.equal(row.items[0].columns![2].items[0].text, d.NO_CHANGE);
  assert.ok(row.items[1].items!.some((x) => x.text === `${d.NO_CHANGE}.`));
  assert.match(JSON.stringify(card), /Full report/);
  assert.match(JSON.stringify(card), /No incidents this week/);
});

test("digest week reads only what each doc held by the week's end, writes card, post, preview and the draft in mc's doc", async () => {
  const week = d.weekOf("2026-11-19");
  docs.appendSection("hex", { title: "Notes from the board", html: page("Notes", "Hex is through security review"), chapter: "notes" });
  const m = docs.readDoc("hex", "hex")!;
  // This week's note, as if written Wed 18 Nov.
  const at = "2026-11-18T20:00:00.000Z";
  m.sections[0].added = at; m.sections[0].versions[0].at = at;
  fs.writeFileSync(path.join(process.env.OPS_DOCS!, "hex", "hex", "doc.json"), JSON.stringify(m));
  docs.appendSection("recruiting", { title: "Notes, 21 Nov", html: page("Notes", "after the week"), chapter: "notes" }); // next week's: not this card's
  const prompts: string[] = [];
  const ask = async (p: string) => { prompts.push(p); return p.includes('row is "Hex"') ? JSON.stringify({ status: "Ready to release", tone: "Warning", done: ["Through security review"], flight: [], decided: [] }) : "{}"; };
  const rows = [{ name: "Hex", owners: "Greg Harezlak", depts: ["hex"] }, { name: "Recruiting", owners: "Evan Wall", depts: ["recruiting"] }];
  const r = await d.digestWeek({ week: week.thu, ask, rows, search: noJira });
  assert.deepEqual(r.rows, [{ name: "Hex", status: "Ready to release", quiet: false }, { name: "Recruiting", status: d.NO_CHANGE, quiet: true }]);
  assert.equal(prompts.filter((p) => p.includes("one row")).length, 1); // the quiet row needs no model
  assert.match(prompts[0], /Hex is through security review/);
  for (const f of Object.values(r.files)) assert.ok(fs.existsSync(f), f);
  const post = JSON.parse(fs.readFileSync(r.files.post, "utf8"));
  assert.equal(post.attachments[0].contentType, "application/vnd.microsoft.card.adaptive");
  assert.match(fs.readFileSync(r.files.preview, "utf8"), /Fri 13 – Thu 19 Nov 2026/);
  const mc = docs.runningDoc("mc")!;
  assert.equal(mc.sections[0].chapter, "notes");
  assert.equal(mc.sections[0].title, "Weekly cadence update: Fri 13 – Thu 19 Nov 2026");
  // A second run for the same week refuses, and with --force updates the draft as a new version.
  await assert.rejects(d.digestWeek({ week: week.thu, ask, rows, search: noJira }), /already there/);
  await d.digestWeek({ week: week.thu, ask, rows, search: noJira, force: true });
  assert.equal(docs.runningDoc("mc")!.sections.filter((s) => !s.deleted).length, 1);
  assert.equal(docs.runningDoc("mc")!.sections[0].versions.length, 2);
});

test("a card over Teams' limit is refused: only the content is written", async () => {
  const w = d.weekOf("2026-11-26"), long = "x".repeat(400);
  const rows = Array.from({ length: 12 }, (_, i) => ({ name: `P${i}`, status: "Building", tone: "Accent" as const, owners: "A", done: [long, long], flight: [{ when: "Now", text: long }], decided: [long] }));
  await assert.rejects(d.digestWeek({ content: { week: w, rows, incidents: [] }, doc: false }), /too big to post/);
  assert.ok(fs.existsSync(path.join(process.env.OPS_DIGESTS!, "content-2026-11-26.json")));
  assert.ok(!fs.existsSync(path.join(process.env.OPS_DIGESTS!, "card-2026-11-26.json")));
});

test("incidents keep only this week's days and the keys Jira named", () => {
  const w = d.weekOf("2026-11-19");
  const got = d.incidentsOf(w, { incidents: [
    { day: "Wed 18 Nov", what: "Production sites hung for about 8 minutes (ENTAPPS-659)", how: "Investigated and closed", closed: true },
    { day: "Mon 23 Nov", what: "Next week's", how: "x" },
    { day: "Fri 13 Nov", what: "Query errors (ENTAPPS-1)", how: "Investigated and closed" },
  ] }, new Set(["ENTAPPS-659"]));
  assert.deepEqual(got.map((x) => x.what), ["Production sites hung for about 8 minutes (ENTAPPS-659)", "Query errors"]);
});

test("the rules file is read by section: phrases never on the card, rules for every row, one row, and incidents", () => {
  const r = d.readRules();
  assert.ok(r.never.includes("Christen Romero") && r.never.includes("one buying system"));
  assert.match(r.rows["People Ops"].join(" "), /Kylie Javier Ashton announces the dashboard to all managers/);
  assert.match(r.rows["Procurement & Supply Chain (RFPO)"].join(" "), /Wed 25 Nov[\s\S]*Fri 18 Dec/);
  assert.match(r.incidents.join(" "), /Nexus, EntApps and LMS/);
  assert.match(r.every.join(" "), /No Legal names/);
});

test("each row's prompt carries its own rules first, and the incidents prompt its own", () => {
  const w = d.weekOf("2026-11-19"), rules = d.readRules();
  const src = { docs: [], notes: [], others: [], stands: [], board: [], changed: true };
  const people = d.rowPrompt({ name: "People Ops", owners: "Lannon Khau" }, w, src, rules);
  assert.match(people, /Lannon's rules for this row[\s\S]*Factory leads already have the training dashboard[\s\S]*## Notes from this week/);
  assert.match(people, /Never write any of: "Christen Romero"/);
  assert.doesNotMatch(d.rowPrompt({ name: "Hex", owners: "Greg Harezlak" }, w, src, rules), /Kylie/);
  assert.match(d.incidentPrompt(w, { jira: [], notes: [] }, rules), /Only production issues of that week in Nexus, EntApps and LMS/);
});

test("a line the rules forbid goes back to be rewritten; one the model can't fix is left off; the build never ships one", async () => {
  const week = d.weekOf("2026-11-19"), rules = d.readRules();
  assert.deepEqual(d.broken("Demo for Ashley Boizelle, General Counsel", rules.never), ["Ashley Boizelle", "Ashley"]);
  assert.deepEqual(d.broken("Christensen's report", rules.never), []); // whole words only
  const rows = [{ name: "Legal", owners: "Lannon Khau", depts: ["legal"] }];
  docs.appendSection("legal", { title: "Triage", html: page("Triage", "Demo with Ashley Boizelle on Monday"), chapter: "notes" });
  const m = docs.readDoc("legal", "legal")!, at = "2026-11-19T20:00:00.000Z";
  m.sections[0].added = at; m.sections[0].versions[0].at = at;
  fs.writeFileSync(path.join(process.env.OPS_DOCS!, "legal", "legal", "doc.json"), JSON.stringify(m));
  const ask = async (p: string) => p.startsWith("Rewrite each line")
    ? JSON.stringify({ lines: ["Demo for the General Counsel"] })
    : JSON.stringify({ status: "Demo Mon 23 Nov", tone: "Warning", done: ["Christen Romero reviewed the requests on staging"], flight: [{ when: "Mon 23 Nov", text: "Demo for Ashley Boizelle, General Counsel" }], decided: [] });
  const r = await d.digestWeek({ week: week.thu, ask, rows, search: noJira, doc: false, force: true });
  const c = JSON.parse(fs.readFileSync(r.files.content, "utf8"));
  // Both lines went back in one ask; the model fixed only the first it was given, so the second is left off.
  assert.deepEqual(c.rows[0].done, ["Demo for the General Counsel"]);
  assert.deepEqual(c.rows[0].flight, []);
  assert.ok(r.warnings.some((x) => /left off a line with "Ashley Boizelle"/.test(x)));
  assert.doesNotMatch(fs.readFileSync(r.files.card, "utf8"), /Christen|Ashley/);
  // Content he edits by hand is checked too: a forbidden name refuses the build.
  const bad = { week, rows: [{ ...c.rows[0], done: ["Christen signed off"] }], incidents: [] };
  await assert.rejects(d.digestWeek({ content: bad, doc: false, force: true }), /against the rules[\s\S]*"Christen"/);
});

test("the week's architecture line (gh#261) goes on the draft page in Mission Control's doc, never on the Teams card", () => {
  const arch = { head: "Architecture: v3 → v4. 2 files placed.", versions: [{ version: 4, at: "2026-11-18", what: "gh#300: 2 files placed." }] };
  const html = d.draftPage(content, 1000, "https://jira.example", arch);
  assert.match(html, /<h2>What changed in the architecture<\/h2><p class="lede">Architecture: v3 → v4\. 2 files placed\./);
  assert.match(html, /<li><b>v4<\/b> \(2026-11-18\): gh#300: 2 files placed\.<\/li>/);
  assert.ok(!d.draftPage(content, 1000, "https://jira.example").includes("What changed in the architecture"));
  assert.ok(!JSON.stringify(d.buildCard(content)).includes("Architecture"));
  assert.equal(d.architectureOf(d.weekOf("2026-11-19"), path.join(home, "no-repo")), null);
});
