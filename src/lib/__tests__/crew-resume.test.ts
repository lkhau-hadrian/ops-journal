// Putting a worker back on its own branch: who may be reopened (`ops agent resume`), and
// who a next sub-task may be built on (`ops agent hand --on`).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-resume-"));
const { addWorker, buildingOnTop, handOnRefusal, resumeRefusal } = await import("../crew.ts");
import type { Crew, Worker, WorkerState } from "../crew.ts";

const fresh = (): Crew => ({ key: "ENTAPPS-221", workers: [], log: [] });
const worker = (c: Crew, over: Partial<Worker> = {}) =>
  addWorker(c, { role: "worker", subtask: "ENTAPPS-269", ticketId: "188", state: "approved", branch: "agent/entapps-269-x-1", worktree: "/tmp/wt1", repo: "/tmp", base: "abc", surface: null, ...over });

test("resume: a worker comes back from approved, stopped, changes or needs-you", () => {
  for (const state of ["approved", "stopped", "changes", "needs-you"] as WorkerState[]) {
    const c = fresh(); const w = worker(c, { state });
    assert.equal(resumeRefusal(c, w), null, state);
  }
});

test("resume: refused when merged or closed, still working, or a reviewer", () => {
  for (const state of ["merged", "closed"] as WorkerState[]) {
    const c = fresh();
    assert.match(resumeRefusal(c, worker(c, { state }))!, /branch is gone or on GitHub/);
  }
  for (const state of ["working", "review"] as WorkerState[]) {
    const c = fresh();
    assert.match(resumeRefusal(c, worker(c, { state }))!, /use ops agent tell/);
  }
  const c = fresh(); const w = worker(c);
  const r = addWorker(c, { role: "reviewer", subtask: "ENTAPPS-269", ticketId: "188", for: w.id, state: "finished", branch: w.branch, worktree: w.worktree, repo: w.repo, base: w.base, surface: null });
  assert.match(resumeRefusal(c, r)!, /reviewer/);
});

test("resume: refused while a later worker is busy in the same worktree", () => {
  const c = fresh(); const w = worker(c);
  worker(c, { subtask: "ENTAPPS-283", state: "working", onTopOf: w.id });
  assert.match(resumeRefusal(c, w)!, /Agent 2 is working in Agent 1's worktree on ENTAPPS-283/);
});

test("hand --on: an approved worker on the same ticket takes the next sub-task, window open or not", () => {
  const c = fresh(); const w = worker(c);
  assert.equal(handOnRefusal(c, w, "ENTAPPS-221", "ENTAPPS-221", false), null);
  assert.equal(handOnRefusal(c, w, "ENTAPPS-221", "ENTAPPS-221", true), null, "approved is done with its sub-task");
});

test("hand --on: refuses a merged worker, another ticket's worker, or one still on its sub-task in a live window", () => {
  const c = fresh();
  assert.match(handOnRefusal(c, worker(c, { state: "merged" }), "ENTAPPS-221", "ENTAPPS-221", false)!, /merged/);
  assert.match(handOnRefusal(c, worker(c, { state: "closed" }), "ENTAPPS-221", "ENTAPPS-221", false)!, /closed/);
  assert.match(handOnRefusal(c, worker(c), "ENTAPPS-99", "ENTAPPS-221", false)!, /works on ENTAPPS-99, not ENTAPPS-221/);
  const busy = worker(c, { state: "working", worktree: "/tmp/wt2" });
  assert.match(handOnRefusal(c, busy, "ENTAPPS-221", "ENTAPPS-221", true)!, /can't hold two sub-tasks/);
  assert.equal(handOnRefusal(c, busy, "ENTAPPS-221", "ENTAPPS-221", false), null, "its window died: the worktree is free");
});

test("hand --on: refused while someone else is already building in that worktree", () => {
  const c = fresh(); const w = worker(c);
  worker(c, { subtask: "ENTAPPS-283", state: "review", onTopOf: w.id });
  assert.match(handOnRefusal(c, w, "ENTAPPS-221", "ENTAPPS-221", false)!, /Agent 2 is working on ENTAPPS-283/);
});

test("merge waits for the worker building on top, until it ships or stops", () => {
  const c = fresh(); const w = worker(c);
  const top = worker(c, { subtask: "ENTAPPS-283", state: "approved", onTopOf: w.id });
  assert.equal(buildingOnTop(c, w)?.id, top.id);
  top.state = "stopped";
  assert.equal(buildingOnTop(c, w), undefined);
});
