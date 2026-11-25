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
const { autoMergeOn, createArgs, parseFacts, reviewStep, sendBackText, setAutoMerge } = await import("../review-labels.ts");
const { beatLoop } = await import("../loop-beat.ts");
const { done, hand, merge, review } = await import("../loop-cli.ts");
const { newLoop } = await import("../build-loop.ts");
const { parsePrs } = await import("../prs.ts");
import type { Facts } from "../review-labels.ts";
import type { LoopIo } from "../loop-beat.ts";
import type { GithubEvent, Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";

type C = Crew & { loop: Loop };
const fresh = (): C => ({ key: "ENTAPPS-221", workers: [], log: [], loop: newLoop("ENTAPPS-221", { repo: "/r", worktree: "/r-221", base: "abc" }) });
const H1 = "1111111aaaa", H2 = "2222222bbbb", M1 = "m111111main", M2 = "m222222main";
const facts = (over: Partial<Facts> = {}): Facts => ({ state: "open", head: H1, conflict: false, mergeable: true, ci: "success", failing: [], unresolved: 0, label: {}, said: [], threads: [], decision: null, reviews: [], merge: "clean", base: M1, ...over });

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
  for (const bad of [{ ci: "pending" as const }, { ci: null }, { unresolved: 1 }, { mergeable: false }, { merge: "blocked" }, { merge: "unstable" }, { merge: null }]) assert.equal(reviewStep(facts({ label: ok, ...bad }), item, true).act, "none");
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

// ── a reviewer who isn't Lannon, and GitHub's merge state (#112, Trailboss #384) ──

const LITT_153 = fs.readFileSync(new URL("./fixtures/litt-153.json", import.meta.url), "utf8");
const R153 = "b6097b7a202684dd54bd42037a10522480cd0d2a";
const rabbit = (state: "changes" | "approved" | "dismissed", sha = H1, at = "2026-11-12T09:40:00Z") => ({ by: "coderabbitai", state, at, sha, body: "Preserve conditions in reviewer notes." });

test("litt #153 as GitHub gave it: CodeRabbit's changes requested at the head is read, and sends the item back once, naming it and why", () => {
  const f = parseFacts(LITT_153);
  assert.deepEqual([f.decision, f.merge, f.mergeable, f.ci, f.head], ["changes", "clean", true, "success", R153]);
  assert.deepEqual(f.reviews.map((r) => [r.by, r.state, r.sha]), [["coderabbitai", "changes", R153]]);
  assert.deepEqual(f.said, [], "CodeRabbit's words aren't Lannon's");
  // Zero open threads still sends it back: the review is the fact, not the thread count.
  const item = { pr: { number: 153 }, github: [] };
  for (const g of [f, { ...f, unresolved: 0, threads: [] }]) {
    const s = reviewStep(g, item, true);
    assert.equal(s.act, "send-back");
    if (s.act !== "send-back") continue;
    assert.deepEqual([s.kind, s.key], ["review", `review:153:${R153}`]);
    assert.match(s.why, /coderabbitai requested changes on PR #153 at b6097b7/);
    assert.match(s.notes, /clauseText[\s\S]*semicolons/, "the reason, from CodeRabbit's own review");
    assert.doesNotMatch(s.notes, /<!--|<summary>|<img/, "plain text, no HTML");
    assert.match(sendBackText("ENTAPPS-647", s), /The review, and the open review threads/);
  }
  assert.equal(reviewStep(f, { pr: { number: 153 }, github: [{ key: `review:153:${R153}` }] } as never, true).act, "none", "told once per head, and never merged while it holds");
});

test("through the beat: a reviewer's changes requested sends it back once per head; Lannon's own review never counts", () => {
  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f, { autoMerge: true });
  toPrOpen(c, w.io);
  f.now = facts({ decision: "changes", reviews: [rabbit("changes")], label: { approved: { at: "2026-11-12T09:30:00Z", sha: H1 } } });
  beatLoop(c, w.io);
  assert.deepEqual([c.loop.items[0].state, c.loop.items[0].github?.map((g) => g.kind)], ["changes", ["review"]]);
  assert.ok(!w.calls.some((x) => x.startsWith("squash")), "his approved label doesn't merge past CodeRabbit");
  assert.match(w.told.filter((t) => t.kind === "github")[0].text, /coderabbitai requested changes on PR #91 at 1111111[\s\S]*Preserve conditions/);
  beatLoop(c, { ...w.io, at: "2026-11-12T10:10:00.000Z" });
  assert.equal(w.told.filter((t) => t.kind === "github").length, 1, "the same head isn't told twice");

  // The fix pushed: CodeRabbit's old review is of another head. It holds the merge but isn't told again until it reviews the new head.
  const item = { pr: { number: 91 }, github: [{ key: `review:91:${H1}` }] };
  const ok2 = { approved: { at: "2026-11-12T11:00:00Z", sha: H2 } };
  assert.equal(reviewStep(facts({ head: H2, decision: "changes", reviews: [rabbit("changes")], label: ok2 }), item as never, true).act, "none");
  const again = reviewStep(facts({ head: H2, decision: "changes", reviews: [rabbit("changes", H2, "2026-11-12T11:10:00Z")] }), item as never, true);
  assert.deepEqual([again.act, again.act === "send-back" && again.key], ["send-back", `review:91:${H2}`], "a new request on the new head is the next round");

  // Lannon's own GitHub review is left out: he reviews by label.
  const raw = JSON.parse(LITT_153);
  raw.data.repository.pullRequest.latestOpinionatedReviews.nodes[0].author.login = "lkhau-hadrian";
  assert.deepEqual(parseFacts(JSON.stringify(raw)).reviews, []);
});

test("a later approval or a dismissal clears the hold, and the approved label merges at CLEAN", () => {
  const ok = { approved: { at: "2026-11-12T09:30:00Z", sha: H1 } };
  const told = { pr: { number: 91 }, github: [{ key: `review:91:${H1}` }] } as never;
  assert.equal(reviewStep(facts({ label: ok, decision: "changes", reviews: [rabbit("changes")] }), told, true).act, "none", "held");
  assert.deepEqual(reviewStep(facts({ label: ok, decision: "approved", reviews: [rabbit("approved", H1, "2026-11-12T10:00:00Z")] }), told, true), { act: "merge", sha: H1 });
  assert.deepEqual(reviewStep(facts({ label: ok, decision: null, reviews: [rabbit("dismissed", H1, "2026-11-12T10:00:00Z")] }), told, true), { act: "merge", sha: H1 });

  // From GitHub's answer: the reviewer's latest decisive review is the one that counts.
  const raw = JSON.parse(LITT_153), pr = raw.data.repository.pullRequest;
  const cr = pr.latestOpinionatedReviews.nodes[0];
  pr.latestOpinionatedReviews.nodes = [cr, { ...cr, state: "APPROVED", body: "LGTM", submittedAt: "2026-11-19T05:00:00Z" }];
  pr.reviewDecision = "APPROVED";
  const f = parseFacts(JSON.stringify(raw));
  assert.deepEqual([f.decision, f.reviews.map((r) => r.state)], ["approved", ["approved"]]);
  pr.latestOpinionatedReviews.nodes = [{ ...cr, state: "DISMISSED" }];
  pr.reviewDecision = "REVIEW_REQUIRED";
  assert.deepEqual(parseFacts(JSON.stringify(raw)).reviews.map((r) => r.state), ["dismissed"]);
  assert.equal(reviewStep(parseFacts(JSON.stringify(raw)), { pr: { number: 153 }, github: [] }, true).act, "none", "nothing to send back once dismissed");
});

test("a blocked merge state never squash-merges; BEHIND sends one rebase note per head and main tip", () => {
  const ok = { approved: { at: "2026-11-12T09:30:00Z", sha: H1 } };
  const github: GithubEvent[] = [];
  const item = { pr: { number: 91 }, github };
  for (const m of ["blocked", "dirty", "unstable", "unknown", "draft", "has_hooks"]) assert.equal(reviewStep(facts({ label: ok, merge: m }), item, true).act, "none", m);
  // GitHub says REVIEW_REQUIRED-free CHANGES_REQUESTED with no reviewer we can name: still no merge.
  assert.equal(reviewStep(facts({ label: ok, decision: "changes" }), item, true).act, "none");

  const s = reviewStep(facts({ label: ok, merge: "behind" }), item, true);
  assert.deepEqual([s.act, s.act === "send-back" && s.kind, s.act === "send-back" && s.key], ["send-back", "behind", `behind:91:${H1}:${M1}`]);
  if (s.act === "send-back") assert.match(`${s.why}\n${s.notes}`, /behind main at 1111111 \(main is at m111111\)[\s\S]*git rebase origin\/main/);
  github.push({ at: "2026-11-12T10:00:00Z", key: `behind:91:${H1}:${M1}`, kind: "behind", text: "behind" });
  assert.equal(reviewStep(facts({ label: ok, merge: "behind" }), item, true).act, "none", "the same main tip isn't told twice, and nothing merges");
  const moved = reviewStep(facts({ label: ok, merge: "behind", base: M2 }), item, true);
  assert.equal(moved.act === "send-back" && moved.key, `behind:91:${H1}:${M2}`, "main moved on: told once more");
  const rebased = reviewStep(facts({ head: H2, merge: "behind" }), item, true);
  assert.equal(rebased.act === "send-back" && rebased.key, `behind:91:${H2}:${M1}`, "a new head is told once too");

  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f, { autoMerge: true });
  toPrOpen(c, w.io);
  f.now = facts({ label: ok, merge: "behind" });
  beatLoop(c, w.io);
  assert.deepEqual([c.loop.items[0].state, c.loop.items[0].github?.at(-1)?.kind], ["changes", "behind"]);
  assert.ok(!w.calls.some((x) => x.startsWith("squash")));
});

test("the PRs page shows the hold: who asked for changes, and a merge state that isn't clean", () => {
  const row = (over: object) => parsePrs(JSON.stringify([{ number: 153, title: "[ENTAPPS-647] x", url: "u", headRefName: "agent/entapps-313", baseRefName: "main", isDraft: false, state: "OPEN", createdAt: "", updatedAt: "", mergedAt: null, statusCheckRollup: [{ name: "test", conclusion: "SUCCESS" }], labels: [], ...over }]), "Hadrian-MTV/litt", false)[0];
  const held = row({ reviewDecision: "CHANGES_REQUESTED", mergeStateStatus: "CLEAN", latestReviews: [{ author: { login: "coderabbitai" }, state: "CHANGES_REQUESTED" }] });
  assert.deepEqual([held.merge, held.waits.on], ["clean", "agent"]);
  assert.match(held.waits.why, /Changes requested by coderabbitai: holds the merge/);
  const behind = row({ mergeStateStatus: "BEHIND" });
  assert.deepEqual([behind.merge, behind.waits.on, behind.waits.why], ["behind", "agent", "Behind main: needs a rebase before it merges"]);
  assert.equal(row({ mergeStateStatus: "CLEAN" }).waits.on, "you");
});

// A red main (gh#116, Trailboss G189–G193): a check that fails on main's tip too isn't the Builder's.
const redMain = (sha = M1, failing = ["test"]) => ({ sha, ci: "failure" as const, failing });

test("main's tip and its checks are read in the same call", () => {
  const raw = JSON.parse(LITT_153), pr = raw.data.repository.pullRequest;
  pr.baseRef = { target: { oid: M1, statusCheckRollup: { state: "FAILURE", contexts: { nodes: [{ __typename: "CheckRun", name: "test", conclusion: "FAILURE" }, { __typename: "CheckRun", name: "lint", conclusion: "SUCCESS" }] } } } };
  assert.deepEqual(parseFacts(JSON.stringify(raw)).main, { sha: M1, ci: "failure", failing: ["test"] });
  pr.baseRef = { target: { oid: M1, statusCheckRollup: null } };
  assert.deepEqual(parseFacts(JSON.stringify(raw)).main, { sha: M1, ci: null, failing: [] });
});

test("PR and main red on the same check: no send-back, the task lead hears once per main commit; a check only the PR fails still goes back", () => {
  const item = { pr: { number: 91 }, github: [] };
  const s = reviewStep(facts({ ci: "failure", failing: ["test"], main: redMain() }), item, false);
  assert.deepEqual(s, { act: "held", key: `held:91:${H1}:${M1}`, main: M1, checks: ["test"] });
  const own = reviewStep(facts({ ci: "failure", failing: ["test", "lint"], main: redMain() }), item, false);
  assert.deepEqual([own.act, own.act === "send-back" && own.key], ["send-back", `ci:91:${H1}`], "lint is the PR's own: sent back as now");
  if (own.act === "send-back") assert.match(own.notes, /- lint\n- test fails on main too \(m111111\): not this branch's to fix/);
  assert.equal(reviewStep(facts({ ci: "failure", failing: ["test"], main: redMain(M1, ["lint"]) }), item, false).act, "send-back", "main red on another check: the PR's");

  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f, { lead: () => "wezterm:lead" });
  toPrOpen(c, w.io);
  const sent = () => w.told.filter((t) => t.kind === "github").length, notes = () => c.log.filter((e) => /Main is red/.test(e.text));
  const before = sent();
  f.now = facts({ ci: "failure", failing: ["test"], main: redMain() });
  beatLoop(c, w.io);
  const i = c.loop.items[0];
  assert.deepEqual([i.state, sent() - before, i.github?.map((g) => g.kind)], ["pr-open", 0, ["held"]], "nothing sent back, the item stays pr-open");
  assert.equal(notes().length, 1);
  assert.match(notes()[0].text, /Main is red at m111111 \(test\), and PR #91 for A-1 fails the same at 1111111: not the Builder's to fix/);
  assert.match(w.told.filter((t) => t.kind === "loop-update").at(-1)!.text, /Main is red at m111111/, "it reaches the task lead");
  beatLoop(c, { ...w.io, at: "2026-11-12T10:10:00.000Z" });
  f.now = facts({ head: H2, ci: "failure", failing: ["test"], main: redMain() });
  beatLoop(c, { ...w.io, at: "2026-11-12T10:20:00.000Z" });
  assert.deepEqual([notes().length, sent() - before], [1, 0], "same main commit: no second note, even on a new head");
  f.now = facts({ head: H2, ci: "failure", failing: ["test"], main: redMain(M2), base: M2 });
  beatLoop(c, { ...w.io, at: "2026-11-12T10:30:00.000Z" });
  assert.deepEqual([notes().length, sent() - before], [2, 0], "main moved on and is still red: one more note");
  assert.match(notes()[1].text, /Main is red at m222222/);
  assert.ok(!w.calls.some((x) => x.startsWith("squash")));
});

test("main going green releases the held send-back, with a rebase first; main's next tip still running keeps it held", () => {
  const c = fresh(); const f = { now: facts() as Facts | null }; const w = world(f);
  toPrOpen(c, w.io);
  f.now = facts({ ci: "failure", failing: ["test"], main: redMain() });
  beatLoop(c, w.io);
  f.now = facts({ ci: "failure", failing: ["test"], main: { sha: M2, ci: "pending", failing: [] }, base: M2 });
  beatLoop(c, { ...w.io, at: "2026-11-12T10:10:00.000Z" });
  assert.deepEqual([c.loop.items[0].state, w.told.filter((t) => t.kind === "github").length], ["pr-open", 0], "main's fix still running: held");
  f.now = facts({ ci: "failure", failing: ["test"], main: { sha: M2, ci: "success", failing: [] }, base: M2 });
  beatLoop(c, { ...w.io, at: "2026-11-12T10:20:00.000Z" });
  const i = c.loop.items[0], msg = w.told.filter((t) => t.kind === "github");
  assert.deepEqual([i.state, i.github?.map((g) => g.kind), msg.length], ["changes", ["held", "ci"], 1]);
  assert.match(msg[0].text, /checks failed on PR #91 at 1111111[\s\S]*- test\n- Main was red on these and is green now at m222222: rebase onto origin\/main first/);

  // Red only on the PR, main green: sent back at once, as before.
  const d = fresh(); const g = { now: facts() as Facts | null }; const v = world(g);
  toPrOpen(d, v.io);
  g.now = facts({ ci: "failure", failing: ["test"], main: { sha: M1, ci: "success", failing: [] } });
  beatLoop(d, v.io);
  assert.deepEqual([d.loop.items[0].state, d.loop.items[0].github?.map((x) => x.kind)], ["changes", ["ci"]]);
  assert.doesNotMatch(v.told.filter((t) => t.kind === "github")[0].text, /Main was red/);
});
