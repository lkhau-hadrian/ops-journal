// gh#509 AC-2 through the real `ops chain pm`: each ticket in the project carries "time: building n% · waiting
// on MC m% · waiting on people k%", from its own crew log and its sub-tasks on the epic's master plan, with the
// MC stops on record. A scratch ~/.ops, a fake board (curl) with an epic and two tickets, gh unreachable.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-lean-chain-"));
const H = path.join(HOME, ".ops"), BIN = path.join(HOME, "bin"), OPS = path.join(import.meta.dirname, "..", "ops.ts");
for (const d of [BIN, path.join(H, "crew")]) fs.mkdirSync(d, { recursive: true });
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
const row = (key: string, title: string, isEpic = false) => ({ key, title, status: "In Progress", statusCategory: "indeterminate", owner: "", epic: isEpic ? "" : "ENT-100", isEpic, planStart: "", planEnd: "", blockedBy: [] });
fs.writeFileSync(path.join(HOME, "board.json"), JSON.stringify({ tasks: [row("ENT-110", "The list"), row("ENT-111", "The memo")], epics: [row("ENT-100", "Legal's platform", true)] }));
fake("curl", `for u; do :; done
case "$u" in
  */api/pm/legal/board) cat ${path.join(HOME, "board.json")} ;;
  */api/pm/*) echo '{"tasks":[],"epics":[]}' ;;
  *) printf '{}\\n404' ;;
esac`);
fake("gh", "exit 1");
const env = { ...process.env, HOME, OPS_HOME: H, OPS_BOARD_URL: "http://board.test", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", PATH: `${BIN}:${process.env.PATH}`, OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "" };

const at = Date.now(), t = (minAgo: number) => new Date(at - minAgo * 60_000).toISOString();
const seat = (key: string, step: string, role: string) => ({ id: `seat:${key}:${step}:${role}`, role, branch: `agent/${key.toLowerCase()}-${step.toLowerCase()}`, worktree: "/w", repo: "/r", surface: null, history: [] });
const loop = (key: string, step: string, items: object[]) => ({ branch: `agent/${key.toLowerCase()}-${step.toLowerCase()}`, worktree: "/w", repo: "/r", base: "b", seats: { builder: seat(key, step, "builder"), reviewer: seat(key, step, "reviewer") }, items });
// ENT-110 on its own loop: built 120 → 60 min ago, then its PR waits on the merge; ENT-111's sub-task ENT-121 on the epic's master plan,
// building since 100 min ago, its Builder not running 80 → 20 min ago (a wake on record).
fs.writeFileSync(path.join(H, "crew", "ENT-110.json"), JSON.stringify({ key: "ENT-110", workers: [], loop: loop("ENT-110", "S1", [{ key: "ENT-120", state: "pr-open", queued: t(130), updated: t(60), started: t(120), rounds: [], pr: { number: 9, url: "u" } }]),
  log: [{ ts: t(60), text: "Mission Control opened PR #9 for ENT-120 (u).", subtask: "ENT-120" }] }));
fs.writeFileSync(path.join(H, "crew", "ENT-100.json"), JSON.stringify({ key: "ENT-100", workers: [], log: [],
  master: { epic: "ENT-100", phases: [], tickets: ["ENT-111"], subtasks: [{ key: "ENT-121", parent: "ENT-111", title: "The memo", status: "To Do", open: true }], left: [], at: t(200), by: "pm", because: "go" },
  plan: { steps: { S1: loop("ENT-100", "S1", [{ key: "ENT-121", state: "building", queued: t(110), updated: t(100), started: t(100), rounds: [] }]) } } }));
fs.writeFileSync(path.join(H, "defects.jsonl"), JSON.stringify({ id: "not-running:a", kind: "not-running", seat: "seat:ENT-100:S1:builder", title: "Builder", key: "ENT-121", command: "ops agent wake", since: t(80), ended: t(20), waited_ms: 60 * 60_000, sig: "not-running: Builder" }) + "\n");

test("AC-2: ops chain pm shows each ticket's building, waiting on MC and waiting on people, from its log, its master plan's steps and the stops", () => {
  const out = execFileSync("node", ["--no-warnings", OPS, "chain", "pm", "ENT-100"], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
  const lines = out.split("\n");
  const after = (key: string) => lines[lines.findIndex((l) => l.startsWith(`Step 1 · ${key} · `)) + 1] ?? "";
  // ENT-110: 60 min building, 60 min its PR waiting → 50/0/50; ENT-111: 100 min, 60 of them its Builder down → 40/60/0.
  assert.match(after("ENT-110"), /^ {2}time: building 50% · waiting on MC 0% · waiting on people 50% \(of 2\.0 h item time\)$/, out);
  assert.match(after("ENT-111"), /^ {2}time: building 40% · waiting on MC 60% · waiting on people 0% \(of 1\.7 h item time\)$/, out);
});
