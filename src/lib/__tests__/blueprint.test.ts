// The master blueprint kept current (gh#261, docs/blueprint-stays-current.md §2.1, §2.3): the check
// against the code, the suggested part for a new file, the fold that makes the next version, and the
// pages it renders. A three-part app on made-up files.
import assert from "node:assert/strict";
import test from "node:test";
import { changedParts, changeLine, checkBlueprint, checkChange, derive, fold, hotFiles, knownOf, mergesOf, suggestPart, weekLine, whatOf, type Blueprint, type Facts } from "../blueprint.ts";
import { blueprintFindings } from "../plan-cli.ts";
import { MAP_ONLY, renderBlueprint } from "../blueprint-render.ts";
import { BP_CSS } from "../../../v2/src/lib/blueprint.ts";

const SRC: Record<string, string> = {
  "src/lib/store.ts": "export const x = 1;",
  "src/lib/loop.ts": 'import { x } from "./store.ts";\nexport type S = "queued" | "building";',
  "src/cli/ops.ts": 'import { x } from "../lib/store.ts";\nimport "../lib/loop.ts";\nconst cmds: Record<string, () => void> = {\n  start() {},\n  stop() {},\n};',
  "src/lib/__tests__/loop.test.ts": 'import "../loop.ts";',
};
const facts = (extra: Record<string, string> = {}, drop: string[] = []): Facts => {
  const src = { ...SRC, ...extra };
  for (const d of drop) delete src[d];
  const files = Object.keys(src).sort();
  const imports: Record<string, string[]> = {};
  for (const f of files) imports[f] = [...src[f].matchAll(/from "([^"]+)"|import "([^"]+)"/g)].map((m) => {
    const spec = m[1] ?? m[2], dir = f.split("/").slice(0, -1);
    for (const p of spec.split("/")) { if (p === "..") dir.pop(); else if (p !== ".") dir.push(p); }
    return dir.join("/");
  }).filter((x) => files.includes(x));
  return { commit: "abc1234", date: "2026-11-29", files, loc: Object.fromEntries(files.map((f) => [f, src[f].split("\n").length])), imports, source: (p) => src[p] ?? null, recent: {}, commands: 2 };
};
const part = (id: string, files: string[], tests: string[] = [], kind: Blueprint["parts"][number]["kind"] = "module") =>
  ({ id, label: id[0].toUpperCase() + id.slice(1), kind, what: `${id} does one job.`, rules: [], owns: [], files: files.map((path) => ({ path, loc: 1 })), tests, layer: "work" as const, at: [110, 222] as [number, number] });
const bp = (): Blueprint => ({
  name: "Test", about: "", version: 1, read_from: { repo: "r", branch: "main", commit: "000aaaa", date: "2026-11-28" },
  history: [{ version: 1, at: "2026-11-28", by: "gh#258", commit: "000aaaa", what: "First version." }],
  stats: {}, design: { parts: [], links: [], machines: [] },
  parts: [part("store", ["src/lib/store.ts"], [], "store"), part("loop", ["src/lib/loop.ts"], ["src/lib/__tests__/loop.test.ts"]), part("cli", ["src/cli/ops.ts"], [], "cli")],
  outside: [{ id: "github", label: "GitHub", kind: "external", what: "gh", at: [800, 126] }],
  links: [{ from: "cli", to: "loop", label: "runs", why: "ops agent", via: ["src/cli/ops.ts"] }, { from: "loop", to: "store", label: "writes", why: "crew", via: ["src/lib/loop.ts"] }],
  minor_links: [],
  machines: [{ of: "an item", source: "src/lib/loop.ts (S)", start: "queued", states: ["queued", "building"], moves: [{ from: "queued", to: "building", on: "its turn" }] }],
  epics: [{ n: 9, title: "An epic", short: "An epic", what: "x", on_main: "Nothing yet.", subs: [
    { n: 10, code: "9-1", title: "One", state: "open", parts: ["loop"], files: ["src/lib/loop.ts"] },
    { n: 11, code: "9-2", title: "Two", state: "open", parts: ["loop", "cli"], files: ["src/lib/loop.ts", "src/cli/ops.ts"] },
    { n: 12, code: "9-3", title: "Three", state: "open", parts: ["loop"], files: ["src/lib/loop.ts"] },
  ] }],
  loose_issues: [], hot_files: [],
});

test("a blueprint that matches the code says nothing; each mismatch is named", () => {
  assert.deepEqual(checkBlueprint(bp(), facts()), []);
  const found = checkBlueprint(bp(), facts({ "src/lib/new.ts": "" }, ["src/cli/ops.ts"]));
  assert.ok(found.includes("src/lib/new.ts is in no part"));
  assert.ok(found.includes("src/cli/ops.ts is in cli, but it isn't on main any more"));
  assert.ok(found.some((f) => f.startsWith("the link cli → loop is carried by src/cli/ops.ts, which isn't on main")));
  const b = bp(); b.links.push({ from: "loop", to: "nowhere", label: "x", why: "", via: [] }); b.machines[0].states.push("merged");
  const more = checkBlueprint(b, facts());
  assert.ok(more.includes("the link loop → nowhere names a part that isn't one"));
  assert.ok(more.includes('the machine "an item": src/lib/loop.ts no longer names the state "merged"'));
});

test("a new file gets the part its imports and importers sit in, as a suggestion", () => {
  const f = facts({ "src/lib/loop-git.ts": 'import "./loop.ts";\nimport { x } from "./store.ts";\nimport "./loop.ts";', "src/lib/loop-beat.ts": 'import "./loop-git.ts";' });
  const owner = new Map([["src/lib/loop.ts", "loop"], ["src/lib/store.ts", "store"], ["src/lib/loop-beat.ts", "loop"]]);
  assert.equal(suggestPart("src/lib/loop-git.ts", f.imports, owner)?.part, "loop");
  assert.equal(suggestPart("src/lib/alone.ts", f.imports, owner), null);
});

test("a fold refuses a source file in no part, naming the likely part; it never places one by itself", () => {
  const r = fold(bp(), { facts: facts({ "src/lib/loop-git.ts": 'import "./loop.ts";' }), at: "2026-11-29", by: "gh#261", what: "x" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.deepEqual(r.unplaced.map((u) => [u.file, u.suggest?.part]), [["src/lib/loop-git.ts", "loop"]]);
});

test("a fold makes the next version: files placed and dropped, a test by its name, a new part and link, the history line", () => {
  const f = facts({ "src/lib/loop-git.ts": 'import "./loop.ts";', "src/lib/__tests__/loop-git.test.ts": 'import "../loop-git.ts";', "src/lib/hub.ts": 'import "./loop.ts";' }, ["src/cli/ops.ts"]);
  const b = bp(); b.links = b.links.filter((l) => l.from !== "cli"); b.parts = b.parts.filter((p) => p.id !== "cli"); b.epics[0].subs[1].parts = ["loop"];
  const r = fold(b, { facts: f, at: "2026-11-29", by: ["gh#243", "gh#248"], prs: [303, 304], what: "The hub", assign: { "src/lib/loop-git.ts": "loop" },
    changes: [{ parts: [{ id: "hub", label: "Hub", kind: "ui", layer: "screens", what: "h", rules: [], owns: [] }], files: { "src/lib/hub.ts": "hub" }, links: { add: [{ from: "hub", to: "loop", label: "draws", why: "y", via: ["src/lib/hub.ts"] }] } }] });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.bp.version, 2);
  assert.equal(r.bp.read_from.commit, "abc1234");
  assert.deepEqual(r.bp.parts.find((p) => p.id === "loop")!.tests, ["src/lib/__tests__/loop-git.test.ts", "src/lib/__tests__/loop.test.ts"]);
  assert.deepEqual(r.added, { parts: ["hub"], files: ["src/lib/hub.ts", "src/lib/loop-git.ts", "src/lib/__tests__/loop-git.test.ts"], links: ["hub → loop"] });
  assert.deepEqual(r.bp.history.at(-1), { version: 2, at: "2026-11-29", by: ["gh#243", "gh#248"], commit: "abc1234", what: "The hub", prs: [303, 304], added: r.added, removed: r.removed });
  assert.deepEqual(checkBlueprint(derive(r.bp, f), f), []);
});

test("a fold refuses a new part that's already one, and a link to a part that isn't", () => {
  const r = fold(bp(), { facts: facts(), at: "2026-11-29", by: "gh#1", what: "x", changes: [{ parts: [{ id: "loop", label: "L", kind: "module", layer: "work", what: "", rules: [], owns: [] }], links: { add: [{ from: "loop", to: "ghost", label: "x", why: "", via: [] }] } }] });
  assert.equal(r.ok, false);
  if (!r.ok) assert.deepEqual(r.problems, ["the new part loop is already a part", "the link loop → ghost names a part that isn't one"]);
});

test("derived: stats, the design in #174's shape, touched-by, and hot files from open sub-issues", () => {
  const d = derive(bp(), facts());
  assert.deepEqual([d.stats.parts, d.stats.source_files, d.stats.test_files, d.stats.links, d.stats.ops_commands, d.stats.open_sub_issues], [3, 3, 1, 2, 2, 3]);
  assert.deepEqual(d.design.parts.map((p) => p.id), ["store", "loop", "cli", "github"]);
  assert.deepEqual(d.parts.find((p) => p.id === "loop")!.touched_by!.map((t) => t.code), ["9-1", "9-2", "9-3"]);
  assert.deepEqual(hotFiles(d, facts()).map((h) => [h.path, h.subs.length]), [["src/lib/loop.ts", 3]]);
});

test("the pages carry the version, its history and every part", () => {
  const r = fold(bp(), { facts: facts({ "src/lib/x.ts": "" }), at: "2026-11-29", by: "gh#261", what: "Placed x", assign: { "src/lib/x.ts": "store" } });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const { html, md } = renderBlueprint(derive(r.bp, facts({ "src/lib/x.ts": "" })));
  assert.match(html, /<title>Mission Control Blueprint<\/title>/);
  assert.match(html, /v2 · main @ abc1234/);
  assert.match(html, /Placed x/);
  for (const p of ["Store", "Loop", "Cli"]) assert.ok(html.includes(`aria-label="${p}"`), p);
  assert.match(md, /- \*\*v2\*\* · 2026-11-29 · gh#261 · `abc1234`: Placed x/);
});

test("a proposed change is checked against the blueprint: parts, files and links that don't fit are named, by rule", () => {
  const known = knownOf(bp());
  assert.deepEqual(checkChange(undefined, known), []);
  assert.deepEqual(checkChange({ files: { "src/lib/hub.ts": "loop" }, links: { add: [{ from: "loop", to: "github", label: "reads", why: "", via: [] }] } }, known), []);
  assert.deepEqual(checkChange({ parts: [{ id: "loop", label: "L", kind: "ui", layer: "work", what: "", rules: [], owns: [] }], files: { "src/lib/loop.ts": "loop", "docs/x.md": "loop", "src/lib/a.ts": "ghost" }, moves: { "src/lib/b.ts": "loop" }, links: { drop: [{ from: "ghost", to: "loop" }] } }, known), [
    "B-PART: the new part loop is already a part",
    "B-FILE: src/lib/loop.ts already has a part: move it with moves, not files",
    "B-FILE: docs/x.md isn't under src/lib, src/cli, v2/src",
    "B-PART: src/lib/a.ts goes to ghost, which isn't a part",
    "B-FILE: src/lib/b.ts has no part to move from: place it with files",
    "B-LINK: the link ghost → loop names a part that isn't one",
  ]);
  assert.match(checkChange({ parts: [{ id: "Hub" }] }, known)[0], /^B-SHAPE: parts isn't a list/);
  assert.match(checkChange("x", null)[0], /^B-SHAPE/);
});

test("only Mission Control's issues change its blueprint; a gh#N plan's change is checked when proposed", () => {
  const io = { blueprint: () => knownOf(bp()) };
  assert.deepEqual(blueprintFindings("ENTAPPS-9", { files: {} }, io).map((f) => f.rule), ["B-REPO"]);
  assert.deepEqual(blueprintFindings("gh#42", { files: { "src/lib/x.ts": "ghost" } }, io), [{ rule: "B-PART", level: "error", text: "src/lib/x.ts goes to ghost, which isn't a part" }]);
  assert.deepEqual(blueprintFindings("gh#42", undefined, io), []);
});

test("merges are read from git's first-parent merge log, oldest first, each with the issue its branch names", () => {
  const log = "bbbbbbb1\tMerge pull request #332 from me/issue/310-map-header\naaaaaaa1\tMerge pull request #313 from me/issue/193-auto\ncccc\tMerge branch 'x'\ndddd\tMerge pull request #9 from me/fix/thing";
  assert.deepEqual(mergesOf(log), [{ sha: "dddd", pr: 9, issue: null }, { sha: "aaaaaaa", pr: 313, issue: 193 }, { sha: "bbbbbbb", pr: 332, issue: 310 }]);
});

test("the history line and the plan card's line say what a change adds, in counts", () => {
  assert.equal(whatOf(["gh#243", "gh#248"], { parts: ["workshop"], files: ["a", "b"], links: ["x"] }, { parts: [], files: ["c"], links: [] }), "gh#243, gh#248: new part workshop; 2 files placed; 1 link added; 1 file gone.");
  assert.equal(whatOf(["gh#1"], { parts: [], files: [], links: [] }, { parts: [], files: [], links: [] }), "gh#1: nothing in the architecture changed.");
  assert.equal(changeLine({ parts: [{ id: "w", label: "Workshops", kind: "ui", layer: "screens", what: "", rules: [], owns: [] }], files: { a: "w", b: "w" }, links: { add: [{ from: "w", to: "x", label: "", why: "", via: [] }] } }), "Blueprint: +1 part (Workshops), 2 files, +1 link");
  assert.equal(changeLine({}), "Blueprint: no change");
});

test("each version's changed parts, the week's architecture line, and the board's files checked", () => {
  const f = facts({ "src/lib/hub.ts": 'import "./loop.ts";' });
  const r = fold(bp(), { facts: f, at: "2026-12-02", by: "gh#300", what: "The hub", changes: [{ parts: [{ id: "hub", label: "Hub", kind: "ui", layer: "screens", what: "h", rules: [], owns: [] }], files: { "src/lib/hub.ts": "hub" }, links: { add: [{ from: "hub", to: "loop", label: "reads", why: "", via: ["src/lib/hub.ts"] }] } }] });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(changedParts(r.bp), { 1: [], 2: ["hub", "loop"] });
  assert.deepEqual(weekLine(r.bp, "2026-11-29", "2026-12-05"), { head: "Architecture: v1 → v2. new part hub; 1 file placed; 1 link added.", versions: [{ version: 2, at: "2026-12-02", what: "The hub" }] });
  assert.equal(weekLine(r.bp, "2026-12-06", "2026-12-12"), null);
  const b = { ...bp(), board: ["src/cli/ops.ts", "src/lib/gone.ts"] };
  assert.deepEqual(checkBlueprint(b, facts()), ["the hot-file board names src/lib/gone.ts, which is in no part"]);
});

test("the page has the History, newest first, and Changed since for every older version", () => {
  const f = facts({ "src/lib/x.ts": "" });
  const r = fold(bp(), { facts: f, at: "2026-11-30", by: ["gh#1", "gh#2"], prs: [41, 42], what: "Placed x", assign: { "src/lib/x.ts": "store" } });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const { html, md } = renderBlueprint(derive({ ...r.bp, board: ["src/cli/ops.ts"] }, f));
  assert.match(html, /<section id="history">/);
  assert.ok(html.indexOf('<li id="v2">') < html.indexOf('<li id="v1">'), "newest first");
  assert.match(html, /<span>gh#1, gh#2<\/span><span>2 PRs: <a href="https:\/\/github.com\/lkhau-hadrian\/ops-journal\/pull\/41">#41<\/a>/);
  assert.match(html, /<span class="add">\+ 1 file<\/span>/);
  assert.match(html, /data-since="1"/);
  assert.ok(!html.includes('data-since="2"'), "no button for the newest");
  assert.match(md, /## History\n\nNewest first[^\n]*\n\n- \*\*v2\*\* · 2026-11-30 · gh#1, gh#2 · `abc1234` · PRs #41 #42: Placed x/);
});

test("the page is drawn in #272's blueprint look: its BP_CSS inlined as it is, and only the map's own notation styled here", () => {
  const b = bp(); b.machines[0].moves.push({ from: "building", to: "queued", on: "sent back" });
  const { html } = renderBlueprint(derive(b, facts()));
  assert.ok(html.includes(BP_CSS), "#272's rules, verbatim");
  assert.match(html, /class="bp-wire back"/);
  const css = html.slice(html.indexOf("<style>") + 7, html.indexOf("</style>")).replace(BP_CSS, "");
  const mine = new RegExp(`\\.(${MAP_ONLY.join("|")})\\b|#edges|\\[data-id\\]`);
  for (const [, head] of css.matchAll(/([^{}]+)\{/g)) if (/\.bp-/.test(head)) assert.match(head, mine, `a rule of its own on #272's classes: ${head.trim()}`);
  const drawn = [...html.matchAll(/<svg[\s\S]*?<\/svg>/g)].flatMap((m) => [...m[0].matchAll(/class="([^"$]+)"/g)].flatMap((c) => c[1].split(/\s+/)));
  const ok = (c: string) => /^(bp-|st-|is-)/.test(c) || ["lit", "back", "new"].includes(c) || (MAP_ONLY as readonly string[]).includes(c); // #272's modifiers on a part or wire
  assert.deepEqual([...new Set(drawn.filter((c) => !ok(c)))], []);
  assert.ok(drawn.includes("bp-part") && drawn.includes("is-thing") && drawn.includes("bp-wire"));
});
