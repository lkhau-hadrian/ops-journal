// The flow map's shared picture (gh#89): requests at once wait on one build, requests inside
// the window get its answer, and a new build starts only once the answer is old.
import assert from "node:assert/strict";
import test from "node:test";
import { forgetShared, kept, shared } from "../shared.ts";

const later = () => { let done!: (v: string) => void; const p = new Promise<string>((f) => { done = f; }); return { p, done }; };

test("two requests at once give one build, and both get its answer", async () => {
  forgetShared();
  let builds = 0;
  const b = later();
  const build = () => { builds++; return b.p; };
  const one = shared("flow:1", 2000, build), two = shared("flow:1", 2000, build);
  assert.equal(builds, 1, "the second waits on the first build, it doesn't start its own");
  b.done("picture");
  assert.deepEqual(await Promise.all([one, two]), ["picture", "picture"]);
});

test("inside the window the answer is shared; after it, the next request builds again", async () => {
  forgetShared();
  let t = 0, builds = 0;
  const clock = () => t;
  const build = () => `picture ${++builds}`;
  assert.equal(await shared("flow:2", 2000, build, clock), "picture 1");
  t = 1500;
  assert.equal(await shared("flow:2", 2000, build, clock), "picture 1", "another tab, 1.5 s on: the same answer");
  t = 2100;
  assert.equal(await shared("flow:2", 2000, build, clock), "picture 2");
  assert.equal(builds, 2);
});

test("the window counts from when the build finished, so a slow build is not built again at once", async () => {
  forgetShared();
  let t = 0, builds = 0;
  const clock = () => t;
  const b = later();
  const first = shared("flow:3", 2000, () => { builds++; return b.p; }, clock);
  t = 5000; // a five-second build
  b.done("slow");
  await first;
  t = 5500;
  assert.equal(await shared("flow:3", 2000, () => { builds++; return "again"; }, clock), "slow");
  assert.equal(builds, 1);
});

test("a failed build is not kept: the next request tries again", async () => {
  forgetShared();
  await assert.rejects(shared("flow:4", 2000, () => { throw new Error("Jira down"); }), /Jira down/);
  assert.equal(await shared("flow:4", 2000, () => "back"), "back");
});

test("different ranges are different pictures", async () => {
  forgetShared();
  const [a, b] = await Promise.all([shared("flow:1h", 2000, () => "1h"), shared("flow:24h", 2000, () => "24h")]);
  assert.deepEqual([a, b], ["1h", "24h"]);
});

test("kept: after the first read, a call never waits; an old answer is served while one refresh runs", async () => {
  forgetShared();
  let t = 0, builds = 0;
  const clock = () => t;
  const jira = later();
  const first = kept("boards", 5000, () => { builds++; return "board 1"; }, clock);
  assert.equal(await first, "board 1", "the very first read waits for its answer");
  t = 6000; // expired: Jira is slow this time
  const slow = () => { builds++; return jira.p; };
  assert.equal(await kept("boards", 5000, slow, clock), "board 1", "served the last board at once");
  assert.equal(await kept("boards", 5000, slow, clock), "board 1", "still that one; no second refresh started");
  assert.equal(builds, 2);
  jira.done("board 2");
  await new Promise((f) => setTimeout(f, 0));
  assert.equal(await kept("boards", 5000, slow, clock), "board 2", "the refresh is in for the next call");
});

test("kept: a failed refresh keeps the last answer", async () => {
  forgetShared();
  let t = 0;
  const clock = () => t;
  await kept("depts", 5000, () => "legal, entapps", clock);
  t = 6000;
  assert.equal(await kept("depts", 5000, () => { throw new Error("Jira down"); }, clock), "legal, entapps");
  await new Promise((f) => setTimeout(f, 0));
  assert.equal(await kept("depts", 5000, () => "new", clock), "legal, entapps", "the next call tries again, behind the last answer");
  await new Promise((f) => setTimeout(f, 0));
  assert.equal(await kept("depts", 5000, () => "newer", clock), "new");
});
