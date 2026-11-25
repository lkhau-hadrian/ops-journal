// gh#164: sessions open in the app only. `ops launch` and `ops resume` start the seat's tmux
// session and open no WezTerm window; the app can show it before Claude has bound (its labels name
// the segment ops gave back). `ops open <ticket>` attaches one window when asked. With OPS_TMUX=0,
// a WezTerm window as before. Run against a scratch HOME and ~/.ops, a tmux server of its own
// (mc-test-*), and a fake claude and wezterm on PATH: no real window or Claude ever starts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
