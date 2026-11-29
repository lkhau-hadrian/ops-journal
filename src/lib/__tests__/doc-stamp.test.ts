// A doc's stamp (#205, F3): what the reader polls to learn what changed. A new version of one
// section names that section and who wrote it; ink and a live plan move their own parts; reading
// the stamp never changes a stored page.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-stamp-"));
process.env.OPS_HOME = home;
const docs = await import("../docs.ts");
const { docStamp } = await import("../doc-stamp.ts");
const { stampChange, heldFrame } = await import("../../../v2/src/lib/doc-stamp.ts");
const { savePlan } = await import("../plan-store.ts");

const page = (t: string) => `<section><h2>${t}</h2><p>${t}.</p></section>`;
const add = (title: string, html: string, by = "agent") => docs.appendSection("legal", { title, chapter: "changes", html, living: true, by });
const hashes = () => {
  const out: Record<string, string> = {}, walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/^v\d+\.html$/.test(f.name)) out[p] = createHash("sha1").update(fs.readFileSync(p)).digest("hex"); } };
  walk(path.join(home, "docs"));
  return out;
};

test("an agent's second version of a living section names that section, its version and who wrote it; nothing else", () => {
  const a = add("Rollout", page("First")), b = add("Risks", page("None yet"));
  const s0 = docStamp("legal", a.doc.id)!;
  assert.equal(s0.sections[a.section.id], 1);
  assert.equal(s0.by[a.section.id], "agent");
  add("Rollout", page("Second"), "task-lead");
  const s1 = docStamp("legal", a.doc.id)!;
  assert.equal(s1.sections[a.section.id], 2);
  const ch = stampChange(s0, s1);
  assert.equal(ch.load, true);
  assert.deepEqual(ch.updated, [{ id: "where-things-stand", by: "mission-control" }, { id: a.section.id, by: "task-lead" }], "that section, and chapter 1's summary whose timeline lists it; Risks stays");
  assert.equal(ch.ink, false);
  assert.equal(s1.sections[b.section.id], 1);
  assert.deepEqual(stampChange(s1, docStamp("legal", a.doc.id)!), { load: false, ink: false, live: false, updated: [] }, "nothing new, nothing to do");
  assert.equal(docStamp("legal", "no-such-doc"), null);
});

test("a section added, deleted or moved reloads the doc, but is no section's update", () => {
  const a = add("Plan", page("Plan"));
  const s0 = docStamp("legal", a.doc.id)!;
  const c = add("Fresh", page("Fresh"));
  const s1 = docStamp("legal", a.doc.id)!;
  assert.deepEqual(stampChange(s0, s1), { load: true, ink: false, live: false, updated: [{ id: "where-things-stand", by: "mission-control" }] }, "the new one isn't an update; the summary, rebuilt to list it, is");
  docs.deleteSection("legal", a.doc.id, c.section.id);
  const s2 = docStamp("legal", a.doc.id)!;
  assert.equal(s2.sections[c.section.id], undefined);
  assert.equal(stampChange(s1, s2).load, true);
});

test("the summary rewritten as the same version still counts as an update, by its time", () => {
  const a = add("Standing", page("Standing"));
  docs.setStand("legal", { html: "<p>One</p>", doc: a.doc.id });
  docs.setStand("legal", { html: "<p>Two</p>", doc: a.doc.id });
  const s0 = docStamp("legal", a.doc.id)!, sum = Object.keys(s0.sections).find((id) => id === "where-things-stand")!;
  assert.ok(sum, "chapter 1's summary is in the stamp");
  const before = s0.sections[sum];
  docs.setStand("legal", { html: "<p>Three</p>", doc: a.doc.id, at: "2099-01-01T00:00:00Z" });
  const s1 = docStamp("legal", a.doc.id)!;
  if (s1.sections[sum] === before) assert.notEqual(s1.at[sum], s0.at[sum]);
  assert.deepEqual(stampChange(s0, s1).updated.map((u) => u.id), [sum]);
});

test("ink saved elsewhere moves only the ink's rev", () => {
  const a = add("Inked", page("Inked"));
  const s0 = docStamp("legal", a.doc.id)!;
  docs.saveInk("legal", a.doc.id, [{ id: "i_one", kind: "pen", s: a.section.id, pts: [[10, 10, 0.5], [20, 20, 0.5]], color: "ink", w: 3, z: 1 }]);
  const s1 = docStamp("legal", a.doc.id)!;
  assert.ok(s1.inkRev > s0.inkRev);
  assert.deepEqual(stampChange(s0, s1), { load: false, ink: true, live: false, updated: [] });
});

test("a live plan moving changes the live token, not the doc (liveStamp, #226)", () => {
  savePlan({ key: "ENT-5", revision: 1, status: "proposed", written: "2026-11-30T01:00:00Z", summary: "", questions: [], approved: null, changes: [], steps: [{ id: "S1", title: "One", subtask: null, changes: [], depends_on: [], criteria: [], size: { est: "S" } }], design: { parts: [], links: [], machines: [] } });
  const a = add("Live plan", `<section><h2>Plan</h2><div data-mc-live="plan:ENT-5"></div></section>`);
  const s0 = docStamp("legal", a.doc.id)!;
  assert.match(s0.live[a.section.id], /^[0-9a-f]{10}$/);
  savePlan({ key: "ENT-5", revision: 1, status: "approved", written: "2026-11-30T01:00:00Z", summary: "", questions: [], approved: { at: "2026-11-30T02:00:00Z", revision: 1, words: "go" }, changes: [], steps: [{ id: "S1", title: "One", subtask: null, changes: [], depends_on: [], criteria: [], size: { est: "S" } }], design: { parts: [], links: [], machines: [] } });
  const ch = stampChange(s0, docStamp("legal", a.doc.id)!);
  assert.deepEqual([ch.load, ch.live, ch.updated.length], [false, true, 0]);
});

test("reading the stamp, 50 times over, never changes a stored page", () => {
  const before = hashes();
  assert.ok(Object.keys(before).length >= 5);
  for (let i = 0; i < 50; i++) for (const d of docs.listDocs("legal")) docStamp("legal", d.id);
  assert.deepEqual(hashes(), before);
});

test("the hold: while he edits or a pen is down, the frame keeps its page and says a newer one came; let go, it takes the newest", () => {
  const kept = { src: "/s/x?v=2", n: 2 }, want = { src: "/s/x?v=3", n: 3 };
  assert.deepEqual(heldFrame(kept, want, true), { show: kept, newer: true });
  assert.deepEqual(heldFrame(kept, { ...kept, src: "/s/x?v=2&look=navy" }, true), { show: kept, newer: false }, "held: not even a look change reloads it");
  assert.deepEqual(heldFrame(kept, want, false), { show: want, newer: false });
});
