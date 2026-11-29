// Write-ups keep themselves current (gh#300): the beat gives every running doc its one write-up,
// refreshes a ticket's and its project's when a step's PR merges (one version each, What changed
// and the Scoreboard), writes nothing when nothing changed or only the order did, leaves his parts
// as suggestions, and takes a PM's report as its project's Where it stands. Every read is the
// beat's caches against a scratch ~/.ops, and a counting fake gh on PATH proves it calls none.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-wu-beat-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs");
// The counting fake: any gh this process or its children start lands here.
const bin = path.join(home, "bin"), calls = path.join(home, "gh-calls");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho "$@" >> "${calls}"\nexit 1\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
const ghCalls = () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).length : 0);

const docs = await import("../docs.ts");
const wb = await import("../writeup-beat.ts");
const bl = await import("../build-loop.ts");
const { docStamp } = await import("../doc-stamp.ts");
import type { FactReaders } from "../framework-facts.ts";
import type { Plan } from "../plan.ts";
import type { Pr } from "../prs.ts";

const AT = (min: number) => new Date(Date.parse("2026-11-30T20:00:00.000Z") + min * 60_000); // Mon 30 Nov, 12:00 PT
const row = (key: string, o: Partial<import("../writeup-beat.ts").BoardRow> = {}) => ({ key, title: key, status: "In Progress", statusCategory: "indeterminate", epic: "ENTAPPS-292", planEnd: "2026-12-11", ...o });
const ROWS = new Map([["legal", [row("ENTAPPS-292", { title: "My Legal Requests", isEpic: true, epic: "" }), row("ENTAPPS-320", { title: "Intake form" }), row("ENTAPPS-322", { title: "Exports", status: "Done", statusCategory: "done" })]]]);
const pr = (o: Partial<Pr>): Pr => ({ repo: "Hadrian-MTV/litt", number: 501, title: "Form schema", url: "https://github.com/Hadrian-MTV/litt/pull/501", branch: "agent/entapps-321", base: "main", draft: false, state: "open", ci: "success", failing: [], review: null, reviewer: null, conflict: false, merge: "clean", created: "2026-11-30T16:00:00Z", updated: "2026-11-30T17:00:00Z", merged: null, size: { add: 120, del: 4, files: 3, generated: 0, over: false }, ticket: "ENTAPPS-321", labels: [], waits: { on: "you", why: "" }, ...o });
const OTHER = pr({ number: 488, title: "Intake copy", url: "https://github.com/Hadrian-MTV/litt/pull/488", ticket: "ENTAPPS-320", state: "merged", merged: "2026-11-27T18:00:00Z", updated: "2026-11-27T18:00:00Z" });

const step = (id: string, subtask: string) => ({ id, title: `Step ${id}`, subtask, changes: [], depends_on: [], criteria: ["ok"], do_not_touch: [], size: { est: "M" as const, loc: 300 } });
const PLAN = { key: "ENTAPPS-320", revision: 2, status: "approved", written: "2026-11-25T10:00:00Z", summary: "Intake in two steps", steps: [step("S1", "ENTAPPS-321"), step("S2", "ENTAPPS-323")],
  design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: "2026-11-25T12:00:00Z", revision: 2, words: "go" }, changes: [] } as unknown as Plan;
const loop = bl.newLoop("ENTAPPS-320", { repo: "/r", worktree: "/w-S1", base: "b" }, "S1");
loop.items.push({ key: "ENTAPPS-321", state: "pr-open", queued: "2026-11-30T09:00:00Z", updated: "2026-11-30T16:00:00Z", started: "2026-11-30T09:00:00Z", rounds: [{ n: 1, at: "2026-11-30T15:00:00Z", verdict: "approved" }], pr: { number: 501, url: "https://github.com/Hadrian-MTV/litt/pull/501" } } as never);

/** The beat's own readers (cacheReaders: the boards and the app's PR list), the plan and crew played by the test. */
async function readers(prs: Pr[], rows = ROWS): Promise<FactReaders> {
  const r = await wb.cacheReaders(["legal"], rows, { prs, at: Date.now() });
  return { ...r, plan: (k) => (k === "ENTAPPS-320" ? PLAN : null), crew: (k) => (k === "ENTAPPS-320" ? { log: [], plan: { since: "2026-11-30T09:00:00Z", because: "go", steps: { S1: loop } } } : { log: [] }) };
}
const beat = async (prs: Pr[], min: number, o: { rows?: typeof ROWS } = {}) => wb.beatWriteups(await readers(prs, o.rows), { answered: (d) => d !== "legal" || (o.rows ?? ROWS).has("legal"), at: AT(min) });
const writeups = (dept: string, doc: string) => docs.readDoc(dept, doc)!.sections.filter((s) => s.subject && !s.deleted);
const versions = (dept: string, doc: string, subject: string) => docs.readDoc(dept, doc)!.sections.find((s) => s.subject === subject)!.versions.length;
const html = (dept: string, doc: string, subject: string) => docs.sectionHtml(dept, doc, docs.readDoc(dept, doc)!.sections.find((s) => s.subject === subject)!.id)!;

let project = "";
test("the counting fake counts: a gh started from here is seen", () => {
  try { execFileSync("gh", ["--version"], { stdio: "ignore" }); } catch { /* the fake exits 1 */ }
  assert.equal(ghCalls(), 1);
  fs.rmSync(calls);
});

test("AC-3: every running doc ends up with exactly one write-up of its own after the first beat; a second makes none", async () => {
  docs.newDoc("legal", { title: "Legal" });
  project = docs.newDoc("legal", { name: "ENTAPPS-292", title: "My Legal Requests", project: "ENTAPPS-292" }).doc.id;
  docs.newDoc("mc", { title: "Mission Control" });
  const lines = await beat([OTHER], 0);
  assert.deepEqual(lines.map((l) => [l.subject, l.did]).sort(), [["dept:legal", "made"], ["dept:mc", "made"], ["project:ENTAPPS-292", "made"]]);
  assert.deepEqual(writeups("legal", "legal").map((s) => s.subject), ["dept:legal"]);
  assert.deepEqual(writeups("legal", project).map((s) => s.subject), ["project:ENTAPPS-292"]);
  assert.deepEqual(writeups("mc", "mc").map((s) => s.subject), ["dept:mc"]);
  assert.match(html("legal", project, "project:ENTAPPS-292"), /Intake copy/);
  const again = await beat([OTHER], 1);
  assert.ok(again.every((l) => l.did === "waiting"), "nothing new within 30 minutes: not even read");
  assert.ok((await beat([OTHER], 40)).every((l) => l.did === "same"), "after 30 minutes it reads, finds nothing new, writes nothing");
  assert.deepEqual([versions("legal", "legal", "dept:legal"), versions("legal", project, "project:ENTAPPS-292"), versions("mc", "mc", "dept:mc")], [1, 1, 1]);
  assert.deepEqual(writeups("legal", project).map((s) => s.subject), ["project:ENTAPPS-292"], "made once, then only refreshed");
});

test("AC-1: a step's PR merges; the next beat adds one version to the ticket's and the project's write-ups, a second none", async () => {
  // The ticket's write-up, as its task lead started it, filed in its project's doc.
  docs.upsertWriteup("legal", { subject: "ticket:ENTAPPS-320", title: "ENTAPPS-320 Intake form", by: "task-lead", words: { stands: { status: "on track", line: "S1 in review" } }, doc: project, project: "ENTAPPS-292", key: "ENTAPPS-320" });
  const open = pr({}), T = "ticket:ENTAPPS-320", P = "project:ENTAPPS-292";
  await beat([OTHER, open], 50);
  const [t0, p0] = [versions("legal", project, T), versions("legal", project, P)];
  assert.match(html("legal", project, T), /#501<\/a> Form schema <span class="chip[^"]*">In review/);
  assert.match(html("legal", project, T), /data-part="score"[\s\S]*ENTAPPS-321[\s\S]*pr-open/);
  assert.match(html("legal", project, T), /S1 in review/, "the task lead's stands stays");

  // GitHub says merged: the app's PR list and the loop have it.
  const merged = pr({ state: "merged", merged: "2026-11-30T20:30:00Z", updated: "2026-11-30T20:30:00Z" });
  Object.assign(loop.items.at(-1)!, { state: "merged", updated: "2026-11-30T20:30:00Z", pr: { number: 501, url: merged.url, merged: "2026-11-30T20:30:00Z" } });
  const lines = await beat([OTHER, merged], 60);
  assert.deepEqual([versions("legal", project, T), versions("legal", project, P)], [t0 + 1, p0 + 1], "one version each");
  const t = html("legal", project, T), l = lines.find((x) => x.subject === T)!;
  assert.match(t, /#501<\/a> Form schema <span class="chip[^"]*">Done/);
  assert.match(t, /data-part="score"[\s\S]*ENTAPPS-321<\/a><\/td><td>merged/);
  assert.ok(["changes", "score"].every((id) => l.parts?.includes(id as never)), `What changed and the Scoreboard: ${l.parts}`);
  assert.match(html("legal", project, P), /#501<\/a> Form schema <span class="chip[^"]*">Done/);
  assert.equal(docStamp("legal", project)!.by[docs.readDoc("legal", project)!.sections.find((s) => s.subject === T)!.id], "facts", "his open doc's band: Updated · just now · facts");

  // Nothing new: none. The PR list in another order, 40 minutes on: still none.
  await beat([OTHER, merged], 70);
  await beat([merged, OTHER], 110);
  assert.deepEqual([versions("legal", project, T), versions("legal", project, P)], [t0 + 1, p0 + 1]);
});

test("a merged PR its month has passed stays in a ticket's What changed; a board that didn't answer leaves every part as it was", async () => {
  const T = "ticket:ENTAPPS-320", v = versions("legal", project, T);
  await beat([pr({ state: "merged", merged: "2026-11-30T20:30:00Z" })], 200); // #488 no longer in the app's list
  assert.match(html("legal", project, T), /#488<\/a> Intake copy/);
  assert.equal(versions("legal", project, T), v);
  const lines = await beat([], 300, { rows: new Map() });
  assert.ok(lines.filter((l) => l.dept === "legal").every((l) => l.did === "skipped"));
  assert.equal(versions("legal", project, T), v);
});

test("AC-2: a PM's report is its project write-up's Where it stands; once he wrote it, the report is one suggestion, replaced, never stacked", async () => {
  const P = "project:ENTAPPS-292", sid = () => docs.readDoc("legal", project)!.sections.find((s) => s.subject === P)!;
  const report = (headline: string, at: string) => docs.standFromReport({ level: "pm", scope: "ENTAPPS-292", health: "at-risk", headline, at, by: "agent", blocked: [{ what: "Legal's field list", on: "Christen" }] }, "Project manager · ENTAPPS-292");
  report("Intake slips a day", "2026-11-30T21:00:00Z");
  let parts = (await import("../framework.ts")).partsOf(html("legal", project, P));
  assert.deepEqual([parts.stands?.status, parts.stands?.line], ["at risk", "Legal's field list: waiting on Christen"]);
  assert.match(parts.risks!.html!, /Legal&#39;s field list: waiting on Christen|Legal's field list: waiting on Christen/);
  assert.match(parts.risks!.line!, /^Due /, "the dates line stays the facts'");
  assert.equal(sid().versions.at(-1)!.parts!.stands.by, "Project manager · ENTAPPS-292", "the seat's words");
  assert.equal(docs.standings("legal").find((x) => x.project === "ENTAPPS-292")!.state, "current", "its write-up isn't an entry the standing falls behind");

  docs.editPart("legal", project, sid().id, "stands", { status: "on track", line: "Fine by me" }, "lannon");
  report("Intake slips two days", "2026-11-30T22:00:00Z");
  report("Intake slips three days", "2026-11-30T23:00:00Z");
  parts = (await import("../framework.ts")).partsOf(html("legal", project, P));
  assert.deepEqual([parts.stands?.status, parts.stands?.line], ["on track", "Fine by me"], "his words stay");
  const sugs = sid().suggested!.filter((x) => x.part === "stands");
  assert.equal(sugs.length, 1, "one suggestion for the part");
  assert.equal(sugs[0].status, "at risk");
});

test("his facts part is never overwritten by the beat: the new facts are its one suggestion", async () => {
  const T = "ticket:ENTAPPS-320", s = () => docs.readDoc("legal", project)!.sections.find((x) => x.subject === T)!;
  docs.editPart("legal", project, s().id, "changes", { line: "Two PRs, I checked", html: "<p>mine</p>" }, "lannon");
  const v = versions("legal", project, T);
  await beat([pr({ state: "merged", merged: "2026-11-30T20:30:00Z", title: "Form schema, renamed" })], 400);
  assert.match(html("legal", project, T), /Two PRs, I checked/);
  assert.equal(versions("legal", project, T), v);
  assert.equal(s().suggested!.filter((x) => x.part === "changes").length, 1);
  assert.match(s().suggested!.find((x) => x.part === "changes")!.text, /Form schema, renamed/);
});

test("canon: the same items in another order are the same part; a new item or state isn't", () => {
  const a = { line: "2 PRs", html: "<ul><li>one <span>Done</span></li><li>two</li></ul>" }, b = { line: "2 PRs", html: "<ul><li>two</li><li>one <span>Done</span></li></ul>" };
  assert.equal(wb.canon("changes", a), wb.canon("changes", b));
  assert.notEqual(wb.canon("changes", a), wb.canon("changes", { ...b, html: b.html.replace("Done", "In review") }));
  assert.equal(wb.canon("risks", { line: "Due Fri" }), wb.canon("risks", { line: "Due Fri", html: "<ul><li>words</li></ul>" }), "risks: its dates line only");
});

test("AC-4: the beat made 0 gh calls", () => {
  assert.equal(ghCalls(), 0);
});
