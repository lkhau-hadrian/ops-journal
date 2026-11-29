// Woken seats and seats that can't reach the model (gh#114, Trailboss TP-85): the rules read a
// pane and a transcript as given and say what to do, and the beat over every seat does it through
// fakes. The screens are the overnight ones from 24 Nov (#171's 403, #174's dropped connection).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-revive-"));
const { CARRY_ON, RING_TEXT, SIGNED_OUT, lifeStep, reviveAll, troubleOn } = await import("../revive.ts");
const { expectLife, readLife } = await import("../life.ts");
const { transcriptLife } = await import("../agents-live.ts");
const { promptOn } = await import("../surface.ts");
import type { Seat, TxLife } from "../revive.ts";
import type { LifeFile } from "../life.ts";

const T = (min: number) => new Date(Date.parse("2026-11-24T05:00:00Z") + min * 60_000).toISOString();
const BOX = "────────────────────────────────────────\n❯ \n────────────────────────────────────────\n  ⏵⏵ auto mode on (shift+tab to cycle)";
const idle = (above: string) => `${above}\n\n${BOX}`;
const DROPPED = idle("⏺ Committing the first piece now.\n\n⏺ API Error: Connection lost mid-response. The response above may be incomplete.");
const SIGNIN = idle("⏺ Reading the plan.\n\n⏺ Please run /login · API Error: 403 Forbidden");
const QUIET = idle("⏺ Report filed. The PR is open.\n\n✻ Sautéed for 36s · done 10:14 AM");
const BUSY = `⏺ Running the tests.\n\n✳ Zigzagging… (2m 5s · ↓ 3.1k tokens)\n${BOX}`;
const DIALOG = "⏺ Bash command\n  git status\nDo you want to proceed?\n❯ 1. Yes\n  2. No";
/** A transcript whose last real turn was at `live` and that wrote last at `last`; err: its last turn ended on that API error. */
const tx = (live: number | null, more: Partial<TxLife> = {}): TxLife => ({ lastLive: live === null ? null : T(live), lastAt: T(live ?? -60), apiError: null, waitingOnLannon: false, ...more });

test("a pane ending on Connection lost, prompt idle: one carry-on in the beat, a second after 10 minutes, then one ping", () => {
  const err = tx(-30, { apiError: "Connection lost mid-response. The response above may be incomplete.", lastAt: T(-29) });
  let r = lifeStep(undefined, DROPPED, err, T(0));
  assert.deepEqual(r.acts, [{ act: "carry-on", try: 1, kind: "api" }]);
  r = lifeStep(r.life, DROPPED, err, T(5));
  assert.deepEqual(r.acts, [], "not again within 10 minutes");
  r = lifeStep(r.life, DROPPED, err, T(10));
  assert.deepEqual(r.acts, [{ act: "carry-on", try: 2, kind: "api" }]);
  r = lifeStep(r.life, DROPPED, err, T(20));
  assert.equal(r.acts.length, 1); assert.equal(r.acts[0].act, "ping");
  assert.match((r.acts[0] as { text: string }).text, /Connection lost mid-response/, "the ping carries the pane's last lines");
  assert.deepEqual(lifeStep(r.life, DROPPED, err, T(30)).acts, [], "one ping, not one a beat");
});

// The error texts as Claude writes them (seen in this machine's transcripts), "API Error: " taken off as agents-live does.
const RETRY = ["Connection lost mid-response. The response above may be incomplete.", "Repeated 529 Overloaded errors. The API is at capacity — this is usually temporary.", "429 rate_limit_error: Number of request tokens has exceeded your rate limit", "500 Internal server error", "Server error mid-response. The response above may be incomplete.", "Request timed out"];
const FATAL = ["402 Budget exceeded: user_access_profile_model_config claude-fable-5-2 on bedrock budget exceeded", "Claude Code is unable to respond to this request, which appears to violate our Usage Policy", "Fable 5.1 (1M context)'s safeguards flagged this message (https://www.anthropic.com/legal/aup).", "400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"messages.3: bad block\"}}", "Prompt is too long"];

test("an error a carry-on may fix gets carry-ons: connection lost, overloaded, rate limit, 5xx, timeouts", () => {
  for (const e of RETRY) {
    const r = lifeStep(undefined, idle(`⏺ API Error: ${e}`), tx(-30, { apiError: e, lastAt: T(-29) }), T(0));
    assert.deepEqual(r.acts, [{ act: "carry-on", try: 1, kind: "api" }], e);
  }
});

test("an error a carry-on can't fix goes straight to one ping, nothing typed: budget, usage policy, safeguards, a bad request, a prompt too long", () => {
  for (const e of FATAL) {
    const err = tx(-30, { apiError: e, lastAt: T(-29) });
    let r = lifeStep({ awaitingLife: { at: T(-5), surface: "tmux:x" } }, idle(`⏺ API Error: ${e}`), err, T(0));
    assert.deepEqual(r.acts.map((a) => a.act), ["ping"], e);
    assert.equal((r.acts[0] as { why: string }).why, "fatal", "one ping, not a woken one as well");
    for (const m of [10, 20, 30]) { r = lifeStep(r.life, idle(`⏺ API Error: ${e}`), err, T(m)); assert.deepEqual(r.acts, [], `${e}: still one ping at ${m} minutes`); }
  }
  assert.equal(troubleOn(idle("⏺ Prompt is too long"), null)?.kind, "fatal", "no transcript: read off the screen too");
  assert.equal(troubleOn(idle("⏺ API Error: 402 Budget exceeded"), null)?.kind, "fatal");
});

test("a carry-on that took (a real turn after it) clears the trouble", () => {
  const err = tx(-30, { apiError: "Connection lost mid-response.", lastAt: T(-29) });
  const r = lifeStep(undefined, DROPPED, err, T(0));
  const after = lifeStep(r.life, QUIET, tx(4), T(10));
  assert.equal(after.life.trouble, undefined);
  assert.deepEqual(after.acts, []);
});

test("Please run /login: one carry-on, then one Needs you line shared by every signed-out seat", () => {
  const out = tx(-30, { apiError: "Please run /login · API Error: 403 Forbidden", lastAt: T(-29) });
  const seats = (n: number): Seat[] => Array.from({ length: n }, (_, i) => ({ surface: `tmux:mc-30${i}-s_a`, name: `Seat ${i}`, screen: SIGNIN, tx: out }));
  const did: string[] = [];
  const io = { type: (s: Seat, t: string) => { did.push(`type ${s.name}: ${t}`); return true; }, ring: () => true, restart: () => ({ ok: true }), unstick: () => true, ping: (s: Seat, t: string) => { did.push(`ping ${s.name}: ${t}`); }, signedOut: (l: Seat[]) => { did.push(`signed out: ${l.map((s) => s.name).join(", ")}`); }, note: () => {} };
  let f: LifeFile = { seats: {} };
  f = reviveAll(f, seats(2), io, T(0)).file;
  assert.deepEqual(did, [`type Seat 0: ${CARRY_ON}`, `type Seat 1: ${CARRY_ON}`]);
  did.length = 0;
  f = reviveAll(f, seats(2), io, T(10)).file;
  assert.deepEqual(did, ["signed out: Seat 0, Seat 1"], "one line for both, and no second carry-on");
  did.length = 0;
  f = reviveAll(f, seats(3), io, T(20)).file;
  assert.deepEqual(did, [`type Seat 2: ${CARRY_ON}`], "a third seat signed out later gets its carry-on…");
  did.length = 0;
  f = reviveAll(f, seats(3), io, T(30)).file;
  assert.deepEqual(did, [], "…and no second line: Lannon has it already");
  // Signed back in everywhere: the shared line is spent, and a later sign-out is news again.
  f = reviveAll(f, seats(3).map((s) => ({ ...s, screen: QUIET, tx: tx(35) })), io, T(40)).file;
  assert.equal(f.signedOut, undefined);
  assert.ok(SIGNED_OUT.includes("/login"));
});

test("Claude's login menu (no input box) gets the shared line at once: nothing can be typed there", () => {
  const menu = "Please run /login\nSelect login method:\n ❯ 1. Claude account with subscription\n   2. Anthropic Console account";
  assert.deepEqual(lifeStep({ awaitingLife: { at: T(0), surface: "tmux:x" } }, menu, null, T(10)).acts.map((a) => a.act), ["signed-out"]);
});

test("woken: a new turn clears it; no turn gets one ring, then a second miss is one ping", () => {
  const w = { awaitingLife: { at: T(0), surface: "tmux:x" } };
  assert.equal(lifeStep(w, QUIET, tx(2), T(10)).life.awaitingLife, undefined, "a turn after the wake");
  let r = lifeStep(w, QUIET, tx(-30), T(10));
  assert.deepEqual(r.acts, [{ act: "ring" }]);
  r = lifeStep(r.life, QUIET, tx(-30), T(20));
  assert.deepEqual(r.acts.map((a) => a.act), ["ping"]);
  assert.equal(lifeStep(r.life, QUIET, tx(-30), T(30)).acts.length, 0, "one ping");
  assert.equal(lifeStep(w, QUIET, tx(-30), T(1)).acts.length, 0, "a wake a minute old isn't judged yet");
});

test("woken straight into an API error: Lannon hears in the same beat, and the carry-on still goes in", () => {
  const r = lifeStep({ awaitingLife: { at: T(0), surface: "tmux:x" } }, DROPPED, tx(-30, { apiError: "Connection lost mid-response.", lastAt: T(1) }), T(10));
  assert.deepEqual(r.acts.map((a) => a.act), ["ping", "carry-on"]);
  assert.equal((r.acts[0] as { why: string }).why, "woke-api");
});

test("never while the seat is working, at a dialog, or waiting on Lannon", () => {
  const w = { awaitingLife: { at: T(0), surface: "tmux:x" } };
  const err = { apiError: "Connection lost mid-response.", lastAt: T(-29) };
  const held = (r: ReturnType<typeof lifeStep>) => r.acts.map((a) => (a.act === "held" ? `held: ${a.why}` : a.act));
  // Nothing typed or pinged; on an API error it says once why it held back (gh#297).
  assert.deepEqual(held(lifeStep(w, BUSY, tx(-30, err), T(20))), ['held: its screen looks busy (a spinner or "esc to interrupt")'], "busy: its spinner is on screen");
  assert.deepEqual(lifeStep(w, QUIET, tx(-30, { lastAt: T(19.5) }), T(20)).acts, [], "busy: it wrote seconds ago");
  assert.deepEqual(held(lifeStep(w, DIALOG, tx(-30, err), T(20))), [`held: a ${promptOn(DIALOG)!.kind} dialog is open`], "at a permission dialog");
  assert.deepEqual(lifeStep(w, idle("⏺ Which one should I build first?\n  1. The map\n  2. The list"), tx(-30, { waitingOnLannon: true }), T(20)).acts, [], "its last turn is a question for Lannon");
  assert.deepEqual(held(lifeStep(w, `${DROPPED.replace("❯ ", "❯ half a draft Lannon is typing")}`, tx(-30, err), T(20))), ["held: there's text in its input box"], "text in the box: nothing is typed over it");
  assert.deepEqual(lifeStep(w, null, tx(-30, err), T(20)).acts, [], "a pane that couldn't be read");
});

test("only Claude's own error line counts: a reply that talks about API errors doesn't", () => {
  assert.equal(troubleOn(idle("⏺ I fixed the rate limit handling: a 503 or an API Error now retries."), tx(-1)), null, "the transcript says no error");
  assert.equal(troubleOn(idle("  ⎿  API Error: 500 in the test output"), null), null, "a tool's output, not Claude's line");
  assert.equal(troubleOn(DROPPED, null)?.kind, "api", "no transcript: the screen's ⏺ API Error line");
  assert.equal(troubleOn(SIGNIN, null)?.kind, "login");
  assert.equal(troubleOn("Please run /login\nSelect login method:\n ❯ 1. Claude account with subscription", null)?.kind, "login", "Claude's login screen, before any turn");
});

test("the beat: each try is logged on the seat, a window that closed drops out, and the ring reuses the doorbell", () => {
  const notes: string[] = [], typed: string[] = [];
  const io = { type: (_s: Seat, t: string) => { typed.push(t); return true; }, ring: (s: Seat) => { typed.push(`ring ${s.name}`); return true; }, restart: () => ({ ok: true }), unstick: () => true, ping: () => {}, signedOut: () => {}, note: (_s: Seat, t: string) => { notes.push(t); } };
  const seat: Seat = { surface: "tmux:mc-305-s_z", name: "gh#174 Builder", screen: DROPPED, tx: tx(-30, { apiError: "Connection lost mid-response.", lastAt: T(-29) }) };
  const f = reviveAll({ seats: { "tmux:gone": { awaitingLife: { at: T(-60), surface: "tmux:gone" } } } }, [seat], io, T(0)).file;
  assert.match(notes[0], /gh#174 Builder's last turn ended on an API error: Mission Control typed a carry-on \(try 1 of 2\)/);
  assert.deepEqual(Object.keys(f.seats), ["tmux:mc-305-s_z"], "the closed window's entry is gone");
  assert.ok(RING_TEXT.startsWith("[Mission Control · not Lannon]"));
});

test("a wake marks the seat once: a doorbell rung again doesn't restart the count, nor does one into a seat in trouble", () => {
  expectLife("tmux:a", T(0), "A-1 builder");
  expectLife("tmux:a", T(20));
  assert.equal(readLife().seats["tmux:a"].awaitingLife?.at, T(0));
  assert.equal(readLife().seats["tmux:a"].awaitingLife?.name, "A-1 builder");
});

test("the transcript: an API error after the last real turn is the seat's error; a real turn after it clears it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-revive-tx-"));
  const line = (ts: string, text: string, err = false) => JSON.stringify({ type: "assistant", timestamp: ts, ...(err ? { isApiErrorMessage: true } : {}), message: { stop_reason: err ? "stop_sequence" : "end_turn", content: [{ type: "text", text }] } });
  const f = path.join(dir, "a.jsonl");
  fs.writeFileSync(f, [line(T(0), "Committed the first piece."), line(T(5), "Please run /login · API Error: 403 Forbidden", true)].join("\n"));
  const a = transcriptLife(f, T(-60))!;
  assert.equal(a.lastLive, T(0)); assert.match(a.apiError!, /403/);
  fs.appendFileSync(f, "\n" + line(T(9), "Carrying on: the second piece."));
  const b = transcriptLife(f, T(-60))!;
  assert.equal(b.lastLive, T(9)); assert.equal(b.apiError, null);
});

test("an API error it holds back on is said once a reason, in the beat and on the seat's ticket; once it can act, it does (gh#297)", () => {
  const err = { apiError: "Connection lost mid-response.", lastAt: T(-29) };
  const a = lifeStep(undefined, BUSY, tx(-30, err), T(0));
  assert.deepEqual([a.acts.map((x) => x.act), a.life.held?.why], [["held"], 'its screen looks busy (a spinner or "esc to interrupt")']);
  assert.deepEqual(lifeStep(a.life, BUSY, tx(-30, err), T(10)).acts, [], "the same reason next beat: said once");
  const b = lifeStep(a.life, DIALOG, tx(-30, err), T(20));
  assert.deepEqual(b.acts.map((x) => x.act), ["held"], "a new reason is said");
  const c = lifeStep(b.life, DROPPED, tx(-30, err), T(30));
  assert.deepEqual([c.acts.map((x) => x.act), c.life.held], [["carry-on"], undefined], "idle at its box now: the carry-on, and the hold is over");
  assert.deepEqual(lifeStep(undefined, BUSY, tx(-30), T(0)).acts, [], "busy with no API error: nothing to say");
  const notes: string[] = [];
  const io = { type: () => true, ring: () => true, restart: () => ({ ok: true }), unstick: () => true, ping: () => {}, signedOut: () => {}, note: (_: Seat, t: string) => notes.push(t) };
  const r = reviveAll({ seats: {} } as LifeFile, [{ surface: "tmux:mc-317-s_x", name: "gh#223 session", screen: BUSY, tx: tx(-30, err) }], io, T(0));
  assert.deepEqual(r.done, ['gh#223 session: API error, held back (its screen looks busy (a spinner or "esc to interrupt"))']);
  assert.match(notes[0], /^gh#223 session's last turn ended on an API error, but Mission Control didn't type a carry-on: its screen looks busy/);
});
