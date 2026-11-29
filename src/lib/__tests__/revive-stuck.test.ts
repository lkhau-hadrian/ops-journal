// What the 28 Nov night missed (gh#199): #193's Claude couldn't read its managed policy settings
// until a new process resumed it, #191 sat at "Mustering…" ten hours with no tool call, and the
// laptop slept through it all. The rules read fake panes and transcripts; the restart drives a fake
// tmux pane. No real seat is touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-revive-stuck-"));
const { CARRY_ON, hungSince, lifeStep, restartClaude, resumeLine, reviveAll, sleptFrom, troubleOn } = await import("../revive.ts");
const { transcriptLife } = await import("../agents-live.ts");
const { SEAT_DENY } = await import("../loop-cli.ts");
import type { ReviveIo, Seat, TxLife } from "../revive.ts";
import type { LifeFile } from "../life.ts";

const T = (min: number) => new Date(Date.parse("2026-11-28T21:32:00Z") + min * 60_000).toISOString();
const BOX = "────────────────────────────────────────\n❯ \n────────────────────────────────────────\n  ⏵⏵ auto mode on (shift+tab to cycle)";
const idle = (above: string) => `${above}\n\n${BOX}`;
const POLICY = "Unable to read managed policy settings, which may restrict the API providers this machine may use (allowedProviders). Contact your administrator.";
const POLICY_PANE = idle(`⏺ Opening the PR now.\n\n⏺ API Error: ${POLICY}`);
const MUSTERING = idle("⏺ Reading the plan and the three files it names.\n  ⎿  Read 212 lines\n\n✻ Mustering… (thinking with high effort)");
const NPM_TEST = idle("⏺ Running the whole suite before the PR.\n\n⏺ Bash(npm test)\n  ⎿  Running…\n\n✳ Zigzagging… (45m 12s · ↓ 1.2k tokens)");
const QUIET = idle("⏺ Report filed. The PR is open.\n\n✻ Sautéed for 36s · done 10:14 AM");
const tx = (live: number | null, more: Partial<TxLife> = {}): TxLife => ({ lastLive: live === null ? null : T(live), lastAt: T(live ?? -60), wroteAt: T(live ?? -60), toolOpen: false, apiError: null, waitingOnLannon: false, ...more });
const failing = (at: number) => tx(-30, { apiError: POLICY, lastAt: T(at), wroteAt: T(at) });

/** A fake beat io: every effect is a line in `did`, the notes in `notes`. */
function fakeIo(restart: { ok: boolean; why?: string } = { ok: true }) {
  const did: string[] = [], notes: string[] = [];
  const io: ReviveIo = {
    type: (s, t) => { did.push(`type ${s.name}: ${t === CARRY_ON ? "carry-on" : t}`); return true; },
    ring: (s) => { did.push(`ring ${s.name}`); return true; },
    restart: (s) => { did.push(`restart ${s.name}`); return restart; },
    unstick: (s) => { did.push(`escape+carry-on ${s.name}`); return true; },
    ping: (s, title) => { did.push(`ping ${s.name}: ${title}`); },
    signedOut: (l) => { did.push(`signed out: ${l.map((s) => s.name).join(", ")}`); },
    note: (_s, t) => { notes.push(t); },
  };
  return { io, did, notes };
}

// ---- 1. A Claude that needs restarting ---------------------------------------------------------

test("the managed-policy error is its own kind: a new Claude fixes it, not a carry-on, nor a fatal ping", () => {
  assert.equal(troubleOn(POLICY_PANE, failing(-29))?.kind, "restart");
  assert.equal(troubleOn(POLICY_PANE, null)?.kind, "restart", "read off the screen when there's no transcript");
});

test("a pane ending on the managed-policy error: one carry-on, then a restart that resumes it, logged, and the seat answers the next turn", () => {
  const { io, did, notes } = fakeIo();
  const seat = (t: TxLife, screen = POLICY_PANE): Seat => ({ surface: "tmux:mc-193-s_b", name: "gh#193 Builder", screen, tx: t });
  let f: LifeFile = { seats: {} };
  f = reviveAll(f, [seat(failing(-29))], io, T(0)).file;
  assert.deepEqual(did, ["type gh#193 Builder: carry-on"], "a carry-on first");
  assert.match(notes[0], /only a new Claude clears/);
  did.length = 0;
  f = reviveAll(f, [seat(failing(1))], io, T(10)).file; // the carry-on got the same error back
  assert.deepEqual(did, ["restart gh#193 Builder"], "still failing: its Claude restarted");
  assert.match(notes.at(-1)!, /restarted it in its window \(\/exit, then claude --resume on the same conversation and flags\) and typed a carry-on/);
  did.length = 0;
  // The resumed Claude answered the carry-on: a real turn after the restart.
  f = reviveAll(f, [seat(tx(11), QUIET)], io, T(20)).file;
  assert.deepEqual(did, [], "it answered: nothing more done");
  assert.equal(f.seats["tmux:mc-193-s_b"].trouble, undefined, "the trouble is over");
  assert.equal(f.seats["tmux:mc-193-s_b"].restarted, T(10), "the restart is kept, for the once-an-hour rule");
});

test("still failing after the restart: one ping, never a second restart that hour", () => {
  let r = lifeStep(undefined, POLICY_PANE, failing(-29), T(0));
  r = lifeStep(r.life, POLICY_PANE, failing(1), T(10));
  assert.deepEqual(r.acts, [{ act: "restart" }]);
  r = lifeStep(r.life, POLICY_PANE, failing(11), T(11));
  assert.deepEqual(r.acts, [], `not judged within ${3} minutes of the restart`);
  r = lifeStep(r.life, POLICY_PANE, failing(11), T(20));
  assert.deepEqual(r.acts.map((a) => a.act), ["ping"]);
  assert.equal((r.acts[0] as { why: string }).why, "restart");
  for (const m of [30, 40, 80]) assert.deepEqual(lifeStep(r.life, POLICY_PANE, failing(11), T(m)).acts, [], `one ping, still at ${m} minutes`);
});

test("at most one restart an hour: a second bout within it gets its carry-on, then a ping; after the hour, a restart again", () => {
  let r = lifeStep(undefined, POLICY_PANE, failing(-29), T(0));
  r = lifeStep(r.life, POLICY_PANE, failing(1), T(10)); // restart at T(10)
  r = lifeStep(r.life, QUIET, tx(12), T(20)); // it answered
  assert.equal(r.life.trouble, undefined);
  r = lifeStep(r.life, POLICY_PANE, failing(25), T(30)); // the error again
  assert.deepEqual(r.acts, [{ act: "carry-on", try: 1, kind: "restart" }]);
  r = lifeStep(r.life, POLICY_PANE, failing(31), T(40));
  assert.deepEqual(r.acts.map((a) => a.act), ["ping"], "within the hour of the last restart: Lannon hears instead");
  // A third bout once the hour is up gets a restart.
  r = lifeStep(r.life, QUIET, tx(45), T(50));
  r = lifeStep(r.life, POLICY_PANE, failing(65), T(70));
  r = lifeStep(r.life, POLICY_PANE, failing(71), T(80));
  assert.deepEqual(r.acts, [{ act: "restart" }]);
});

test("a restart that can't be done (Claude won't exit, or won't come back) pings at once, the reason in it", () => {
  const { io, did, notes } = fakeIo({ ok: false, why: "Claude didn't exit to its shell after /exit and Ctrl-C" });
  const seat = (t: TxLife): Seat => ({ surface: "tmux:mc-193-s_b", name: "gh#193 Builder", screen: POLICY_PANE, tx: t });
  let f = reviveAll({ seats: {} }, [seat(failing(-29))], io, T(0)).file;
  did.length = 0;
  f = reviveAll(f, [seat(failing(1))], io, T(10)).file;
  assert.deepEqual(did, ["restart gh#193 Builder", "ping gh#193 Builder: gh#193 Builder's Claude couldn't be restarted"]);
  assert.match(notes.at(-1)!, /didn't exit to its shell/);
  did.length = 0;
  reviveAll(f, [seat(failing(1))], io, T(20));
  assert.deepEqual(did, [], "and only once");
});

/** A fake tmux pane: Claude at its box until /exit (or Ctrl-C twice) leaves a shell; a line run at the shell starts Claude again. */
function fakePane(o: { exitTakes?: boolean; comesBack?: boolean } = {}) {
  let state: "claude" | "shell" | "starting" = "claude", typed = "", ctrlC = 0, waited = 0;
  const log: string[] = [];
  const shellScreen = "Resume this session with:\nclaude --resume 1a2b\n\nlannon@mac ops-journal % ";
  return {
    log,
    io: {
      keys: (b: string) => {
        log.push(`keys ${JSON.stringify(b)}`);
        if (state !== "claude") return true;
        if (b === "\r" && typed === "/exit" && o.exitTakes !== false) state = "shell";
        else if (b === "\x03" && ++ctrlC === 2) state = "shell";
        else typed += b;
        return true;
      },
      run: (line: string) => { log.push(`run ${line}`); if (state === "shell") state = o.comesBack === false ? "shell" : "starting"; return true; },
      atShell: () => state === "shell",
      screen: () => { if (state === "starting" && waited >= 2) state = "claude"; return state === "claude" ? QUIET : state === "shell" ? shellScreen : "Resuming conversation…"; },
      type: (t: string) => { log.push(`type ${t === CARRY_ON ? "carry-on" : t}`); return state === "claude"; },
      wait: (ms: number) => { waited++; void ms; },
    },
  };
}

test("the restart in a fake pane: /exit, the shell, claude --resume with the seat's flags, its box, then the carry-on", () => {
  const line = resumeLine({ cwd: "/Users/x/repos/ops-journal-v2-193", session: "1a2b-3c", env: { OPS_LAUNCH_TICKET: "312", OPS_SEAT: "seat:ENTAPPS-9:builder" }, deny: SEAT_DENY });
  assert.match(line, /^cd '\/Users\/x\/repos\/ops-journal-v2-193' && OPS_LAUNCH_TICKET='312' OPS_SEAT='seat:ENTAPPS-9:builder' claude --resume '1a2b-3c' --disallowedTools 'Bash\(git push\)'/);
  assert.ok(line.endsWith(SEAT_DENY.map((d) => `'${d}'`).join(" ")), "every deny the seat started with, last");
  assert.doesNotMatch(resumeLine({ cwd: null, session: "s", env: {}, deny: null }), /disallowedTools/, "a seat that isn't a loop seat: no denies");
  const p = fakePane();
  assert.deepEqual(restartClaude(p.io, line), { ok: true });
  assert.deepEqual(p.log, ['keys "/exit"', 'keys "\\r"', `run ${line}`, "type carry-on"]);
});

test("the restart: Ctrl-C when /exit doesn't take; a Claude that never comes back is a failure, with nothing typed at the shell", () => {
  const stuck = fakePane({ exitTakes: false });
  assert.deepEqual(restartClaude(stuck.io, "claude --resume 's'"), { ok: true });
  assert.deepEqual(stuck.log.filter((l) => l.startsWith("keys")), ['keys "/exit"', 'keys "\\r"', 'keys "\\u0003"', 'keys "\\u0003"']);
  const gone = fakePane({ comesBack: false });
  const r = restartClaude(gone.io, "claude --resume 's'");
  assert.equal(r.ok, false); assert.match(r.why!, /didn't come back/);
  assert.ok(!gone.log.some((l) => l.startsWith("type")), "the carry-on is never typed into a shell");
});

test("the transcript: the managed-policy error ends the turn, and reads as the restart kind", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-revive-stuck-tx-"));
  const f = path.join(dir, "193.jsonl");
  const said = (ts: string, text: string, err = false) => JSON.stringify({ type: "assistant", timestamp: ts, ...(err ? { isApiErrorMessage: true } : {}), message: { stop_reason: err ? "stop_sequence" : "end_turn", content: [{ type: "text", text }] } });
  fs.writeFileSync(f, [said(T(0), "Opening the PR now."), said(T(1), `API Error: ${POLICY}`, true)].join("\n"));
  const a = transcriptLife(f, T(-60))!;
  assert.equal(troubleOn(POLICY_PANE, a)?.kind, "restart");
});

// ---- 2. Thinking too long is stuck -------------------------------------------------------------

test("a spinner with no transcript writes for 45 minutes: Escape and the carry-on, once", () => {
  const stuck = tx(-60, { wroteAt: T(-45), lastAt: T(-45) });
  assert.deepEqual(lifeStep(undefined, MUSTERING, tx(-60, { wroteAt: T(-44), lastAt: T(-44) }), T(0)).acts, [], "44 minutes: not yet");
  let r = lifeStep(undefined, MUSTERING, stuck, T(0));
  assert.deepEqual(r.acts, [{ act: "unstick", minutes: 45 }]);
  r = lifeStep(r.life, MUSTERING, stuck, T(5));
  assert.deepEqual(r.acts, [], "once: the same stall isn't escaped again");
});

test("a pane running npm test for 45 minutes is left alone: its tool has no result yet, and its screen says Running…", () => {
  const long = { wroteAt: T(-45), lastAt: T(-45) };
  assert.deepEqual(lifeStep(undefined, NPM_TEST, tx(-60, { ...long, toolOpen: true }), T(0)).acts, []);
  assert.deepEqual(lifeStep(undefined, NPM_TEST, tx(-60, long), T(0)).acts, [], "the screen's ⎿ Running… alone is enough");
  assert.deepEqual(lifeStep(undefined, MUSTERING, tx(-60, { ...long, toolOpen: true }), T(0)).acts, [], "and the transcript's open tool alone (a subagent, a build with output)");
  assert.deepEqual(lifeStep(undefined, NPM_TEST, tx(-60, { ...long, toolOpen: true }), T(120)).acts, [], "two hours of tests, still alone");
});

test("a hang that Escape didn't reach is one ping; a second hang within the hour is one ping; after the hour, Escape again", () => {
  let r = lifeStep(undefined, MUSTERING, tx(-60, { wroteAt: T(-45) }), T(0));
  assert.equal(r.acts[0].act, "unstick");
  const same = lifeStep(r.life, MUSTERING, tx(-60, { wroteAt: T(-45) }), T(10));
  assert.deepEqual(same.acts.map((a) => a.act), ["ping"], "nothing written 10 minutes after Escape and the carry-on: they didn't land");
  // The carry-on went in (a write at T(0)), then it hung again: 45 minutes on is within the hour.
  r = lifeStep(r.life, MUSTERING, tx(-60, { wroteAt: T(1) }), T(50));
  assert.deepEqual(r.acts.map((a) => a.act), ["ping"]);
  assert.equal((r.acts[0] as { why: string }).why, "hung");
  assert.deepEqual(lifeStep(r.life, MUSTERING, tx(-60, { wroteAt: T(1) }), T(55)).acts, [], "one ping");
  // Unstuck by hand, then a new hang well after the hour: Escape and the carry-on again.
  r = lifeStep(r.life, QUIET, tx(70), T(70));
  r = lifeStep(r.life, MUSTERING, tx(70, { wroteAt: T(75) }), T(125));
  assert.deepEqual(r.acts, [{ act: "unstick", minutes: 50 }]);
});

test("never a hang: text in its box, a spinner gone, a write minutes ago, or a transcript that can't say when it wrote", () => {
  const stuck = tx(-60, { wroteAt: T(-50) });
  assert.equal(hungSince(MUSTERING.replace("❯ ", "❯ Lannon half way through a line"), stuck, T(0)), null);
  assert.equal(hungSince(QUIET, stuck, T(0)), null);
  assert.equal(hungSince(MUSTERING, tx(-60, { wroteAt: T(-3) }), T(0)), null);
  assert.equal(hungSince(MUSTERING, { ...stuck, wroteAt: undefined }, T(0)), null);
  assert.equal(hungSince(MUSTERING, null, T(0)), null);
});

test("the beat logs the Escape on the seat", () => {
  const { io, did, notes } = fakeIo();
  reviveAll({ seats: {} }, [{ surface: "tmux:mc-191-s_c", name: "gh#191 Builder", screen: MUSTERING, tx: tx(-600, { wroteAt: T(-585) }) }], io, T(0));
  assert.deepEqual(did, ["escape+carry-on gh#191 Builder"]);
  assert.match(notes[0], /gh#191 Builder showed its spinner with nothing new in its transcript for 9h 45m: Mission Control pressed Escape and typed a carry-on/);
});

test("the transcript: a tool with no result yet is open; its result closes it and counts as a write", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-revive-stuck-tx-"));
  const f = path.join(dir, "a.jsonl");
  const call = JSON.stringify({ type: "assistant", timestamp: T(0), message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_1", name: "Bash", input: { command: "npm test" } }] } });
  const result = JSON.stringify({ type: "user", timestamp: T(46), message: { content: [{ type: "tool_result", tool_use_id: "tu_1", content: "pass 412" }] } });
  fs.writeFileSync(f, call);
  const a = transcriptLife(f, T(-60))!;
  assert.equal(a.toolOpen, true); assert.equal(a.wroteAt, T(0));
  fs.appendFileSync(f, "\n" + result);
  const b = transcriptLife(f, T(-60))!;
  assert.equal(b.toolOpen, false); assert.equal(b.wroteAt, T(46), "the result is a write: the model starting on it isn't 46 minutes stuck");
  assert.equal(b.lastAt, T(0), "lastAt keeps its meaning (#114)");
});

// ---- 3. After sleep ----------------------------------------------------------------------------

test("a sleep is the wall clock running on past the process's own clock; a long beat is not one", () => {
  const prev = { wall: Date.parse(T(0)), mono: 1_000 };
  assert.equal(sleptFrom(prev, { wall: Date.parse(T(361)), mono: 61_000 }), T(1), "6 hours asleep, a minute awake: it went to sleep at T(1)");
  assert.equal(sleptFrom(prev, { wall: Date.parse(T(20)), mono: 1_000 + 20 * 60_000 }), null, "a 20-minute beat: both clocks ran");
  assert.equal(sleptFrom(prev, { wall: Date.parse(T(16)), mono: 1_000 + 2 * 60_000 }), null, "14 minutes asleep: under the 15");
});

test("the first beat after a 6-hour gap checks every seat in that beat", () => {
  const { io, did } = fakeIo();
  const asleep = T(-360);
  const seats: Seat[] = [
    { surface: "tmux:mc-191-s_c", name: "gh#191 Builder", screen: MUSTERING, tx: tx(-400, { wroteAt: T(-365) }) },
    { surface: "tmux:mc-193-s_b", name: "gh#193 Builder", screen: POLICY_PANE, tx: failing(-362) },
    { surface: "tmux:mc-190-s_a", name: "gh#190 Builder", screen: idle("⏺ API Error: Connection lost mid-response."), tx: tx(-400, { apiError: "Connection lost mid-response.", lastAt: T(-361) }) },
    { surface: "tmux:mc-188-s_d", name: "gh#188 Builder", screen: QUIET, tx: tx(-370) },
  ];
  const r = reviveAll({ seats: {} }, seats, io, T(0), asleep);
  assert.equal(r.done[0], "woke after 6h 0m asleep: checking all 4 seats now");
  assert.deepEqual(did, ["escape+carry-on gh#191 Builder", "type gh#193 Builder: carry-on", "type gh#190 Builder: carry-on"], "every seat that needed it, in the one beat");
});

test("after a shorter sleep a spinner with nothing written since before it is stuck now, not 45 minutes on", () => {
  const asleep = T(-20), seat = tx(-60, { wroteAt: T(-25) }); // thinking 5 minutes before a 20-minute sleep
  assert.deepEqual(lifeStep(undefined, MUSTERING, seat, T(0)).acts, [], "an ordinary beat waits out the 45 minutes");
  assert.deepEqual(lifeStep(undefined, MUSTERING, seat, T(0), false, asleep).acts, [{ act: "unstick", minutes: 25 }]);
  assert.deepEqual(lifeStep(undefined, MUSTERING, tx(-60, { wroteAt: T(-1) }), T(0), false, asleep).acts, [], "it wrote since waking: working");
});
