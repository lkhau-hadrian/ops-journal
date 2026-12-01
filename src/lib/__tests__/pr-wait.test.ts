// A step's PR waits on another (pr-wait.ts, 1 Dec: ENTAPPS-320 S5 on the #220 follow-up).
import assert from "node:assert/strict";
import test from "node:test";
import { prWaitHold } from "../pr-wait.ts";
import type { Crew } from "../crew.ts";

test("a step's PR holds while the other PR is open, and lifts itself once it merges", () => {
  const c = { key: "ENT-320", workers: [], log: [], plan: { since: "x", because: "go", prWaits: { S5: { pr: "o/r#221", because: "wait for the follow-up", by: "project manager, on Lannon's word", at: "x" } } } } as unknown as Crew;
  let state = "open";
  assert.match(prWaitHold(c, "S5", () => ({ state }))!, /^S5's PR waits on o\/r#221 \(project manager, on Lannon's word: "wait for the follow-up"\): it opens once that merges$/);
  assert.equal(prWaitHold(c, "S4", () => ({ state })), null, "another step isn't held");
  state = "merged";
  assert.equal(prWaitHold(c, "S5", () => ({ state })), null);
  assert.match(c.log.at(-1)!.text, /S5's PR hold is lifted: o\/r#221 merged\./);
  assert.equal(prWaitHold(c, "S5", () => ({ state: "open" })), null, "gone once lifted");
});
