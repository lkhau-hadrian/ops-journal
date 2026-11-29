// The timeline's history (gh#193 F8): every started item as a scoreboard row; unknown stays null, never 0.
import assert from "node:assert/strict";
import test from "node:test";
import { newLoop, type Item } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import type { Plan } from "../plan.ts";
import { poolOf, repoName } from "../pool-read.ts";

const item = (o: Partial<Item>): Item => ({ key: "ENT-11", state: "merged", queued: "2026-11-20T09:00:00Z", updated: "x", rounds: [], ...o });
const loop = (key: string, items: Item[]) => ({ ...newLoop(key, { repo: "/Users/x/repos/LITT", worktree: "/w", base: "b" }), items });

test("F8: a finished item is its hours to ready, in review and waiting on Lannon; what wasn't measured is null", () => {
  const done = item({ started: "2026-11-20T10:00:00Z", rounds: [{ verdict: "approved", at: "2026-11-20T11:00:00Z" } as Item["rounds"][number]], pr: { number: 5, url: "https://github.com/o/r/pull/5", merged: "2026-11-20T13:00:00Z" } });
  const quiet = item({ key: "ENT-12", state: "building", started: "2026-11-20T10:00:00Z" });
  const c: Crew = { key: "ENT-10", workers: [], log: [{ ts: "2026-11-20T10:45:00Z", text: "Builder finished ENT-11" }] as Crew["log"], loop: loop("ENT-10", [done, quiet, item({ key: "ENT-13", state: "queued" })]) };
  const rows = poolOf([c], () => null, () => null);
  assert.equal(rows.length, 2, "a queued item never started: no row");
  assert.deepEqual(rows[0], { repo: "litt", est: null, lines: null, ready: 1, review: 0.3, lannon: 2 });
  assert.deepEqual(rows[1], { repo: "litt", est: null, lines: null, ready: null, review: null, lannon: null });
  assert.equal(repoName(null), null);
});

test("F8: a plan's step carries the Planner's size, and its PR's lines from the cached history", () => {
  const s = item({ key: "ENT-21", started: "2026-11-20T10:00:00Z", pr: { number: 7, url: "u7" } });
  const c = { key: "ENT-20", workers: [], log: [], plan: { since: "x", because: "y", steps: { S1: loop("ENT-20", [s]) } } } as unknown as Crew;
  const plan = { steps: [{ id: "S1", size: { est: "M" } }] } as Plan;
  const h = { created: "2026-11-20T11:00:00Z", merged: null, size: { add: 210, del: 40, files: 3, generated: 0, over: false }, heads: [], labelled: null };
  const [r] = poolOf([c], () => plan, (url) => (url === "u7" ? h : null));
  assert.deepEqual([r.est, r.lines, r.ready], ["M", 210, 1]);
});
