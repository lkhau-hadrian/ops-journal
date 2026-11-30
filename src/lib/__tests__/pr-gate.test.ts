// The net-value measures (gh#364) on scratch repos: a moved block isn't a duplicate, two added copies count once,
// the import graph narrows dead exports, and Next.js's own exports aren't dead.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { exportsOf, foldSplit, measure, render, withBlock, MARK, END, type Net } from "../pr-gate.ts";
process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "pr-gate-ops-"));
const { graphAt } = await import("../pr-gate-cli.ts");

const BODY = `(rows: { qty: number; price: number; tax: number }[], discount: number): number {
  let sum = 0;
  for (const row of rows) {
    const line = row.qty * row.price;
    sum += line + line * row.tax;
  }
  return Math.max(0, sum - discount);
}
`;

/** A repo with main's files, then a commit with the PR's: returns [repo, base, head]. */
function scratch(main: Record<string, string>, change: Record<string, string | null>): [string, string, string] {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "pr-gate-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const write = (files: Record<string, string | null>) => { for (const [f, s] of Object.entries(files)) { const p = path.join(repo, f); if (s === null) fs.rmSync(p); else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); } } };
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  write(main); git("add", "-A"); git("commit", "-q", "-m", "main");
  const base = git("rev-parse", "HEAD");
  write(change); git("add", "-A"); git("commit", "-q", "-m", "pr");
  return [repo, base, git("rev-parse", "HEAD")];
}

test("a block moved from one file to another isn't a duplicate: at head it's in one place, and git counts it a rename", () => {
  const [repo, base, head] = scratch({ "src/a.ts": `export function total${BODY}`, "src/use.ts": 'import { total } from "./a.ts";\ntotal([], 0);\n' },
    { "src/a.ts": null, "src/b.ts": `export function total${BODY}`, "src/use.ts": 'import { total } from "./b.ts";\ntotal([], 0);\n' });
  const n = measure(repo, base, head);
  assert.deepEqual([n.added, n.removed, n.created, n.deleted, n.dups, n.dead], [1, 1, 0, 0, [], []]);
});

test("two copies the PR adds count once: the later one repeats the earlier", () => {
  const [repo, base, head] = scratch({ "src/x.ts": "export {};\n" }, { "src/p.ts": `export function one${BODY}`, "src/q.ts": `export function two${BODY}`, "src/x.ts": 'import { one } from "./p.ts";\nimport { two } from "./q.ts";\none([], 0); two([], 0);\n' });
  assert.deepEqual(measure(repo, base, head).dups, [{ file: "src/q.ts", from: 1, to: 8, also: { file: "src/p.ts", from: 1, to: 8 } }]);
});

test("the import graph seam: a name is used only by a file that imports it; without a graph any file naming it counts", () => {
  const [repo, base, head] = scratch({ "src/other.ts": "export const keep = () => 0;\n" },
    { "src/new.ts": "export const shared = 1;\nexport type Shape = { n: number };\n", "src/other.ts": "export const keep = () => 0;\nconst shared = 2; // its own, not new.ts's\nexport type X = Shape;\n" });
  const grep = measure(repo, base, head);
  assert.deepEqual([grep.via, grep.dead.map((d) => d.name)], ["grep", ["X"]]);
  const none = measure(repo, base, head, () => ({ files: ["src/new.ts", "src/other.ts"], edges: [] }));
  assert.deepEqual([none.via, none.dead.map((d) => `${d.file}:${d.name}`)], ["imports", ["src/new.ts:shared", "src/new.ts:Shape", "src/other.ts:X"]]);
  const wired = measure(repo, base, head, () => ({ files: ["src/new.ts", "src/other.ts"], edges: [{ from: "src/other.ts", to: "src/new.ts" }] }));
  assert.deepEqual(wired.dead.map((d) => d.name), ["X"]);
  // The real graph (imports.ts): other.ts imports nothing from new.ts, so its own `shared` doesn't save new.ts's.
  const real = measure(repo, base, head, graphAt);
  assert.deepEqual([real.via, real.dead.map((d) => `${d.file}:${d.name}`)], ["imports", ["src/new.ts:shared", "src/new.ts:Shape", "src/other.ts:X"]]);
  // A graph that can't be read leaves grep to it.
  assert.equal(graphAt(repo, "0".repeat(40)), null);
  assert.equal(graphAt(path.join(os.tmpdir(), "no-such-repo"), "HEAD"), null);
});

test("the blueprint line: files in no part are the fold's (not folded yet); anything else is still a problem", () => {
  const net: Net = { base: "a".repeat(40), head: "b".repeat(40), files: 1, added: 1, removed: 0, created: 0, deleted: 0, dups: [], dead: [], via: "imports" };
  const line = (problems: string[], merged = true) => render(1, net, { version: 4, ...(merged ? foldSplit(problems) : { problems, unfolded: [] }) }, { off: "no latency budget at head" }).split("\n").filter((l) => /Blueprint|^  - /.test(l)).join("\n");
  assert.equal(line([]), "- Blueprint check: ok (v4)");
  assert.equal(line(["src/a.ts is in no part"]), "- Blueprint check: not folded yet (v4): 1 file the fold hasn't placed\n  - not folded yet: `src/a.ts`");
  assert.equal(line(["src/a.ts is in no part", "src/b.ts is in two parts: x and y"]), "- Blueprint check: 1 problem (v4), and 1 file not folded yet\n  - src/b.ts is in two parts: x and y\n  - not folded yet: `src/a.ts`");
  assert.equal(line(["src/a.ts is in no part"], false), "- Blueprint check: 1 problem (v4)\n  - src/a.ts is in no part");
  assert.equal(render(1, net, null, { off: "no latency budget at head" }).split("\n").find((l) => l.includes("Blueprint")), "- Blueprint check: no blueprint at head");
});

test("Next.js's own exports and default exports aren't dead; a helper beside them is", () => {
  const [repo, base, head] = scratch({ "README.md": "x\n" }, {
    "v2/src/app/api/x/route.ts": "export async function GET() { return new Response(helper()); }\nexport const dynamic = \"force-dynamic\";\nexport function helper() { return \"\"; }\n",
    "v2/src/app/page.tsx": "export const metadata = { title: \"t\" };\nexport default function Page() { return null; }\n",
  });
  assert.deepEqual(measure(repo, base, head).dead, [{ name: "helper", file: "v2/src/app/api/x/route.ts", line: 3 }]);
  assert.deepEqual(exportsOf("export async function GET() {"), ["GET"]);
  assert.deepEqual(exportsOf("export { a, b as c, type T, x as default };"), ["a", "c", "T"]);
  assert.deepEqual([exportsOf("export default function x() {}"), exportsOf('export { a } from "./a.ts";'), exportsOf("export * from './a';")], [[], [], []]);
});

test("the block goes at the end of a body, and replaces the last one", () => {
  const b = `${MARK}\nnew\n${END}`;
  assert.equal(withBlock("", b), `${b}\n`);
  assert.equal(withBlock("Why.\n", b), `Why.\n\n${b}\n`);
  assert.equal(withBlock(`Why.\n\n${MARK}\nold\n${END}\nafter`, b), `Why.\n\n${b}\nafter`);
});
