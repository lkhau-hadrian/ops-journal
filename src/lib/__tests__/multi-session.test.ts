// Many sessions per ticket: one per window or conversation. Two windows on one ticket are
// two live sessions, each expires on its own, and closing a window ends only its session.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-multi-"));
const { runningSegment, runningSegments } = await import("../store.ts");
import type { Segment, Ticket } from "../types.ts";

const seg = (id: string, started: string, over: Partial<Segment> = {}): Segment => ({
  id, started_at: started, ended_at: null, session_id: id, term_id: null, surface_id: `wezterm:${id}`, session_ref: null,
  cwd: null, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, ...over,
});
const ticket = (segments: Segment[]) => ({ id: "119", segments } as unknown as Ticket);

test("a ticket can have several live sessions at once", () => {
  const t = ticket([seg("a", "2026-10-18T10:00:00.000Z"), seg("b", "2026-10-18T11:00:00.000Z"), seg("c", "2026-10-18T09:00:00.000Z", { ended_at: "2026-10-18T09:30:00.000Z" })]);
  assert.deepEqual(runningSegments(t).map((s) => s.id), ["a", "b"]);
});

test("runningSegment is the newest live one, for the badge and focus", () => {
  const t = ticket([seg("a", "2026-10-18T10:00:00.000Z"), seg("b", "2026-10-18T11:00:00.000Z")]);
  assert.equal(runningSegment(t)?.id, "b");
  assert.equal(runningSegment(ticket([]))?.id, undefined);
});
