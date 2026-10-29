import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// The store reads OPS_HOME at import time, so point it at a scratch dir first.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "pm-reads-"));
process.env.OPS_HOME = home;
const { forViewer, markRead, readMarks, unreadSince } = await import("../reads.ts");
const { DEFAULT_FIELD_IDS, DEFAULT_PROJECT_RULES, fromIssue } = await import("../task.ts");
const { normalize } = await import("../jira.ts");
import type { Board, Task } from "../types.ts";

const today = Date.parse("2026-10-29T00:00:00Z");
const issue = (key: string, comments: string[]) =>
  normalize({ key, fields: { summary: "[LITT] t", status: { name: "To Do", statusCategory: { key: "new" } }, created: "2026-10-01T00:00:00.000+0000", updated: "2026-10-20T00:00:00.000+0000",
    comment: { total: comments.length, comments: comments.map((created, i) => ({ id: String(i + 1), created })) } } as never });
const task = (key: string, comments: string[]): Task => fromIssue(issue(key, comments), "u", DEFAULT_FIELD_IDS, DEFAULT_PROJECT_RULES, today);

test("the board carries comment totals and their times", () => {
  const t = task("ENTAPPS-99", ["2026-10-10T10:00:00.000+0000", "2026-10-20T10:00:00.000+0000"]);
  assert.equal(t.comments, 2);
  assert.equal(t.unread, 0);
  assert.deepEqual(t.commentTimes, ["2026-10-10T10:00:00.000Z", "2026-10-20T10:00:00.000Z"]);
  assert.equal(task("ENTAPPS-7", []).comments, 0);
});

test("unread is per viewer, counts only comments after the mark, and marks never move back", () => {
  const t = task("ENTAPPS-99", ["2026-10-10T10:00:00.000+0000", "2026-10-20T10:00:00.000+0000"]);
  assert.equal(unreadSince(t, undefined), 2, "no mark: everything is new");
  markRead("Lannon@X", "ENTAPPS-99", "2026-10-10T10:00:00Z");
  assert.equal(unreadSince(t, readMarks("lannon@x")["ENTAPPS-99"]), 1);
  assert.equal(unreadSince(t, readMarks("christoph@x")["ENTAPPS-99"]), 2, "christoph's count untouched");
  markRead("lannon@x", "ENTAPPS-99", "2026-10-21T00:00:00Z");
  markRead("lannon@x", "ENTAPPS-99", "2026-10-01T00:00:00Z"); // a stale tab
  assert.equal(readMarks("lannon@x")["ENTAPPS-99"], "2026-10-21T00:00:00Z");
  assert.equal(unreadSince(t, readMarks("lannon@x")["ENTAPPS-99"]), 0);
  // It survived on disk.
  assert.ok(fs.existsSync(path.join(home, "pm-reads.json")));
});

test("forViewer fills unread on a copy and drops the raw stamps", () => {
  const t = task("ENTAPPS-82", ["2026-10-10T10:00:00.000+0000"]);
  const b = { tasks: [t], epics: [], themes: [], projects: [], fetchedAt: "", stale: false, canPlan: { start: true, end: true }, canCreate: true, people: [] } as unknown as Board;
  const out = forViewer(b, {});
  assert.equal(out.tasks[0].unread, 1);
  assert.equal(out.tasks[0].commentTimes, undefined);
  assert.equal(b.tasks[0].unread, 0, "the shared board was not written to");
  assert.equal(forViewer(b, { "ENTAPPS-82": "2026-10-11T00:00:00Z" }).tasks[0].unread, 0);
});
