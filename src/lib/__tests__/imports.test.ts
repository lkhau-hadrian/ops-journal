// The import graph at a commit (gh#363): a seeded repo of TypeScript and Go whose edges are known
// exactly, path aliases (@/, @v2/) included; read from the sha, never the work tree; cached per sha.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-imports-"));
process.env.OPS_HOME = path.join(HOME, ".ops");
const { crossFolder, goImports, importGraph, importsCacheDir } = await import("../imports.ts");

const REPO = path.join(HOME, "seed"), OPS = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
const git = (...a: string[]) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8" }).trim();
const write = (files: Record<string, string>) => { for (const [f, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(REPO, f)), { recursive: true }); fs.writeFileSync(path.join(REPO, f), s); } };
const commit = (m: string) => { git("add", "-A"); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", m); return git("rev-parse", "HEAD"); };

fs.mkdirSync(REPO);
git("init", "-q");
write({
  "tsconfig.json": `{\n  // comments and a trailing comma, as tsconfigs are written\n  "compilerOptions": { "paths": { "@/*": ["./src/*"], }, },\n}\n`,
  "v2/tsconfig.json": `{ "extends": "../tsconfig.json", "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["../src/*"], "@v2/*": ["./src/*"] } } }`,
  "src/lib/a.ts": `import { b } from "./b.ts";\nimport type { T } from "@/lib/types";\nexport * from "../util";\n// import "./ghost";\nconst s = "import x from './ghost'";\nimport fs from "node:fs";\nimport "./styles.css";\n`,
  "src/lib/b.ts": `export const b = 1;\nexport async function c() { return import("./c"); }\n`,
  "src/lib/c.tsx": `export { y } from "../../v2/src/comp/y.js";\n`,
  "src/lib/types.ts": `export type T = string;\n`,
  "src/lib/styles.css": `a {}\n`,
  "src/util/index.ts": `export const u = 1;\n`,
  "v2/src/page.tsx": `import { b } from "@/lib/b";\nimport { x } from "@v2/comp/x";\nimport React from "react";\n`,
  "v2/src/comp/x.ts": `export { y } from "./y.js";\nexport const x = 1;\n`,
  "v2/src/comp/y.ts": `export const y = 1;\n`,
  "go.mod": `module example.com/seed\n\ngo 1.22\n`,
  "cmd/app/main.go": `package main\n\n// import "example.com/seed/ghost"\nimport (\n\t"fmt"\n\ts "example.com/seed/internal/store"\n\t_ "example.com/seed/pkg/util" // side effects\n)\n\nfunc main() { fmt.Println(s.X, "import \\"example.com/seed/ghost\\"") }\n`,
  "internal/store/store.go": `package store\n\nimport "example.com/seed/pkg/util"\n\nvar X = util.U\n`,
  "internal/store/db.go": `package store\n`,
  "internal/store/store_test.go": `package store\n\nimport (\n\t"testing"\n\t"example.com/seed/cmd/app"\n)\n\nfunc TestX(t *testing.T) {}\n`,
  "pkg/util/util.go": `package util\n\nconst U = 1\n`,
});
const SHA1 = commit("seed");

const FIRST = [
  ["cmd/app/main.go", "internal/store/db.go"],
  ["cmd/app/main.go", "internal/store/store.go"],
  ["cmd/app/main.go", "pkg/util/util.go"],
  ["internal/store/store.go", "pkg/util/util.go"],
  ["internal/store/store_test.go", "cmd/app/main.go"],
  ["src/lib/a.ts", "src/lib/b.ts"],
  ["src/lib/a.ts", "src/lib/types.ts"],
  ["src/lib/a.ts", "src/util/index.ts"],
  ["src/lib/b.ts", "src/lib/c.tsx"],
  ["src/lib/c.tsx", "v2/src/comp/y.ts"],
  ["v2/src/comp/x.ts", "v2/src/comp/y.ts"],
  ["v2/src/page.tsx", "src/lib/b.ts"],
  ["v2/src/page.tsx", "v2/src/comp/x.ts"],
].map(([from, to]) => ({ from, to }));

test("a seeded repo's edges are exact: relative, @/ and @v2/ aliases, export from, import(), .js for .ts, folder index, Go packages", () => {
  const g = importGraph(REPO, SHA1);
  assert.equal(g.sha, SHA1);
  assert.deepEqual(g.files, ["cmd/app/main.go", "internal/store/db.go", "internal/store/store.go", "internal/store/store_test.go", "pkg/util/util.go", "src/lib/a.ts", "src/lib/b.ts", "src/lib/c.tsx", "src/lib/types.ts", "src/util/index.ts", "v2/src/comp/x.ts", "v2/src/comp/y.ts", "v2/src/page.tsx"]);
  assert.deepEqual(g.edges, FIRST, "no comments, strings, packages or CSS; a test file is a source, never a package's target");
});

test("read at the sha, never the work tree; each sha cached on its own", () => {
  write({ "src/lib/types.ts": `import "./b";\n` });
  fs.rmSync(path.join(REPO, "src/util"), { recursive: true });
  const status = git("status", "--porcelain");
  assert.deepEqual(importGraph(REPO, SHA1).edges, FIRST, "uncommitted changes aren't read");
  assert.equal(git("status", "--porcelain"), status, "the work tree is left as it was");
  const SHA2 = commit("types imports b; util goes");
  assert.equal(fs.existsSync(path.join(importsCacheDir(), `${SHA1}.json`)), true);
  const g1 = importGraph(REPO, SHA1), g2 = importGraph(REPO);
  assert.deepEqual([g1.cached, g2.cached, g2.sha], [true, false, SHA2]);
  assert.deepEqual(g2.edges, [...FIRST.filter((e) => e.to !== "src/util/index.ts"), { from: "src/lib/types.ts", to: "src/lib/b.ts" }].sort((a, b) => (a.from + "\0" + a.to < b.from + "\0" + b.to ? -1 : 1)));
  assert.equal(importGraph(REPO, "HEAD~1").cached, true, "a ref is cached by the sha it names");
});

test("Go imports: single, grouped, aliased, dot and blank; nothing from comments or the body", () => {
  assert.deepEqual(goImports(`package x\n/* import "no" */\nimport "a"\nimport b "b/c"\nimport (\n\t. "d"\n\t_ "e" // "no"\n)\nfunc f() { _ = "import \\"no\\"" }\nimport "no"\n`), ["a", "b/c", "d", "e"]);
});

test("cross-folder edges: per folder pair, most first, then by name", () => {
  assert.deepEqual(crossFolder(FIRST).slice(0, 2), [{ from: "cmd/app", to: "internal/store", n: 2 }, { from: "cmd/app", to: "pkg/util", n: 1 }]);
});

test("ops imports prints the counts and the top cross-folder edges; a bad sha is refused", () => {
  const run = (...a: string[]) => execFileSync("node", ["--no-warnings", OPS, "imports", ...a], { encoding: "utf8", env: { ...process.env, HOME, OPS_HOME: process.env.OPS_HOME }, cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  const o = run(".", "--sha", SHA1, "--top", "2");
  assert.match(o, new RegExp(`at ${SHA1.slice(0, 12)}: 13 files \\(8 TypeScript/JS, 5 Go\\), 13 edges, 9 across folders; cached in \\d+ ms`));
  assert.match(o, /^top 2 of 8 cross-folder edges:\n {5}2 {2}cmd\/app → internal\/store\n {5}1 {2}cmd\/app → pkg\/util$/m);
  assert.deepEqual(JSON.parse(run(REPO, "--sha", SHA1, "--json")).edges, FIRST);
  assert.throws(() => run(".", "--sha", "nope"), /can't read .* at nope/);
});
