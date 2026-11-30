// The blueprint at C4 levels (gh#373): the levels hold together, the parts' links are checked against
// the import graph at the blueprint's commit both ways (a seeded repo: a drawn link no import backs, an
// import across parts no link draws), and each level is drawn as the template draws, a few boxes at a time.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-c4-"));
process.env.OPS_HOME = path.join(HOME, ".ops");
const { c4Views, checkC4, crossings, importCheck } = await import("../blueprint-c4.ts");
const { fold } = await import("../blueprint.ts");
const { run, Refused } = await import("../blueprint-cli.ts");
const { labelBox } = await import("../../../v2/src/lib/plan-layout.ts");
type Blueprint = import("../blueprint.ts").Blueprint;

const REPO = path.join(HOME, "seed");
const git = (...a: string[]) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8" }).trim();
const write = (files: Record<string, string>) => { for (const [f, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(REPO, f)), { recursive: true }); fs.writeFileSync(path.join(REPO, f), s); } };
fs.mkdirSync(REPO);
git("init", "-q");
write({
  "src/lib/store.ts": "export const x = 1;\n",
  "src/lib/loop.ts": 'import { x } from "./store.ts";\nexport const y = x;\n',
  "src/cli/ops.ts": 'import { y } from "../lib/loop.ts";\nconst cmds: Record<string, () => void> = {\n  start() {},\n};\n',
  "src/lib/hub.ts": 'import { x } from "./store.ts";\nexport const h = x;\n',
  "src/lib/hub-view.ts": 'import { x } from "./store.ts";\nimport { h } from "./hub.ts";\nexport const v = [x, h];\n',
  "src/lib/__tests__/hub.test.ts": 'import { y } from "../loop.ts";\n',
});
git("add", "-A"); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed");
const SHA = git("rev-parse", "--short", "HEAD");

const part = (id: string, files: string[], container?: string, tests: string[] = []) =>
  ({ id, label: id[0].toUpperCase() + id.slice(1), kind: "module" as const, what: `${id}.`, rules: [], owns: [], files: files.map((p) => ({ path: p, loc: 1 })), tests, layer: "work" as const, ...(container ? { container } : {}) });
const link = (from: string, to: string, label = "uses") => ({ from, to, label, why: "", via: [] as string[] });
/** Four parts in two containers. Drawn: cli → loop and loop → store (both imported), store → cli (no import). Not drawn: hub → store (two imports). */
const seeded = (): Blueprint => ({
  name: "Seed", about: "", version: 1, read_from: { repo: "r", branch: "main", commit: SHA, date: "2026-11-29" },
  history: [{ version: 1, at: "2026-11-29", by: "gh#1", commit: SHA, what: "First." }], stats: {}, design: { parts: [], links: [], machines: [] },
  parts: [part("store", ["src/lib/store.ts"], "data"), part("loop", ["src/lib/loop.ts"], "proc"), part("cli", ["src/cli/ops.ts"], "proc"), part("hub", ["src/lib/hub.ts", "src/lib/hub-view.ts"], "proc", ["src/lib/__tests__/hub.test.ts"])],
  outside: [{ id: "github", label: "GitHub", kind: "external", what: "gh" }],
  links: [link("cli", "loop", "runs"), link("loop", "store", "writes"), link("store", "cli", "calls"), link("cli", "github", "reads")],
  minor_links: [], machines: [], epics: [], loose_issues: [], hot_files: [],
  context: { system: { id: "mc", label: "Seed", line: "a test", what: "x" }, people: [{ id: "you", label: "You", line: "uses it", what: "x" }], systems: [{ id: "github", label: "GitHub", line: "gh", what: "x" }],
    links: [{ from: "you", to: "mc", label: "uses", why: "", via: [] }, { from: "mc", to: "github", label: "reads", why: "", via: ["src/cli/ops.ts"] }] },
  containers: [{ id: "proc", label: "The process", line: "runs", what: "x", runs: "node" }, { id: "data", label: "The files", line: "keeps", what: "x", runs: "disk" }],
  container_links: [{ from: "proc", to: "data", label: "writes", why: "", via: ["src/lib/loop.ts"] }, { from: "data", to: "proc", label: "calls", why: "", via: [] }],
});
const writeBp = (bp: Blueprint) => { fs.mkdirSync(path.join(REPO, "docs/blueprint"), { recursive: true }); fs.writeFileSync(path.join(REPO, "docs/blueprint/blueprint.json"), JSON.stringify(bp)); };
const check = () => run("check", { repo: REPO, by: [], prs: [], assign: [], change: [], offline: true, dry: true }, REPO) as { ok: true; links: { between_parts: number; backed: number; imports: number }; in_code_not_drawn: { from: string; to: string; imports: number; first: string }[] };

test("ops blueprint check, both ways: a drawn link no import backs is refused; imports across parts no link draws are listed with their counts", () => {
  writeBp(seeded());
  assert.throws(check, (e: Error) => {
    assert.ok(e instanceof Refused);
    assert.match(e.message, /the link store → cli \(calls\) is drawn but not in the code: no file of store imports one of cli/);
    assert.match(e.message, /1 pairs of parts import each other with no link drawn \(2 imports at [0-9a-f]{7}\)/);
    assert.match(e.message, /\n {3}2 {2}hub → store, in the code but not drawn \(src\/lib\/hub-view\.ts → src\/lib\/store\.ts\)/);
    return true;
  });
  const fixed = seeded(); fixed.links = fixed.links.filter((l) => l.from !== "store");
  writeBp(fixed);
  const r = check();
  assert.equal(r.ok, true);
  assert.deepEqual(r.links, { between_parts: 2, backed: 2, imports: 2 }); // the GitHub link isn't between parts, so isn't checked
  assert.deepEqual(r.in_code_not_drawn, [{ from: "hub", to: "store", imports: 2, first: "src/lib/hub-view.ts → src/lib/store.ts" }]);
});

test("a link's strength is its import count, one way only; a test's imports and an intra-part import don't count", () => {
  const edges = [{ from: "src/lib/hub.ts", to: "src/lib/store.ts" }, { from: "src/lib/hub-view.ts", to: "src/lib/store.ts" }, { from: "src/lib/hub-view.ts", to: "src/lib/hub.ts" },
    { from: "src/lib/__tests__/hub.test.ts", to: "src/lib/loop.ts" }, { from: "src/cli/ops.ts", to: "src/lib/loop.ts" }];
  assert.deepEqual(crossings(seeded(), edges).map((c) => [c.from, c.to, c.imports]), [["hub", "store", 2], ["cli", "loop", 1]]);
  const b = seeded(); b.links.push(link("store", "hub"));
  const ic = importCheck(b, edges);
  assert.deepEqual(ic.strength, { "cli>loop": 1, "loop>store": 0, "store>cli": 0, "store>hub": 0 });
  assert.deepEqual(ic.unbacked.find((u) => u.from === "store" && u.to === "hub"), { from: "store", to: "hub", label: "uses", back: 2 });
});

test("the levels hold together: every part in a container that is one, every crossing drawn between containers, every container holding a part", () => {
  const have = new Set(["src/lib/store.ts", "src/lib/loop.ts", "src/cli/ops.ts", "src/lib/hub.ts", "src/lib/hub-view.ts"]);
  assert.deepEqual(checkC4(seeded(), have), []);
  const b = seeded();
  delete b.parts[3].container; b.parts[2].container = "nowhere";
  b.containers!.push({ id: "idle", label: "Idle", line: "", what: "", runs: "" });
  b.container_links = b.container_links!.filter((l) => l.from !== "proc");
  b.context!.links.push({ from: "mc", to: "jira", label: "reads", why: "", via: ["src/lib/gone.ts"] });
  assert.deepEqual(checkC4(b, have), [
    "the part cli is in nowhere, which isn't a container",
    "the part hub names no container",
    "the container idle holds no part",
    "the link loop → store runs from proc to data, and no container link does",
    "the context link mc → jira names one that isn't there",
  ]);
  const c = seeded(); c.container_links![0].via = ["src/lib/hub.ts", "src/lib/gone.ts"]; c.parts[3].container = "data";
  assert.ok(checkC4(c, have).includes("the container link proc → data is carried by src/lib/gone.ts, which isn't on main"));
  assert.deepEqual(checkC4({ ...seeded(), containers: undefined }, have), [], "a blueprint before C4 isn't checked for it");
});

test("a fold takes the C4 change in: containers, each part's container, container links added and dropped, links dropped, in the history line", () => {
  const b = seeded(); delete b.containers; delete b.container_links; for (const p of b.parts) delete p.container;
  const files = ["src/cli/ops.ts", "src/lib/__tests__/hub.test.ts", "src/lib/hub-view.ts", "src/lib/hub.ts", "src/lib/loop.ts", "src/lib/store.ts"];
  const facts = { commit: "bbb2222", date: "2026-11-30", files, loc: {}, imports: {}, source: () => null, recent: {}, commands: 1 };
  const s = seeded();
  const r = fold(b, { facts, at: "2026-11-30", by: "gh#373", what: "", changes: [{ containers: s.containers, homes: Object.fromEntries(s.parts.map((p) => [p.id, p.container!])), container_links: { add: s.container_links }, links: { drop: [{ from: "store", to: "cli" }] } }] });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.bp.parts.map((p) => p.container), ["data", "proc", "proc", "proc"]);
  assert.deepEqual(r.bp.history.at(-1)!.removed!.links, ["store → cli"]);
  assert.deepEqual(r.bp.history.at(-1)!.added!.containers, ["proc", "data"]);
  assert.equal(r.bp.history.at(-1)!.what, "gh#373: 2 containers drawn; 2 links added; 1 link dropped.");
  const again = fold(r.bp, { facts, at: "2026-11-30", by: "gh#373", what: "x", changes: [{ containers: [s.containers![0]], homes: { ghost: "proc" } }] });
  assert.equal(again.ok, false);
  if (!again.ok) assert.deepEqual(again.problems, ["the new container proc is already one", "ghost is given a container, but it isn't a part"]);
});

test("the picture, a level at a time: context, containers, then each container's parts, each a click down; before C4, one view of every part", () => {
  const vs = c4Views(seeded());
  assert.deepEqual(vs.map((v) => [v.id, v.level, v.up ?? null, v.boxes.map((b) => b.id)]), [
    ["context", 1, null, ["you", "mc", "github"]],
    ["containers", 2, "context", ["proc", "data"]],
    ["c:proc", 3, "containers", ["loop", "cli", "hub"]],
    ["c:data", 3, "containers", ["store"]],
  ]);
  assert.equal(vs[0].boxes.find((b) => b.id === "mc")!.down, "containers");
  assert.equal(vs[1].boxes[0].down, "c:proc");
  assert.equal(vs[2].boxes[1].down, "p:cli");
  assert.deepEqual(vs[2].laid.edges.map((e) => `${e.from}>${e.to}`), ["cli>loop"]);
  assert.deepEqual(c4Views({ ...seeded(), containers: undefined }).map((v) => [v.id, v.boxes.length]), [["parts", 4]]);
});

test("Mission Control's own blueprint: every level as plain as the template (8 boxes at most at level 1, 7 below), no label on a box or another label", () => {
  const bp = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../../../docs/blueprint/blueprint.json"), "utf8")) as Blueprint;
  if (!bp.containers) return; // before v6
  const hits = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const v of c4Views(bp)) {
    assert.ok(v.boxes.length <= (v.level === 1 ? 8 : 7), `${v.id}: ${v.boxes.length} boxes`);
    const labels = v.laid.edges.map((e) => labelBox(e)).filter((r): r is NonNullable<typeof r> => !!r);
    for (const [i, r] of labels.entries()) {
      for (const b of v.laid.boxes) assert.ok(!hits(r, b), `${v.id}: a label on ${b.id}`);
      for (const q of labels.slice(i + 1)) assert.ok(!hits(r, q), `${v.id}: two labels overlap`);
    }
  }
});
