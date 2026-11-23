// Stuck detection, as Trailboss does it: 90 quiet minutes is a nudge, 30 more is stuck, once
// each per stretch of quiet; anything new starts the clock again; waiting on Lannon never counts.
import assert from "node:assert/strict";
import test from "node:test";
import { dialogLine, dialogStep, quietStep } from "../quiet.ts";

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

test("its turn only: never while it waits on Lannon, in review, or with its PR open", () => {
  const q = { lastMove: T(0) };
  assert.deepEqual(quietStep(q, "building", true, T(500)), { act: "none" });
  for (const s of ["in review", "pr-open", "queued", "merged"]) assert.deepEqual(quietStep(q, s, false, T(500)), { act: "none" }, s);
  assert.deepEqual(quietStep(q, "changes", false, T(90)), { act: "nudge" }, "fixing review notes counts");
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
