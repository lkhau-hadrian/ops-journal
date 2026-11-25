// gh#39: what `ops resume` (the app's Continue / Reopen its window) leaves behind. The reopened
// session's changelog says it was resumed from the app and which session it continues; two
// resumes of one conversation a moment apart open one window; and a folder that moved to
// another branch is named in the window's first line, with nothing checked out. Run against a
// scratch HOME and ~/.ops, with a fake gh, wezterm and claude on PATH.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-resume-"));
const OPS_HOME = path.join(HOME, ".ops");
const BIN = path.join(HOME, "bin");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const SPAWNS = path.join(HOME, "spawns.log");
const DIR = path.join(HOME, "work");
fs.mkdirSync(BIN);
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
fake("gh", "exit 1");
fake("wezterm", `echo "$*" >> ${JSON.stringify(SPAWNS)}; sleep 1; echo 4242`); // a window takes a moment to open
// The window's Claude: `claude --resume <id>` becomes that session, whose SessionStart hook runs `ops bind`.
fake("claude", `CLAUDE_CODE_SESSION_ID="$2" exec node --no-warnings ${JSON.stringify(OPS)} bind`);
const env: NodeJS.ProcessEnv = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "http://127.0.0.1:9", PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", CLAUDE_CODE_CHILD_SESSION: "", OPS_LAUNCH_TICKET: "", OPS_RESUMED_FROM: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", TMUX: "", TMUX_PANE: "" }; // run from a tmux seat, its segment id would name the test's
const ops = (...args: string[]) => JSON.parse(execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }));
const git = (...args: string[]) => execFileSync("git", ["-C", DIR, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

fs.mkdirSync(DIR);
git("init", "-q", "-b", "feat/resume");
git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "first");

const id = (ops("create", "Resume work") as { ticket: { id: string } }).ticket.id;
const file = path.join(OPS_HOME, "tickets", `${id}.json`);
const doc = JSON.parse(fs.readFileSync(file, "utf8"));
const seg = (sid: string) => ({ id: `s_${sid}`, started_at: "2026-11-10T10:00:00.000Z", ended_at: "2026-11-10T11:00:00.000Z", session_id: sid, term_id: null, surface_id: null, session_ref: null, cwd: DIR, git_branch: "feat/resume", git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: "idle" });
doc.segments = [seg("old"), seg("twice")];
fs.writeFileSync(file, JSON.stringify(doc));
const ticket = () => JSON.parse(fs.readFileSync(file, "utf8")) as { segments: { id: string; session_id: string; ended_at: string | null }[]; changelog: { kind: string; text: string; segment_id?: string }[] };
/** Runs a dry resume's window command up to Claude (not the login shell after it). */
const window = (command: string) => execFileSync("sh", ["-c", command.replace(/; exec \$SHELL -l$/, "")], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
/** The first line Lannon reads in that window: the title escape before it isn't shown. */
const firstLine = (command: string) => window(command).replace(/\x1b\][^\x07]*\x07/g, "").split("\n")[0];

test("a resume from the app writes a changelog entry that reads 'resumed from the app', with the segment it resumed", () => {
  const r = ops("resume", id, "s_old", "--dry") as { command: string };
  window(r.command); // the window opens, its Claude binds
  const t = ticket();
  const fresh = t.segments.find((s) => s.session_id === "old" && !s.ended_at);
  assert.ok(fresh, "the reopened conversation is a new running session on the ticket");
  const e = t.changelog.find((c) => c.kind === "start" && c.segment_id === fresh!.id);
  assert.ok(e, "its start is in the changelog");
  assert.match(e!.text, /^resumed from the app \(continues s_old\) on feat\/resume in work$/);
});

test("a window the app launched (not a resume) still reads 'started'", () => {
  execFileSync("node", ["--no-warnings", OPS, "bind"], { cwd: DIR, encoding: "utf8", env: { ...env, OPS_LAUNCH_TICKET: id, CLAUDE_CODE_SESSION_ID: "fresh" }, stdio: ["ignore", "pipe", "pipe"] });
  const t = ticket();
  const s = t.segments.find((x) => x.session_id === "fresh")!;
  assert.match(t.changelog.find((c) => c.kind === "start" && c.segment_id === s.id)!.text, /^started on feat\/resume in work$/);
});

test("two resumes of the same session within 5 seconds open one window, not two", async () => {
  fs.rmSync(SPAWNS, { force: true });
  const run = () => promisify(execFile)("node", ["--no-warnings", OPS, "resume", id, "s_twice"], { encoding: "utf8", env }).then((r) => JSON.parse(r.stdout));
  const [a, b] = await Promise.all([run(), run()]);
  assert.equal(fs.readFileSync(SPAWNS, "utf8").trim().split("\n").length, 1, "one wezterm spawn");
  const opened = [a, b].filter((x) => x.pane_id), held = [a, b].filter((x) => x.opening);
  assert.equal(opened.length, 1);
  assert.equal(held.length, 1);
  assert.equal(held[0].already_open, true, "the app's existing 'already open' message covers the second click");
});

test("a folder now on another branch: the window's first line names both, and nothing is checked out", () => {
  git("checkout", "-q", "-b", "main-ish");
  const r = ops("resume", id, "s_old", "--dry") as { command: string; branch: { was: string; now: string } };
  assert.deepEqual(r.branch, { was: "feat/resume", now: "main-ish" });
  const first = firstLine(r.command);
  assert.match(first, /^Mission Control · reopening your conversation on .*…/);
  assert.match(first, /This folder is on main-ish now; the session was on feat\/resume\. Nothing was checked out\./);
  assert.equal(git("rev-parse", "--abbrev-ref", "HEAD"), "main-ish", "still on the branch it was on");
});

test("on the same branch the first line says nothing about branches", () => {
  git("checkout", "-q", "feat/resume");
  const r = ops("resume", id, "s_old", "--dry") as { command: string; branch: unknown };
  assert.equal(r.branch, null);
  assert.doesNotMatch(firstLine(r.command), /branch|checked out|folder is on/);
});
