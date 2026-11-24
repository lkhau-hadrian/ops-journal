// Identity is the Ghostty surface the terminal names for itself. These pin the pure
// decisions around it: same seat, parsing Ghostty's listing, and spotting closed windows.
import assert from "node:assert/strict";
import test from "node:test";
import { parseSurfaces, sameSurface, supersededSegments, vanishedSegments } from "../surface.ts";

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

test("supersededSegments: a resumed conversation retires its old segment in a window that's gone", () => {
  // Ticket 211, 2026-11-23: WezTerm crashed and took wezterm:6, but its segment was still open
  // when Resume opened mc-211-s_pnqehhbz. Bind saw the conversation "already running" and
  // recorded nothing, so the app had no terminal to show for the new session.
  const old = { id: "s_old", surface_id: "wezterm:6", session_id: "e890" };
  const open = new Set(["tmux:mc-211-s_new"]);
  assert.deepEqual(supersededSegments([old], "e890", "tmux:mc-211-s_new", open), [old]);
  // a window that's still open, this window, another conversation, or a surface we can't check: kept
  assert.deepEqual(supersededSegments([{ ...old, surface_id: "wezterm:7" }], "e890", "tmux:mc-211-s_new", new Set(["wezterm:7"])), []);
  assert.deepEqual(supersededSegments([{ ...old, surface_id: "tmux:mc-211-s_new" }], "e890", "tmux:mc-211-s_new", new Set()), []);
  assert.deepEqual(supersededSegments([{ ...old, session_id: "other" }], "e890", "tmux:mc-211-s_new", open), []);
  assert.deepEqual(supersededSegments([{ ...old, surface_id: "GHOSTTY-UUID" }], "e890", "tmux:mc-211-s_new", open), []);
  assert.deepEqual(supersededSegments([{ ...old, surface_id: null }], "e890", "tmux:mc-211-s_new", open), []);
});
