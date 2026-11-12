// `ops agent` on the two-seat loop: each command's effect on the loop, its seats and the log,
// with the windows, GitHub and the inbox stood in for.
import assert from "node:assert/strict";
import test from "node:test";
import { afterMerge, ask, close, done, hand, hasLoop, merge, Refused, review, tell, wake, type Io } from "../loop-cli.ts";
import { newLoop, type Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";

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
  ask(c, "A-1", "which wording?", w.io);
  assert.deepEqual([c.loop.items[0].question, w.pings.at(-1)], ["which wording?", "question: The builder needs you on A-1"]);
  tell(c, "builder", "the second one", w.io);
  assert.deepEqual([c.loop.items[0].question, w.told.at(-1)![1]], [undefined, "the second one"]);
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
