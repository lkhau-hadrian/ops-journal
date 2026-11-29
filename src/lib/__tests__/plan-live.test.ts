// A section's live pictures (#192, 192-3): stored as an empty placeholder, filled when served
// with the plan as it is now (or as it was, for an older version), and the stamp moves when a
// box does. The stored version files never change.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-live-"));
process.env.OPS_HOME = home;
const kit = await import("../doc-kit.ts");
const docs = await import("../docs.ts");
const live = await import("../plan-live.ts");
const { savePlan } = await import("../plan-store.ts");
const { readCrew, saveCrew } = await import("../crew.ts");
type Plan = import("../plan.ts").Plan;

const step = (id: string, depends_on: string[] = []) => ({ id, title: `Step ${id}`, subtask: null, changes: [], depends_on, criteria: [], size: { est: "S" as const } });
const plan = (revision: number, status: Plan["status"], ids = ["S1", "S2", "S3"]): Plan => ({
  key: "ENT-7", revision, status, written: `2026-11-29T0${revision}:00:00Z`, summary: "", questions: [], approved: null, changes: [],
  steps: ids.map((id) => step(id, id === "S1" ? [] : ["S1"])),
  design: { parts: [{ id: "api", label: "Section route", kind: "route" }], links: [], machines: [] },
});
const PH = `<div data-mc-live="plan:ENT-7"></div>`;
const page = (inner: string) => kit.kitPage({ title: "ENT-7", body: `<section data-part="plan" data-ink="part:plan"><h2>The plan of action</h2>${inner}<p>Three steps.</p></section>` });
const stored = (doc: string, sid: string) => Object.fromEntries(fs.readdirSync(path.join(home, "docs", "legal", doc, "s", sid)).filter((f) => f.endsWith(".html")).map((f) => [f, createHash("sha1").update(fs.readFileSync(path.join(home, "docs", "legal", doc, "s", sid, f))).digest("hex")]));
const classes = (html: string) => [...html.matchAll(/data-ink="step:(S\d+)" class="pv-step bp-part st-([a-z-]+)"/g)].map((m) => `${m[1]}=${m[2]}`);

test("withLive fills only data-mc-live divs; collapseLive empties them and stamps the revision", () => {
  const html = `<div class="note">keep</div><div data-mc-live="plan:ENT-7" data-rev="2"></div><div data-mc-live="roadmap:EPIC-1"></div><p>after</p>`;
  const filled = kit.withLive(html, (r, i) => (r.kind === "plan" ? `<svg data-i="${i}" data-rev="${r.rev}"></svg>` : null));
  assert.equal(filled, html.replace(`data-rev="2"></div>`, `data-rev="2"><svg data-i="0" data-rev="2"></svg></div>`));
  assert.equal(kit.collapseLive(filled), html, "emptied back to exactly what was stored");
  assert.deepEqual(kit.liveRefs(html), [{ kind: "plan", key: "ENT-7", rev: 2 }, { kind: "roadmap", key: "EPIC-1", rev: null }]);
  assert.equal(kit.collapseLive(`<div data-mc-live="design:ENT-7"><svg/></div>`, () => 4), `<div data-mc-live="design:ENT-7" data-rev="4"></div>`);
  assert.equal(kit.collapseLive(`<div data-mc-live="plan:ENT-7" data-rev="1"></div>`, () => 3), `<div data-mc-live="plan:ENT-7" data-rev="3"></div>`);
});

test("the placeholders the write-up's facts write (192-2) are the ones read here", async () => {
  const { livePlaceholder } = await import("../framework-facts.ts");
  assert.deepEqual(kit.liveRefs(livePlaceholder("plan", "gh#226", 3) + livePlaceholder("design", "ENT-7", 1)), [{ kind: "plan", key: "gh#226", rev: 3 }, { kind: "design", key: "ENT-7", rev: 1 }]);
});

test("a page with a placeholder for a planned key shows the graph when served; the stored file never changes", () => {
  savePlan(plan(1, "proposed"));
  const { doc, section } = docs.appendSection("legal", { title: "ENT-7 write-up", chapter: "changes", html: page(PH), living: true, key: "ENT-7" });
  const v1 = docs.sectionHtml("legal", doc.id, section.id)!;
  assert.match(v1, /<div data-mc-live="plan:ENT-7" data-rev="1"><\/div>/, "stored empty, stamped with the plan's revision when written");
  const before = stored(doc.id, section.id);
  const served = live.expandLive(v1);
  assert.deepEqual(classes(served), ["S1=ready", "S2=waiting", "S3=waiting"]);
  assert.match(served, /Plan r1 · proposed · as it is now/);
  assert.match(served, /<p>Three steps\.<\/p>/, "the rest of the page as written");
  assert.deepEqual(stored(doc.id, section.id), before);
  assert.match(live.expandLive(`<div data-mc-live="plan:ENT-404"></div>`), /No plan for ENT-404 yet\./);
  assert.match(live.expandLive(`<div data-mc-live="design:ENT-7"></div>`), /data-ink="part:api"/);
});

test("when a box moves, the served section and its stamp move with it; the stored file still doesn't", () => {
  const { doc, section } = docs.appendSection("legal", { title: "ENT-7 moving", chapter: "changes", html: page(PH), living: true });
  const stamp0 = live.liveStamp("legal", doc.id)[section.id];
  assert.match(stamp0, /^[0-9a-f]{10}$/);
  const before = stored(doc.id, section.id);
  savePlan({ ...plan(1, "approved"), approved: { at: "2026-11-29T02:00:00Z", revision: 1, words: "go" } });
  const stamp1 = live.liveStamp("legal", doc.id)[section.id];
  assert.notEqual(stamp1, stamp0, "approving the plan changes the stamp");
  const c = readCrew("ENT-7");
  c.plan = { steps: { S1: { branch: "b", worktree: "/w", repo: "/r", base: "main", seats: {}, items: [{ key: "ENT-7", state: "building" }] } } } as never;
  saveCrew(c);
  assert.deepEqual(classes(live.expandLive(docs.sectionHtml("legal", doc.id, section.id)!)), ["S1=building", "S2=waiting", "S3=waiting"]);
  assert.notEqual(live.liveStamp("legal", doc.id)[section.id], stamp1, "a box changing state changes the stamp");
  assert.deepEqual(stored(doc.id, section.id), before);
  assert.equal(live.liveStamp("legal", doc.id)["nope"], undefined);
  const crewFile = path.join(home, "crew", "ENT-7.json"), good = fs.readFileSync(crewFile);
  fs.writeFileSync(crewFile, JSON.stringify({ key: "ENT-7", workers: [], log: [], plan: { steps: { S1: { items: [{ state: "in review" }] } } } }));
  assert.match(live.expandLive(PH), /The plan for ENT-7 can't be read: /, "a crew file it can't read shows why, and never breaks the page");
  assert.match(live.liveStamp("legal", doc.id)[section.id], /^[0-9a-f]{10}$/);
  fs.writeFileSync(crewFile, good);
});

test("an edit sends back the page as shown; what's stored is the empty placeholder, never the SVG", () => {
  const { doc, section } = docs.appendSection("legal", { title: "ENT-7 edited", chapter: "changes", html: page(PH), living: true });
  const shown = live.expandLive(docs.sectionHtml("legal", doc.id, section.id)!).replace("Three steps.", "Three steps, one building.");
  assert.match(shown, /<svg/);
  docs.editSection("legal", doc.id, section.id, shown);
  const v2 = docs.sectionHtml("legal", doc.id, section.id)!;
  assert.doesNotMatch(v2, /<svg|<figure/);
  assert.match(v2, /<div data-mc-live="plan:ENT-7" data-rev="1"><\/div><p>Three steps, one building\.<\/p>/);
  assert.equal(docs.readDoc("legal", doc.id)!.sections.find((s) => s.id === section.id)!.versions.at(-1)!.bytes, Buffer.byteLength(v2));
});

test("an older version draws the revision it was written against, as outlines, and says so", () => {
  const { doc, section } = docs.appendSection("legal", { title: "ENT-7 history", chapter: "changes", html: page(PH), living: true });
  savePlan({ ...plan(2, "proposed", ["S1", "S2", "S3", "S4"]) });
  docs.editSection("legal", doc.id, section.id, page(PH).replace("Three", "Four"));
  const [v1, v2] = [1, 2].map((n) => docs.sectionHtml("legal", doc.id, section.id, n)!);
  assert.match(v1, /data-rev="1"/);
  assert.match(v2, /data-rev="2"/);
  const old = live.expandLive(v1, false);
  assert.deepEqual(classes(old), ["S1=none", "S2=none", "S3=none"], "r1's three steps, no states");
  assert.doesNotMatch(old, />(Ready|Waiting|Building)</);
  assert.match(old, /Plan r1, as it was; step states aren't kept\./);
  assert.equal(classes(live.expandLive(v2)).length, 4, "the newest version: the plan now");
  assert.match(live.expandLive(`<div data-mc-live="plan:ENT-7" data-rev="9"></div>`, false), /Plan r9 for ENT-7 isn't kept\./);
});
