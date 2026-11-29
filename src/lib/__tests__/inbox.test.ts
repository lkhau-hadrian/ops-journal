// Inbox files for seats (TE-25): the heartbeat's long messages are files, the window gets one
// short doorbell line, `ops inbox` reads and marks read in one step, and an unread inbox rings
// again. Run against a scratch ~/.ops; typing is a fake window that says what it got.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-inbox-"));
const { RING_AGAIN_MS, doorbellText, post, ring, ringAll, seatDir, seatFromEnv, seatOf, take, tellSeat, unread } = await import("../inbox.ts");
const { openUndelivered } = await import("../undelivered.ts");
const { createTicket, saveTicket } = await import("../store.ts");
import type { Segment } from "../types.ts";

const T = (min: number) => new Date(Date.parse("2026-11-12T10:00:00Z") + min * 60_000).toISOString();
/** A fake window: records what was typed, answers with `r`. */
const win = (r: "sent" | "undelivered" = "sent") => { const typed: string[] = []; return { typed, type: (_s: string, t: string) => { typed.push(t); return r; } }; };
const who = { seat: "ENTAPPS-1 builder", via: "the heartbeat" };

test("a seat's name is the same from its loop seat id, its role and its launch env", () => {
  assert.equal(seatOf({ seat: "seat:entapps-221:builder" }), "ENTAPPS-221.builder");
  assert.equal(seatOf({ role: "manager", key: "ENTAPPS-221" }), "ENTAPPS-221.task-lead");
  assert.equal(seatOf({ role: "director", scope: "legal" }), "director.legal");
  assert.equal(seatOf({ role: "vp" }), "vp");
  assert.equal(seatOf({}), null, "Lannon's own session is no seat: what's typed to it stays typed");
  assert.equal(seatFromEnv({ OPS_SEAT: "seat:ENTAPPS-221:reviewer", OPS_ROLE: "" }), "ENTAPPS-221.reviewer");
  assert.equal(seatFromEnv({ OPS_ROLE: "manager", OPS_LAUNCH_JIRA: "ENTAPPS-9" }), "ENTAPPS-9.task-lead");
  assert.equal(seatFromEnv({ OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "ENTAPPS-292" }), "pm.ENTAPPS-292");
});

test("one file per message, with its key in the front matter; the same key again is the same file, read or not", () => {
  const s = "A-1.builder";
  const a = post(s, { kind: "review-notes", key: "review-notes:A-1:round-1", text: "Fix the date parsing in loop.ts:40." }, T(0));
  assert.equal(a.fresh, true);
  assert.match(a.name, /^20261112T100000000Z-review-notes\.md$/);
  const raw = fs.readFileSync(path.join(seatDir(s), a.name), "utf8");
  assert.match(raw, /^---\nkind: review-notes\nkey: review-notes:A-1:round-1\nfrom: Mission Control's heartbeat, not Lannon\nat: 2026-11-12T10:00:00.000Z\n---\nFix the date parsing/);
  assert.equal(post(s, { kind: "review-notes", key: "review-notes:A-1:round-1", text: "again" }, T(1)).fresh, false, "a beat that posts twice tells once");
  take(s);
  assert.equal(post(s, { kind: "review-notes", key: "review-notes:A-1:round-1", text: "again" }, T(2)).fresh, false, "nor after it was read (Trailboss delivered one again right after its ack)");
  assert.equal(unread(s).length, 0);
});

test("ops inbox: prints the unread ones, oldest first, and marks every one read in the same step", () => {
  const s = "B-1.builder";
  post(s, { kind: "nudge", key: "n1", text: "Nothing new for 90 minutes." }, T(0));
  post(s, { kind: "review-notes", key: "r1", text: "Two problems." }, T(5));
  const got = take(s);
  assert.deepEqual(got.map((x) => [x.kind, x.text]), [["nudge", "Nothing new for 90 minutes."], ["review-notes", "Two problems."]]);
  assert.deepEqual(take(s), [], "nothing twice, and no separate ack to forget or get wrong");
  assert.equal(fs.readdirSync(path.join(seatDir(s), "read")).length, 2, "what the seat was told stays a file");
});

test("the doorbell is one short line with nothing to act on; it rings once, then again while the inbox sits unread", () => {
  const s = "C-1.builder", w = win();
  assert.equal(ring(s, "wezterm:1", w.type, who, T(0)), "nothing", "no file, no doorbell (Trailboss rang with no file behind it)");
  post(s, { kind: "review-notes", key: "c1", text: "A long review, ".repeat(300) }, T(0));
  assert.equal(ring(s, "wezterm:1", w.type, who, T(0)), "rang");
  assert.deepEqual(w.typed, [doorbellText(1)]);
  assert.ok(w.typed[0].length < 120, "short enough to never land half-typed");
  assert.equal(ring(s, "wezterm:1", w.type, who, T(10)), "waiting", "not every beat");
  post(s, { kind: "nudge", key: "c2", text: "and a nudge" }, T(11));
  assert.equal(ring(s, "wezterm:1", w.type, who, T(11)), "rang", "a new message rings at once");
  assert.match(w.typed.at(-1)!, /2 new in your inbox/);
  assert.equal(ring(s, "wezterm:1", w.type, who, new Date(Date.parse(T(11)) + RING_AGAIN_MS).toISOString()), "rang", "still unread: rings again");
  take(s);
  assert.equal(ring(s, "wezterm:1", w.type, who, T(90)), "nothing", "read: it stops");
});

test("a doorbell that can't be typed keeps the file and a receipt; the next beat rings again", () => {
  const s = "D-1.builder", busy = win("undelivered");
  post(s, { kind: "loop-update", key: "d1", text: "Loop update for D-1 …" }, T(0));
  assert.equal(ring(s, "wezterm:2", busy.type, who, T(0)), "not typed");
  assert.equal(unread(s).length, 1, "never lost to a busy input box");
  assert.ok(openUndelivered().some((u) => u.surface === "wezterm:2" && /new in your inbox/.test(u.text)), "the receipt is the doorbell, not the message");
  assert.equal(ring(s, "wezterm:2", win().type, who, T(1)), "rang", "a doorbell that never went isn't counted as rung");
});

test("tellSeat: a heartbeat message with a seat goes to the file; without one it's typed as before", () => {
  const w = win();
  assert.equal(tellSeat(w.type, "wezterm:3", "Crew update for E-1 …", { kind: "crew-update", key: "e1", seat: "E-1.task-lead" }, who), true);
  assert.deepEqual(w.typed, [], "the beat's last step rings, not this call");
  assert.equal(unread("E-1.task-lead")[0].text, "Crew update for E-1 …");
  assert.equal(tellSeat(w.type, "wezterm:3", "Lannon says: go ahead", undefined, who), true);
  assert.deepEqual(w.typed, ["Lannon says: go ahead"], "what Lannon types to an agent stays typed");
  // A nudge must ring: a window that won't take the doorbell is a failed try, so quiet.ts still reaches stuck.
  assert.equal(tellSeat(win("undelivered").type, "wezterm:4", "nudge", { kind: "nudge", key: "f1", seat: "seat:F-1:builder" }, who, { ring: "must" }), false);
  assert.equal(unread("F-1.builder").length, 1, "the file is written all the same");
  assert.equal(tellSeat(win("undelivered").type, "wezterm:4", "notes", { kind: "review-notes", key: "f2", seat: "seat:F-1:builder" }, who, { ring: "try" }), true, "review notes are told once the file is there");
});

test("ringAll: one window that won't answer is that seat's \"not typed\"; the seats after it still ring", () => {
  // Three loop seats, each in its own open window, each with an unread file.
  for (const k of ["G-1", "G-2", "G-3"]) {
    const t = createTicket({ title: `seat ${k}` });
    t.segments.push({ id: `s-${k}`, started_at: T(0), ended_at: null, session_id: null, term_id: null, surface_id: `wezterm:${k}`, session_ref: null,
      cwd: null, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, seat_id: `seat:${k}:builder` } satisfies Segment);
    saveTicket(t);
    post(`${k}.builder`, { kind: "loop-update", key: `g:${k}`, text: `Loop update for ${k} …` }, T(0));
  }
  const typed: string[] = [];
  const type = (s: string, _t: string) => {
    if (s === "wezterm:G-2") throw new Error("spawnSync wezterm ETIMEDOUT");
    typed.push(s);
    return "sent" as const;
  };
  let got: ReturnType<typeof ringAll> = [];
  const noBox = { screen: () => null, key: () => assert.fail("no key pressed"), wait: () => {} };
  assert.doesNotThrow(() => { got = ringAll(type, new Set(["wezterm:G-1", "wezterm:G-2", "wezterm:G-3"]), noBox); });
  assert.deepEqual(got.filter((r) => r.seat.startsWith("G-")), [
    { seat: "G-1.builder", result: "rang" },
    { seat: "G-2.builder", result: "not typed" },
    { seat: "G-3.builder", result: "rang" },
  ]);
  assert.deepEqual(typed, ["wezterm:G-1", "wezterm:G-3"]);
  assert.equal(unread("G-2.builder").length, 1, "the file stays: the next beat rings again");
  assert.ok(openUndelivered().some((u) => u.surface === "wezterm:G-2" && /new in your inbox/.test(u.text)), "a receipt, the same as any doorbell that couldn't be typed");
});

/** A fake window with an input box: typing (as typeAndSubmit) goes only into an empty box;
 *  a key is recorded, and Enter on our own doorbell sends it. */
const boxed = (held: string) => {
  let line = held;
  const typed: string[] = [], keys: string[] = [];
  const screen = () => `────\n❯ ${line}\n────`;
  return {
    typed, keys, line: () => line,
    type: (_s: string, t: string) => { if (line) return "undelivered" as const; typed.push(t); return "sent" as const; },
    box: { screen: () => screen(), key: (_s: string, k: string) => { keys.push(k); if (k === "\r" && line.startsWith("[Mission Control")) line = ""; }, wait: () => {} },
  };
};

test("gh#99: our own doorbell left in the box is sent with Enter; anything else in the box is never touched", () => {
  const s = "H-1.task-lead";
  post(s, { kind: "report-ask", key: "h1", text: "Three report reminders." }, T(0));
  const stuck = boxed(doorbellText(1));
  assert.equal(ring(s, "wezterm:317", stuck.type, who, T(0), stuck.box), "rang", "the box held only our line: Enter sent it");
  assert.deepEqual(stuck.keys, ["\r"]);
  assert.deepEqual(stuck.typed, [], "nothing typed on top of it");
  assert.equal(stuck.line(), "");
  assert.ok(!openUndelivered().some((u) => u.surface === "wezterm:317"), "it went: no receipt left in ops unsent");

  const t = "H-2.task-lead";
  post(t, { kind: "report-ask", key: "h2", text: "Three report reminders." }, T(0));
  for (const held of ["Lannon is halfway through a message", `${doorbellText(1)} and then his words`]) {
    const draft = boxed(held);
    assert.equal(ring(t, "wezterm:353", draft.type, who, T(0), draft.box), "not typed", held);
    assert.deepEqual([draft.typed, draft.keys, draft.line()], [[], [], held], "nothing typed, nothing pressed, his draft as it was");
  }
});

test("a doorbell that went marks its window as woken (gh#114); one that couldn't be typed doesn't", async () => {
  const { readLife } = await import("../life.ts");
  post("W-1.builder", { kind: "update", key: "u:w1", text: "A line." }, T(0));
  assert.equal(ring("W-1.builder", "tmux:mc-w1-s_a", win("undelivered").type, who, T(1)), "not typed");
  assert.equal(readLife().seats["tmux:mc-w1-s_a"], undefined);
  assert.equal(ring("W-1.builder", "tmux:mc-w1-s_a", win().type, who, T(2)), "rang");
  assert.equal(readLife().seats["tmux:mc-w1-s_a"].awaitingLife?.at, T(2));
});

test("gh#191: an issue's Planner and step seats have names and inbox folders like a Jira ticket's", () => {
  assert.equal(seatOf({ seat: "seat:gh#191:planner" }), "GH#191.planner");
  assert.equal(seatOf({ seat: "seat:gh#191:S2:builder" }), "GH#191.S2.builder");
  assert.equal(path.basename(seatDir("GH#191.planner")), "GH_191.planner");
});
