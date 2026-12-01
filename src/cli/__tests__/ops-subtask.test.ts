// gh#408 end to end, through the real `ops`: a ticket that is itself a Jira sub-task (ENTAPPS-831) whose
// parent is a row on Legal's board. Its ticket lands in Legal's project (LITT), never EntApps' though the
// key's prefix is EntApps' Jira binding; its step's worktree is made from LITT's repo; `ops agent ask` on
// its key reaches its step's seat; a seat that lost its window takes the live one back; `ops plan move`
// moves a step started in the wrong repo; `ops tickets remap` lists, refuses from a seat, and moves.
// Scratch HOME and ~/.ops, a fake Jira (curl), a fake tmux holding one window, two real git repos.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-subtask-"));
const OPS_HOME = path.join(HOME, ".ops"), BIN = path.join(HOME, "bin"), WIN = path.join(HOME, "window");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const LMS = path.join(HOME, "repos", "lms"), LITT = path.join(HOME, "repos", "litt");
for (const d of [BIN, OPS_HOME, WIN, path.join(HOME, "repos")]) fs.mkdirSync(d, { recursive: true });
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
// TEST-31 is a sub-task of TEST-14; neither title names a department: only Legal's board row does.
fake("curl", `for u; do :; done
case "$u" in
  */issue/TEST-31*) echo '{"key":"TEST-31","fields":{"summary":"Dev tool: seed data","labels":[],"description":"h2. Acceptance criteria\\\\n* it seeds","status":{"name":"To Do"},"issuetype":{"subtask":true},"parent":{"key":"TEST-14","fields":{"summary":"V2 views"}}}}' ;;
  */search*) echo '{"total":1,"issues":[{"key":"TEST-16","fields":{"summary":"V2 · Request page","description":null,"created":"2026-11-24T10:00:00.000-0800","updated":"2026-11-24T10:00:00.000-0800","labels":["feature-req-entapps"],"duedate":null,"issuetype":{"name":"Task"},"status":{"name":"To Do"},"project":{"key":"TEST","name":"Test"}}}]}' ;;
  */issue/TEST-14*) echo '{"key":"TEST-14","fields":{"summary":"V2 views","labels":[],"status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[]}}' ;;
  *) echo '{}' ;;
esac
printf '\\n200'`);
// Windows: mc-1-s_live is open; its input box is a file, a paste fills it, any key submits it to "typed".
fake("tmux", `W=${WIN}; cmd=""
for a; do case "$a" in list-sessions|has-session|load-buffer|paste-buffer|send-keys|capture-pane|new-session|set-option|kill-session|display-message) cmd=$a ;; =*) t=\${a#=}; t=\${t%:} ;; esac; done
case "$cmd" in
  list-sessions) printf 'mc-1-s_live\\t1\\ts_live\\t\\t0\\t/tmp\\t0\\n' ;;
  display-message) printf '%s\\t1\\t\\t\\t0\\t/tmp\\t0\\t\\tclaude\\n' "$t" ;;
  has-session|new-session|set-option|kill-session) exit 0 ;;
  load-buffer) cat > $W/buf ;;
  paste-buffer) cat $W/buf > $W/box ;;
  capture-pane) printf '%s\\n' '──────────'; printf '❯ %s\\n' "$(cat $W/box 2>/dev/null)"; printf '%s\\n' '──────────' ;;
  send-keys) if [ -s $W/box ]; then cat $W/box >> $W/typed; echo >> $W/typed; fi; : > $W/box ;;
  *) exit 1 ;;
esac`);
// gh: the open PRs on a branch, from ~/gh-pr when a test writes one (gh#443); anything else fails.
fake("gh", `[ "$1 $2" = "pr list" ] && [ -f ${HOME}/gh-pr ] && { cat ${HOME}/gh-pr; exit 0; }; exit 1`);
fake("wezterm", "exit 1");
// claude --resume looks a session up in its cwd's project folder only, and exits when it isn't there (gh#443).
fake("claude", `if [ "$1" = "--resume" ]; then d="$HOME/.claude/projects/$(pwd -P | sed 's/[^A-Za-z0-9]/-/g')"; [ -f "$d/$2.jsonl" ] || { echo "No conversation found with session ID: $2" >&2; exit 1; }; echo "resumed $2"; fi
exit 0`);
const env = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "none", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX_BIN: path.join(BIN, "tmux"), OPS_TMUX_LABEL: "mc-test-subtask", PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", TMUX: "", TMUX_PANE: "",
  OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_RESUMED_FROM: "" };
const raw = (args: string[], more: Record<string, string> = {}) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
const ops = (...args: string[]) => JSON.parse(raw(args));
const refused = (args: string[], more: Record<string, string> = {}) => { try { raw(args, more); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(OPS_HOME, f), "utf8"));
const write = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(path.join(OPS_HOME, f)), { recursive: true }); fs.writeFileSync(path.join(OPS_HOME, f), JSON.stringify(v)); };
const projects = (cwd: string) => path.join(HOME, ".claude", "projects", fs.realpathSync(cwd).replace(/[^A-Za-z0-9]/g, "-"));
const top = (wt: string) => execFileSync("git", ["-C", wt, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim().replace(/\/\.git$/, "");

for (const r of [LMS, LITT]) {
  execFileSync("git", ["init", "-q", "-b", "main", r]);
  execFileSync("git", ["-C", r, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);
}
// EntApps' project is bound to the Jira project TEST, as the real one is to ENTAPPS: the prefix would put TEST-31 there.
ops("project", "create", "entapps", "--repo", LMS, "--jira", "TEST");
ops("project", "create", "legal", "--repo", LITT);
// Legal's board, as the heartbeat saved it: TEST-14 is its row; TEST-31, a sub-task, is no board's row.
write("cache/board-legal.json", { from: "none", at: new Date().toISOString(), every: 600, rows: [{ key: "TEST-16", title: "V2 · Request page", status: "To Do", statusCategory: "new", owner: "", epic: "", isEpic: false, planStart: "", planEnd: "", blockedBy: [] }, { key: "TEST-14", title: "V2 views", status: "In Progress", statusCategory: "indeterminate", owner: "", epic: "", isEpic: false, planStart: "", planEnd: "", blockedBy: [] }] });
// TEST-31's plan, on its own key, approved: one step whose sub-task is the ticket itself (#405).
const step = { id: "S1", title: "Seed data", subtask: "TEST-31", changes: ["seed.sql"], depends_on: [], criteria: ["it seeds"], size: { est: "S", loc: 40 } };
write("plans/TEST-31.json", { key: "TEST-31", revision: 1, status: "approved", written: new Date().toISOString(), summary: "Seed data", steps: [step], design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: new Date().toISOString(), revision: 1, words: "yes" }, changes: [] });
write("crew/TEST-31.json", { key: "TEST-31", workers: [], log: [], plan: { since: new Date().toISOString(), because: "big" } });
fs.mkdirSync(path.join(OPS_HOME, "drafts", "TEST-31"), { recursive: true });
fs.writeFileSync(path.join(OPS_HOME, "drafts", "TEST-31", "context.md"), "## Files that matter\n- seed.sql\n\n## Conventions\n- none\n\n## How to run the checks\n- psql\n\n## What's decided\n- nothing\n");

test("AC-1: the sub-task's ticket is Legal's (LITT), through its parent's board row, never EntApps' by its prefix", () => {
  const r = ops("plan", "show", "TEST-31", "--json");
  assert.equal(r.plan.status, "approved");
  const tickets = fs.readdirSync(path.join(OPS_HOME, "tickets")).map((f) => read(`tickets/${f}`));
  assert.equal(tickets.length, 1, "one ticket, its parent's");
  assert.deepEqual(tickets[0].aliases, ["TEST-14"]);
  const projects = read("projects.json") as { id: string; name: string }[];
  assert.equal(projects.find((p) => p.id === tickets[0].project_id)?.name, "legal");
});

test("ops pull: a Jira issue pulled through EntApps' binding files under its board's department, not the binding's project (ENTAPPS-746)", () => {
  ops("pull", "entapps");
  const t = fs.readdirSync(path.join(OPS_HOME, "tickets")).map((f) => read(`tickets/${f}`)).find((x) => x.aliases.includes("TEST-16")) ?? assert.fail("TEST-16 wasn't pulled");
  assert.equal((read("projects.json") as { id: string; name: string }[]).find((p) => p.id === t.project_id)?.name, "legal");
});

test("AC-1: its step's worktree is made from LITT's repo", () => {
  ops("plan", "next", "TEST-31");
  const s1 = read("crew/TEST-31.json").plan.steps.S1;
  assert.equal(s1.repo, fs.realpathSync(LITT));
  assert.equal(top(s1.worktree), fs.realpathSync(LITT), "a worktree of LITT");
  assert.ok(s1.worktree.endsWith("/repos/litt-test-31-s1"));
  assert.deepEqual(s1.items.map((i: { key: string }) => i.key), ["TEST-31"]);
});

test("AC-1: ops agent ask <sub-task key> reaches its step's seat, not its parent's crew", () => {
  const r = ops("agent", "ask", "TEST-31", "Which table first?", "--options", "users | matters", "--recommend", "b", "--because", "matters hold the rest", "--default", "b", "--by", "3h");
  assert.match(r.question, /^q_/);
  assert.equal(read("crew/TEST-31.json").plan.steps.S1.items[0].ask.question, "Which table first?");
  assert.ok(!fs.existsSync(path.join(OPS_HOME, "crew", "TEST-14.json")) || !read("crew/TEST-14.json").loop, "nothing on the parent's crew");
});

test("a seat whose record lost its window takes the live one back from its running session (ENTAPPS-746)", () => {
  // Its record says no window; its session runs in mc-1-s_live, which is open.
  const c = read("crew/TEST-31.json");
  c.plan.steps.S1.seats.builder.surface = null;
  write("crew/TEST-31.json", c);
  const tf = fs.readdirSync(path.join(OPS_HOME, "tickets")).find((f) => read(`tickets/${f}`).aliases.includes("TEST-14"))!, t = read(`tickets/${tf}`);
  t.segments.push({ id: "s_live", started_at: new Date().toISOString(), ended_at: null, session_id: null, term_id: null, surface_id: "tmux:mc-1-s_live", session_ref: null, cwd: c.plan.steps.S1.worktree, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, jira_key: "TEST-31", jira_subtask: "TEST-31", seat_id: "seat:TEST-31:S1:builder" });
  write(`tickets/${tf}`, t);
  const r = ops("agent", "tell", "TEST-31", "builder", "the users table first");
  assert.equal(r.sent, "the users table first");
  assert.equal(fs.readFileSync(path.join(WIN, "typed"), "utf8").trim(), r.sent, "typed into its live window");
  assert.equal(read("crew/TEST-31.json").plan.steps.S1.seats.builder.surface, "tmux:mc-1-s_live", "kept on its record");
});

test("ops plan move: a step started in the wrong repo moves to its project's, its item and seats kept", () => {
  // As 746's S1 was: started in EntApps' repo with nothing done there.
  const c = read("crew/TEST-31.json"), s1 = c.plan.steps.S1, wasItem = JSON.stringify(s1.items);
  execFileSync("git", ["-C", LMS, "worktree", "add", "-q", "-b", "agent/test-31-s1", path.join(HOME, "repos", "lms-test-31-s1")]);
  const lms = fs.realpathSync(path.join(HOME, "repos", "lms-test-31-s1"));
  for (const x of [s1, s1.seats.builder, s1.seats.reviewer]) Object.assign(x, { repo: fs.realpathSync(LMS), worktree: lms });
  s1.base = execFileSync("git", ["-C", LMS, "rev-parse", "main"], { encoding: "utf8" }).trim();
  // Its Builder's conversation, opened in the LMS worktree: its transcript sits in that worktree's project folder (gh#443).
  s1.seats.builder.session = "sid-746";
  const was = path.join(projects(lms), "sid-746.jsonl"), said = '{"type":"user","message":{"content":"build the seed"}}\n';
  fs.mkdirSync(path.dirname(was), { recursive: true });
  fs.writeFileSync(was, said);
  write("crew/TEST-31.json", c);
  assert.equal(ops("plan", "move", "TEST-31", "S1", "--dry").would_carry[0].from, was, "--dry names the transcript it would copy");
  assert.match(refused(["plan", "move", "TEST-31", "S1"], { OPS_SEAT: "seat:TEST-31:S1:builder" }), /a seat can't/);
  const r = ops("plan", "move", "TEST-31", "S1");
  assert.equal(r.adopted, true, "the LITT worktree already there is taken as it is");
  const after = read("crew/TEST-31.json").plan.steps.S1;
  assert.equal(top(after.worktree), fs.realpathSync(LITT));
  assert.deepEqual([after.seats.builder.worktree, after.seats.reviewer.worktree], [after.worktree, after.worktree]);
  assert.equal(after.seats.builder.surface, "tmux:mc-1-s_live", "its window stays");
  assert.equal(JSON.stringify(after.items), wasItem, "its item as it was");
  assert.ok(fs.existsSync(lms) && r.remove_later, "the old worktree stays while a window may be in it, with the command to drop it");
  assert.match(refused(["plan", "move", "TEST-31", "S1"]), /already works in/);
  // gh#443 AC-1: the conversation is copied into the new worktree's project folder; the old one is untouched.
  const now = path.join(projects(after.worktree), "sid-746.jsonl");
  assert.deepEqual(r.carried, [{ role: "builder", session: "sid-746", from: was, to: now }]);
  assert.equal(fs.readFileSync(now, "utf8"), said, "copied whole");
  assert.equal(fs.readFileSync(was, "utf8"), said, "the old one stays as it was");
  assert.equal(execFileSync("claude", ["--resume", "sid-746"], { cwd: after.worktree, env, encoding: "utf8" }).trim(), "resumed sid-746", "a resume from the new cwd finds it");
  assert.ok(read("crew/TEST-31.json").log.some((e: { text: string }) => /Its builder's conversation \(sid-746\) was copied to /.test(e.text)), "the crew log says so");
});

test("ops plan move on a step that moved itself (746, 30 Nov): its Builder's own LITT worktree is adopted, no second one made", () => {
  // Back on EntApps' repo in the record; meanwhile its Builder moved its LITT worktree to a path of its own.
  const c = read("crew/TEST-31.json"), s1 = c.plan.steps.S1, made = s1.worktree, mine = path.join(HOME, "repos", "litt-mine");
  execFileSync("git", ["-C", LITT, "worktree", "move", made, mine]);
  const lms = fs.realpathSync(path.join(HOME, "repos", "lms-test-31-s1"));
  for (const x of [s1, s1.seats.builder, s1.seats.reviewer]) Object.assign(x, { repo: fs.realpathSync(LMS), worktree: lms, branch: "agent/test-31-s1" });
  write("crew/TEST-31.json", c);
  assert.equal(ops("plan", "move", "TEST-31", "S1", "--dry").would_adopt, fs.realpathSync(mine));
  const r = ops("plan", "move", "TEST-31", "S1");
  assert.deepEqual([r.adopted, fs.realpathSync(r.worktree), r.branch], [true, fs.realpathSync(mine), "agent/test-31-s1"]);
  assert.ok(!fs.existsSync(made), "no second worktree at the usual path");
  // --worktree: one it made on a branch of its own.
  const c2 = read("crew/TEST-31.json"), t2 = c2.plan.steps.S1, other = path.join(HOME, "repos", "litt-other");
  execFileSync("git", ["-C", LITT, "worktree", "add", "-q", "-b", "agent/test-31-by-hand", other]);
  for (const x of [t2, t2.seats.builder, t2.seats.reviewer]) Object.assign(x, { repo: fs.realpathSync(LMS), worktree: lms, branch: "agent/test-31-s1" });
  write("crew/TEST-31.json", c2);
  const r2 = ops("plan", "move", "TEST-31", "S1", "--worktree", other);
  assert.deepEqual([fs.realpathSync(r2.worktree), r2.branch], [fs.realpathSync(other), "agent/test-31-by-hand"]);
  assert.equal(read("crew/TEST-31.json").plan.steps.S1.seats.builder.branch, "agent/test-31-by-hand", "the seat re-bound to it");
});

test("gh#443 AC-6/AC-5: an approved Builder woken with no PR on its branch is closed again and the wake says so; with a PR opened by hand, it's recorded and the window stays", () => {
  // S1's item approved by the Reviewer, its PR never recorded (746's S1, 30 Nov: #213 opened by hand).
  const approve = () => {
    const c = read("crew/TEST-31.json"), s1 = c.plan.steps.S1, i = s1.items[0];
    Object.assign(i, { state: "in review", rounds: [{ n: 1, at: new Date().toISOString(), verdict: "approved" }] });
    delete i.pr;
    s1.seats.builder.surface = null;
    write("crew/TEST-31.json", c);
  };
  approve();
  const r = ops("agent", "wake", "TEST-31", "builder");
  assert.equal(r.ok, false, "never ok with a dead surface");
  assert.match(r.why, /^closed again as idle approved: the Reviewer approved TEST-31 and its branch has no open PR/);
  assert.equal(read("crew/TEST-31.json").plan.steps.S1.seats.builder.surface, null);
  // AC-5: GitHub has the PR on the step's branch: recorded, and the window stays.
  approve();
  const branch = read("crew/TEST-31.json").plan.steps.S1.branch;
  execFileSync("git", ["-C", LITT, "remote", "add", "origin", path.join(HOME, "github.com", "test", "litt.git")]);
  fs.writeFileSync(path.join(HOME, "gh-pr"), JSON.stringify([{ number: 213, url: "https://github.com/test/litt/pull/213" }]));
  try {
    const r2 = ops("agent", "wake", "TEST-31", "builder");
    assert.equal(r2.ok, true, JSON.stringify(r2));
    const c = read("crew/TEST-31.json"), s1 = c.plan.steps.S1;
    assert.equal(s1.items[0].state, "pr-open");
    assert.deepEqual(s1.items[0].pr, { number: 213, url: "https://github.com/test/litt/pull/213" });
    assert.equal(s1.seats.builder.surface, r2.surface, "its window stays");
    assert.ok(c.log.some((e: { text: string }) => e.text === `TEST-31's PR #213 is open on ${branch} but was never recorded (opened by hand): it is now, and S1's Builder window stays open.`), "the crew log says so");
  } finally {
    execFileSync("git", ["-C", LITT, "remote", "remove", "origin"]);
    fs.rmSync(path.join(HOME, "gh-pr"), { force: true });
  }
});

test("AC-2: ops tickets remap --dry lists the move and writes nothing; for real it's refused from a seat, and moves with a log", () => {
  // A ticket the old rule filed under EntApps by its prefix, and one Lannon moved by hand.
  ops("create", "V2 views (old)", "--project", "entapps", "--alias", "TEST-14", "--source", "jira");
  ops("project", "create", "infra");
  ops("create", "[Legal] moved by hand", "--project", "infra", "--alias", "TEST-15");
  const before = fs.readFileSync(path.join(OPS_HOME, "events.jsonl"), "utf8");
  const dry = ops("tickets", "remap", "--dry");
  assert.deepEqual(dry.move.map((m: { key: string; from: string; to: string; via: string }) => [m.key, m.from, m.to, m.via]), [["TEST-14", "entapps", "legal", "board"]]);
  assert.equal(fs.readFileSync(path.join(OPS_HOME, "events.jsonl"), "utf8"), before, "nothing written");
  assert.match(refused(["tickets", "remap"], { OPS_SEAT: "seat:TEST-31:S1:builder" }), /refused: a seat can't remap/);
  assert.match(refused(["tickets", "remap"], { OPS_ROLE: "director" }), /Lannon's word: pass --because/);
  const r = ops("tickets", "remap");
  assert.equal(r.moved.length, 1);
  const ev = fs.readFileSync(path.join(OPS_HOME, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "ticket.move");
  assert.deepEqual(ev.map((e) => [e.data.key, e.data.from, e.data.to]), [["TEST-14", "entapps", "legal"]]);
  assert.deepEqual(ops("tickets", "remap", "--dry").move, [], "once is enough");
});
