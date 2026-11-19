// The doc panel on the flow map (#108): which doc a seat opens, and how what he typed in the
// chat becomes a section page.
import assert from "node:assert/strict";
import test from "node:test";
import { docFor, pickChapter, sectionFrom, titleFrom } from "../doc-add.ts";

const row = (dept: string, id: string, status: "running" | "archived", project?: string) => ({ dept, id, status, project, title: id, created: "", count: 0, updated: "" });
const rail = { docs: [row("legal", "legal", "running"), row("legal", "nda-portal", "running", "ENTAPPS-313"), row("legal", "litt-archive", "archived", "litt"), row("nexus", "deploys-archive", "archived", "deploys")] };

test("no seat picked opens Legal's running doc; a Legal seat opens it too", () => {
  assert.deepEqual(docFor(rail, null), { dept: "legal", doc: "legal" });
  assert.deepEqual(docFor(rail, { dept: "legal" }), { dept: "legal", doc: "legal" });
});

test("a seat under a project with its own doc opens the project's doc; another project falls back to the department's", () => {
  assert.deepEqual(docFor(rail, { dept: "legal", epic: "ENTAPPS-313" }), { dept: "legal", doc: "nda-portal" });
  assert.deepEqual(docFor(rail, { dept: "legal", epic: "ENTAPPS-292" }), { dept: "legal", doc: "legal" });
});

test("a department with no running doc opens nothing (the panel offers to start one), never another department's", () => {
  assert.equal(docFor(rail, { dept: "nexus" }), null);
  assert.equal(docFor(rail, { dept: "people-ops" }), null);
});

test("a title is the first line when short, else its first sentence", () => {
  assert.equal(titleFrom("Christen wants dated NDAs first\nmore"), "Christen wants dated NDAs first");
  assert.equal(titleFrom("I've filed the director report. The one change since 9pm is that closing a request now has a PR open for review."), "I've filed the director report");
  assert.equal(titleFrom("**Filed the director report.** New since 9pm"), "Filed the director report. New since 9pm");
  assert.ok(titleFrom("word ".repeat(40)).length <= 70);
});

test("what he typed becomes a page: his words escaped, lists as lists, Jira keys marked", () => {
  const html = sectionFrom("Dated NDAs first", "Dated NDAs first\nAsk Christen about <b>ENTAPPS-313</b>\n- one\n- two & three", "Lannon, in the chat");
  assert.match(html, /<h1>Dated NDAs first<\/h1>/);
  assert.equal((html.match(/Dated NDAs first/g) ?? []).length, 2, "the title line isn't repeated in the body (title tag + h1 only)");
  assert.match(html, /&lt;b&gt;<span class="key">ENTAPPS-313<\/span>&lt;\/b&gt;/);
  assert.match(html, /<ul><li>one<\/li><li>two &amp; three<\/li><\/ul>/);
  assert.match(html, /Lannon, in the chat/);
  assert.doesNotMatch(html, /<script/);
});

test("Add to doc pre-picks the chapter from what's being added; he can change it", () => {
  assert.equal(pickChapter("Christen wants dated NDAs first", "Lannon, in the chat"), "notes");
  assert.equal(pickChapter("Who signs off on the wording?", "Lannon, in the chat"), "open");
  assert.equal(pickChapter("Still waiting on Infra for the Box change.", "Lannon, in the chat"), "open");
  assert.equal(pickChapter("We decided to keep Legal members in their own box.", "Lannon, in the chat"), "decisions");
  assert.equal(pickChapter("PR #154 merged: the people boxes are on staging.", "ENTAPPS-292's reply"), "changes");
  assert.equal(pickChapter("I've read the thread and here is what Christen said.", "ENTAPPS-292's reply"), "notes");
});

// Sticky notes into a doc as he wrote them (#128).
import { notesSection } from "../doc-add.ts";
test("notes become one Meetings-and-notes page: titled from the first line, a plain-words card each", () => {
  const p = notesSection(["Ask Christen about the undated NDAs\n- Maybourne\n- Viper", "Box events need Infra"], "Sticky notes on the flow map", new Date(2026, 10, 19, 15, 5));
  assert.equal(p.title, "Ask Christen about the undated NDAs");
  assert.equal((p.html.match(/class="panel plain"/g) ?? []).length, 2);
  assert.match(p.html, /Meetings and notes · Thu 19 Nov/);
  assert.match(p.html, /<li>Maybourne<\/li>/);
  assert.match(p.line, /^2 notes:/);
  assert.throws(() => notesSection(["  "], "x"));
  assert.doesNotMatch(notesSection(["<script>x</script>"], "x").html, /<script>x/);
});
