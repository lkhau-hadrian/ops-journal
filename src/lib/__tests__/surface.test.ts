// Identity is the Ghostty surface the terminal names for itself. These pin the pure
// decisions around it: same seat, parsing Ghostty's listing, and spotting closed windows.
import assert from "node:assert/strict";
import test from "node:test";
import { parseSurfaces, sameSurface, vanishedSegments } from "../surface.ts";

test("same surface is the same seat, whatever the session ids say", () => {
  // The ticket 060 mistake in reverse: two windows with the same inherited session id
  // are still two seats, and one window is one seat even across nested sessions.
  assert.equal(sameSurface({ surface: "S-1", sid: "claude-a" }, { surface_id: "S-1", session_id: "claude-b" }), true);
  assert.equal(sameSurface({ surface: "S-1", sid: "claude-a" }, { surface_id: "S-2", session_id: "claude-a" }), false);
});

test("without a surface on either side, fall back to the session id", () => {
  const old = { surface_id: null, session_id: "claude-a" };
  assert.equal(sameSurface({ surface: "S-1", sid: "claude-a" }, old), true);
  assert.equal(sameSurface({ surface: "S-1", sid: "claude-b" }, old), false);
  assert.equal(sameSurface({ surface: null, sid: "claude-a" }, { surface_id: "S-1", session_id: "claude-a" }), true);
  assert.equal(sameSurface({ surface: null, sid: null }, old), false);
});

test("parseSurfaces reads Ghostty's tab-separated listing, titles may contain tabs", () => {
  const raw = "S-1\t/Users/me\t◐ Task 059\nS-2\t/Users/me\tA\ttitle with tab\n\n";
  assert.deepEqual(parseSurfaces(raw), [
    { id: "S-1", cwd: "/Users/me", title: "◐ Task 059" },
    { id: "S-2", cwd: "/Users/me", title: "A\ttitle with tab" },
  ]);
});

test("vanishedSegments names the segments whose window is gone, and leaves unknowns alone", () => {
  const segs = [
    { id: "a", surface_id: "S-1" },
    { id: "b", surface_id: "S-gone" },
    { id: "c", surface_id: null },
  ];
  const gone = vanishedSegments(segs, new Set(["S-1", "S-3"]));
  assert.deepEqual(gone.map((s) => s.id), ["b"]);
});
