// gh#113 (Trailboss TE-19): a Builder or Reviewer window starts Claude with --disallowedTools for
// git push, gh pr merge|review|edit|create and gh label, so each is refused outright, never a
// dialog. `ops agent wake … --dry` prints them; a task lead's and a lead's windows carry none.
// Run against a scratch HOME and ~/.ops, with a fake Jira (curl), tmux and claude on PATH.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { enqueue, newLoop } from "../../lib/build-loop.ts";
import { SEAT_DENY } from "../../lib/loop-cli.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-deny-"));
const OPS_HOME = path.join(HOME, ".ops");
const BIN = path.join(HOME, "bin");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const REPO = path.join(HOME, "repo"), WT = path.join(HOME, "repo-test-1");
fs.mkdirSync(BIN); fs.mkdirSync(OPS_HOME); fs.mkdirSync(WT);
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
// Jira: TEST-2 is a sub-task of the story TEST-1; anything else reads as an empty issue.
fake("curl", `for u; do :; done
case "$u" in
  */issue/TEST-2*) echo '{"key":"TEST-2","fields":{"summary":"Build it","status":{"name":"In Progress"},"issuetype":{"subtask":true},"parent":{"key":"TEST-1","fields":{"summary":"The story"}}}}' ;;
  *) echo '{"key":"TEST-1","fields":{"summary":"The story","status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[]}}' ;;
esac
printf '\\n200'`); // curl -w "\n%{http_code}": the body, then the code on its own line
fake("tmux", "echo 'no server running' >&2; exit 1");
fake("claude", `printf '%s\\n' "$@"`); // the window's Claude: one line per argument it was started with
fake("gh", "exit 1");
const env = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "http://127.0.0.1:9", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX_BIN: path.join(BIN, "tmux"), PATH: `${BIN}:${process.env.PATH}`, OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "" };
const ops = (...args: string[]) => JSON.parse(execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }));
/** Runs a window's command up to Claude (not the login shell after it): the arguments Claude got, one per line. */
const argv = (command: string) => execFileSync("sh", ["-c", command.replace(/; exec \$SHELL -l$/, "")], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n");
/** The commands as a builder's Claude reads them: every tool name after --disallowedTools. */
const denied = (args: string[]) => (args.includes("--disallowedTools") ? args.slice(args.indexOf("--disallowedTools") + 1) : []);
const SIX = ["git push", "gh pr merge", "gh pr review", "gh pr edit", "gh pr create", "gh label"];

// A project on a git repo, the ticket on TEST-1, and its loop with TEST-2 on the Builder.
execFileSync("git", ["init", "-q", "-b", "main", REPO]);
execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);
ops("project", "create", "p", "--repo", REPO);
const id = (ops("create", "The story", "--project", "p", "--alias", "TEST-1") as { ticket: { id: string } }).ticket.id;
const l = newLoop("TEST-1", { repo: REPO, worktree: WT, base: "abc" });
enqueue(l, "TEST-2");
fs.mkdirSync(path.join(OPS_HOME, "crew"), { recursive: true });
fs.writeFileSync(path.join(OPS_HOME, "crew", "TEST-1.json"), JSON.stringify({ key: "TEST-1", workers: [], log: [], loop: l }));

test("the seat deny list names each of the six commands, bare and with arguments", () => {
  for (const c of SIX) {
    assert.ok(SEAT_DENY.includes(`Bash(${c})`), `${c} alone`);
    assert.ok(SEAT_DENY.includes(`Bash(${c} *)`), `${c} with arguments`);
  }
  assert.ok(SEAT_DENY.includes("Bash(git -C * push origin*)"), "git -C <dir> push, the way ops itself pushes");
});

for (const role of ["builder", "reviewer"]) {
  test(`ops agent wake TEST-2 ${role} --dry: prints the denies, and its window's Claude starts with each one`, () => {
    const r = ops("agent", "wake", "TEST-2", role, "--dry") as { dry: boolean; seat: string; would: string; disallowed_tools: string[]; command: string };
    assert.deepEqual([r.dry, r.seat, r.would], [true, role, "open a new window with its brief"]);
    assert.deepEqual(r.disallowed_tools, SEAT_DENY);
    for (const c of SIX) assert.ok(r.command.includes(`'Bash(${c} *)'`), `${c} in the launch script`);
    // Run in a shell, each deny reaches Claude as its own argument, after the brief, not inside it.
    const args = argv(r.command);
    assert.deepEqual(denied(args), SEAT_DENY);
    assert.ok(args.indexOf("--disallowedTools") > 0, "the brief comes first");
    assert.ok(!args[0].includes("Bash("), "the brief isn't swallowed into the deny list");
  });
}

test("a seat's conversation reopened by ops resume keeps the denies; an ordinary session's doesn't get them", () => {
  const file = path.join(OPS_HOME, "tickets", `${id}.json`);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const seg = (sid: string, extra: object) => ({ id: `s_${sid}`, started_at: "2026-11-24T10:00:00.000Z", ended_at: "2026-11-24T11:00:00.000Z", session_id: sid, term_id: null, surface_id: null, session_ref: null, cwd: WT, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: "command", ...extra });
  doc.segments = [seg("builder", { seat_id: "seat:TEST-1:builder", jira_key: "TEST-1" }), seg("agent", { worker_id: "w_1", jira_key: "TEST-1" }), seg("mine", {})];
  fs.writeFileSync(file, JSON.stringify(doc));
  for (const s of ["s_builder", "s_agent"]) assert.deepEqual(denied(argv((ops("resume", id, s, "--dry") as { command: string }).command)), SEAT_DENY, s);
  assert.deepEqual(denied(argv((ops("resume", id, "s_mine", "--dry") as { command: string }).command)), []);
});

test("a task lead's window and a lead's (VP, director, project manager) start with no denies", () => {
  const tl = ops("launch", "TEST-1", "--task-lead", "--dry") as { command: string };
  assert.doesNotMatch(tl.command, /disallowedTools/);
  for (const lead of [["vp"], ["mc"], ["pm", "TEST-1"]]) {
    const r = ops("lead", ...lead, "--dry") as { command: string };
    assert.match(r.command, / claude "\$\(cat /, `${lead.join(" ")}: its launch script`);
    assert.doesNotMatch(r.command, /disallowedTools/, lead.join(" "));
  }
});
