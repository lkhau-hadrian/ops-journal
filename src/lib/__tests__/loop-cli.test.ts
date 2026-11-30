// `ops agent` on the two-seat loop: each command's effect on the loop, its seats and the log,
// with the windows, GitHub and the inbox stood in for.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { afterMerge, ask, close, done, hand, hasLoop, merge, Refused, review, tell, wake, type Io } from "../loop-cli.ts";
import { newLoop, type Loop } from "../build-loop.ts";
import { git, touchedSince } from "../loop-git.ts";
import { parseContract } from "../criteria.ts";
import type { Crew } from "../crew.ts";
import { parseAsk, type Ask } from "../ask.ts";

/** A question as a seat asks it: two options, b recommended and the default, due an hour after it's asked. */
const q = (question: string, more: Partial<Parameters<typeof parseAsk>[0]> = {}) => parseAsk({ question, options: "the first | the second", recommend: "b", because: "it reads better", default: "b", by: "2026-10-27T13:00:00.000Z", from: "the Builder", ...more }, "q_1", "2026-10-27T12:00:00.000Z") as Ask;

type C = Crew & { loop: Loop };
const fresh = (): C => ({ key: "ENTAPPS-221", workers: [], log: [], loop: newLoop("ENTAPPS-221", { repo: "/repos/litt", worktree: "/repos/litt-entapps-221", base: "abc" }) });

/** A fake world: windows open on spawn and stay until closed; everything said and pinged is kept. */
function world(over: Partial<Io> & { baseOk?: boolean } = {}) {
  const open = new Set<string>(); let n = 0;
  const spawned: string[] = [], told: [string, string][] = [], pings: string[] = [], nudges: string[] = [], prs: string[] = [];
  const io: Io = {
    spawn: (role, _brief, title) => { const s = `wezterm:${++n}`; open.add(s); spawned.push(`${role} ${title}`); return s; },
    tell: (s, text) => { if (!open.has(s)) return false; told.push([s, text]); return true; },
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) open.delete(s); },
    brief: (role, item, note) => `${role} brief for ${item.key}${note ? ` + note` : ""}`,
    openPr: (title) => { prs.push(title); return { number: 90 + prs.length, url: `u${prs.length}` }; },
    baseOnMain: () => ({ ok: over.baseOk ?? true, basedOn: over.baseOk === false ? { branch: "feat/other", pr: 82 } : null }),
    ping: (p) => pings.push(`${p.kind}: ${p.title}`),
    nudge: (w) => nudges.push(w),
    now: () => "2026-10-27T12:00:00.000Z",
    ...over,
  };
  return { io, open, spawned, told, pings, nudges, prs };
}
const lead = { lead: true, because: "go" };

test("hand: the first item starts the builder in one window; the second queues; the task lead needs Lannon's word", () => {
  const c = fresh(); const w = world();
  const a = hand(c, "ENTAPPS-269", { lead: false }, w.io);
  assert.deepEqual([a.started, a.item.state, c.loop.seats.builder.surface], [true, "building", "wezterm:1"]);
  assert.deepEqual(w.spawned, ["builder ENTAPPS-221 · builder · ENTAPPS-269"]);
  const b = hand(c, "ENTAPPS-283", lead, w.io);
  assert.deepEqual([b.started, b.item.state, b.item.because, w.spawned.length], [false, "queued", "go", 1]);
  assert.throws(() => hand(c, "ENTAPPS-284", { lead: true }, w.io), Refused);
  assert.match(c.log.at(-1)!.text, /handed ENTAPPS-283 to the builder; it waits behind ENTAPPS-269 \(1 in the queue\)/);
});

test("done wakes the reviewer; changes wakes the same builder with the notes; a resubmission goes back to the open reviewer window", () => {
  const c = fresh(); const w = world();
  hand(c, "ENTAPPS-269", { lead: false }, w.io);
  const d = done(c, "ENTAPPS-269", { summary: "did it", tests: "12 pass", report: "/r/1", outcome: "shipped" }, w.io);
  assert.deepEqual([d.closed, d.item.state, c.loop.seats.reviewer.surface, w.spawned.length], [false, "in review", "wezterm:2", 2]);
  review(c, "ENTAPPS-269", "changes", "one note", w.io);
  assert.equal(d.item.state, "changes");
  assert.equal(w.spawned.length, 2, "no new builder: the same seat's window is told");
  assert.match(w.told.at(-1)![1], /changes needed on ENTAPPS-269\. one note/);
  assert.equal(w.told.at(-1)![0], "wezterm:1", "typed into the builder's window");
  done(c, "ENTAPPS-269", { summary: "fixed", tests: "12 pass", report: "/r/2", outcome: "shipped" }, w.io);
  assert.equal(w.spawned.length, 2, "the reviewer's window is still open: told, not respawned");
  assert.match(w.told.at(-1)![1], /fixed your notes and resubmitted ENTAPPS-269/);
  review(c, "ENTAPPS-269", "approve", "checked, 12 pass", w.io);
  assert.deepEqual(d.item.rounds.map((r) => r.verdict), ["changes", "approved"]);
  assert.match(w.nudges.at(-1)!, /ENTAPPS-269 is approved by the reviewer/);
  assert.throws(() => review(c, "ENTAPPS-269", "approve", "", w.io), /give your reasons/);
});

test("merge opens the PR against main and keeps the worktree: the item is pr-open, nothing starts, and a second merge returns the same PR", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io); hand(c, "A-2", { lead: false }, w.io);
  assert.throws(() => merge(c, "A-1", lead, { title: "t", body: "b" }, w.io), /open its PR after the review approves it/);
  done(c, "A-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, w.io);
  review(c, "A-1", "approve", "ok", w.io);
  const m = merge(c, "A-1", lead, { title: "[A-1] t", body: "b" }, w.io);
  assert.deepEqual([m.item.state, m.pr.number, w.prs, c.loop.items[1].state], ["pr-open", 91, ["[A-1] t"], "queued"]);
  assert.deepEqual(merge(c, "A-1", lead, { title: "x", body: "y" }, w.io).already, true);
  assert.equal(w.prs.length, 1);
  assert.match(c.log.at(-1)!.text, /opened PR #91 for A-1 .* The branch and worktree stay until it merges/);
});

test("merge after its own screenshot commit (ENTAPPS-1065, 30 Nov): the approval holds only while every commit since it touches the item's docs/pr-assets folder", () => {
  // Real git in a temp repo: each case approves at A, then makes its commits, then merges.
  const cases: { name: string; commits: string[][]; stale: boolean }[] = [
    { name: "no commits since the approval", commits: [], stale: false },
    { name: "one commit adding only the item's screenshot", commits: [["docs/pr-assets/entapps-1065/x.png"]], stale: false },
    { name: "the screenshot commit, then one touching another file", commits: [["docs/pr-assets/entapps-1065/x.png"], ["src/app.ts"]], stale: true },
    { name: "one commit with the screenshot and another file", commits: [["docs/pr-assets/entapps-1065/x.png", "src/app.ts"]], stale: true },
    { name: "a screenshot under another item's folder", commits: [["docs/pr-assets/entapps-1066/x.png"]], stale: true },
    { name: "a folder that only starts with the item's key", commits: [["docs/pr-assets/entapps-10650/x.png"]], stale: true },
  ];
  for (const k of cases) {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "loop-cli-stale-"));
    let n = 0;
    const commit = (files: string[]) => {
      for (const f of files) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), `${f} ${++n}\n`); }
      git(repo, "add", "-A"); git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", files.join(" "));
    };
    git(repo, "init", "-q", "-b", "main"); commit(["src/app.ts", "README.md"]);
    const c = fresh();
    const w = world({ head: () => git(repo, "rev-parse", "HEAD"), touchedSince: (from) => touchedSince(repo, from) });
    hand(c, "ENTAPPS-1065", { lead: false }, w.io);
    done(c, "ENTAPPS-1065", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, w.io);
    review(c, "ENTAPPS-1065", "approve", "ok", w.io);
    for (const files of k.commits) commit(files);
    const go = () => merge(c, "ENTAPPS-1065", lead, { title: "t", body: "b" }, w.io);
    if (k.stale) assert.throws(go, /the verdict is stale/, k.name);
    else assert.equal(go().item.state, "pr-open", k.name);
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("merge refuses a branch based on an unmerged PR, naming it; the item stays approved", () => {
  const c = fresh(); const w = world({ baseOk: false });
  hand(c, "A-1", { lead: false }, w.io);
  done(c, "A-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, w.io);
  review(c, "A-1", "approve", "ok", w.io);
  assert.throws(() => merge(c, "A-1", lead, { title: "t", body: "b" }, w.io), /isn't on main yet \(feat\/other, PR #82\)/);
  assert.deepEqual([c.loop.items[0].state, w.prs.length], ["in review", 0]);
});

test("afterMerge (the watcher): merged → reset the free branch → the next item starts from main in the builder's window → the reviewer's window closes", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io); hand(c, "A-2", { lead: false }, w.io);
  done(c, "A-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, w.io);
  review(c, "A-1", "approve", "ok", w.io);
  merge(c, "A-1", lead, { title: "t", body: "b" }, w.io);
  const order: string[] = [];
  const reset = () => { order.push(`reset (A-1 is ${c.loop.items[0].state}, branch holder: ${c.loop.items.find((i) => ["building", "changes", "in review", "pr-open"].includes(i.state))?.key ?? "none"})`); return { tag: null, leftovers: false }; };
  const r = afterMerge(c, "A-1", "2026-10-27T13:00:00.000Z", reset, w.io);
  assert.deepEqual(order, ["reset (A-1 is merged, branch holder: none)"], "the reset runs after merged and before the next item starts");
  assert.deepEqual([r.next?.key, r.next?.state, c.loop.items[0].pr?.merged], ["A-2", "building", "2026-10-27T13:00:00.000Z"]);
  assert.equal(w.open.has("wezterm:2"), false, "the reviewer's window is closed");
  assert.equal(w.open.has("wezterm:1"), true, "the builder's window stays, told about A-2");
  assert.throws(() => afterMerge(c, "A-1", "x", reset, w.io), /only an open PR merges/);
});

test("done with already-done or blocked closes the item: the branch frees and the next item starts", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io); hand(c, "A-2", { lead: false }, w.io);
  const d = done(c, "A-1", { summary: "was done in #80", tests: "", report: "/r", outcome: "already-done" }, w.io);
  assert.deepEqual([d.closed, d.item.state, c.loop.items[1].state], [true, "closed", "building"]);
  assert.match(w.pings.at(-1)!, /^complete: A-1 complete/);
  const x = close(c, "A-2", lead, w.io);
  assert.deepEqual([x.item.state, x.next], ["closed", null]);
});

test("ask marks the item's question and pings; tell types into the seat's window and clears it; a closed window is refused", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  ask(c, "A-1", q("which wording?"), w.io);
  assert.deepEqual([c.loop.items[0].question, w.pings.at(-1)], ["which wording?", "question: The builder needs you on A-1"]);
  tell(c, "builder", "something else entirely", w.io);
  assert.deepEqual([c.loop.items[0].question, c.loop.items[0].ask, w.told.at(-1)![1]], [undefined, undefined, "something else entirely"]);
  assert.throws(() => tell(c, "reviewer", "hi", w.io), /the reviewer's window is closed; wake it first/);
  const s = wake(c, "reviewer", c.loop.items[0], w.io);
  assert.equal(s, c.loop.seats.reviewer.surface);
  assert.equal(c.loop.seats.reviewer.history.at(-1)?.what, "reviewer window opened for A-1");
});

test("hasLoop: a crew file without a loop stays on the old per-agent path", () => {
  assert.equal(hasLoop({ key: "ENTAPPS-221", workers: [], log: [] }), false);
  assert.equal(hasLoop(fresh()), true);
});

test("review notes and a resubmission say what they are, so they go to the seat's inbox file, not typed whole (TE-25)", () => {
  const c = fresh(); const msgs: { kind: string; key: string; seat?: string | null }[] = [];
  const w = world();
  const type = w.io.tell;
  w.io.tell = (s, text, m) => { if (m) msgs.push(m); return type(s, text, m); };
  hand(c, "ENTAPPS-269", { lead: false }, w.io);
  done(c, "ENTAPPS-269", { summary: "did it", tests: "12 pass", report: "/r/1", outcome: "shipped" }, w.io);
  review(c, "ENTAPPS-269", "changes", "one note", w.io);
  done(c, "ENTAPPS-269", { summary: "fixed", tests: "12 pass", report: "/r/2", outcome: "shipped" }, w.io);
  assert.deepEqual(msgs, [
    { kind: "review-notes", key: "review-notes:ENTAPPS-269:round-1", seat: "seat:ENTAPPS-221:builder" },
    { kind: "resubmitted", key: "resubmitted:ENTAPPS-269:round-2", seat: "seat:ENTAPPS-221:reviewer" },
  ]);
  tell(c, "builder", "go ahead", w.io);
  assert.equal(msgs.length, 2, "Lannon's own words (ops agent tell) carry no Msg: they stay typed");
});

test("criteria (#80): hand reads them onto the item and warns when there are none; approve is refused while one fails or isn't scored; the round keeps the sheet and the commit", () => {
  const c = fresh(); let head = "aaa111";
  const contract = (s: string) => parseContract(s === "ENTAPPS-269" ? "h2. Acceptance criteria\n* {{npm test}} passes\n* The page shows the verdict\nh2. Do not touch\n* {{src/lib/inbox.ts}}" : "Just do it.", s, "t");
  const w = world({ contract, head: () => head, changedFiles: () => ["src/lib/criteria.ts"] });
  const h = hand(c, "ENTAPPS-269", { lead: false }, w.io);
  assert.deepEqual(h.item.contract!.criteria.map((x) => x.id), ["AC-1", "AC-2", "DNT-1"]);
  assert.equal(h.warning, undefined);
  const q = hand(c, "ENTAPPS-283", lead, w.io);
  assert.match(q.warning!, /ENTAPPS-283 has no "Acceptance criteria" heading/);
  assert.match(c.log.at(-1)!.text, /no "Acceptance criteria" heading/);
  done(c, "ENTAPPS-269", { summary: "did it", tests: "12 pass", report: "/r/1", outcome: "shipped" }, w.io);
  const pass = (id: string) => ({ id, verdict: "pass" as const, note: "read it" });
  assert.throws(() => review(c, "ENTAPPS-269", "approve", "fine", w.io), /score every criterion before approving: missing AC-1, AC-2, DNT-1/);
  assert.throws(() => review(c, "ENTAPPS-269", "approve", "fine", w.io, [pass("AC-1"), { id: "AC-2", verdict: "fail", note: "not shown" }, pass("DNT-1")]), /AC-2 failed: the item can't be approved/);
  assert.equal(c.loop.items[0].rounds.length, 0, "a refused verdict records nothing");
  review(c, "ENTAPPS-269", "changes", "the verdict isn't on the page", w.io, [{ id: "AC-2", verdict: "fail", note: "loop-workspace.tsx draws no sheet" }]);
  assert.match(w.told.at(-1)![1], /Failing criteria: AC-2 \(The page shows the verdict\): loop-workspace\.tsx draws no sheet/);
  assert.deepEqual(c.loop.items[0].rounds[0], { n: 1, at: c.loop.items[0].rounds[0].at, verdict: "changes", notes: "the verdict isn't on the page", criteria: [{ id: "AC-2", verdict: "fail", note: "loop-workspace.tsx draws no sheet" }], head: "aaa111" });
  head = "bbb222";
  done(c, "ENTAPPS-269", { summary: "fixed", tests: "12 pass", report: "/r/2", outcome: "shipped" }, w.io);
  review(c, "ENTAPPS-269", "approve", "checked", w.io, [pass("AC-1"), { id: "AC-2", verdict: "n/a", note: "Lannon checks the panel by eye" }, pass("DNT-1")]);
  assert.equal(c.loop.items[0].rounds[1].head, "bbb222");
  assert.match(w.nudges.at(-1)!, /Criteria the Reviewer couldn't check, for him: AC-2: Lannon checks the panel by eye/);
  // A commit after the approval makes it stale (JR-2): no PR from it.
  head = "ccc333";
  assert.throws(() => merge(c, "ENTAPPS-269", lead, { title: "t", body: "b" }, w.io), /the review approved bbb222, but the branch is at ccc333 now: the verdict is stale/);
  head = "bbb222";
  assert.equal(merge(c, "ENTAPPS-269", lead, { title: "t", body: "b" }, w.io).pr.number, 91);
});

test("criteria (#80): a do-not-touch the diff touches can't pass without naming the file", () => {
  const c = fresh();
  const w = world({ contract: (s) => parseContract("## Acceptance criteria\n- works\n## Do not touch\n- `src/lib/inbox.ts`", s, "t"), changedFiles: () => ["src/lib/inbox.ts"] });
  hand(c, "ENTAPPS-269", { lead: false }, w.io);
  done(c, "ENTAPPS-269", { summary: "did it", tests: "12 pass", report: "/r/1", outcome: "shipped" }, w.io);
  const ok = { id: "AC-1", verdict: "pass" as const, note: "npm test 12/12" };
  assert.throws(() => review(c, "ENTAPPS-269", "approve", "fine", w.io, [ok, { id: "DNT-1", verdict: "pass", note: "looks fine" }]), /DNT-1 is do-not-touch and the diff touches src\/lib\/inbox\.ts/);
  review(c, "ENTAPPS-269", "changes", "inbox.ts is off limits", w.io, [ok, { id: "DNT-1", verdict: "fail", note: "inbox.ts +12 lines" }]);
  assert.equal(c.loop.items[0].state, "changes");
});

test("a one-word answer picks the option: typed in full to the Builder, and one decision-log line, by Lannon", () => {
  const c = fresh(); const decided: unknown[] = [];
  const w = world({ decide: (d) => decided.push(d) });
  hand(c, "A-1", { lead: false }, w.io);
  ask(c, "A-1", q("Clamp or equal height?", { options: "Clamp | Equal height", changes: "tile height" }), w.io);
  const r = tell(c, "builder", "b", w.io);
  assert.equal(r.typed, `Lannon's answer to "Clamp or equal height?": (b) Equal height.`);
  assert.equal(w.told.at(-1)![1], r.typed);
  assert.deepEqual(decided, [{ subtask: "A-1", id: "q_1", question: "Clamp or equal height?", options: ["Clamp", "Equal height"], recommend: 1, because: "it reads better", choice: 1, answer: "(b) Equal height", by: "Lannon", from: "the Builder", changes: "tile height" }]);
  tell(c, "builder", "b", w.io);
  assert.equal(decided.length, 1, "answered once: a later word to the Builder is only a message");
});

test("wake marks the window it went into, so the heartbeat checks the seat answered (gh#114); an open window with no note isn't woken", () => {
  const c = fresh(); const woke: string[] = [];
  const w = world({ woke: (s, role) => woke.push(`${role} ${s}`) });
  hand(c, "A-1", { lead: false }, w.io);
  assert.deepEqual(woke, ["builder wezterm:1"], "a window opened for the seat");
  wake(c, "builder", c.loop.items[0], w.io);
  assert.deepEqual(woke, ["builder wezterm:1"], "open already, nothing typed: nothing to check");
  wake(c, "builder", c.loop.items[0], w.io, "Review: changes needed on A-1.");
  assert.deepEqual(woke, ["builder wezterm:1", "builder wezterm:1"], "a note typed into its open window");
});
