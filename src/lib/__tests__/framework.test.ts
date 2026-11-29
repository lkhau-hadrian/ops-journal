// The write-up framework (#192): eight parts, one fixed order, an empty part left out, and the
// parts read back and replaced one at a time without moving anything else.
import assert from "node:assert/strict";
import test from "node:test";
import { PARTS, partHtml, partsOf, renderWriteup, withPart, type PartData, type PartId, type Writeup } from "../framework.ts";

const EIGHT = ["stands", "needs", "plan", "design", "changes", "decisions", "risks", "score"];
const ids = (html: string) => [...html.matchAll(/<section data-part="([^"]+)"/g)].map((m) => m[1]);
const three: Writeup = {
  subject: { kind: "ticket", id: "318" },
  parts: {
    score: { html: `<table><tr><td>Tokens</td><td>1.2M</td></tr></table>` },
    stands: { status: "In progress", line: "Rules built; tests green." },
    changes: { html: `<ul><li>PR #230 — the framework</li></ul>` },
  },
};

test("the eight parts are one constant, in order, each with its title", () => {
  assert.deepEqual(PARTS.map((p) => p.id), EIGHT);
  assert.deepEqual(PARTS.map((p) => p.title), ["Where it stands", "Needs you", "The plan of action", "The system design", "What changed", "Decisions", "Risks and dates", "Scoreboard"]);
});

test("stands, changes and score give exactly three part sections, in PARTS order, inked and titled", () => {
  const html = renderWriteup(three);
  assert.deepEqual(ids(html), ["stands", "changes", "score"]);
  assert.equal(html.match(/data-part=/g)!.length, 3);
  for (const id of ["stands", "changes", "score"]) assert.match(html, new RegExp(`<section data-part="${id}" data-ink="part:${id}"><h2>`));
  assert.match(html, /<h2>Where it stands<\/h2><p class="part-line"><span class="chip c-wait">In progress<\/span> <span class="lede">Rules built; tests green\.<\/span><\/p>/);
  assert.match(html, /<h1>Ticket 318<\/h1>/);
  assert.match(html, /Ticket 318 · write-up/);
});

test("the order is PARTS order whatever order the parts are given in, and an empty part is left out", () => {
  const parts = Object.fromEntries([...EIGHT].reverse().map((id) => [id, { line: `about ${id}` }])) as Record<PartId, PartData>;
  assert.deepEqual(ids(renderWriteup({ subject: { kind: "dept", id: "legal" }, parts })), EIGHT);
  const some = renderWriteup({ subject: { kind: "project", id: "mc" }, title: "Mission Control", parts: { ...parts, needs: {}, plan: { status: " ", line: "", html: "\n" } } });
  assert.deepEqual(ids(some), EIGHT.filter((id) => id !== "needs" && id !== "plan"));
  assert.match(some, /<h1>Mission Control<\/h1>/);
  assert.deepEqual(ids(renderWriteup({ subject: { kind: "ticket", id: "1" }, parts: {} })), []);
});

test("partsOf reads back what renderWriteup wrote", () => {
  const tricky: Writeup = {
    subject: { kind: "ticket", id: "318" },
    parts: {
      ...three.parts,
      stands: { status: "Waits on Lannon", line: `A & B < "C" > D` },
      needs: { line: "Only a line" },
      design: { html: `<section><h3>Nested</h3><section><p>deeper</p></section></section><p>after</p>` },
      risks: { status: "Late" },
    },
  };
  assert.deepEqual(partsOf(renderWriteup(tricky)), tricky.parts);
  assert.deepEqual(partsOf(renderWriteup(three)), three.parts);
});

test("withPart changes one part and leaves the rest byte-identical", () => {
  const html = renderWriteup(three), start = html.indexOf(`<section data-part="changes"`), next = html.indexOf(`<section data-part="score"`);
  const out = withPart(html, "changes", { status: "Merged", html: "<p>PR #230 merged.</p>" });
  assert.equal(out.slice(0, start), html.slice(0, start));
  assert.equal(out.slice(out.indexOf(`<section data-part="score"`)), html.slice(next));
  assert.deepEqual(partsOf(out), { ...three.parts, changes: { status: "Merged", html: "<p>PR #230 merged.</p>" } });
  assert.deepEqual(partsOf(withPart(html, "changes", "<p>plain</p>")).changes, { html: "<p>plain</p>" });
});

test("withPart adds an absent part in its place and drops a part emptied", () => {
  const html = renderWriteup(three);
  const added = withPart(html, "decisions", { line: "Keep CHAPTERS as they are." });
  assert.deepEqual(ids(added), ["stands", "changes", "decisions", "score"]);
  assert.deepEqual(ids(withPart(html, "needs", { line: "x" })), ["stands", "needs", "changes", "score"]);
  assert.deepEqual(ids(withPart(withPart(html, "stands", {}), "plan", { line: "x" })), ["plan", "changes", "score"]);
  const first = withPart(renderWriteup({ subject: { kind: "ticket", id: "1" }, parts: {} }), "score", { line: "x" });
  assert.match(first, /<main><section data-part="score"/);
  const dropped = withPart(html, "changes", { html: "  " });
  assert.deepEqual(ids(dropped), ["stands", "score"]);
  assert.equal(dropped, html.slice(0, html.indexOf(`<section data-part="changes"`)) + html.slice(html.indexOf(`<section data-part="score"`)));
  assert.equal(withPart(html, "risks", {}), html);
});

test("only top-level sections naming a real part are read", () => {
  const html = `<main><section data-part="bogus"><h2>X</h2></section><section data-part="plan"><h2>The plan of action</h2><section data-part="score"><h2>Scoreboard</h2>inner</section></section></main>`;
  assert.deepEqual(Object.keys(partsOf(html)), ["plan"]);
  assert.equal(partsOf(html).plan!.html, `<section data-part="score"><h2>Scoreboard</h2>inner</section>`);
});

test("an outlook's chip: on track and done green, at risk amber, blocked red; other statuses keep the kit's colours", () => {
  const c = (status: string) => partHtml("stands", { status }).match(/class="chip (c-[a-z]+)"/)![1];
  assert.deepEqual(["on track", "At risk", "blocked", "done", "In review"].map(c), ["c-ok", "c-warn", "c-bad", "c-ok", "c-wait"]);
  assert.deepEqual(partsOf(partHtml("stands", { status: "at risk", line: "waits on Legal" })).stands, { status: "at risk", line: "waits on Legal" });
});
