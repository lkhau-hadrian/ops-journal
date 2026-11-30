// `ops pr gate` through the real `ops` (gh#364): a scratch repo and a PR with a planted duplicate and a planted dead
// export, its numbers exact, open and then merged. gh is a fake on PATH: nothing real is read or posted.
// Dead exports come from the import graph (imports.ts), cached under the scratch OPS_HOME.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-pr-gate-cli-")), REPO = path.join(HOME, "mc"), BIN = path.join(HOME, "bin"), OPS = path.join(import.meta.dirname, "..", "ops.ts");
const git = (...a: string[]) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (f: string, s: string) => { fs.mkdirSync(path.dirname(path.join(REPO, f)), { recursive: true }); fs.writeFileSync(path.join(REPO, f), s); };
const pr = (o: object) => fs.writeFileSync(path.join(HOME, "pr.json"), JSON.stringify({ number: 7, url: "https://example.test/pr/7", body: "Why this PR.", baseRefName: "main", ...o }));
const run = (...args: string[]) => {
  try { return { code: 0, out: execFileSync("node", ["--no-warnings", OPS, "pr", "gate", "7", "--repo", REPO, ...args], { encoding: "utf8", env: { ...process.env, HOME, OPS_HOME: path.join(HOME, ".ops"), PATH: `${BIN}:${process.env.PATH}` }, cwd: HOME, stdio: ["ignore", "pipe", "pipe"] }), err: "" }; }
  catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: x.stdout, err: x.stderr }; }
};
const calls = () => { try { return fs.readFileSync(path.join(HOME, "calls"), "utf8"); } catch { return ""; } };

fs.mkdirSync(BIN, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\ncase "$1 $2" in\n  "pr view") cat "${HOME}/pr.json" ;;\n  "pr edit") echo "$@" >> "${HOME}/calls"; cp "$5" "${HOME}/body.md" ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });

// The repeated block: 79 tokens over 7 lines, so it's well over the 50-token, 5-line window.
const BODY = `(rows: { qty: number; price: number; tax: number }[], discount: number): number {
  let sum = 0;
  for (const row of rows) {
    const line = row.qty * row.price;
    sum += line + line * row.tax;
  }
  return Math.max(0, sum - discount);
}
`;
fs.mkdirSync(REPO, { recursive: true });
execFileSync("git", ["init", "-q", "-b", "main", REPO]);
git("config", "user.email", "t@t"); git("config", "user.name", "t");
put("src/lib/a.ts", `export function total${BODY}`);
put("src/lib/b.ts", 'import { total } from "./a.ts";\nexport const bill = (n: number) => total([{ qty: n, price: 2, tax: 0 }], 0);\nexport const old = 1;\n');
put("src/cli/main.ts", 'import { bill } from "../lib/b.ts";\nconsole.log(bill(2));\n');
const part = (id: string, files: string[]) => ({ id, label: id, kind: "module", layer: "work", at: [110, 222], what: `${id}.`, rules: [], owns: [], files: files.map((p) => ({ path: p, loc: 2 })), tests: [] });
put("docs/blueprint/blueprint.json", JSON.stringify({
  name: "t", about: "", version: 3, read_from: { repo: "t", branch: "main", commit: "x", date: "2026-11-29" }, history: [], stats: {}, design: { parts: [], links: [], machines: [] },
  parts: [part("lib", ["src/lib/a.ts", "src/lib/b.ts"]), part("cli", ["src/cli/main.ts"])], outside: [], links: [], minor_links: [], machines: [], epics: [], loose_issues: [], hot_files: [],
}));
git("add", "-A"); git("commit", "-q", "-m", "main");

// The PR: c.ts copies total (the planted duplicate) and exports unusedThing (the planted dead export); main.ts uses
// the rest; b.ts drops a line. The test file repeats total too and exports a helper, and neither counts.
git("checkout", "-q", "-b", "issue/9-x");
put("src/lib/c.ts", `import { bill } from "./b.ts";\n\nexport function grandTotal${BODY}\nexport const unusedThing = 42;\nexport const usedThing = () => bill(1);\n`);
put("src/lib/__tests__/c.test.ts", `export const fixture = 1;\nexport function again${BODY}`);
put("src/lib/b.ts", 'import { total } from "./a.ts";\nexport const bill = (n: number) => total([{ qty: n, price: 2, tax: 0 }], 0);\n');
put("src/cli/main.ts", 'import { usedThing, grandTotal } from "../lib/c.ts";\nconsole.log(usedThing(), grandTotal([], 0));\n');
git("add", "-A"); git("commit", "-q", "-m", "the PR");
const HEAD = git("rev-parse", "HEAD"), BASE = git("rev-parse", "main");
git("checkout", "-q", "main");

const OPEN_BP = `- Blueprint check: 2 problems (v3)
  - src/lib/__tests__/c.test.ts is in no part
  - src/lib/c.ts is in no part`;
const MERGED_BP = `- Blueprint check: not folded yet (v3): 2 files the fold hasn't placed
  - not folded yet: \`src/lib/__tests__/c.test.ts\`, \`src/lib/c.ts\``;
const BLOCK = (base: string, bp = OPEN_BP) => `<!-- ops pr gate -->
**Net value** · \`ops pr gate 7\` · ${base.slice(0, 7)}…${HEAD.slice(0, 7)}
- Lines: +24 -3 (net +21) in 4 files (2 new, 0 deleted)
- Duplicate blocks added: 1 (8 lines)
  - \`src/lib/c.ts:3-10\` repeats \`src/lib/a.ts:1-8\`
- Dead exports added: 1 (by the import graph)
  - \`unusedThing\` in \`src/lib/c.ts:12\`
${bp}
- Speed: no latency budget at head or in the checkout
<!-- /ops pr gate -->
`;

test("an open PR: the block's numbers are exact, and nothing is posted without --post", () => {
  pr({ state: "OPEN", headRefOid: HEAD, baseRefOid: BASE, mergeCommit: null });
  const r = run();
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, BLOCK(BASE));
  assert.equal(calls(), "");
  const j = JSON.parse(run("--json").out);
  assert.deepEqual([j.files, j.added, j.removed, j.created, j.deleted, j.via, j.posted], [4, 24, 3, 2, 0, "imports", null]);
  assert.deepEqual(j.dups, [{ file: "src/lib/c.ts", from: 3, to: 10, also: { file: "src/lib/a.ts", from: 1, to: 8 } }]);
  assert.deepEqual(j.dead, [{ name: "unusedThing", file: "src/lib/c.ts", line: 12 }]);
  assert.equal(calls(), "");
  assert.equal(git("status", "--porcelain"), "");
});

test("merged, it reads from the merge's first parent: the same numbers, files in no part are the fold's, and the throwaway worktree is gone", () => {
  git("merge", "-q", "--no-ff", "issue/9-x", "-m", "Merge pull request #7");
  pr({ state: "MERGED", headRefOid: HEAD, baseRefOid: BASE, mergeCommit: { oid: git("rev-parse", "HEAD") } });
  assert.equal(run().out, BLOCK(BASE, MERGED_BP));
  assert.equal(git("worktree", "list").split("\n").length, 1);
  assert.equal(calls(), "");
});

test("--post puts the block at the end of the body, and a second post replaces it", () => {
  const r = run("--post");
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `${BLOCK(BASE, MERGED_BP).trimEnd()}\nposted to https://example.test/pr/7\n`);
  assert.match(calls(), /^pr edit 7 --body-file \S+\n$/);
  const body = fs.readFileSync(path.join(HOME, "body.md"), "utf8");
  assert.equal(body, `Why this PR.\n\n${BLOCK(BASE, MERGED_BP)}`);
  pr({ state: "MERGED", headRefOid: HEAD, baseRefOid: BASE, mergeCommit: { oid: git("rev-parse", "HEAD") }, body: `${body}\nA reviewer's note.` });
  run("--post");
  const again = fs.readFileSync(path.join(HOME, "body.md"), "utf8");
  assert.equal(again.split("<!-- ops pr gate -->").length, 2);
  assert.ok(again.startsWith("Why this PR.\n\n<!-- ops pr gate -->") && again.endsWith("A reviewer's note."));
});
