// gh#87: a window `ops launch` opens never inherits the launcher's role. Run from a project
// manager's terminal (OPS_ROLE=director OPS_CHAIN_SCOPE=mc), `ops launch gh#N`, `ops launch
// <ticket>` and `ops resume` start Claude with both set empty, unless the window is a lead's own.
// And a gh# issue's worktree gets its own node_modules before Claude starts. Run against a
// scratch HOME and ~/.ops, with a fake gh, claude and npm on PATH.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-launch-"));
const OPS_HOME = path.join(HOME, ".ops");
const BIN = path.join(HOME, "bin");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const REPO = path.resolve(import.meta.dirname, "../../..");
fs.mkdirSync(BIN);
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
fake("gh", `echo '{"number":85,"title":"A test issue","body":"Do the thing.","url":"https://github.com/x/y/issues/85","labels":[],"state":"OPEN"}'`);
fake("claude", `env | grep '^OPS_' | sort`); // the window's Claude: says what env it was started with
fake("npm", `echo "npm $*"`);
// The caller: a project manager's own terminal.
const env = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "http://127.0.0.1:9", PATH: `${BIN}:${process.env.PATH}`, OPS_ROLE: "director", OPS_CHAIN_SCOPE: "mc", OPS_LAUNCH_TICKET: "999", OPS_LAUNCH_JIRA: "ENTAPPS-1", OPS_LAUNCH_SUB: "ENTAPPS-2", OPS_WORKER: "w_x", OPS_SEAT: "seat:x" };
const ops = (...args: string[]) => JSON.parse(execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }));
const worktree = path.join(HOME, "repos", `${path.basename(REPO)}-085`);
/** Runs a dry launch's window command up to Claude (not the login shell after it), from the caller's env.
 *  A dry gh# launch makes no worktree, so its folder is made here for the command to cd into. */
const window = (command: string) => (fs.mkdirSync(worktree, { recursive: true }), execFileSync("sh", ["-c", command.replace(/; exec \$SHELL -l$/, "")], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }));
const opsVars = (s: string) => Object.fromEntries(s.split("\n").filter((l) => l.startsWith("OPS_")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

test("ops launch gh#N --dry from a director's window: the new session gets OPS_ROLE and OPS_CHAIN_SCOPE empty", () => {
  const r = ops("launch", "gh#85", "--dry") as { dry: boolean; env: Record<string, string>; command: string };
  assert.equal(r.dry, true);
  assert.deepEqual([r.env.OPS_ROLE, r.env.OPS_CHAIN_SCOPE, r.env.OPS_LAUNCH_JIRA, r.env.OPS_LAUNCH_SUB, r.env.OPS_WORKER, r.env.OPS_SEAT], ["", "", "", "", "", ""]);
  assert.equal(r.env.OPS_BIN, path.join(REPO, "bin", "ops"));
  // What Claude actually starts with when the command runs in the director's environment.
  const seen = opsVars(window(r.command));
  assert.deepEqual([seen.OPS_ROLE, seen.OPS_CHAIN_SCOPE, seen.OPS_LAUNCH_JIRA, seen.OPS_LAUNCH_SUB, seen.OPS_WORKER, seen.OPS_SEAT], ["", "", "", "", "", ""]);
  assert.equal(seen.OPS_BIN, path.join(REPO, "bin", "ops"));
});

test("ops launch gh#N: a new worktree gets its own packages (npm ci before Claude); one with node_modules isn't reinstalled", () => {
  // No worktree yet: this repo has a lockfile, so the window installs first, and says so.
  fs.rmSync(worktree, { recursive: true, force: true });
  const fresh = ops("launch", "gh#85", "--dry") as { npm_ci: boolean; command: string };
  assert.equal(fresh.npm_ci, true);
  const out = window(fresh.command);
  assert.match(out, /installing this worktree's own packages \(npm ci\)/);
  assert.ok(out.indexOf("npm ci") < out.indexOf("OPS_BIN="), "npm ci runs before Claude starts");
  // A worktree whose node_modules is a link to another checkout's: still installs its own.
  fs.writeFileSync(path.join(worktree, "package-lock.json"), "{}");
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(worktree, "node_modules"));
  assert.equal((ops("launch", "gh#85", "--dry") as { npm_ci: boolean }).npm_ci, true);
  // Its own node_modules folder: left alone.
  fs.unlinkSync(path.join(worktree, "node_modules"));
  fs.mkdirSync(path.join(worktree, "node_modules"));
  const again = ops("launch", "gh#85", "--dry") as { npm_ci: boolean; command: string };
  assert.equal(again.npm_ci, false);
  assert.doesNotMatch(again.command, /npm ci/);
});

test("ops launch <ticket> --dry and ops resume --dry from a director's window: no role or scope unless the window is a lead's own", () => {
  const t = ops("create", "Some work") as { ticket: { id: string } };
  const id = t.ticket.id;
  const plain = ops("launch", id, "--dry") as { command: string };
  const seen = opsVars(window(plain.command));
  assert.deepEqual([seen.OPS_LAUNCH_TICKET, seen.OPS_ROLE, seen.OPS_CHAIN_SCOPE, seen.OPS_WORKER, seen.OPS_SEAT], [id, "", "", "", ""]);
  // Two past sessions on it: an ordinary one, and a director's.
  const file = path.join(OPS_HOME, "tickets", `${id}.json`);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const seg = (sid: string, extra: object) => ({ id: `s_${sid}`, started_at: "2026-11-10T10:00:00.000Z", ended_at: "2026-11-10T11:00:00.000Z", session_id: sid, term_id: null, surface_id: null, session_ref: null, cwd: REPO, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: "command", ...extra });
  doc.segments = [seg("plain", {}), seg("lead", { role: "director", chain_scope: "legal" })];
  fs.writeFileSync(file, JSON.stringify(doc));
  const resumed = opsVars(window((ops("resume", id, "s_plain", "--dry") as { command: string }).command));
  assert.deepEqual([resumed.OPS_ROLE, resumed.OPS_CHAIN_SCOPE], ["", ""]);
  const lead = opsVars(window((ops("resume", id, "s_lead", "--dry") as { command: string }).command));
  assert.deepEqual([lead.OPS_ROLE, lead.OPS_CHAIN_SCOPE], ["director", "legal"], "a lead comes back in its own role and scope");
});
