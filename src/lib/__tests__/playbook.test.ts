// The playbook: rules given once, carried into every brief for their project.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-playbook-"));
const { addRule, readPlaybook, removeRule, rulesFor, renderPlaybook } = await import("../playbook.ts");
const file = path.join(process.env.OPS_HOME, "pb.json");

test("an empty playbook renders nothing", () => {
  assert.equal(renderPlaybook("legal", []), "");
});

test("rules for everyone come first, then the project's own; other projects' stay out", () => {
  addRule({ rule: "Check for a commit before counting a To Do sub-task as open", scope: "all" }, file);
  addRule({ rule: "Anything with Albert comes to me, not an agent", scope: "legal", why: "Box-level work needs him" }, file);
  addRule({ rule: "Route 1 is managers only", scope: "people ops" }, file);
  const legal = rulesFor("Legal", readPlaybook(file)).map((r) => r.rule);
  assert.deepEqual(legal, ["Check for a commit before counting a To Do sub-task as open", "Anything with Albert comes to me, not an agent"]);
  assert.deepEqual(rulesFor(null, readPlaybook(file)).map((r) => r.scope), ["all"]);
  const text = renderPlaybook("legal", readPlaybook(file));
  assert.match(text, /Albert comes to me.*\(why: Box-level work needs him\) \[legal\]/);
  assert.doesNotMatch(text, /Route 1/);
});

test("the same rule twice is one rule, and a removed rule is gone", () => {
  const before = readPlaybook(file).length;
  const again = addRule({ rule: "  check for a commit before counting a To Do sub-task as open ", scope: "all" }, file);
  assert.equal(readPlaybook(file).length, before);
  assert.ok(removeRule(again.id, file));
  assert.equal(readPlaybook(file).length, before - 1);
  assert.equal(removeRule("r_nope", file), null);
});

test("a rule needs words", () => {
  assert.throws(() => addRule({ rule: "   " }, file));
});
