// The tmux layer against a real tmux server of its own (tmux -L mc-test-<pid>), never Mission
// Control's: start, label, exact names, paste, keys, capture, kill (gh#152).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

process.env.OPS_TMUX_LABEL = `mc-test-${process.pid}`;
const tmux = await import("../tmux.ts");
const { withoutSuggestion, promptLine } = await import("../surface.ts");
const have = !!tmux.tmuxBin();
const wait = (ms: number) => new Promise((f) => setTimeout(f, ms));
async function until(f: () => boolean, ms = 3000) { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await wait(50); } return f(); }
// A stand-in for Claude: reads one line and prints it back, then waits.
const echo = ["sh", "-c", 'printf "ready\\n"; read x; printf "got:[%s]\\n" "$x"; exec sleep 600'];
const start = (name: string, ticket = "900", segment = "s_t", command = echo) => tmux.startSession({ name, cwd: "/tmp", command, ticket, segment, title: `seat ${name}` });

before(() => { if (have) tmux.killServerForTests(); });
after(() => { if (have) tmux.killServerForTests(); });

test("names: mc-<ticket>-<segment>, and nothing that isn't one is a Mission Control session", () => {
  assert.equal(tmux.sessionName("282", "s_ab12cd"), "mc-282-s_ab12cd");
  assert.equal(tmux.sessionName("28.2", "s:x"), "mc-28_2-s_x", "anything outside [A-Za-z0-9_-] becomes _");
  for (const bad of ["", "mc-", "282", "zsh", "mc-a;kill-server", "mc-a b", "=mc-a", "mc-../x", "other-mc-1"]) assert.equal(tmux.isMcName(bad), false, bad);
  assert.throws(() => tmux.attachArgv("zsh"));
  assert.deepEqual(tmux.attachArgv("mc-1-s_a").slice(-3), ["attach-session", "-t", "=mc-1-s_a"], "always an exact target");
  assert.equal(tmux.attachArgv("mc-1-s_a")[1], "-u", "a UTF-8 client, whatever the locale");
  const was = process.env.LANG; delete process.env.LANG;
  try { assert.equal(tmux.cleanEnv().LANG, "en_US.UTF-8"); } finally { if (was !== undefined) process.env.LANG = was; }
});

test("only a missing server means no sessions; a socket we may not open is \"couldn't ask\"", () => {
  assert.match("no server running on /private/tmp/tmux-502/mc\n", tmux.NO_SERVER);
  assert.match("error connecting to /private/tmp/tmux-502/mc (No such file or directory)\n", tmux.NO_SERVER);
  assert.doesNotMatch("error connecting to /private/tmp/tmux-502/mc (Operation not permitted)\n", tmux.NO_SERVER);
  assert.doesNotMatch("error connecting to /private/tmp/tmux-502/mc (Permission denied)\n", tmux.NO_SERVER);
});

test("no server running is no sessions, not an error", { skip: !have }, () => {
  assert.deepEqual(tmux.listSessions(), []);
  assert.equal(tmux.sessionInfo("mc-1-s_a"), null);
  assert.equal(tmux.hasSession("mc-1-s_a"), false);
});

test("a session starts carrying its ticket, segment and title, and lists as itself", { skip: !have }, async () => {
  start("mc-900-s_one", "900", "s_one");
  const s = tmux.sessionInfo("mc-900-s_one")!;
  assert.equal(s.ticket, "900");
  assert.equal(s.segment, "s_one");
  assert.equal(s.title, "seat mc-900-s_one");
  assert.equal(s.attached, 0);
  assert.ok(tmux.listSessions()!.some((x) => x.name === "mc-900-s_one" && x.segment === "s_one"));
  assert.ok(await until(() => /ready/.test(tmux.capture("mc-900-s_one") ?? "")));
  tmux.killSession("mc-900-s_one");
});

test("a name already taken is refused: two seats never share a session", { skip: !have }, () => {
  start("mc-900-s_dup");
  assert.throws(() => start("mc-900-s_dup", "901", "s_other"), /duplicate session/);
  assert.equal(tmux.sessionInfo("mc-900-s_dup")!.ticket, "900", "the first keeps its labels");
  tmux.killSession("mc-900-s_dup");
});

test("exact names: mc-1-s_a never reaches mc-1-s_ab (or the other way round)", { skip: !have }, async () => {
  start("mc-1-s_ab", "1", "s_ab");
  assert.equal(tmux.sessionInfo("mc-1-s_a"), null, "a prefix is not a session");
  assert.equal(tmux.hasSession("mc-1-s_a"), false);
  assert.equal(tmux.sendBytes("mc-1-s_a", "x\r"), false, "keys to a missing name go nowhere");
  start("mc-1-s_a", "1", "s_a");
  await until(() => /ready/.test(tmux.capture("mc-1-s_a") ?? "") && /ready/.test(tmux.capture("mc-1-s_ab") ?? ""));
  assert.ok(tmux.pasteText("mc-1-s_a", "for a"));
  assert.ok(tmux.sendBytes("mc-1-s_a", "\r"));
  assert.ok(await until(() => /got:\[for a\]/.test(tmux.capture("mc-1-s_a") ?? "")));
  assert.doesNotMatch(tmux.capture("mc-1-s_ab") ?? "", /for a/, "the longer name heard nothing");
  assert.equal(tmux.sessionInfo("mc-1-s_ab")!.segment, "s_ab");
  tmux.killSession("mc-1-s_a");
  assert.ok(tmux.hasSession("mc-1-s_ab"), "killing one leaves its neighbour");
  tmux.killSession("mc-1-s_ab");
});

test("the session doesn't inherit the starter's Claude session (it would bind as that seat)", { skip: !have }, async () => {
  const was = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = "leaked-session";
  process.env.WEZTERM_PANE = "999";
  try {
    tmux.startSession({ name: "mc-900-s_env", cwd: "/tmp", ticket: "900", segment: "s_env", env: { OPS_LAUNCH_TICKET: "900" },
      command: ["sh", "-c", 'printf "id=[%s] pane=[%s] t=[%s] term=[%s]\\n" "$CLAUDE_CODE_SESSION_ID" "$WEZTERM_PANE" "$OPS_LAUNCH_TICKET" "$TERM"; exec sleep 600'] });
    assert.ok(await until(() => /id=/.test(tmux.capture("mc-900-s_env") ?? "")));
    const line = tmux.capture("mc-900-s_env")!;
    assert.match(line, /id=\[\] pane=\[\] t=\[900\] term=\[tmux-256color\]/);
  } finally {
    if (was === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = was;
    delete process.env.WEZTERM_PANE;
    tmux.killSession("mc-900-s_env");
  }
});

test("a long paste arrives whole, as one line, nothing in it read as a key", { skip: !have }, async () => {
  // Non-canonical, as Claude reads: a canonical read stops at the tty's 1024-byte line limit.
  start("mc-900-s_paste", "900", "s_paste", ["sh", "-c", 'stty -icanon; printf "ready\\n"; read -r x; printf "got:[%s]\\n" "$x"; exec sleep 600']);
  await until(() => /ready/.test(tmux.capture("mc-900-s_paste") ?? ""));
  const long = `start ${"x".repeat(1500)} ; kill-server \\; end`;
  assert.ok(tmux.pasteText("mc-900-s_paste", long));
  tmux.sendBytes("mc-900-s_paste", "\r");
  assert.ok(await until(() => (tmux.history("mc-900-s_paste") ?? "").replace(/\n/g, "").includes("end]")));
  const all = (tmux.history("mc-900-s_paste") ?? "").replace(/\n/g, "");
  assert.ok(all.includes(`got:[${long}]`), "every character, in order");
  assert.ok(tmux.hasSession("mc-900-s_paste"), "the server is still up: nothing ran as a tmux command");
  tmux.killSession("mc-900-s_paste");
});

test("capture keeps colours so Claude's faint suggestion reads as an empty box", { skip: !have }, async () => {
  const box = 'printf "────────\\n❯ \\033[2mtry this next\\033[0m\\n────────\\n"';
  tmux.startSession({ name: "mc-900-s_faint", cwd: "/tmp", ticket: "900", segment: "s_faint", command: ["sh", "-c", `${box}; exec sleep 600`] });
  assert.ok(await until(() => /❯/.test(tmux.capture("mc-900-s_faint") ?? "")));
  const raw = tmux.capture("mc-900-s_faint")!;
  assert.match(raw, /\x1b\[2m/, "the escape survives the capture");
  assert.equal(promptLine(withoutSuggestion(raw)), "", "the box reads as empty");
  tmux.killSession("mc-900-s_faint");
});

test("its first pane keeps 50,000 lines of history, not tmux's default 2,000", { skip: !have }, async () => {
  tmux.startSession({ name: "mc-900-s_hist", cwd: "/tmp", ticket: "900", segment: "s_hist", rows: 20, command: ["sh", "-c", "i=0; while [ $i -lt 3000 ]; do echo line$i; i=$((i+1)); done; exec sleep 600"] });
  assert.ok(await until(() => /line2999/.test(tmux.capture("mc-900-s_hist", 5) ?? "")));
  const h = tmux.history("mc-900-s_hist")!;
  assert.match(h, /^line0$/m, "the first line is still there");
  tmux.killSession("mc-900-s_hist");
});

test("labelSession rewrites a session's ticket and segment; sessionOfPane names a pane's session", { skip: !have }, async () => {
  start("mc-900-s_lbl", "900", "s_lbl");
  assert.ok(tmux.labelSession("mc-900-s_lbl", "900", "s_lbl2"));
  assert.equal(tmux.sessionInfo("mc-900-s_lbl")!.segment, "s_lbl2");
  assert.equal(tmux.labelSession("not-ours", "1", "2"), false);
  assert.equal(tmux.sessionOfPane("%0; kill-server"), null, "a pane id is %<digits> only");
  tmux.killSession("mc-900-s_lbl");
});

test("under node --test the live server is never touched: tmux is off and every call refused", () => {
  assert.ok(tmux.testRun(), "node --test sets NODE_TEST_CONTEXT");
  const was = process.env.OPS_TMUX_LABEL;
  process.env.OPS_TMUX_LABEL = "mc";
  try {
    assert.equal(tmux.tmuxOn(), false, "a test that didn't ask for tmux gets the WezTerm path");
    assert.equal(tmux.listSessions(), null, "nothing is read from it");
    assert.throws(() => tmux.startSession({ name: "mc-1-s_live", cwd: "/tmp", command: ["true"], ticket: "1", segment: "s_live" }), /mc-test/);
    assert.throws(() => tmux.attachArgv("mc-1-s_live"), /mc-test/);
    assert.equal(tmux.sendBytes("mc-1-s_live", "x"), false);
  } finally { process.env.OPS_TMUX_LABEL = was; }
  assert.equal(tmux.tmuxOn(), have, "its own mc-test-* server is allowed");
});

test("insideOurServer reads the socket in TMUX, so a session on Lannon's own tmux isn't taken for ours", () => {
  const label = tmux.tmuxLabel();
  assert.equal(tmux.insideOurServer({ TMUX: `/private/tmp/tmux-502/${label},123,0` }), true);
  assert.equal(tmux.insideOurServer({ TMUX: "/private/tmp/tmux-502/default,123,0" }), false);
  assert.equal(tmux.insideOurServer({}), false);
});
