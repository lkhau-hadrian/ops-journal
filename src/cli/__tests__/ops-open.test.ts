// gh#164: sessions open in the app only. `ops launch` and `ops resume` start the seat's tmux
// session and open no WezTerm window; the app can show it before Claude has bound (its labels name
// the segment ops gave back). `ops open <ticket>` attaches one window when asked. With OPS_TMUX=0,
// a WezTerm window as before. Run against a scratch HOME and ~/.ops, a tmux server of its own
// (mc-test-*), and a fake claude and wezterm on PATH: no real window or Claude ever starts.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-open-"));
const OPS_HOME = path.join(HOME, ".ops");
const BIN = path.join(HOME, "bin");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const SPAWNS = path.join(HOME, "spawns.log");
const MARK = path.join(HOME, "ran");
const LABEL = `mc-test-open-${process.pid}`;
process.env.OPS_HOME = OPS_HOME;
process.env.OPS_TMUX_LABEL = LABEL;
const tmux = await import("../../lib/tmux.ts");
const { targetOf } = await import("../../lib/term-app.ts");
const hasTmux = !!tmux.tmuxBin();
after(() => { if (hasTmux) tmux.killServerForTests(); });

fs.mkdirSync(BIN);
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
fake("gh", "exit 1");
fake("wezterm", `echo "$*" >> ${JSON.stringify(SPAWNS)}; echo 4242`);
// The session's Claude: says it ran in its seat's session, then stays up like a real one.
fake("claude", `touch ${JSON.stringify(MARK)}."$OPS_SEGMENT_ID"; exec sleep 30`);
// The session's login shell reads this HOME's .zshrc last: the fakes come first on its PATH.
fs.writeFileSync(path.join(HOME, ".zshrc"), `export PATH=${JSON.stringify(BIN)}:$PATH\nunset -f claude 2>/dev/null\n`);
const env: NodeJS.ProcessEnv = { ...process.env, HOME, OPS_HOME, OPS_TMUX_LABEL: LABEL, OPS_TEST_WEZTERM: "1", OPS_BOARD_URL: "http://127.0.0.1:9", PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", TMUX: "", TMUX_PANE: "", OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", OPS_LAUNCH_TICKET: "", OPS_RESUMED_FROM: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "" };
const ops = (args: string[], extra: Record<string, string> = {}) => JSON.parse(execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...env, ...extra }, stdio: ["ignore", "pipe", "pipe"] }));
const spawns = () => (fs.existsSync(SPAWNS) ? fs.readFileSync(SPAWNS, "utf8").trim().split("\n").filter(Boolean) : []);
const until = (f: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end && !f()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); return f(); };
type Opened = { ticket_id: string; segment: string | null; surface: string; pane_id: string | null };

test("ops launch: a tmux session, no WezTerm window, and the app finds it by the segment ops gave back", { skip: !hasTmux && "no tmux here" }, () => {
  fs.rmSync(SPAWNS, { force: true });
  const id = (ops(["create", "Open in the app"]) as { ticket: { id: string } }).ticket.id;
  const r = ops(["launch", id]) as Opened;
  assert.equal(r.pane_id, null, "no WezTerm window");
  assert.deepEqual(spawns(), [], "wezterm was never asked for a window");
  assert.ok(r.segment && r.surface === `tmux:mc-${id}-${r.segment}`, `its session is named for the segment: ${r.surface}`);
  assert.ok(tmux.hasSession(r.surface.slice(5)), "the session is running");
  assert.ok(until(() => fs.existsSync(`${MARK}.${r.segment}`)), "Claude started inside it");
  // Before Claude binds there's no segment on record yet: the pane still finds it, by its labels.
  const t = targetOf(r.ticket_id, r.segment!);
  assert.equal(t.kind, "tmux");
  assert.equal((t as { name: string }).name, r.surface.slice(5));
  assert.equal(targetOf(r.ticket_id, "s_notthisone").kind, "none", "a segment no session is labelled for finds nothing");
});

test("ops resume: the reopened conversation runs in a new tmux session with no WezTerm window", { skip: !hasTmux && "no tmux here" }, () => {
  fs.rmSync(SPAWNS, { force: true });
  const id = (ops(["create", "Resume in the app"]) as { ticket: { id: string } }).ticket.id;
  const file = path.join(OPS_HOME, "tickets", `${id}.json`);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  doc.segments = [{ id: "s_was", started_at: "2026-11-23T10:00:00.000Z", ended_at: "2026-11-23T11:00:00.000Z", session_id: "conv-was", term_id: null, surface_id: null, session_ref: null, cwd: HOME, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: "idle" }];
  fs.writeFileSync(file, JSON.stringify(doc));
  const r = ops(["resume", id, "s_was"]) as Opened;
  assert.equal(r.pane_id, null);
  assert.deepEqual(spawns(), []);
  assert.ok(r.segment && tmux.hasSession(`mc-${id}-${r.segment}`));
});

test("ops open <ticket>: one WezTerm window attached to its session; the session runs on", { skip: !hasTmux && "no tmux here" }, () => {
  fs.rmSync(SPAWNS, { force: true });
  const id = (ops(["create", "A window when asked"]) as { ticket: { id: string } }).ticket.id;
  const r = ops(["launch", id]) as Opened;
  const name = r.surface.slice(5);
  // The segment `ops bind` would write once Claude starts in it.
  const file = path.join(OPS_HOME, "tickets", `${id}.json`);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  doc.segments.push({ id: r.segment, started_at: new Date().toISOString(), ended_at: null, session_id: "conv-open", term_id: null, surface_id: r.surface, session_ref: null, cwd: HOME, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null });
  fs.writeFileSync(file, JSON.stringify(doc));
  const o = ops(["open", id]) as { segment: string; surface: string; window: string };
  assert.equal(o.window, "opened");
  assert.equal(o.surface, r.surface);
  const s = spawns();
  assert.equal(s.length, 1, "one window");
  assert.match(s[0], new RegExp(`^cli spawn --new-window --cwd \\S+ -- \\S*tmux -u -L ${LABEL} -f /dev/null attach-session -t =${name}$`), "a view on that exact session");
  assert.ok(tmux.hasSession(name), "the session runs on");
  assert.throws(() => ops(["open", (ops(["create", "Nothing running"]) as { ticket: { id: string } }).ticket.id]), /has no session running/);
});

test("OPS_TMUX=0: ops launch opens a WezTerm window, as before", () => {
  fs.rmSync(SPAWNS, { force: true });
  const id = (ops(["create", "No tmux"]) as { ticket: { id: string } }).ticket.id;
  const r = ops(["launch", id], { OPS_TMUX: "0" }) as Opened;
  assert.equal(r.surface, "wezterm:4242");
  assert.equal(r.pane_id, "4242");
  const s = spawns();
  assert.equal(s.length, 1);
  assert.match(s[0], /^cli spawn --new-window --cwd \S+ -- zsh -lic /);
});

// ── gh#220: Plan first. A fake gh serves three issues: a small one, a big one, and #191 itself ──

const GH = path.join(HOME, "gh-bin");
fs.mkdirSync(GH);
const issue = (n: number, title: string, body: string, labels: string[] = []) => fs.writeFileSync(path.join(GH, `${n}.json`), JSON.stringify({ number: n, title, body, url: `https://github.com/x/y/issues/${n}`, labels: labels.map((name) => ({ name })), state: "OPEN" }));
issue(7, "Fix a word", "The button says Sumbit.\n\n## Acceptance criteria\n- it says Submit");
issue(8, "A big one", "## What to build\nLots.\n\n## Build in pieces\nThis is big.");
issue(9, "Labelled big", "Small body.", ["plan"]);
issue(191, "Plan first for issues", "## Acceptance criteria\n- ops launch gh#191 --plan opens a Planner");
fs.writeFileSync(path.join(GH, "gh"), `#!/bin/sh\n[ "$1 $2" = "issue view" ] && exec cat ${JSON.stringify(GH)}/"$3".json\nexit 1\n`);
fs.chmodSync(path.join(GH, "gh"), 0o755);
const launch = (args: string[]) => {
  const r = execFileSync("node", ["--no-warnings", OPS, "launch", ...args], { encoding: "utf8", env: { ...env, PATH: `${GH}:${env.PATH}` }, stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(r) as Record<string, unknown> & { brief: string; cwd: string };
};

test("gh#220 AC: ops launch gh#191 --plan --dry is its Planner, in the -191-plan worktree, with the Planner's brief", () => {
  const r = launch(["gh#191", "--plan", "--dry"]);
  assert.deepEqual([r.planner, r.key, r.because], [true, "gh#191", "Lannon launched #191 with Plan first"]);
  assert.ok(r.cwd.endsWith("-191-plan"), r.cwd);
  assert.match(r.brief, /^You're the Planner for Mission Control's GitHub issue #191: "Plan first for issues"/);
  assert.match(r.brief, /- AC-1: ops launch gh#191 --plan opens a Planner/, "the issue's criteria, as parseContract reads them");
  assert.match(r.brief, /"subtask": null,/, "the same draft shape, no sub-task");
  assert.match(r.brief, /plan propose gh#191 --file ~\/\.ops\/drafts\/GH_191\/plan\.json/);
  assert.ok(!fs.existsSync(r.cwd), "a dry run makes no worktree");
});

test("gh#220 AC: a small issue launches exactly as today; it never plans unless asked", () => {
  const r = launch(["gh#7", "--dry"]);
  assert.equal(r.planner, undefined);
  assert.deepEqual(Object.keys(r), ["ok", "dry", "issue", "ticket_id", "cwd", "branch", "brief", "env", "npm_ci", "command", "criteria"], "today's fields, in today's order");
  assert.ok(r.cwd.endsWith("-007"));
  assert.equal(r.branch, "issue/7-fix-a-word");
  assert.equal(r.brief, [
    `You're starting a session from Mission Control on its own GitHub issue #7: "Fix a word".`,
    "", "https://github.com/x/y/issues/7", "", "The issue:", "The button says Sumbit.\n\n## Acceptance criteria\n- it says Submit",
    "", "Its acceptance criteria and do-not-touch, as Mission Control read them (the project manager reviews the PR against each, pass, fail or n/a):", "- AC-1: it says Submit", "When you stop, say for each one what shows it met.",
    "", `This worktree (${r.cwd}) and its branch (issue/7-fix-a-word) are this issue's alone; other issues run in their own at the same time.`,
    "Never git commit unless Lannon says so: he reviews every diff in GitHub Desktop first.",
    "", "Start by saying in two lines what you understand the issue needs, then ask whether to begin.",
  ].join("\n"));
  assert.equal(launch(["gh#7", "--plan", "--dry"]).planner, true, "--plan plans even a small one");
});

test("gh#220 AC: a Build in pieces heading or the plan label plans first; --no-plan builds", () => {
  assert.equal(launch(["gh#8", "--dry"]).planner, true);
  assert.equal(launch(["gh#9", "--dry"]).planner, true);
  const b = launch(["gh#8", "--no-plan", "--dry"]);
  assert.deepEqual([b.planner, b.branch], [undefined, "issue/8-a-big-one"]);
  assert.ok(b.cwd.endsWith("-008"));
});

test("gh#220: a big issue already under way (its worktree is there) launches as today, and says --plan would plan it", () => {
  const wt = launch(["gh#8", "--no-plan", "--dry"]).cwd;
  fs.mkdirSync(wt, { recursive: true });
  const r = spawnSync("node", ["--no-warnings", OPS, "launch", "gh#8", "--dry"], { encoding: "utf8", env: { ...env, PATH: `${GH}:${env.PATH}` } });
  assert.equal(JSON.parse(r.stdout).planner, undefined);
  assert.match(r.stderr, /#8 is big but already under way, so it launches as today: ops launch gh#8 --plan to plan it first/);
  fs.rmSync(wt, { recursive: true });
});
