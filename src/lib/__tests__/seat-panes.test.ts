// gh#413 (FLOOR-10), the pure parts: a pane's life from what runs in it, a seat's panes by its id
// and worktree, the refusal of a second live seat of a role, the beat's re-binding, a Reviewer not
// running on an unread resubmission (ENTAPPS-293), and a wake that waits for its window to be up.
import assert from "node:assert/strict";
import test from "node:test";
import { paneLife } from "../surface.ts";
import { crewSeats, inWorktree, placeSeat, reconcileSeats, seatPanesOf, seatRole, SeatTaken } from "../seat-panes.ts";
import type { SessionInfo } from "../tmux.ts";
import { beatLoop, BEAT_MS, type LoopIo } from "../loop-beat.ts";
import { wake } from "../loop-cli.ts";
import { newLoop, type Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import type { InboxMsg } from "../inbox.ts";

const NOW = Date.parse("2026-11-30T21:30:00.000Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const sess = (name: string, o: Partial<SessionInfo> = {}): SessionInfo => ({ name, ticket: "291", segment: name.slice(-6), title: "", attached: 0, cwd: "/tmp", created: ago(30), seat: "", command: "claude", ...o });
const WT = "/tmp/litt-entapps-214-s1";
const B = "seat:ENTAPPS-214:S1:builder";
const bySeat = (s: SessionInfo) => s.seat || null;

test("a pane is ended only at a shell past its start; Claude, node or npm is live, and so is a new pane's shell", () => {
  assert.equal(paneLife({ command: "zsh", created: ago(5) }, NOW), "ended", "ENTAPPS-214 S1: its Claude exited to the shell");
  assert.equal(paneLife({ command: "-zsh", created: ago(5) }, NOW), "ended");
  for (const c of ["claude", "node", "npm", "2.1.3", "sleep"]) assert.equal(paneLife({ command: c, created: ago(5) }, NOW), "live", c);
  assert.equal(paneLife({ command: "zsh", created: ago(0.5) }, NOW), "live", "a pane in its first minute runs the script before claude");
});

test("worktrees match by folder, never by prefix", () => {
  assert.ok(inWorktree(WT, WT));
  assert.ok(inWorktree(`${WT}/app`, WT), "a loop seat opens in the project's folder there");
  assert.ok(!inWorktree(`${WT}0`, WT), "s10 isn't s1");
  assert.ok(!inWorktree("", WT));
  assert.equal(seatRole(B), "builder");
  assert.equal(seatRole("seat:ENTAPPS-292:planner"), "planner");
});

test("a seat's panes: its live one (newest of copies), its ended one, and another live seat of its role in the worktree", () => {
  const all = [
    sess("mc-291-s_aaaaaa", { seat: B, cwd: WT, created: ago(60) }),
    sess("mc-291-s_bbbbbb", { seat: B, cwd: WT, created: ago(20) }), // a retried wake's copy (#211)
    sess("mc-291-s_cccccc", { seat: B, cwd: "/tmp/elsewhere" }), // the right seat, the wrong worktree: not its pane
    sess("mc-291-s_dddddd", { seat: "seat:ENTAPPS-214:S1:reviewer", cwd: WT }),
  ];
  const p = seatPanesOf({ id: B, worktree: WT }, all, bySeat, NOW);
  assert.equal(p.live?.name, "mc-291-s_bbbbbb");
  assert.deepEqual(p.extra.map((x) => x.name), ["mc-291-s_aaaaaa"]);
  assert.equal(p.clash, null, "a Reviewer in the Builder's worktree is no clash");
  const ended = seatPanesOf({ id: B, worktree: WT }, [sess("mc-186-s_8125y8", { seat: B, cwd: WT, command: "zsh" })], bySeat, NOW);
  assert.equal(ended.live, null);
  assert.equal(ended.ended?.name, "mc-186-s_8125y8");
  const other = seatPanesOf({ id: "seat:ENTAPPS-746:S1:builder", worktree: WT }, all, bySeat, NOW);
  assert.equal(other.clash?.name, "mc-291-s_bbbbbb");
});

test("placeSeat: a live pane of its own or a clash refuses, naming the tmux session; its ended pane is reused", () => {
  const live = seatPanesOf({ id: B, worktree: WT }, [sess("mc-291-s_ssv9x6", { seat: B, cwd: WT })], bySeat, NOW);
  assert.throws(() => placeSeat(live, B), (e: Error) => e instanceof SeatTaken && /already live in tmux mc-291-s_ssv9x6/.test(e.message));
  const clash = seatPanesOf({ id: "seat:X-1:builder", worktree: WT }, [sess("mc-291-s_ssv9x6", { seat: B, cwd: WT })], bySeat, NOW);
  assert.throws(() => placeSeat(clash, "seat:X-1:builder"), /this worktree already has a live builder, seat:ENTAPPS-214:S1:builder in tmux mc-291-s_ssv9x6: one builder per worktree/);
  const ended = seatPanesOf({ id: B, worktree: WT }, [sess("mc-186-s_8125y8", { seat: B, cwd: WT, command: "zsh" })], bySeat, NOW);
  assert.equal(placeSeat(ended, B).reuse?.name, "mc-186-s_8125y8");
  assert.equal(placeSeat(seatPanesOf({ id: B, worktree: WT }, [], bySeat, NOW), B).reuse, null);
});

test("the beat re-binds a stale record to its live pane, labels a session that lacked its seat, and leaves an ended one alone", () => {
  const c = { key: "ENTAPPS-214", workers: [], log: [], plan: { steps: { S1: newLoop("ENTAPPS-214", { repo: "/tmp/litt", worktree: WT, base: "a" }, "S1") } } };
  c.plan.steps.S1.seats.builder.surface = "tmux:mc-1-s_gone";
  const labelled: string[] = [];
  const segSeat = (s: SessionInfo) => s.seat || (s.name === "mc-291-s_old123" ? B : null); // bound by its segment, from before gh#413
  const out = reconcileSeats(crewSeats(c), [sess("mc-291-s_old123", { cwd: WT })], segSeat, NOW, (n, seat) => labelled.push(`${n}=${seat}`));
  assert.equal(c.plan.steps.S1.seats.builder.surface, "tmux:mc-291-s_old123");
  assert.deepEqual(out, [{ kind: "rebound", text: "ENTAPPS-214 S1's builder re-bound to its live window mc-291-s_old123 (its record said tmux:mc-1-s_gone)" }]);
  assert.deepEqual(labelled, [`mc-291-s_old123=${B}`]);
  assert.deepEqual(reconcileSeats(crewSeats(c), [sess("mc-291-s_old123", { cwd: WT, seat: B })], segSeat, NOW), [], "once bound, nothing to say");
  c.plan.steps.S1.seats.builder.surface = null;
  assert.deepEqual(reconcileSeats(crewSeats(c), [sess("mc-186-s_8125y8", { seat: B, cwd: WT, command: "zsh" })], bySeat, NOW), []);
  assert.equal(c.plan.steps.S1.seats.builder.surface, null, "an ended pane isn't written back: wake and tell find it and resume it there");
});

test("crewSeats: the loop's two, each step's two, the Planner, and each issue step's Builder", () => {
  const ids = crewSeats({ key: "gh#211", loop: newLoop("gh#211", { repo: "/r", worktree: "/w", base: "a" }), plan: { planner: { id: "seat:gh#211:planner", worktree: "/p", surface: null }, issue: { S1: { worktree: "/w", surface: null } } } }).map((r) => r.id);
  assert.deepEqual(ids, ["seat:gh#211:builder", "seat:gh#211:reviewer", "seat:gh#211:planner", "seat:gh#211:S1:builder"]);
});

// ── a Reviewer not running on an unread resubmission (ENTAPPS-293, 30 Nov) ────────────────────────
type C = Crew & { loop: Loop };
const AT = "2026-11-30T21:30:00.000Z";
function reviewWorld(inbox: InboxMsg[], o: { spawnOk?: boolean } = {}) {
  const c: C = { key: "ENTAPPS-293", workers: [], log: [], loop: newLoop("ENTAPPS-293", { repo: "/r", worktree: "/w", base: "a" }, "S1") };
  c.loop.items = [{ key: "ENTAPPS-901", state: "in review", queued: ago(300), updated: ago(240), rounds: [{ n: 1, at: ago(300), verdict: "changes", notes: "fix it" }] }];
  const open = new Set<string>(["tmux:builder"]); c.loop.seats.builder.surface = "tmux:builder";
  const spawned: string[] = [], pings: string[] = [];
  const io: LoopIo = {
    spawn: (role) => { if (o.spawnOk === false) return ""; const s = `tmux:${role}-${spawned.length + 1}`; open.add(s); spawned.push(role); return s; },
    tell: () => true, alive: (s) => !!s && open.has(s), close: () => {}, brief: () => "", openPr: () => ({ number: 1, url: "" }),
    baseOnMain: () => ({ ok: true, basedOn: null }), ping: (p) => pings.push(p.title), nudge: () => {}, prState: () => null,
    reset: () => ({ tag: null, leftovers: false }), lead: () => null, unread: (role) => (role === "reviewer" ? inbox : []), at: AT,
  };
  return { c, io, spawned, pings };
}
const resub = (at: string): InboxMsg => ({ name: "20261130-1754-resubmitted.md", kind: "resubmitted", key: "resubmitted:ENTAPPS-901:round-2", from: "Mission Control", at, text: "The builder fixed your notes" });

test("ENTAPPS-293: a resubmission unread past a beat with no live Reviewer is stuck, reviewer not running, and the beat wakes it", () => {
  const w = reviewWorld([resub("2026-11-30T17:54:00.000Z")]);
  beatLoop(w.c, w.io);
  assert.deepEqual(w.spawned, ["reviewer"], "Mission Control woke it itself");
  assert.equal(w.c.loop.seats.reviewer.surface, "tmux:reviewer-1");
  assert.ok(w.c.log.some((e) => /^stuck: reviewer not running\. ENTAPPS-901's resubmission has waited unread in the Reviewer's inbox since 17:54 UTC/.test(e.text)));
  assert.deepEqual(w.pings, [], "Lannon isn't told what Mission Control fixed");
  // Next beat: the Reviewer is live, its doorbell rings; nothing is said or opened again.
  const n = w.c.log.length;
  beatLoop(w.c, w.io);
  assert.deepEqual(w.spawned, ["reviewer"]);
  assert.equal(w.c.log.length, n);
});

test("a resubmission younger than a beat waits; a wake that fails pings Lannon once and is tried each beat", () => {
  const young = reviewWorld([resub(new Date(Date.parse(AT) - BEAT_MS + 60_000).toISOString())]);
  beatLoop(young.c, young.io);
  assert.deepEqual(young.spawned, [], "under one beat: the wake that sent it may still be opening it");
  const down = reviewWorld([resub("2026-11-30T17:54:00.000Z")], { spawnOk: false });
  beatLoop(down.c, down.io); beatLoop(down.c, down.io);
  assert.deepEqual(down.pings, ["stuck: reviewer not running on ENTAPPS-901"], "one ping, not one a beat");
  assert.equal(down.c.log.filter((e) => /^stuck: reviewer not running/.test(e.text)).length, 1);
});

// ── a wake that waits for its window (ENTAPPS-293: "couldn't type into the reviewer's window") ─────
test("wake resumes the seat and waits for its window to be up before typing its note", () => {
  const c: C = { key: "ENTAPPS-293", workers: [], log: [], loop: newLoop("ENTAPPS-293", { repo: "/r", worktree: "/w", base: "a" }, "S2") };
  c.loop.seats.reviewer.session = "dfd8e960";
  const item = { key: "ENTAPPS-902", state: "in review" as const, queued: ago(60), updated: ago(30), rounds: [] };
  const steps: string[] = [];
  let up = false;
  const io = {
    spawn: () => "", alive: () => false, close: () => {}, brief: () => "", openPr: () => ({ number: 1, url: "" }), baseOnMain: () => ({ ok: true, basedOn: null }), ping: () => {}, nudge: () => {},
    resume: () => { steps.push("resume"); return "tmux:mc-293-s_new"; },
    ready: () => { steps.push("ready"); up = true; return true; },
    tell: (_s: string, text: string) => { steps.push(up ? `typed: ${text}` : "typed into a window still starting"); return up; },
  };
  assert.equal(wake(c, "reviewer", item, io, "look again"), "tmux:mc-293-s_new");
  assert.deepEqual(steps, ["resume", "ready", "typed: look again"]);
  const never = { ...io, ready: () => false, tell: () => { steps.push("typed anyway"); return true; } };
  steps.length = 0;
  assert.throws(() => wake(c, "reviewer", item, never, "look again"), /couldn't type into the reviewer's window \(tmux:mc-293-s_new\): it opened, but its Claude didn't reach its input box/);
  assert.ok(!steps.includes("typed anyway"), "never typed into a box that isn't there");
  steps.length = 0;
  assert.equal(wake(c, "reviewer", item, never, "look again", { kind: "resubmitted", key: "k", seat: c.loop.seats.reviewer.id }), "tmux:mc-293-s_new", "with a Msg the words go to its inbox; the doorbell rings once it's up");
});
