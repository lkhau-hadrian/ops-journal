// Hidden branches: a department Lannon hides under the VP leaves the VP's questions and
// report, and showing it again brings it straight back.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-branches-"));
const { hiddenBranches, setHiddenBranches, shownBranches } = await import("../branches.ts");
const { hopsFor } = await import("../requests.ts");

const DEPTS = ["legal", "entapps", "qm", "nexus"];
const deptKeys = (d: string) => ({ legal: ["ENTAPPS-1"], entapps: ["ENTAPPS-2"], qm: ["QM-1"], nexus: ["NEX-1"] })[d] ?? [];

test("nothing is hidden until Lannon hides it", () => {
  assert.deepEqual(hiddenBranches(), []);
  assert.deepEqual(shownBranches(DEPTS), DEPTS);
});

test("a hidden branch is left out of a VP question, top to bottom", () => {
  setHiddenBranches(["qm", "nexus"]);
  const h = hopsFor("vp", "all", deptKeys, shownBranches(DEPTS));
  assert.deepEqual(h.map((x) => `${x.level}:${x.scope}`), ["manager:ENTAPPS-1", "manager:ENTAPPS-2", "director:legal", "director:entapps", "vp:all"]);
});

test("showing it again brings it back; junk and repeats are dropped", () => {
  assert.deepEqual(setHiddenBranches(["nexus", "nexus", "../etc", ""]), ["nexus"]);
  assert.deepEqual(shownBranches(DEPTS), ["legal", "entapps", "qm"]);
  setHiddenBranches([]);
  assert.deepEqual(shownBranches(DEPTS), DEPTS);
});
