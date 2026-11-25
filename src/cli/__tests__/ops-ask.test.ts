// gh#171 end to end, through the real `ops`: a question without options or a default is refused;
// with them it's on the item and in Lannon's pings with its options; pressing an option (the
// app's `ops agent tell … --question <id>`) types the answer into the Builder's window, writes one
// decision-log line, and is refused a second time; `ops decisions` prints it; a new Builder's
// brief lists it. Scratch HOME and ~/.ops, a fake Jira (curl), and a fake tmux holding one window.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { enqueue, newLoop } from "../../lib/build-loop.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-ask-"));
const OPS_HOME = path.join(HOME, ".ops"), BIN = path.join(HOME, "bin"), WIN = path.join(HOME, "window");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const REPO = path.join(HOME, "repo"), WT = path.join(HOME, "repo-test-1");
for (const d of [BIN, OPS_HOME, WT, WIN]) fs.mkdirSync(d, { recursive: true });
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
fake("curl", `for u; do :; done
case "$u" in
  */issue/TEST-2*) echo '{"key":"TEST-2","fields":{"summary":"Build it","status":{"name":"In Progress"},"issuetype":{"subtask":true},"parent":{"key":"TEST-1","fields":{"summary":"The story"}}}}' ;;
  *) echo '{"key":"TEST-1","fields":{"summary":"The story","status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[]}}' ;;
esac
printf '\\n200'`);
// One Claude window, mc-1-s_b: its input box is a file; a paste fills it, any key submits it to "typed".
fake("tmux", `W=${WIN}; cmd=""
for a; do case "$a" in list-sessions|has-session|load-buffer|paste-buffer|send-keys|capture-pane|new-session) cmd=$a ;; esac; done
case "$cmd" in
  list-sessions) printf 'mc-1-s_b\\t1\\ts_b\\t\\t0\\t/tmp\\t0\\n' ;;
  has-session|new-session) exit 0 ;;
  load-buffer) cat > $W/buf ;;
  paste-buffer) cat $W/buf > $W/box ;;
  capture-pane) printf '%s\\n' '──────────'; printf '❯ %s\\n' "$(cat $W/box 2>/dev/null)"; printf '%s\\n' '──────────' ;;
  send-keys) if [ -s $W/box ]; then cat $W/box >> $W/typed; echo >> $W/typed; fi; : > $W/box ;;
  *) exit 1 ;;
esac`);
fake("gh", "exit 1");
const env = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "http://127.0.0.1:9", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX_BIN: path.join(BIN, "tmux"), OPS_TMUX_LABEL: "mc-test-ask", PATH: `${BIN}:${process.env.PATH}`, OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "" };
const raw = (...args: string[]) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
const ops = (...args: string[]) => JSON.parse(raw(...args));
/** What `ops` said on refusing: its stderr line. */
const refused = (...args: string[]) => { try { raw(...args); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const crew = () => JSON.parse(fs.readFileSync(path.join(OPS_HOME, "crew", "TEST-1.json"), "utf8"));

execFileSync("git", ["init", "-q", "-b", "main", REPO]);
execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);
ops("project", "create", "p", "--repo", REPO);
ops("create", "The story", "--project", "p", "--alias", "TEST-1");
const l = newLoop("TEST-1", { repo: REPO, worktree: WT, base: "abc" });
enqueue(l, "TEST-2");
l.seats.builder.surface = "tmux:mc-1-s_b";
fs.mkdirSync(path.join(OPS_HOME, "crew"), { recursive: true });
fs.writeFileSync(path.join(OPS_HOME, "crew", "TEST-1.json"), JSON.stringify({ key: "TEST-1", workers: [], log: [], loop: l }));
const OPTS = ["--options", "Clamp | Equal height", "--recommend", "b", "--because", "fewer jumps at 1280", "--default", "b", "--by", "3h", "--changes", "tile height"];

test("AC-1: no options or no default is refused in one line; with them the question is on the item and in Lannon's pings", () => {
  assert.match(refused("agent", "ask", "TEST-2", "Clamp or equal height?"), /^ops: refused: every question comes with its options, a recommendation and a default/);
  assert.match(refused("agent", "ask", "TEST-2", "Clamp or equal height?", ...OPTS.slice(0, 6)), /^ops: refused: say what you'll go with if Lannon doesn't answer: --default/);
  assert.equal(crew().loop.items[0].question, undefined, "nothing was asked");
  const r = ops("agent", "ask", "TEST-2", "Clamp or equal height?", ...OPTS);
  assert.match(r.question, /^q_/);
  assert.match(r.note, /you'll be told to go with \(b\) Equal height/);
  const ask = crew().loop.items[0].ask;
  assert.deepEqual([ask.options, ask.recommend, ask.default, ask.changes], [["Clamp", "Equal height"], 1, 1, "tile height"]);
  assert.ok(Date.parse(ask.by) > Date.now(), "a default time ahead");
  const ping = JSON.parse(fs.readFileSync(path.join(OPS_HOME, "pings.json"), "utf8")).at(-1);
  assert.equal(ping.title, "The builder needs you on TEST-2");
  assert.match(ping.body, /\(a\) Clamp\n\(b\) Equal height · recommended\nRecommended because fewer jumps at 1280\nGoes with \(b\) Equal height at /);
});

test("AC-3: pressing an option types the answer into the Builder's window and writes one log line; a second press is refused", () => {
  const id = crew().loop.items[0].ask.id;
  const r = ops("agent", "tell", "TEST-2", "builder", "b", "--question", id);
  assert.equal(r.sent, `Lannon's answer to "Clamp or equal height?": (b) Equal height.`);
  assert.equal(fs.readFileSync(path.join(WIN, "typed"), "utf8").trim(), r.sent, "typed into the window, whole");
  assert.deepEqual([crew().loop.items[0].question, crew().loop.items[0].ask], [undefined, undefined]);
  const log = fs.readFileSync(path.join(OPS_HOME, "decisions", "TEST-1.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x));
  assert.deepEqual(log.map((d) => [d.id, d.answer, d.by, d.subtask]), [[id, "(b) Equal height", "Lannon", "TEST-2"]]);
  assert.match(refused("agent", "tell", "TEST-2", "builder", "a", "--question", id), /already settled/);
});

test("AC-3: ops decisions prints it, and a new Builder's brief on the ticket lists it under Already decided", () => {
  assert.match(raw("decisions", "TEST-1"), /^1 decision on TEST-1:\n- \d{4}-\d\d-\d\d · TEST-2 · "Clamp or equal height\?" → \(b\) Equal height \(Lannon\) · changes: tile height\n$/);
  assert.equal(ops("decisions", "TEST-1", "--json").decisions.length, 1);
  // A fresh Builder: the seat's window and conversation gone, so wake opens a new one with its brief.
  const c = crew(); c.loop.seats.builder.surface = null; c.loop.seats.builder.session = null;
  fs.writeFileSync(path.join(OPS_HOME, "crew", "TEST-1.json"), JSON.stringify(c));
  ops("agent", "wake", "TEST-2", "builder");
  const briefs = path.join(OPS_HOME, "briefs");
  const brief = fs.readFileSync(path.join(briefs, fs.readdirSync(briefs).sort().at(-1)!), "utf8");
  assert.match(brief, /Already decided on this ticket \(one decision; `ops decisions TEST-1` has them all\)\. Don't ask any of these again:\n- [^\n]*"Clamp or equal height\?" → \(b\) Equal height \(Lannon\)/);
  assert.match(brief, /Asking Lannon \(only what reading can't answer\):\n- First read the repo, the issue or sub-task, the decision log/);
  assert.match(brief, /One question at a time/);
});

test("ops decide: the task lead's own question and Lannon's answer land in the same log, and the next brief lists it", () => {
  assert.match(refused("decide", "TEST-1", "Open the PR now?", "--answer", "a"), /^ops: refused: log the question as it was asked/);
  const r = ops("decide", "TEST-1", "Open the PR now or after the copy review?", "--options", "Now | After the copy review", "--recommend", "b", "--because", "Legal reads the words first", "--answer", "2", "--sub", "TEST-2", "--from", "the task lead");
  assert.equal(r.logged.replace(/^- \d{4}-\d\d-\d\d/, "- D"), `- D · TEST-2 · "Open the PR now or after the copy review?" → (b) After the copy review (Lannon)`);
  assert.equal(r.note, undefined, "asked once so far");
  const again = ops("decide", "TEST-1", "Open the PR now or after the copy review?", "--options", "Now | After the copy review", "--recommend", "b", "--because", "Legal reads the words first", "--answer", "a");
  assert.match(again.note, /decided before, on \d{4}-\d\d-\d\d: \(b\) After the copy review\. Both lines stay; the newest is what holds\./);
  const all = ops("decisions", "TEST-1", "--json").decisions;
  assert.deepEqual(all.map((d: { from: string; answer: string }) => [d.from, d.answer]), [["the Builder", "(b) Equal height"], ["the task lead", "(b) After the copy review"], ["a session", "(a) Now"]]);
  const tl = ops("launch", "TEST-1", "--task-lead", "--dry") as { command: string };
  const brief = fs.readFileSync(tl.command.match(/(\/[^'"\s)]+\/briefs\/[^'"\s)]+\.md)/)![1], "utf8");
  assert.match(brief, /Already decided on this ticket \(3 decisions;[^\n]*\n(- [^\n]*\n){2}- [^\n]*"Open the PR now or after the copy review\?" → \(a\) Now \(Lannon\)/);
  assert.match(brief, /ops decide TEST-1 "<the question, as you asked it>"/, "the task lead's instructions name the command");
});
