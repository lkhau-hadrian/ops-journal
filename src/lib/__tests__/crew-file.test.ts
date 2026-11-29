// A crew's file name (gh#191): a Jira key as it is, an issue's gh#191 as GH_191.json, the name its plan file has.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-crew-file-"));
const { readCrew, saveCrew } = await import("../crew.ts");

test("gh#191: an issue's crew is GH_191.json, read back under any case; a Jira crew's name is unchanged", () => {
  const c = readCrew("gh#191");
  c.log.push({ ts: "2026-11-28T20:00:00.000Z", text: "on a plan" });
  saveCrew(c);
  const dir = path.join(process.env.OPS_HOME!, "crew");
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".json")), ["GH_191.json"]);
  assert.equal(readCrew("GH#191").log.length, 1, "the bind's upper-cased key finds the same file");
  assert.equal(readCrew("gh#191").key, "gh#191");
  saveCrew(readCrew("ENTAPPS-221"));
  assert.ok(fs.existsSync(path.join(dir, "ENTAPPS-221.json")));
});
