// Review by label (#79): Lannon's changes-requested label, red checks and a conflict send an
// open PR back to the same Builder, once each; the reviewed fix is pushed to the same PR; an
// approved label at the head merges only where auto-merge is on, and goes stale on a push.
// GitHub, git and the windows are stood in for.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-labels-"));
const { autoMergeOn, createArgs, parseFacts, reviewStep, setAutoMerge } = await import("../review-labels.ts");
const { beatLoop } = await import("../loop-beat.ts");
const { done, hand, merge, review } = await import("../loop-cli.ts");
const { newLoop } = await import("../build-loop.ts");
const { parsePrs } = await import("../prs.ts");
import type { Facts } from "../review-labels.ts";
import type { LoopIo } from "../loop-beat.ts";
import type { Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";

type C = Crew & { loop: Loop };
const fresh = (): C => ({ key: "ENTAPPS-221", workers: [], log: [], loop: newLoop("ENTAPPS-221", { repo: "/r", worktree: "/r-221", base: "abc" }) });
const H1 = "1111111aaaa", H2 = "2222222bbbb";
const facts = (over: Partial<Facts> = {}): Facts => ({ state: "open", head: H1, conflict: false, mergeable: true, ci: "success", failing: [], unresolved: 0, label: {}, said: [], threads: [], ...over });

function world(f: { now: Facts | null }, over: Partial<LoopIo> = {}) {
  const open = new Set<string>(); let n = 0;
  const told: { text: string; kind?: string }[] = [], calls: string[] = [];
  const io: LoopIo = {
    spawn: () => { const s = `wezterm:${++n}`; open.add(s); return s; },
    tell: (s, text, msg) => { told.push({ text, kind: msg?.kind }); return open.has(s) || !!msg; },
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) open.delete(s); },
    brief: () => "brief",
    openPr: () => ({ number: 91, url: "https://github.com/o/r/pull/91" }),
    pushFix: () => { calls.push("push"); return H2; },
    baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: () => {}, nudge: (w) => calls.push(`nudge ${w.slice(0, 40)}`),
    prState: () => (f.now ? { state: f.now.state, mergedAt: null } : null),
    reset: () => ({ tag: null, leftovers: false }),
    lead: () => null,
    facts: () => f.now,
    unlabel: (num, l) => { calls.push(`unlabel ${num} ${l}`); return true; },
    squash: (num, sha) => { calls.push(`squash ${num} ${sha}`); return true; },
    at: "2026-11-12T10:00:00.000Z",
    ...over,
  };
  return { io, told, calls, open };
}

function toPrOpen(c: C, io: LoopIo) {
  hand(c, "A-1", { lead: false }, io);
  done(c, "A-1", { summary: "s", tests: "t", report: "/rep", outcome: "shipped" }, io);
  review(c, "A-1", "approve", "ok", io);
  merge(c, "A-1", { lead: false }, { title: "t", body: "b" }, io);
}

test("the timeline ties each label to the head it was put on; a label taken off is gone; Lannon's words and open threads are read", () => {
  const raw = { data: { viewer: { login: "lk" }, repository: { pullRequest: {
    state: "OPEN", mergeable: "MERGEABLE", headRefOid: H2, labels: { nodes: [{ name: "approved" }, { name: "changes-requested" }] },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE", contexts: { nodes: [{ __typename: "CheckRun", name: "test", conclusion: "FAILURE" }, { __typename: "StatusContext", context: "lint", state: "SUCCESS" }] } } } }] },
    reviewThreads: { nodes: [{ isResolved: false, comments: { nodes: [{ author: { login: "lk" }, path: "a.ts", line: 4, body: "rename this" }] } }, { isResolved: true, comments: { nodes: [] } }] },
    reviews: { nodes: [{ author: { login: "lk" }, body: "Looks close", submittedAt: "2026-11-12T09:01:00Z" }, { author: { login: "bot" }, body: "noise", submittedAt: "2026-11-12T09:02:00Z" }] },
    comments: { nodes: [{ author: { login: "lk" }, body: "Use the inbox", createdAt: "2026-11-12T09:00:00Z" }] },
    timelineItems: { nodes: [
      { __typename: "PullRequestCommit", commit: { oid: H1 } },
      { __typename: "LabeledEvent", createdAt: "2026-11-12T09:03:00Z", label: { name: "approved" } },
      { __typename: "LabeledEvent", createdAt: "2026-11-12T09:04:00Z", label: { name: "changes-requested" } },
      { __typename: "HeadRefForcePushedEvent", afterCommit: { oid: H2 } },
      { __typename: "LabeledEvent", createdAt: "2026-11-12T09:05:00Z", label: { name: "wip" } },
    ] },
  } } } };
  const f = parseFacts(JSON.stringify(raw));
  assert.deepEqual(f.label, { approved: { at: "2026-11-12T09:03:00Z", sha: H1 }, "changes-requested": { at: "2026-11-12T09:04:00Z", sha: H1 } });
  assert.deepEqual([f.head, f.ci, f.failing, f.unresolved, f.mergeable], [H2, "failure", ["test"], 1, true]);
  assert.deepEqual(f.said.map((x) => x.text), ["Use the inbox", "Looks close"], "his words only, in order");
  assert.deepEqual(f.threads, ["a.ts:4: rename this (lk)"]);
  raw.data.repository.pullRequest.labels.nodes = [];
  assert.deepEqual(parseFacts(JSON.stringify(raw)).label, {}, "labels no longer on the PR don't count");
});

test("changes-requested: the item goes back to changes on the same PR, his comments go to the Builder's inbox, once per application", () => {
  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f);
  toPrOpen(c, w.io);
  f.now = facts({ label: { "changes-requested": { at: "2026-11-12T09:30:00Z", sha: H1 } }, said: [{ at: "2026-11-12T09:29:00Z", text: "Shorter names, please" }], threads: ["a.ts:4: rename this (lk)"] });
  beatLoop(c, w.io);
  const i = c.loop.items[0];
  assert.deepEqual([i.state, i.pr?.number, i.github?.map((g) => g.key)], ["changes", 91, ["label:91:2026-11-12T09:30:00Z"]]);
  const msg = w.told.filter((t) => t.kind === "github");
  assert.equal(msg.length, 1);
  assert.match(msg[0].text, /Lannon put changes-requested on PR #91[\s\S]*Shorter names, please[\s\S]*a\.ts:4: rename this[\s\S]*you never push/);
  assert.match(c.log.at(-1)!.text, /GitHub sent A-1 back to the Builder/);
  beatLoop(c, { ...w.io, at: "2026-11-12T10:10:00.000Z" });
  assert.equal(w.told.filter((t) => t.kind === "github").length, 1, "the same label isn't told twice");
});

test("the reviewed fix is pushed to the same PR without a new word, and it's pr-open again; nothing merges", () => {
  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f);
  toPrOpen(c, w.io);
  f.now = facts({ label: { "changes-requested": { at: "2026-11-12T09:30:00Z", sha: H1 } } });
  beatLoop(c, w.io);
  assert.throws(() => merge(c, "A-1", { lead: false }, { title: "t", body: "b" }, w.io), /already open and GitHub sent it back/);
  done(c, "A-1", { summary: "fixed", tests: "t", report: "/rep2", outcome: "shipped" }, w.io);
  assert.match(w.told.at(-1)!.text, /fixed what GitHub sent back on PR #91[\s\S]*approve pushes the fix/);
  review(c, "A-1", "approve", "fix checked", w.io);
  const i = c.loop.items[0];
  assert.deepEqual([i.state, i.pushed?.sha, w.calls.filter((x) => x === "push").length], ["pr-open", H2, 1]);
  assert.ok(!w.calls.some((x) => x.startsWith("squash")), "pushing is allowed, merging never");
  assert.match(c.log.map((e) => e.text).join("\n"), /pushed the reviewed fix to PR #91 at 2222222/);
  // A second application of the label (after the push took the first off) is the next round.
  f.now = facts({ head: H2, label: { "changes-requested": { at: "2026-11-12T11:00:00Z", sha: H2 } }, said: [{ at: "2026-11-12T09:29:00Z", text: "old words" }, { at: "2026-11-12T10:59:00Z", text: "one more thing" }] });
  beatLoop(c, { ...w.io, at: "2026-11-12T11:05:00.000Z" });
  assert.equal(c.loop.items[0].state, "changes");
  const second = w.told.filter((t) => t.kind === "github").at(-1)!.text;
  assert.match(second, /one more thing/);
  assert.doesNotMatch(second, /old words/, "only what he said since the last labelled round");
});

test("red checks and a conflict on the head reach the Builder once per head", () => {
  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f);
  toPrOpen(c, w.io);
  const s = reviewStep(facts({ ci: "failure", failing: ["test"] }), c.loop.items[0] as never, false);
  assert.deepEqual([s.act, s.act === "send-back" && s.kind, s.act === "send-back" && s.key], ["send-back", "ci", `ci:91:${H1}`]);
  f.now = facts({ conflict: true, mergeable: false });
  beatLoop(c, w.io);
  assert.equal(c.loop.items[0].github?.[0].kind, "conflict");
  assert.match(w.told.at(-1)!.text, /conflicts with main[\s\S]*Rebase/);
  assert.equal(reviewStep(f.now, { ...c.loop.items[0], state: "pr-open" } as never, false).act, "none", "the same head's conflict isn't told twice");
});

test("approved at the head, green, no threads: merges only where auto-merge is on; logged on the item", () => {
  const ok = { approved: { at: "2026-11-12T09:30:00Z", sha: H1 } };
  const item = { pr: { number: 91 }, github: [] };
  assert.equal(reviewStep(facts({ label: ok }), item, false).act, "none", "off by default: Lannon merges");
  assert.deepEqual(reviewStep(facts({ label: ok }), item, true), { act: "merge", sha: H1 });
  for (const bad of [{ ci: "pending" as const }, { ci: null }, { unresolved: 1 }, { mergeable: false }]) assert.equal(reviewStep(facts({ label: ok, ...bad }), item, true).act, "none");
  const both = { ...ok, "changes-requested": { at: "2026-11-12T09:20:00Z", sha: H1 } };
  assert.equal(reviewStep(facts({ label: both }), { ...item, github: [{ key: "label:91:2026-11-12T09:20:00Z" }] } as never, true).act, "none", "never while changes-requested is still on");

  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f, { autoMerge: true });
  toPrOpen(c, w.io);
  f.now = facts({ label: ok });
  const b = beatLoop(c, w.io);
  assert.deepEqual(b.merged, ["A-1"]);
  assert.ok(w.calls.includes(`squash 91 ${H1}`));
  const i = c.loop.items[0];
  assert.deepEqual([i.state, i.github?.at(-1)?.kind, i.github?.at(-1)?.sha], ["merged", "merged", H1]);
  assert.match(c.log.map((e) => e.text).join("\n"), /squash-merged PR #91 for A-1 at 1111111/);
});

test("a push after the approved label makes it stale: it comes off, and nothing merges", () => {
  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f, { autoMerge: true });
  toPrOpen(c, w.io);
  f.now = facts({ head: H2, label: { approved: { at: "2026-11-12T09:30:00Z", sha: H1 } } });
  beatLoop(c, w.io);
  assert.ok(w.calls.includes("unlabel 91 approved"));
  assert.ok(!w.calls.some((x) => x.startsWith("squash")));
  assert.equal(c.loop.items[0].state, "pr-open");
  assert.match(c.log.at(-1)!.text, /stale and came off/);
});

test("the switch is per repo and off unless turned on; the labels are made only by the command", () => {
  assert.equal(autoMergeOn("o/r"), false);
  setAutoMerge("o/r", true);
  assert.deepEqual([autoMergeOn("O/R"), autoMergeOn("o/other")], [true, false]);
  setAutoMerge("o/r", false);
  assert.equal(autoMergeOn("o/r"), false);
  assert.deepEqual(createArgs("o/r").map((a) => a[2]), ["changes-requested", "approved"]);
});

test("the PRs page reads the labels off the list it already makes; a changes-requested PR waits on the agent", () => {
  const p = parsePrs(JSON.stringify([{ number: 9, title: "[A-1] x", url: "u", headRefName: "agent/a-1", baseRefName: "main", isDraft: false, state: "OPEN", createdAt: "", updatedAt: "", mergedAt: null, statusCheckRollup: [], labels: [{ name: "changes-requested" }] }]), "o/r", false)[0];
  assert.deepEqual(p.labels, ["changes-requested"]);
  assert.match(p.waits.why, /Changes requested by you \(label\)/);
});
