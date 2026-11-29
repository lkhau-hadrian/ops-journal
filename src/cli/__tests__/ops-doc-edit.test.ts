// He edits a part by telling the agent (gh#230), through the real `ops`: from a seat, no --because
// is refused and changes nothing; with it, one new version of the same section, the part holding his
// new words, his words in its note and the log, and the part his, so a later agent update keeps it.
// `ops doc show` prints a part as it reads now. Scratch ~/.ops; never the real docs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-doc-edit-")), OPS_HOME = path.join(HOME, ".ops"), OPS = path.join(import.meta.dirname, "..", "ops.ts");
fs.mkdirSync(OPS_HOME, { recursive: true });
process.env.OPS_HOME = OPS_HOME;
process.env.OPS_DOCS = path.join(OPS_HOME, "docs");
const docs = await import("../../lib/docs.ts");
const fw = await import("../../lib/framework.ts");
const base = { ...process.env, HOME, OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "" };
const run = (env: Record<string, string>, ...args: string[]) => {
  try { return { code: 0, out: execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...base, ...env }, cwd: HOME, stdio: ["ignore", "pipe", "pipe"] }), err: "" }; }
  catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: x.stdout, err: x.stderr }; }
};
const pm = { OPS_ROLE: "pm" };
const f = path.join(HOME, "f.html");
fs.writeFileSync(f, "<p>X: the intake form is live for Legal.</p>");

const made = docs.upsertWriteup("legal", { subject: "project:ENTAPPS-292", title: "My Legal Requests", by: "pm:ENTAPPS-292",
  facts: { changes: { line: "1 PR, 1 merged", html: "<ul><li>PR 401</li></ul>" } }, read: ["changes"], words: { stands: { status: "on track", line: "Two of three merged" } } });
const sid = made.section.id, versions = () => docs.readDoc("legal", "legal")!.sections.find((s) => s.id === sid)!.versions;

test("OPS_ROLE=pm ops doc edit legal legal <sid> --part stands --html f.html exits 1, saying --because is needed, and changes nothing", () => {
  const r = run(pm, "doc", "edit", "legal", "legal", sid, "--part", "stands", "--html", f);
  assert.equal(r.code, 1);
  assert.match(r.err, /on Lannon's word only: pass --because "<his words>"/);
  assert.equal(versions().length, 1);
});

test('with --because "change it to X": one new version of the same section, stands holds X, his words in the note and the log', () => {
  const r = run(pm, "doc", "edit", "legal", "legal", sid, "--part", "stands", "--html", f, "--because", "change it to X");
  assert.equal(r.code, 0, r.err);
  const o = JSON.parse(r.out);
  assert.deepEqual([o.section, o.part, o.wrote, o.version, o.by], [sid, "stands", true, 2, "pm on Lannon's word"]);
  assert.match(o.open, /\/docs\/legal\/legal#s=wu-project-entapps-292$/);
  const m = docs.readDoc("legal", "legal")!;
  assert.equal(m.sections.filter((s) => s.subject === "project:ENTAPPS-292").length, 1, "the same section, not a new one");
  const v = versions().at(-1)!;
  assert.deepEqual([v.by, v.note, v.parts!.stands.by, v.parts!.changes.by], ["pm on Lannon's word", "change it to X", "lannon-word", "facts"]);
  const stands = fw.partsOf(docs.sectionHtml("legal", "legal", sid)!).stands!;
  assert.deepEqual(stands, { status: "on track", line: "Two of three merged", html: "<p>X: the intake form is live for Legal.</p>" }, "only the part's blocks changed: its word and line stay");
  assert.ok(docs.readLog("legal").some((l) => l.did === "edited" && l.by === "pm on Lannon's word" && l.what === "My Legal Requests (change it to X)"));
});

test("a later agent update suggests and doesn't overwrite: his stands stays, the agent's text waits beside it, the facts around it update", () => {
  const r = docs.upsertWriteup("legal", { subject: "project:ENTAPPS-292", title: "My Legal Requests", by: "pm:ENTAPPS-292",
    facts: { changes: { line: "2 PRs, 2 merged", html: "<ul><li>PR 401</li><li>PR 405</li></ul>" } }, read: ["changes"], words: { stands: { status: "on track", line: "All merged", html: "" } } });
  assert.deepEqual([r.kept, r.suggested], [["stands"], ["stands"]]);
  assert.deepEqual(docs.readDoc("legal", "legal")!.sections.find((s) => s.id === sid)!.suggested!.map((x) => [x.part, x.line, x.by]), [["stands", "All merged", "pm:ENTAPPS-292"]]);
  const p = fw.partsOf(docs.sectionHtml("legal", "legal", sid)!);
  assert.equal(p.stands!.html, "<p>X: the intake form is live for Legal.</p>");
  assert.match(p.changes!.html!, /PR 405/);
});

test("ops doc show <dept> <doc> <section> --part stands prints the part as it reads now, and its owner", () => {
  const o = JSON.parse(run(pm, "doc", "show", "legal", "legal", sid, "--part", "stands").out);
  assert.deepEqual([o.part, o.owner, o.status, o.line, o.html, o.text], ["stands", "lannon-word", "on track", "Two of three merged", "<p>X: the intake form is live for Legal.</p>", "on track Two of three merged X: the intake form is live for Legal."]);
  const all = JSON.parse(run(pm, "doc", "show", "legal", "legal", sid).out);
  assert.deepEqual(all.parts.map((x: { part: string }) => x.part), ["stands", "changes"]);
  assert.equal(JSON.parse(run(pm, "doc", "show", "legal", "legal", sid, "--part", "risks").out).absent, true);
  assert.ok(JSON.parse(run(pm, "doc", "show", "legal").out).chapters, "without a section, show is the doc's outline as before");
});

test("--line and --outlook change Where it stands' line and word; --remove drops a part; nothing changed writes nothing", () => {
  const n = versions().length;
  const a = JSON.parse(run(pm, "doc", "edit", "legal", "legal", sid, "--part", "stands", "--outlook", "at risk", "--line", "Legal hasn't signed off", "--because", "say it's at risk").out);
  assert.equal(a.version, n + 1);
  assert.deepEqual(fw.partsOf(docs.sectionHtml("legal", "legal", sid)!).stands, { status: "at risk", line: "Legal hasn't signed off", html: "<p>X: the intake form is live for Legal.</p>" });
  const same = JSON.parse(run(pm, "doc", "edit", "legal", "legal", sid, "--part", "stands", "--line", "Legal hasn't signed off", "--because", "again").out);
  assert.deepEqual([same.wrote, same.version], [false, n + 1]);
  JSON.parse(run(pm, "doc", "edit", "legal", "legal", sid, "--part", "changes", "--remove", "--because", "drop what changed").out);
  assert.equal("changes" in fw.partsOf(docs.sectionHtml("legal", "legal", sid)!), false);
  assert.equal(versions().at(-1)!.parts!.changes.by, "lannon-word", "a part he dropped stays dropped");
});

test("Lannon himself needs no --because; a section that isn't a write-up, or a part that doesn't exist, is refused", () => {
  const me = JSON.parse(run({}, "doc", "edit", "legal", "legal", sid, "--part", "risks", "--line", "Due Fri 18 Dec").out);
  assert.equal(me.by, "lannon");
  assert.equal(versions().at(-1)!.parts!.risks.by, "lannon");
  const plain = docs.appendSection("legal", { title: "Notes", html: "<p>n</p>", chapter: "notes" }).section.id;
  assert.match(run(pm, "doc", "edit", "legal", "legal", plain, "--part", "stands", "--line", "x", "--because", "y").err, /isn't a write-up, so it has no parts/);
  assert.match(run(pm, "doc", "edit", "legal", "legal", sid, "--part", "roadmap", "--line", "x", "--because", "y").err, /no part "roadmap"/);
  assert.match(run(pm, "doc", "edit", "legal", "legal", sid, "--part", "stands", "--because", "y").err, /what's the new text\?/);
});
