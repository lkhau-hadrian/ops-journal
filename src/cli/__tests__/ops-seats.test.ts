// gh#413 (FLOOR-10) end to end, through the real `ops`: one window per seat. Three wakes of a live
// Builder open one window; a seat whose record went stale is re-bound by the next beat and told
// there; a second live Builder in one worktree is refused, naming the first; a Builder whose Claude
// exited to its shell reads "session ended" and is resumed in that same window before it's told.
// gh#443: a Builder whose conversation a resume from its folder can't reach opens fresh with its last
// report; a wake whose Claude exits at once is a failed wake (ok: false), never ok.
// A tmux server of its own (mc-test-*), a scratch HOME and ~/.ops, a fake Claude that draws an
// input box and logs what's submitted in it; fake Jira (curl) and gh. Nothing types into a real window.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ops-seats-")));
const OPS_HOME = path.join(HOME, ".ops"), BIN = path.join(HOME, "bin"), LOG = path.join(HOME, "claude");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const REPO = path.join(HOME, "repo"), WT = path.join(HOME, "repo-test-1");
// Claude's project folders: the worktree's own, where a resume from it looks, and another worktree's ("x").
const PROJ = path.join(HOME, ".claude", "projects", WT.replace(/[^A-Za-z0-9]/g, "-")), ELSEWHERE = path.join(HOME, ".claude", "projects", "x");
for (const d of [BIN, OPS_HOME, LOG, PROJ, ELSEWHERE]) fs.mkdirSync(d, { recursive: true });
const fake = (name: string, body: string, shebang = "#!/bin/sh") => { fs.writeFileSync(path.join(BIN, name), `${shebang}\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
// Jira: TEST-2 is a sub-task of TEST-1, TEST-4 of TEST-3; anything else reads as TEST-1.
fake("curl", `for u; do :; done
case "$u" in
  */issue/TEST-2*) echo '{"key":"TEST-2","fields":{"summary":"Build it","status":{"name":"In Progress"},"issuetype":{"subtask":true},"parent":{"key":"TEST-1","fields":{"summary":"The story"}}}}' ;;
  */issue/TEST-4*) echo '{"key":"TEST-4","fields":{"summary":"Build that","status":{"name":"In Progress"},"issuetype":{"subtask":true},"parent":{"key":"TEST-3","fields":{"summary":"Another story"}}}}' ;;
  *) echo '{"key":"TEST-1","fields":{"summary":"The story","status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[]}}' ;;
esac
printf '\\n200'`);
fake("gh", "exit 1");
fake("wezterm", "exit 1");
// The seat's Claude: logs how it was started, then draws an empty input box and keeps what's typed
// in it; Enter logs the line as submitted and empties the box. Ctrl-D exits it, to the shell the
// seat's script ends in, as ENTAPPS-214 S1's Claude did.
fake("claude", `const fs = require("node:fs"), path = require("node:path");
const log = ${JSON.stringify(LOG)};
fs.appendFileSync(path.join(log, "started"), JSON.stringify(process.argv.slice(2).filter((a) => !a.startsWith("Bash("))) + "\\n");
if (process.argv.includes("sid-dies")) process.exit(1); // a resume that finds nothing exits at once
let box = "";
const draw = () => process.stdout.write("\\x1b[2J\\x1b[H" + "─".repeat(40) + "\\r\\n❯ " + box + "\\r\\n" + "─".repeat(40) + "\\r\\n");
process.stdin.setRawMode(true); process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { for (const ch of d.replace(/\\x1b\\[20[01]~/g, "")) { if (ch === "\\x04") process.exit(0); if (ch === "\\r") { fs.appendFileSync(path.join(log, "submitted"), box + "\\n"); box = ""; } else if (ch !== "\\n") box += ch; } draw(); });
draw();`, "#!/usr/bin/env node");
fs.writeFileSync(path.join(HOME, ".zshrc"), `export PATH=${JSON.stringify(BIN)}:$PATH\nunset -f claude 2>/dev/null\nPS1='$ '\n`);

const LABEL = `mc-test-seats-${process.pid}`;
process.env.OPS_HOME = OPS_HOME;
process.env.OPS_TMUX_LABEL = LABEL;
process.env.OPS_PANE_START_MS = "0"; // a test can't wait out a pane's minute of starting
process.env.HOME = HOME;
const tmux = await import("../../lib/tmux.ts");
const { enqueue, newLoop, startNext } = await import("../../lib/build-loop.ts");
const { endedSurfaces, liveSurfaces, promptLine, screenOf } = await import("../../lib/surface.ts");
const hasTmux = !!tmux.tmuxBin();
after(() => { if (hasTmux) tmux.killServerForTests(); });
const env = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "none", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX_LABEL: LABEL, OPS_PANE_START_MS: "0", OPS_WAKE_HOLD_MS: "5000", PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", TMUX: "", TMUX_PANE: "",
  OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_RESUMED_FROM: "" };
const skip = { skip: !hasTmux && "no tmux here" };
const until = (f: () => boolean, ms = 20_000) => { const end = Date.now() + ms; while (Date.now() < end && !f()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); return f(); };
const raw = (args: string[]) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
const ops = (...args: string[]) => JSON.parse(raw(args));
const refused = (args: string[]) => { try { raw(args); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const crewFile = (k: string) => path.join(OPS_HOME, "crew", `${k}.json`);
const crew = (k: string) => JSON.parse(fs.readFileSync(crewFile(k), "utf8"));
const editCrew = (k: string, f: (c: { loop: { seats: Record<string, { surface: string | null; session?: string }> } }) => void) => { const c = crew(k); f(c); fs.writeFileSync(crewFile(k), JSON.stringify(c)); };
const seatSessions = (seat: string) => (tmux.listSessions() ?? []).filter((s) => s.seat === seat);
const lines = (f: string) => { try { return fs.readFileSync(path.join(LOG, f), "utf8").split("\n").filter(Boolean); } catch { return []; } };
const boxUp = (name: string) => until(() => promptLine(screenOf(`tmux:${name}`)) === "");

// A project on a git repo, TEST-1's loop in its own worktree with TEST-2 on the Builder, and
// TEST-3's loop in that same worktree (a second Builder there must be refused).
execFileSync("git", ["init", "-q", "-b", "main", REPO]);
execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);
execFileSync("git", ["-C", REPO, "worktree", "add", "-q", "-b", "agent/test-1", WT]);
ops("project", "create", "p", "--repo", REPO);
const id = (ops("create", "The story", "--project", "p", "--alias", "TEST-1") as { ticket: { id: string } }).ticket.id;
ops("create", "Another story", "--project", "p", "--alias", "TEST-3");
fs.mkdirSync(path.join(OPS_HOME, "crew"), { recursive: true });
for (const [key, subtask] of [["TEST-1", "TEST-2"], ["TEST-3", "TEST-4"]]) {
  const l = newLoop(key, { repo: REPO, worktree: WT, base: "HEAD" });
  enqueue(l, subtask); startNext(l, new Date().toISOString());
  fs.writeFileSync(crewFile(key), JSON.stringify({ key, workers: [], log: [], loop: l }));
}
const SEAT = "seat:TEST-1:builder";

test("AC-1: waking a live Builder three times opens one window; a wake whose record lost it opens none either", skip, () => {
  const first = ops("agent", "wake", "TEST-2", "builder").surface as string;
  assert.match(first, /^tmux:mc-/);
  const name = first.slice(5);
  assert.equal(tmux.sessionInfo(name)!.seat, SEAT, "the session carries its seat from its first second");
  assert.ok(boxUp(name), "its Claude is up");
  assert.equal(ops("agent", "wake", "TEST-2", "builder").surface, first, "second wake: the same window");
  assert.equal(ops("agent", "wake", "TEST-2", "builder").surface, first, "third wake: the same window");
  editCrew("TEST-1", (c) => { c.loop.seats.builder.surface = null; }); // the record forgot its window (ENTAPPS-746)
  assert.equal(ops("agent", "wake", "TEST-2", "builder").surface, first, "found again in tmux by its seat and worktree");
  assert.equal(seatSessions(SEAT).length, 1, "one window for the seat");
  assert.equal(lines("started").length, 1, "one Claude started");
});

test("AC-2: a seat whose surface went stale is re-bound to its live pane on the next beat, and ops agent tell reaches it", skip, async () => {
  const live = `tmux:${seatSessions(SEAT)[0].name}`;
  editCrew("TEST-1", (c) => { c.loop.seats.builder.surface = "tmux:mc-1-s_gone"; });
  const { beatAllCrews } = await import("../../lib/crew-beat.ts");
  beatAllCrews({ beat: () => null }); // the beat's reconcile only: no GitHub, no loop
  assert.equal(crew("TEST-1").loop.seats.builder.surface, live, "re-bound to the live pane");
  assert.ok(crew("TEST-1").log.some((e: { text: string }) => /TEST-1's builder re-bound to its live window mc-.* \(its record said tmux:mc-1-s_gone\)/.test(e.text)), "the crew log says so");
  const r = ops("agent", "tell", "TEST-2", "builder", "carry on with the filter");
  assert.equal(r.sent, "carry on with the filter");
  assert.ok(until(() => lines("submitted").includes("carry on with the filter")), "it went into that window and was submitted");
});

test("AC-2: a session from before gh#413 (no seat label), its segment idle-closed, is re-bound by its segment and labelled", skip, async () => {
  const old = seatSessions(SEAT)[0].name;
  tmux.labelSeat(old, ""); // as sessions started before this were
  const file = path.join(OPS_HOME, "tickets", `${id}.json`), doc = JSON.parse(fs.readFileSync(file, "utf8"));
  doc.segments.push({ id: "s_old", started_at: "2026-11-30T10:00:00.000Z", ended_at: "2026-11-30T11:00:00.000Z", session_id: "sid-old", term_id: null, surface_id: `tmux:${old}`, session_ref: null, cwd: WT, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: "idle", jira_key: "TEST-1", seat_id: SEAT });
  fs.writeFileSync(file, JSON.stringify(doc));
  editCrew("TEST-1", (c) => { c.loop.seats.builder.surface = null; });
  const { beatAllCrews } = await import("../../lib/crew-beat.ts");
  beatAllCrews({ beat: () => null });
  assert.equal(crew("TEST-1").loop.seats.builder.surface, `tmux:${old}`);
  assert.equal(tmux.sessionInfo(old)!.seat, SEAT, "it carries its seat from now on");
});

test("AC-3: a second live Builder in the same worktree is refused, naming the first; a Reviewer there is not", skip, () => {
  const first = seatSessions(SEAT)[0].name;
  const why = refused(["agent", "wake", "TEST-4", "builder"]);
  assert.match(why, new RegExp(`this worktree already has a live builder, ${SEAT} in tmux ${first}: one builder per worktree`));
  assert.equal(seatSessions("seat:TEST-3:builder").length, 0, "nothing opened");
  const rev = ops("agent", "wake", "TEST-2", "reviewer").surface as string;
  assert.notEqual(rev, `tmux:${first}`, "a Reviewer reads the Builder's worktree in a window of its own");
  assert.equal(seatSessions("seat:TEST-1:reviewer").length, 1);
});

test("a Builder whose Claude exited to its shell reads session ended, and tell resumes it in that same window before delivering", skip, async () => {
  for (const s of tmux.listSessions() ?? []) tmux.killSession(s.name);
  editCrew("TEST-1", (c) => { c.loop.seats.builder.surface = null; c.loop.seats.builder.session = "sid-214"; });
  fs.writeFileSync(path.join(PROJ, "sid-214.jsonl"), "{}\n"); // its conversation's transcript, where a resume from its worktree looks
  const n = lines("started").length;
  const surface = ops("agent", "wake", "TEST-2", "builder").surface as string, name = surface.slice(5);
  assert.ok(until(() => lines("started").length > n));
  assert.deepEqual(JSON.parse(lines("started").at(-1)!).slice(0, 2), ["--resume", "sid-214"], "the wake resumed its conversation");
  assert.ok(boxUp(name));
  tmux.sendBytes(name, "\x04"); // its Claude exits to the shell, as ENTAPPS-214 S1's did after its settings warning
  assert.ok(until(() => endedSurfaces().has(surface)), "its pane sits at a shell: the session ended");
  assert.ok(!liveSurfaces().has(surface), "and it isn't open for telling");
  const { seatState } = await import("../../lib/loop-read.ts");
  assert.equal(seatState({ live: false, ended: true } as Parameters<typeof seatState>[0]), "ended");
  const before = lines("started").length;
  const r = ops("agent", "tell", "TEST-2", "builder", "your answer is b");
  assert.equal(r.sent, "your answer is b");
  assert.deepEqual(JSON.parse(lines("started").at(-1)!).slice(0, 2), ["--resume", "sid-214"], "resumed on its own conversation");
  assert.equal(lines("started").length, before + 1);
  assert.equal(crew("TEST-1").loop.seats.builder.surface, surface, "in the same window");
  assert.equal(seatSessions(SEAT).length, 1, "no second window");
  assert.ok(until(() => lines("submitted").includes("your answer is b")), "then delivered");
});

test("gh#443 AC-2: a Builder whose conversation sits in another folder opens fresh, with its brief and that conversation's last report, and the log says so", skip, () => {
  for (const s of tmux.listSessions() ?? []) tmux.killSession(s.name);
  // As 746's S1 was after its step moved: its transcript is under another worktree's folder, which claude --resume here never reads.
  fs.writeFileSync(path.join(ELSEWHERE, "sid-moved.jsonl"), [
    { type: "user", timestamp: "2026-11-30T10:00:00.000Z", message: { role: "user", content: "build the seed" } },
    { type: "assistant", timestamp: "2026-11-30T10:05:00.000Z", requestId: "r1", message: { role: "assistant", model: "m", content: [{ type: "text", text: "S1 is half done: the seed runs, the users table is next." }], usage: {} } },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");
  editCrew("TEST-1", (c) => { c.loop.seats.builder.surface = null; c.loop.seats.builder.session = "sid-moved"; });
  const n = lines("started").length;
  const r = ops("agent", "wake", "TEST-2", "builder");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(until(() => lines("started").length > n));
  const argv = JSON.parse(lines("started").at(-1)!) as string[];
  assert.ok(!argv.includes("--resume"), "never a resume that would exit at once");
  assert.match(argv[0], /You are the Builder for TEST-1/, "its brief");
  assert.match(argv[0], /Your earlier conversation \(sid-move\) couldn't be resumed from this folder; its transcript is .*\/x\/sid-moved\.jsonl\. Its last report, to carry on from:\n\nS1 is half done: the seed runs, the users table is next\./);
  const c = crew("TEST-1");
  assert.equal(c.loop.seats.builder.session, undefined, "the next bind sets its new conversation");
  assert.ok(c.log.some((e: { text: string }) => /The builder's conversation sid-move can't be resumed from its window's folder \(its transcript is .*sid-moved\.jsonl\): a new window opened for TEST-2 with its brief and that conversation's last report\./.test(e.text)), "the crew log says so");
  assert.ok(fs.existsSync(path.join(ELSEWHERE, "sid-moved.jsonl")), "the old transcript untouched");
});

test("gh#443 AC-3: a wake whose Claude exits at once returns ok: false with why, and the crew log says the wake failed", skip, () => {
  for (const s of tmux.listSessions() ?? []) tmux.killSession(s.name);
  fs.writeFileSync(path.join(PROJ, "sid-dies.jsonl"), "{}\n");
  editCrew("TEST-1", (c) => { c.loop.seats.builder.surface = null; c.loop.seats.builder.session = "sid-dies"; });
  const r = ops("agent", "wake", "TEST-2", "builder");
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(r.why, /^the wake failed: its Claude (exited to the shell within \d+ s of opening|never came up in \d+ s: the window sits at its shell)$/);
  const c = crew("TEST-1");
  assert.equal(c.loop.seats.builder.surface, null, "the seat lets go of the dead window");
  assert.ok(c.log.some((e: { text: string }) => /^The builder's wake for TEST-2 failed: its Claude /.test(e.text)), "the crew log says the wake failed");
});
