// gh#442 (FLOOR-21): task leads and Builders not running with unread work are flagged once and
// woken, like Reviewers (gh#413). ENTAPPS-746, 30 Nov: its task lead had no window and the PM's
// tell sat unread; its S1 Builder had no window and #213's CodeRabbit round sat with nobody on it.
import assert from "node:assert/strict";
import test from "node:test";
import { beatLoop, BEAT_MS, type LoopIo } from "../loop-beat.ts";
import { newLoop, type ItemState, type Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import type { InboxMsg } from "../inbox.ts";
import { inFlight, leadDown, type LeadDownIo } from "../lead-down.ts";

const AT = "2026-11-30T23:40:00.000Z";
const ago = (min: number) => new Date(Date.parse(AT) - min * 60_000).toISOString();
const msg = (kind: string, at: string, from = "Mission Control"): InboxMsg => ({ name: `${at.replace(/[-:.]/g, "")}-${kind}.md`, kind, key: `${kind}:x`, from, at, text: "…" });

// ── the Builder ──────────────────────────────────────────────────────────────────────────────────
type C = Crew & { loop: Loop };
function builderWorld(inbox: InboxMsg[], o: { state?: ItemState; spawnOk?: boolean; step?: string; noItem?: boolean } = {}) {
  const c: C = { key: "ENTAPPS-746", workers: [], log: [], loop: newLoop("ENTAPPS-746", { repo: "/r", worktree: "/w", base: "a" }, o.step) };
  if (!o.noItem) c.loop.items = [{ key: "ENTAPPS-818", state: o.state ?? "changes", queued: ago(300), updated: ago(240), rounds: [], pr: { number: 213, url: "" } }];
  const open = new Set<string>();
  const spawned: string[] = [], pings: string[] = [];
  const io: LoopIo = {
    spawn: (role) => { if (o.spawnOk === false) return ""; const s = `tmux:${role}-${spawned.length + 1}`; open.add(s); spawned.push(role); return s; },
    tell: () => true, alive: (s) => !!s && open.has(s), close: () => {}, brief: () => "", openPr: () => ({ number: 1, url: "" }),
    baseOnMain: () => ({ ok: true, basedOn: null }), ping: (p) => pings.push(p.title), nudge: () => {}, prState: () => null,
    reset: () => ({ tag: null, leftovers: false }), lead: () => null, unread: (role) => (role === "builder" ? inbox : []), at: AT,
  };
  return { c, io, spawned, pings };
}

test("ENTAPPS-746 S1: a GitHub round unread past a beat with no live Builder is stuck, builder not running, and the beat wakes it", () => {
  const w = builderWorld([msg("github", "2026-11-30T23:10:00.000Z")], { step: "S1" });
  beatLoop(w.c, w.io);
  assert.deepEqual(w.spawned, ["builder"], "Mission Control woke it itself");
  assert.equal(w.c.loop.seats.builder.surface, "tmux:builder-1");
  assert.equal(w.c.loop.seats.builder.id, "seat:ENTAPPS-746:S1:builder", "the step's own Builder");
  assert.ok(w.c.log.some((e) => /^stuck: builder not running\. ENTAPPS-818's GitHub round has waited unread in the Builder's inbox since 23:10 UTC with no live Builder window; Mission Control wakes it\.$/.test(e.text)));
  assert.deepEqual(w.pings, [], "Lannon isn't told what Mission Control fixed");
  // Next beat: the Builder is live; nothing is said or opened again.
  const n = w.c.log.length;
  beatLoop(w.c, w.io);
  assert.deepEqual(w.spawned, ["builder"]);
  assert.equal(w.c.log.length, n);
});

test("a loop Builder building or with its PR open is woken the same; one with no item on its branch never is", () => {
  for (const state of ["building", "pr-open"] as const) {
    const w = builderWorld([msg("default", ago(15))], { state });
    beatLoop(w.c, w.io);
    assert.deepEqual(w.spawned, ["builder"], state);
    assert.ok(w.c.log.some((e) => /^stuck: builder not running\. ENTAPPS-818's default answer/.test(e.text)), state);
  }
  const idle = builderWorld([msg("github", ago(60))], { noItem: true });
  beatLoop(idle.c, idle.io);
  assert.deepEqual(idle.spawned, []);
  const merged = builderWorld([msg("github", ago(60))], { state: "merged" });
  beatLoop(merged.c, merged.io);
  assert.deepEqual(merged.spawned, [], "its item left the branch");
});

test("a Builder's work younger than a beat waits; a wake that fails pings Lannon once and is tried each beat", () => {
  const young = builderWorld([msg("github", new Date(Date.parse(AT) - BEAT_MS + 60_000).toISOString())]);
  beatLoop(young.c, young.io);
  assert.deepEqual(young.spawned, [], "under one beat: the send-back's own wake may still be opening it");
  const down = builderWorld([msg("github", ago(30))], { spawnOk: false });
  beatLoop(down.c, down.io); beatLoop(down.c, down.io);
  assert.deepEqual(down.pings, ["stuck: builder not running on ENTAPPS-818"], "one ping, not one a beat");
  assert.equal(down.c.log.filter((e) => /^stuck: builder not running/.test(e.text)).length, 1);
  assert.ok(down.c.loop.items[0].builderDown?.failed);
});

// ── the task lead ────────────────────────────────────────────────────────────────────────────────
function leadWorld(inbox: InboxMsg[], o: { wake?: "ok" | string; open?: boolean; live?: boolean; state?: ItemState } = {}) {
  const c: Crew = { key: "ENTAPPS-746", workers: [], log: [], loop: newLoop("ENTAPPS-746", { repo: "/r", worktree: "/w", base: "a" }) };
  c.loop!.items = [{ key: "ENTAPPS-818", state: o.state ?? "changes", queued: ago(300), updated: ago(240), rounds: [] }];
  let live = !!o.live;
  const woke: string[] = [], pings: string[] = [];
  const io: LeadDownIo = {
    unread: () => inbox,
    live: () => (live ? "tmux:mc-291-lead" : null),
    open: () => o.open ?? true,
    wake: () => { woke.push("resume"); if ((o.wake ?? "ok") !== "ok") return { why: o.wake! }; live = true; return { surface: "tmux:mc-291-lead" }; },
    ping: (p) => pings.push(p.title),
    at: AT,
  };
  return { c, io, woke, pings };
}

test("ENTAPPS-746: the PM's tell unread past a beat with no live task lead is stuck, task lead not running, and its conversation resumes", () => {
  const w = leadWorld([msg("tell", "2026-11-30T23:29:00.000Z", "the ENTAPPS-292 project manager, through Mission Control")]);
  leadDown(w.c, w.io);
  assert.deepEqual(w.woke, ["resume"]);
  assert.ok(w.c.log.some((e) => /^stuck: task lead not running\. ENTAPPS-746's tell message from the ENTAPPS-292 project manager, through Mission Control has waited unread in the task lead's inbox since 23:29 UTC with no live task lead window; Mission Control wakes it\.$/.test(e.text)));
  assert.ok(w.c.log.some((e) => /^The task lead is woken on ENTAPPS-746 \(tmux:mc-291-lead\)/.test(e.text)));
  assert.deepEqual(w.pings, []);
  // Next beat: it's live; nothing is said or resumed again.
  const n = w.c.log.length;
  assert.equal(leadDown(w.c, w.io), null);
  assert.deepEqual(w.woke, ["resume"]);
  assert.equal(w.c.log.length, n);
});

test("a task lead is never woken under a beat, on a closed ticket, with nothing in flight, or with its window live", () => {
  const cases: [string, ReturnType<typeof leadWorld>][] = [
    ["younger than a beat", leadWorld([msg("tell", new Date(Date.parse(AT) - BEAT_MS + 60_000).toISOString())])],
    ["its ticket closed", leadWorld([msg("tell", ago(30))], { open: false })],
    ["nothing in flight", leadWorld([msg("report-due", ago(30))], { state: "merged" })],
    ["its window live", leadWorld([msg("tell", ago(30))], { live: true })],
    ["nothing unread", leadWorld([])],
  ];
  for (const [why, w] of cases) {
    assert.equal(leadDown(w.c, w.io), null, why);
    assert.deepEqual(w.woke, [], why);
    assert.equal(w.c.log.length, 0, why);
  }
});

test("a task lead's wake that fails pings Lannon once and is tried each beat", () => {
  const w = leadWorld([msg("tell", ago(30))], { wake: "it has no saved conversation on this machine to resume" });
  leadDown(w.c, w.io); leadDown(w.c, w.io);
  assert.deepEqual(w.woke, ["resume", "resume"], "tried each beat");
  assert.deepEqual(w.pings, ["stuck: task lead not running on ENTAPPS-746"], "one ping, not one a beat");
  assert.equal(w.c.log.filter((e) => /^stuck: task lead not running/.test(e.text)).length, 1);
  assert.ok(w.c.leadDown?.failed);
  // A newer message is its own: flagged once more.
  const later = leadWorld([msg("tell", ago(12))], { wake: "x" });
  later.c.leadDown = { msg: msg("tell", ago(30)).name, at: ago(20), failed: ago(20) };
  leadDown(later.c, later.io);
  assert.equal(later.pings.length, 1);
});

test("in flight: a loop or plan step's item at work, an issue step not merged, or an old agent working", () => {
  const base = (): Crew => ({ key: "K-1", workers: [], log: [] });
  assert.equal(inFlight(base()), false);
  const loop = { ...base(), loop: newLoop("K-1", { repo: "/r", worktree: "/w", base: "a" }) };
  loop.loop.items = [{ key: "K-2", state: "merged", queued: AT, updated: AT, rounds: [] }];
  assert.equal(inFlight(loop), false);
  loop.loop.items[0].state = "in review";
  assert.equal(inFlight(loop), true);
  const step = newLoop("K-1", { repo: "/r", worktree: "/w", base: "a" }, "S1");
  step.items = [{ key: "K-3", state: "building", queued: AT, updated: AT, rounds: [] }];
  assert.equal(inFlight({ ...base(), plan: { since: AT, because: "b", steps: { S1: step } } as Crew["plan"] }), true);
  assert.equal(inFlight({ ...base(), plan: { since: AT, because: "b", issue: { S1: { branch: "b", worktree: "/w", at: AT } } } as Crew["plan"] }), true);
  assert.equal(inFlight({ ...base(), plan: { since: AT, because: "b", issue: { S1: { branch: "b", worktree: "/w", at: AT, pr: { number: 1, url: "", merged: AT } } } } as Crew["plan"] }), false);
});

test("a parked ticket's seats are never flagged or woken (ENTAPPS-320 S5/S7, 30 Nov: gh#436 park, one per project)", () => {
  const w = builderWorld([msg("github", "2026-11-30T23:10:00.000Z")], { step: "S7" });
  (w.c as Crew).plan = { since: AT, because: "go", parked: { at: AT, because: "one per project, go", by: "project manager, on Lannon's word" } };
  beatLoop(w.c, w.io);
  assert.deepEqual(w.spawned, [], "nothing woken");
  assert.ok(!w.c.log.some((e) => /not running/.test(e.text)), "nothing flagged");
});

test("a parked ticket's quiet step is never nudged, stuck or triaged (ENTAPPS-320 S4/S5/S7 fired every 2–3 h, 30 Nov)", () => {
  const w = builderWorld([], { step: "S4", state: "building" });
  (w.c as Crew).plan = { since: AT, because: "go", parked: { at: AT, because: "one per project, go", by: "project manager, on Lannon's word" } };
  w.c.loop.items[0].updated = "2026-11-30T18:00:00.000Z"; // hours quiet
  beatLoop(w.c, w.io);
  beatLoop(w.c, { ...w.io, at: "2026-12-01T03:39:00.000Z" });
  assert.ok(!w.c.log.some((e) => /stuck|nudge|triage/i.test(e.text)), w.c.log.map((e) => e.text).join("\n"));
  assert.equal(w.c.loop.items[0].triage, undefined);
});
