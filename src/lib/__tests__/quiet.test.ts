// Stuck detection, as Trailboss does it: 90 quiet minutes is a nudge, 30 more is stuck, once
// each per stretch of quiet; anything new starts the clock again; waiting on Lannon never counts.
import assert from "node:assert/strict";
import test from "node:test";
import { dialogLine, dialogStep, quietStep, waitStep } from "../quiet.ts";

const T = (min: number) => new Date(Date.parse("2026-11-08T10:00:00Z") + min * 60_000).toISOString();

test("quiet for 90 minutes: nudge; 30 more after the nudge: stuck; then nothing until it moves again", () => {
  const q = { lastMove: T(0) };
  assert.deepEqual(quietStep(q, "building", false, T(89)), { act: "none" });
  assert.deepEqual(quietStep(q, "building", false, T(90)), { act: "nudge" });
  const n = { ...q, nudged: T(90) };
  assert.deepEqual(quietStep(n, "building", false, T(119)), { act: "none" });
  assert.deepEqual(quietStep(n, "building", false, T(120)), { act: "stuck", minutes: 120 });
  assert.deepEqual(quietStep({ ...n, stuck: T(120) }, "building", false, T(400)), { act: "none" }, "told once");
});

test("anything new starts the clock again", () => {
  const moved = { lastMove: T(100), nudged: T(90) };
  assert.deepEqual(quietStep(moved, "building", false, T(150)), { act: "none" }, "the old nudge is for the old stretch");
  assert.deepEqual(quietStep(moved, "building", false, T(190)), { act: "nudge" });
});

test("a seat's turn only: never while it waits on Lannon or with its PR open", () => {
  const q = { lastMove: T(0) };
  assert.deepEqual(quietStep(q, "building", true, T(500)), { act: "none" });
  for (const s of ["pr-open", "queued", "merged"]) assert.deepEqual(quietStep(q, s, false, T(500)), { act: "none" }, s);
  assert.deepEqual(quietStep(q, "changes", false, T(90)), { act: "nudge" }, "fixing review notes counts");
});

test("in review counts too (Trailboss #374): 90 quiet minutes is a nudge, 30 more is stuck; approved waits on Lannon, never stuck", () => {
  const q = { lastMove: T(0) };
  assert.deepEqual(quietStep(q, "in review", false, T(89)), { act: "none" });
  assert.deepEqual(quietStep(q, "in review", false, T(90)), { act: "nudge" });
  assert.deepEqual(quietStep({ ...q, nudged: T(90) }, "in review", false, T(120)), { act: "stuck", minutes: 120 });
  assert.deepEqual(quietStep(q, "in review", true, T(500)), { act: "none" }, "approved: its PR waits on his word");
});

test("waiting on Lannon: raised at 24 and 48 hours, never twice in a day, cleared when answered", () => {
  const H = (h: number) => T(h * 60);
  const q = { on: "question" as const, since: H(0) };
  let w = waitStep(undefined, q, H(1)).waiting;
  const raised: number[] = [];
  for (const h of [12, 23.9, 24, 24.2, 30, 47.9, 48, 48.1, 60, 72]) { const r = waitStep(w, q, H(h)); w = r.waiting; if (r.raise) raised.push(h); }
  assert.deepEqual(raised, [24, 48, 72], "once a day, from 24 hours");
  assert.equal(waitStep(w, null, H(73)).waiting, undefined, "answered: cleared");
  const again = waitStep(w, { ...q, since: H(70) }, H(73));
  assert.deepEqual([again.raise, again.waiting!.day], [null, undefined], "a new question starts its own day count");
});

test("a beat missed: a late raise counts its day, and the next waits a full day after it", () => {
  const H = (h: number) => T(h * 60);
  const q = { on: "approval" as const, since: H(0) };
  const a = waitStep({ ...q }, q, H(47));
  assert.equal(a.raise, 1, "first raise, late");
  assert.equal(waitStep(a.waiting, q, H(48)).raise, null, "not twice in a day, though 48 hours have passed");
  assert.equal(waitStep(a.waiting, q, H(71)).raise, 2);
});

test("ENTAPPS-507's question (6 Nov 18:04, pinged once) shows up today", () => {
  const q = { on: "question" as const, since: "2026-11-06T18:04:21.856Z" };
  const r = waitStep(undefined, q, "2026-11-23T09:00:00.000Z");
  assert.equal(r.raise, 16);
  assert.equal(waitStep(r.waiting, q, "2026-11-23T19:00:00.000Z").raise, null, "and not again today");
});

test("a nudge that couldn't be typed for 30 minutes is stuck; one that went through starts its own 30", () => {
  const q = { lastMove: T(0), untyped: { since: T(90), why: "at a prompt" } };
  assert.deepEqual(quietStep(q, "building", false, T(119)), { act: "nudge" }, "still trying");
  assert.deepEqual(quietStep(q, "building", false, T(120)), { act: "stuck", minutes: 120 });
  assert.deepEqual(quietStep({ ...q, lastMove: T(100) }, "building", false, T(200)), { act: "nudge" }, "the failed tries were for the old stretch");
});

test("a dialog: the same one keeps its since, a different one restarts it, none clears it, an unread window keeps it", () => {
  const push = { kind: "permission" as const, text: "Bash command · git push · Do you want to proceed?" };
  const a = dialogStep(undefined, push, T(0)).dialog!;
  assert.equal(a.since, T(0));
  assert.equal(dialogStep(a, push, T(5)).dialog!.since, T(0), "same dialog, two beats: since kept");
  assert.equal(dialogStep(a, { ...push, text: "Bash command · rm -rf dist · Do you want to proceed?" }, T(5)).dialog!.since, T(5), "a different dialog restarts it");
  assert.equal(dialogStep(a, { ...push, kind: "login" }, T(5)).dialog!.since, T(5), "a different kind restarts it");
  assert.equal(dialogStep(a, null, T(5)).dialog, undefined, "gone: cleared");
  assert.equal(dialogStep(a, undefined, T(5)).dialog, a, "window unread: the last known dialog stays");
  assert.equal(dialogStep(undefined, undefined, T(5)).dialog, undefined);
});

test("10 minutes at the same dialog is exactly one ping; a new dialog gets its own", () => {
  const push = { kind: "permission" as const, text: "git push" };
  let d = dialogStep(undefined, push, T(0)).dialog;
  const pings: number[] = [];
  for (const m of [3, 6, 9, 10, 11, 20, 60]) { const r = dialogStep(d, push, T(m)); d = r.dialog; if (r.ping) pings.push(m); }
  assert.deepEqual(pings, [10], "once, at 10 minutes");
  assert.equal(dialogStep(d, undefined, T(70)).ping, false, "an unread window never pings again");
  let e = dialogStep(d, { ...push, text: "rm" }, T(70)).dialog;
  const again: number[] = [];
  for (const m of [75, 80, 81]) { const r = dialogStep(e, { ...push, text: "rm" }, T(m)); e = r.dialog; if (r.ping) again.push(m); }
  assert.deepEqual(again, [80], "a different dialog: its own ping, 10 minutes after it appeared");
});

test("the workspace line", () => {
  assert.equal(dialogLine({ kind: "permission", since: T(0) }, Date.parse(T(12))), "At a permission prompt for 12 min");
});
