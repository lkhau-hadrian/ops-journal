// gh#39: never two windows on one conversation. The first resume of a session holds it for a
// few seconds while its window starts; a second one inside that time is refused.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RESUME_HOLD_MS, claimResume, releaseResume } from "../resume-guard.ts";

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ops-resume-guard-")), "resuming.json");

test("a second resume of the same session within 5 seconds is refused; after that it may open again", () => {
  const f = file(), t0 = Date.parse("2026-11-12T10:00:00Z");
  assert.equal(RESUME_HOLD_MS, 5_000);
  assert.equal(claimResume("sess-a", t0, RESUME_HOLD_MS, f), true, "the first click opens a window");
  assert.equal(claimResume("sess-a", t0 + 1_000, RESUME_HOLD_MS, f), false, "a second click a second later opens none");
  assert.equal(claimResume("sess-a", t0 + 4_999, RESUME_HOLD_MS, f), false);
  assert.equal(claimResume("sess-a", t0 + 5_000, RESUME_HOLD_MS, f), true, "five seconds on, the window is bound or never came: try again");
});

test("another conversation is not held up by this one", () => {
  const f = file(), t0 = Date.now();
  assert.equal(claimResume("sess-a", t0, RESUME_HOLD_MS, f), true);
  assert.equal(claimResume("sess-b", t0 + 10, RESUME_HOLD_MS, f), true);
});

test("a window that failed to open gives the session back, but never someone else's newer claim", () => {
  const f = file(), t0 = Date.now();
  assert.equal(claimResume("sess-a", t0, RESUME_HOLD_MS, f), true);
  releaseResume("sess-a", t0, f);
  assert.equal(claimResume("sess-a", t0 + 100, RESUME_HOLD_MS, f), true, "released: the next click may open it");
  releaseResume("sess-a", t0, f); // the old, failed attempt's release comes late
  assert.equal(claimResume("sess-a", t0 + 200, RESUME_HOLD_MS, f), false, "the newer claim still holds");
});
