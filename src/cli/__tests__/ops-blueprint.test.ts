// `ops blueprint fold` through the real `ops` (gh#261, docs/blueprint-stays-current.md §2.3): a scratch
// repo whose merged PR's plan adds a part and two files. The fold takes the plan's change, names the
// issue and the PR, and takes it in once; a file nobody placed is refused with its likely part.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-blueprint-cli-")), OPS_HOME = path.join(HOME, ".ops"), REPO = path.join(HOME, "mc"), OPS = path.join(import.meta.dirname, "..", "ops.ts");
const git = (...a: string[]) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (f: string, s: string) => { fs.mkdirSync(path.dirname(path.join(REPO, f)), { recursive: true }); fs.writeFileSync(path.join(REPO, f), s); };
const run = (...args: string[]) => {
  try { return { code: 0, out: execFileSync("node", ["--no-warnings", OPS, "blueprint", ...args, "--repo", REPO, "--offline"], { encoding: "utf8", env: { ...process.env, HOME, OPS_HOME, OPS_SEAT: "", OPS_ROLE: "" }, cwd: HOME, stdio: ["ignore", "pipe", "pipe"] }), err: "" }; }
  catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: x.stdout, err: x.stderr }; }
};
const merge = (n: number, pr: number, files: Record<string, string>) => {
  git("checkout", "-q", "-b", `issue/${n}-x`);
  for (const [f, s] of Object.entries(files)) put(f, s);
  git("add", "-A"); git("commit", "-q", "-m", `#${n}`); git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", `issue/${n}-x`, "-m", `Merge pull request #${pr} from o/issue/${n}-x`);
};

fs.mkdirSync(REPO, { recursive: true });
execFileSync("git", ["init", "-q", "-b", "main", REPO]);
git("config", "user.email", "t@t"); git("config", "user.name", "t");
put("src/lib/store.ts", "export const x = 1;\n");
put("src/lib/loop.ts", 'import { x } from "./store.ts";\nexport const y = x;\n');
git("add", "-A"); git("commit", "-q", "-m", "code");
const part = (id: string, kind: string, files: string[]) => ({ id, label: id, kind, layer: "work", at: [110, 222], what: `${id}.`, rules: [], owns: [], files: files.map((p) => ({ path: p, loc: 2 })), tests: [] });
put("docs/blueprint/blueprint.json", JSON.stringify({
  name: "t", about: "", version: 1, read_from: { repo: "t", branch: "main", commit: git("rev-parse", "--short", "HEAD"), date: "2026-11-29" },
  history: [{ version: 1, at: "2026-11-29", by: "gh#1", commit: git("rev-parse", "--short", "HEAD"), what: "First." }], stats: {}, design: { parts: [], links: [], machines: [] },
  parts: [part("store", "store", ["src/lib/store.ts"]), part("loop", "module", ["src/lib/loop.ts"])], outside: [],
  links: [{ from: "loop", to: "store", label: "writes", why: "w", via: ["src/lib/loop.ts"] }], minor_links: [], machines: [], epics: [], loose_issues: [], hot_files: [],
}));
git("add", "-A"); git("commit", "-q", "-m", "blueprint v1");
merge(42, 7, { "src/lib/hub.ts": 'import { y } from "./loop.ts";\nexport const h = y;\n', "src/lib/hub-read.ts": 'import { h } from "./hub.ts";\nexport const r = h;\n' });
fs.mkdirSync(path.join(OPS_HOME, "plans"), { recursive: true });
fs.writeFileSync(path.join(OPS_HOME, "plans", "GH_42.json"), JSON.stringify({ key: "gh#42", revision: 2, status: "approved", steps: [], design: { parts: [], links: [], machines: [] }, blueprint: {
  why: "The hub",
  parts: [{ id: "hub", label: "Hub", kind: "ui", layer: "screens", what: "The hub.", rules: [], owns: [] }],
  files: { "src/lib/hub.ts": "hub", "src/lib/hub-read.ts": "hub", "src/lib/never-made.ts": "hub" },
  links: { add: [{ from: "hub", to: "loop", label: "reads", why: "r", via: ["src/lib/hub.ts"] }] },
} }));

test("a fold takes the merged issue's plan change: the next version names the issue and the PR, with the part, files and link it added", () => {
  const r = run("fold");
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(r.out);
  assert.deepEqual([j.version, j.prs, j.took, j.skipped], [2, [7], ["plan:gh#42:r2"], ["src/lib/never-made.ts"]]);
  assert.deepEqual(j.added, { parts: ["hub"], files: ["src/lib/hub.ts", "src/lib/hub-read.ts"], links: ["hub → loop"] });
  const bp = JSON.parse(fs.readFileSync(path.join(REPO, "docs/blueprint/blueprint.json"), "utf8"));
  assert.deepEqual(bp.history.at(-1).by, "gh#42");
  assert.equal(bp.history.at(-1).what, "gh#42: new part hub; 2 files placed; 1 link added.");
  assert.match(fs.readFileSync(path.join(REPO, "docs/blueprint/blueprint.html"), "utf8"), /gh#42: new part hub/);
  git("add", "-A"); git("commit", "-q", "-m", "blueprint v2");
  assert.equal(JSON.parse(run("check").out).ok, true);
});

test("the same plan is never folded twice, and a file no plan placed is refused with its likely part", () => {
  assert.match(run("fold").err, /nothing has merged since v2/);
  merge(43, 8, { "src/lib/extra.ts": 'import { y } from "./loop.ts";\nexport const e = y;\n' });
  const r = run("fold");
  assert.equal(r.code, 1);
  assert.match(r.err, /src\/lib\/extra\.ts is in no part: most likely loop .*--assign src\/lib\/extra\.ts=loop/);
  const ok = JSON.parse(run("fold", "--assign", "src/lib/extra.ts=loop").out);
  assert.deepEqual([ok.version, ok.took, ok.prs, ok.added.files], [3, [], [8], ["src/lib/extra.ts"]]);
});
