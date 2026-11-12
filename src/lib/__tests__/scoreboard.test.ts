// The retro scoreboard: rounds, CI cycles, lines and hours per item from the loop's records
// and the PR's history, unknown kept apart from zero, and the three flags.
import assert from "node:assert/strict";
import test from "node:test";
import { done, enqueue, newLoop, openPr, review, type Item } from "../build-loop.ts";
import { parseHistory, type History } from "../prs.ts";
import { firstDone, hoursBetween, hrs, line, n, rowOf, scoreOf, sectionHtml } from "../scoreboard.ts";

const size = { add: 120, del: 10, files: 3, generated: 0, over: false };
const hist = (p: Partial<History> = {}): History => ({ created: "2026-11-05T12:00:00Z", merged: "2026-11-06T12:00:00Z", size, heads: [], labelled: null, ...p });

function item(): Item {
  const l = newLoop("ENTAPPS-471", { repo: "/r", worktree: "/w", base: "abc" });
  enqueue(l, "ENTAPPS-472", undefined, "2026-11-05T08:00:00Z");
  done(l, "ENTAPPS-472", { summary: "s" }, "2026-11-05T10:00:00Z");
  review(l, "ENTAPPS-472", "changes", "fix it", "2026-11-05T10:30:00Z");
  l.items[0].state = "in review";
  review(l, "ENTAPPS-472", "approved", "ok", "2026-11-05T11:00:00Z");
  openPr(l, "ENTAPPS-472", { number: 112, url: "https://github.com/Hadrian-MTV/litt/pull/112" }, undefined, "2026-11-05T12:00:00Z");
  return l.items[0];
}
const log = [{ ts: "2026-11-05T10:00:00Z", text: "The builder finished ENTAPPS-472: it works" }, { ts: "2026-11-05T10:50:00Z", text: "The builder finished ENTAPPS-472: fixed" }];

test("hours: to a tenth, unknown when either end is", () => {
  assert.equal(hoursBetween("2026-11-05T08:00:00Z", "2026-11-05T09:30:00Z"), 1.5);
  assert.equal(hoursBetween(undefined, "2026-11-05T09:30:00Z"), null);
  assert.equal(hoursBetween("not a date", "2026-11-05T09:30:00Z"), null);
  assert.equal(hrs(null), "–"); assert.equal(hrs(0.6), "0.6h"); assert.equal(hrs(41.2), "41h"); assert.equal(hrs(96), "4d");
});

test("the builder's first finished line is when building ended", () => {
  assert.equal(firstDone(log, "ENTAPPS-472"), "2026-11-05T10:00:00Z");
  assert.equal(firstDone(log, "ENTAPPS-47"), null); // a key that's a prefix of another isn't it
});

test("a row: the Reviewer's send-backs, failing heads, and the three waits", () => {
  const r = rowOf(item(), hist({ heads: [
    { oid: "a", at: "2026-11-05T09:00:00Z", ci: "failure" },
    { oid: "b", at: "2026-11-05T10:40:00Z", ci: "success" },
    { oid: "c", at: "2026-11-05T11:50:00Z", ci: "failure" },
    { oid: "d", at: "2026-11-05T11:55:00Z", ci: null }, // no checks: not a cycle, not a pass
  ] }), firstDone(log, "ENTAPPS-472"));
  assert.equal(r.sentBack, 1);
  assert.equal(r.yours, null); // the repo has no changes-requested label: not measured
  assert.equal(r.ci, 2);
  assert.deepEqual(r.hours, { building: 2, review: 1, lannon: 25, ready: 3, merge: 28 });
  assert.deepEqual(r.flags, []);
});

test("unknown is not zero: a PR not read yet, or with no checks, shows –", () => {
  const r = rowOf(item(), null, null);
  assert.equal(r.ci, null); assert.equal(r.size, null); assert.equal(r.hours.building, null);
  assert.equal(r.hours.ready, 3); // the approval is on the item itself
  assert.equal(rowOf(item(), hist({ heads: [{ oid: "a", at: "2026-11-05T09:00:00Z", ci: null }] }), null).ci, null);
  assert.equal(n(null), "–"); assert.equal(n(0), "0");
});

test("flags: more than 2 rounds (Reviewer's and Lannon's together), over budget, reworked after the PR opened", () => {
  const r = rowOf(item(), hist({ labelled: 2, size: { ...size, add: 700, over: true }, heads: [
    { oid: "a", at: "2026-11-05T11:59:30Z", ci: "success" }, // the opening push: not rework
    { oid: "b", at: "2026-11-05T15:00:00Z", ci: "success" },
  ] }), null);
  assert.deepEqual(r.flags, ["rounds", "over", "reworked"]);
  assert.deepEqual(rowOf(item(), hist({ labelled: 1, heads: [{ oid: "a", at: "2026-11-05T11:59:30Z", ci: "success" }] }), null).flags, []);
});

test("GitHub's merged wins over a pr-open item the watcher hasn't settled", () => {
  assert.equal(rowOf(item(), hist(), null).state, "merged");
  assert.equal(rowOf(item(), hist({ merged: null }), null).state, "pr-open");
});

test("a ticket: queued items left out, totals keep unknown apart, the median to merge", () => {
  const l = newLoop("ENTAPPS-471", { repo: "/r", worktree: "/w", base: "abc" });
  l.items.push(item(), { ...item(), key: "ENTAPPS-474", pr: { number: 115, url: "u115" } }, { key: "ENTAPPS-473", state: "queued", queued: "x", updated: "x", rounds: [] });
  const s = scoreOf("ENTAPPS-471", l, log, (url) => url === "u115" ? null : hist({ heads: [{ oid: "a", at: "2026-11-05T09:00:00Z", ci: "failure" }] }));
  assert.equal(s.rows.length, 2);
  assert.equal(s.merged, 1);
  assert.equal(s.sentBack, 2);
  assert.equal(s.yours, null);
  assert.equal(s.ci, 1); // one measured, one not: the sum of what was measured
  assert.equal(s.medianMerge, 28);
  assert.equal(line(s), "2 items, 1 merged · 2 send-backs by the Reviewer · 1 CI cycle · 0 over budget · 28h median to merge");
  assert.match(sectionHtml(s), /<section class="section" id="scoreboard">[\s\S]*<td>1 · –<\/td>/);
});

test("gh's history: a force-pushed head counts, each head once, the label only where the repo has it", () => {
  const raw = (label: unknown) => JSON.stringify({ data: { repository: { label, pullRequest: {
    createdAt: "2026-11-05T12:00:00Z", mergedAt: null,
    files: { nodes: [{ path: "src/a.ts", additions: 10, deletions: 2 }, { path: "package-lock.json", additions: 900, deletions: 0 }] },
    commits: { nodes: [{ commit: { oid: "b", committedDate: "2026-11-05T13:00:00Z", statusCheckRollup: { state: "SUCCESS" } } }] },
    timelineItems: { nodes: [
      { __typename: "HeadRefForcePushedEvent", beforeCommit: { oid: "a", committedDate: "2026-11-05T11:00:00Z", statusCheckRollup: { state: "FAILURE" } } },
      { __typename: "HeadRefForcePushedEvent", beforeCommit: { oid: "b", committedDate: "2026-11-05T13:00:00Z", statusCheckRollup: { state: "SUCCESS" } } },
      { __typename: "LabeledEvent", label: { name: "changes-requested" } }, { __typename: "LabeledEvent", label: { name: "bug" } },
    ] },
  } } } });
  const h = parseHistory(raw({ name: "changes-requested" }));
  assert.deepEqual(h.heads.map((x) => `${x.oid}:${x.ci}`), ["a:failure", "b:success"]);
  assert.equal(h.labelled, 1);
  assert.deepEqual({ add: h.size.add, generated: h.size.generated }, { add: 10, generated: 1 });
  assert.equal(parseHistory(raw(null)).labelled, null);
});
