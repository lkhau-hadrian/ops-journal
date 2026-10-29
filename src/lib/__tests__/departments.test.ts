// A ticket's department comes from its title tag ("[Finance] - …"), else a department label
// ("finance"); a tag no department knows is a department of its own, so a new department's
// first ticket on the Feature Request board gets it a branch with no code change.
import assert from "node:assert/strict";
import test from "node:test";
import { DEPARTMENTS, deptIdOf, deptOf, deptOfProject, foundDept, prettyName, tagOf } from "../departments.ts";

test("the title tag names the department; other tags for the same one agree", () => {
  assert.equal(deptIdOf("[Finance] - AP Shared Inbox - Outlook - AI Agent"), "finance");
  assert.equal(deptIdOf("[Accounting] - Month-end close checklist"), "finance");
  assert.equal(deptIdOf("[People Ops] - Manager PTO: pilot"), "people-ops");
  assert.equal(deptIdOf("[LMS] Course groups"), "people-ops");
  assert.equal(deptIdOf("[LITT] Hide the Invoices tab"), "legal");
  assert.equal(deptIdOf("[TERMS] Supplier terms page"), "legal");
  assert.equal(deptIdOf("[EntApps] Restore phone vanity"), "entapps");
  assert.equal(deptIdOf("[Nexus] nexus_query keeps scope filters"), "nexus");
});

test("a tag no department knows is a department of its own, named as written", () => {
  assert.equal(deptIdOf("[QM] Web UI: refetch open chats"), "qm");
  assert.equal(deptIdOf("[Data] Add ChartHop headcount fields"), "data");
  assert.equal(deptIdOf("[Supply Chain] - Vendor onboarding"), "supply-chain");
  const d = foundDept("supply-chain", "Supply Chain");
  assert.deepEqual([d.name, d.titleTag, d.known, d.copy.eyebrow], ["Supply Chain", "[Supply Chain] - ", false, "SUPPLY CHAIN ROADMAP"]);
  assert.match(d.color, /^#[0-9a-f]{6}$/);
  assert.ok(!DEPARTMENTS.some((x) => x.color === d.color), "a found department never takes a listed one's colour");
  assert.equal(deptOf("qm").name, "QM", "named from its id before its tag is seen");
  assert.equal(prettyName("supply-chain"), "Supply Chain");
});

test("no tag: a department label decides; nothing says: no department", () => {
  assert.equal(deptIdOf("AP inbox triage", ["finance", "feature-req-entapps"]), "finance");
  assert.equal(deptIdOf("Directory sync", ["employee-directory"]), "entapps");
  assert.equal(deptIdOf("Configure status report digest recipients", ["feature-req-entapps"]), null);
  assert.equal(deptIdOf("[Finance] - AP inbox", ["nexus"]), "finance", "the tag wins over a label");
});

test("brackets that aren't a department's name are no tag", () => {
  assert.equal(tagOf("[2026-10-28] retro notes"), null);
  assert.equal(tagOf("[x] tiny"), null);
  assert.equal(tagOf("No tag here"), null);
  assert.equal(tagOf("  [Finance]  - spaced"), "finance");
});

test("Finance is listed: teal, always shown, its project, its words", () => {
  const f = deptOf("finance");
  assert.deepEqual([f.name, f.color, f.project, f.titleTag, f.always, f.known], ["Finance", "#0d9488", "finance", "[Finance] - ", true, true]);
  assert.equal(f.copy.eyebrow, "FINANCE ROADMAP");
  assert.equal(deptOfProject("finance")?.id, "finance");
  assert.equal(deptOfProject("people ops")?.id, "people-ops");
  assert.equal(deptOfProject("ops-journal"), null);
});
