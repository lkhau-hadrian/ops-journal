// `ops roadmap all` and `ops hot` through the real `ops` (gh#259): every live roadmap as lines, the
// hot-file board as JSON, and the Director's word to let a step through, which nobody below can give.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-hot-cli-")), OPS_HOME = path.join(HOME, ".ops"), OPS = path.join(import.meta.dirname, "..", "ops.ts");
fs.mkdirSync(path.join(OPS_HOME, "roadmaps"), { recursive: true });
fs.writeFileSync(path.join(OPS_HOME, "roadmaps", "ENTAPPS-292.json"), JSON.stringify({ epic: "ENTAPPS-292", dept: "legal", revision: 1, status: "approved", written: "2026-11-20T00:00:00Z", summary: "", window: { start: null, due: null, from: "jira" }, wip: 1, rows: [{ key: "ENTAPPS-311", after: [], start: "2026-11-02", end: "2099-12-31", why: "" }], dropped: [], approved: { at: "x", revision: 1, words: "go" }, changes: [] }));
const base = { ...process.env, HOME, OPS_HOME, OPS_HOT_FILES: path.join(OPS_HOME, "hot-files.json"), OPS_BLUEPRINT: path.join(HOME, "no-blueprint.json"), OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "", OPS_CHAIN_SCOPE: "" };
const run = (env: Record<string, string>, ...args: string[]) => {
  try { return { code: 0, out: execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...base, ...env }, cwd: HOME, stdio: ["ignore", "pipe", "pipe"] }), err: "" }; }
  catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: x.stdout, err: x.stderr }; }
};

test("ops roadmap all prints every live roadmap's current step and the hot files; --json gives the same as data", () => {
  const r = run({}, "roadmap", "all");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^- ENTAPPS-292 \(legal\), r1 approved: now ENTAPPS-311 \(to 2099-12-31\)$/m);
  assert.match(r.out, /^- all free$/m);
  const j = JSON.parse(run({}, "roadmap", "all", "--json").out);
  assert.deepEqual([j.plans.length, j.plans[0].rows[0].now, j.holds, j.waits], [1, "now", [], []]);
});

test("ops hot shows the three hot files; a grant is the Director's word, never a PM's or a Builder's", () => {
  const b = JSON.parse(run({}, "hot").out);
  assert.deepEqual(b.files.map((f: { file: string }) => f.file), ["v2/src/components/flow-map.tsx", "src/cli/ops.ts", "v2/src/components/docs-reader.tsx"]);
  for (const env of [{ OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "gh#193" }, { OPS_SEAT: "seat:gh#902:S1:builder" }] as Record<string, string>[]) assert.match(run(env, "hot", "grant", "flow-map.tsx", "gh#902", "S1", "--because", "x").err, /the Director's word \(or Lannon's\)/);
  assert.match(run({ OPS_ROLE: "director", OPS_CHAIN_SCOPE: "mc" }, "hot", "grant", "flow-map.tsx", "gh#902", "S1").err, /the Director's word: pass --because/);
  const g = JSON.parse(run({ OPS_ROLE: "director", OPS_CHAIN_SCOPE: "mc" }, "hot", "grant", "flow-map.tsx", "GH#902", "s1", "--because", "different panels").out);
  assert.deepEqual([g.file, g.key, g.step, g.by, g.because], ["v2/src/components/flow-map.tsx", "gh#902", "S1", "director.mc", "different panels"]);
  assert.equal(JSON.parse(run({}, "hot").out).grants.length, 1);
});
