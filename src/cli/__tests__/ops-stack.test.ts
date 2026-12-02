// gh#174 piece 6 end to end, through the real `ops`: a stacked step starts on its dependency's
// approved head; when that squash-merges on a real origin, `ops plan next` moves it onto main and
// carries its approval; its Builder's `done` restacks before review and never with work in its tree;
// its PR is held until what it's built on has merged. Scratch HOME and ~/.ops, a fake Jira, a tmux
// test server, a real git repo with a bare origin.
// Since 1 Dec a step starts only once the one before has merged, from main; the restack test stays, skipped.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-stack-"));
const OPS_HOME = path.join(HOME, ".ops"), BIN = path.join(HOME, "bin"), TM = path.join(HOME, "tmux");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const REPO = path.join(HOME, "app");
for (const d of [BIN, OPS_HOME, TM, path.join(HOME, "repos")]) fs.mkdirSync(d, { recursive: true });
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
const sub = (k: string, name: string, done = false) => `{"key":"${k}","fields":{"summary":"${name}","status":{"name":"${done ? "Done" : "To Do"}","statusCategory":{"key":"${done ? "done" : "new"}"}}}}`;
// BIG-1 has three open sub-tasks; SMALL-1 two. A sub-task resolves to its parent.
fake("curl", `for u; do :; done
case "$u" in
  */issuetype*) echo '[{"id":"5","name":"Story","subtask":false},{"id":"10003","name":"Sub-task","subtask":true}]' ;;
  */rest/api/2/issue) for x; do case "$x" in @*) cat "\${x#@}" >> ${JSON.stringify(path.join(HOME, "jira-created.jsonl"))}; echo >> ${JSON.stringify(path.join(HOME, "jira-created.jsonl"))} ;; esac; done; echo '{"key":"BIG-20"}' ;;
  */issue/BIG-1[1-3]*|*/issue/BIG-20*) k=$(echo "$u" | sed -E 's#.*/issue/(BIG-1[1-3]|BIG-20).*#\\1#'); echo '{"key":"'$k'","fields":{"summary":"A step","description":"h2. Acceptance criteria\\\\n* it works","status":{"name":"To Do"},"issuetype":{"subtask":true},"parent":{"key":"BIG-1","fields":{"summary":"The big story"}}}}' ;;
  */issue/BIG-1*) echo '{"key":"BIG-1","fields":{"summary":"The big story","status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[${sub("BIG-11", "API filter")},${sub("BIG-12", "List filter")},${sub("BIG-13", "Saved views")},${sub("BIG-14", "Old work", true)}]}}' ;;
  */issue/SMALL-1[1-2]*) k=$(echo "$u" | sed -E 's#.*/issue/(SMALL-1[1-2]).*#\\1#'); echo '{"key":"'$k'","fields":{"summary":"A step","status":{"name":"To Do"},"issuetype":{"subtask":true},"parent":{"key":"SMALL-1","fields":{"summary":"The small story"}}}}' ;;
  */issue/SMALL-1*) echo '{"key":"SMALL-1","fields":{"summary":"The small story","status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[${sub("SMALL-11", "One")},${sub("SMALL-12", "Two")}]}}' ;;
  *) echo '{}' ;;
esac
printf '\\n200'`);
// The seats' Claude: records the command line it started with, then stays up like a real one.
fake("claude", `echo "$*" > ${JSON.stringify(path.join(TM, "claude-"))}"$OPS_SEGMENT_ID"; exec sleep 60`);
fs.writeFileSync(path.join(HOME, ".zshrc"), `export PATH=${JSON.stringify(BIN)}:$PATH\nunset -f claude 2>/dev/null\n`);
fake("gh", "exit 1");
fake("wezterm", "exit 1");
// A tmux server of its own (mc-test-*), as ops-open.test.ts runs: real sessions, a fake claude in them.
const LABEL = `mc-test-stack-${process.pid}`;
process.env.OPS_HOME = OPS_HOME;
process.env.OPS_TMUX_LABEL = LABEL;
const tmux = await import("../../lib/tmux.ts");
const hasTmux = !!tmux.tmuxBin();
after(() => { if (hasTmux) tmux.killServerForTests(); });
const env = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "none", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX_LABEL: LABEL, PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", TMUX: "", TMUX_PANE: "",
  OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_RESUMED_FROM: "" };
const skip = { skip: !hasTmux && "no tmux here" };
const raw = (args: string[], more: Record<string, string> = {}) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
const ops = (...args: string[]) => JSON.parse(raw(args));
const refused = (args: string[], more: Record<string, string> = {}) => { try { raw(args, more); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const crew = (k: string) => { try { return JSON.parse(fs.readFileSync(path.join(OPS_HOME, "crew", `${k}.json`), "utf8")); } catch { return null; } };
const step = (id: string, depends_on: string[], subtask: string | null, o: object = {}) => ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], size: { est: "S", loc: 80 }, ...o });

const ORIGIN = path.join(HOME, "origin.git");
execFileSync("git", ["init", "-q", "--bare", "-b", "main", ORIGIN]);
execFileSync("git", ["init", "-q", "-b", "main", REPO]);
execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);
ops("project", "create", "app", "--repo", REPO);
ops("create", "The big story", "--project", "app", "--alias", "BIG-1");
ops("create", "The small story", "--project", "app", "--alias", "SMALL-1");


execFileSync("git", ["-C", REPO, "remote", "add", "origin", ORIGIN]);
execFileSync("git", ["-C", REPO, "push", "-q", "-u", "origin", "main"]);

const g = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const work = (wt: string, file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true }); fs.writeFileSync(path.join(wt, file), text); g(wt, "add", "-A"); g(wt, "commit", "-q", "-m", `work on ${file}`); return g(wt, "rev-parse", "HEAD"); };
const report = (sub: string, file: string) => {
  const dir = path.join(OPS_HOME, "drafts", "BIG-1", sub);
  fs.mkdirSync(dir, { recursive: true });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4000)]);
  fs.writeFileSync(path.join(dir, "before.png"), png); fs.writeFileSync(path.join(dir, "after.png"), png);
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify({ title: `${sub} done`, outcome: "shipped", summary: `built ${sub}`, why: "the plan", changes: [{ where: file, what: "work" }], checks: [{ name: "npm test", result: "ok", passed: true }], before_after: [{ before: { file: "before.png", caption: "before" }, after: { file: "after.png", caption: "after" } }], notes: [], next: "" }));
  return path.join(dir, "report.json");
};
const asSeat = (id: string, role: string) => ({ OPS_SEAT: `seat:BIG-1:${id}:${role}`, OPS_LAUNCH_JIRA: "BIG-1" });
/** GitHub's squash merge of a branch into main, on the origin. */
const squash = (branch: string, wt: string) => {
  g(wt, "push", "-q", "-f", "origin", branch);
  const tmp = fs.mkdtempSync(path.join(HOME, "gh-"));
  execFileSync("git", ["clone", "-q", ORIGIN, tmp], { stdio: "ignore" });
  g(tmp, "merge", "-q", "--squash", `origin/${branch}`); g(tmp, "commit", "-q", "-m", `squash ${branch} (#81)`); g(tmp, "push", "-q", "origin", "main");
  return g(tmp, "rev-parse", "HEAD");
};

/** The plan: S1, then S2 on S1. Proposed and approved through ops. */
ops("plan", "start", "BIG-1", "--because", "plan it");
const f = path.join(OPS_HOME, "drafts", "BIG-1", "plan.json");
fs.mkdirSync(path.dirname(f), { recursive: true });
fs.writeFileSync(f, JSON.stringify({ summary: "S2 builds on S1.", steps: [step("S1", [], "BIG-11"), step("S2", ["S1"], "BIG-12"), step("S3", [], "BIG-13")], design: { parts: [], links: [] } }));
raw(["plan", "propose", "BIG-1", "--file", f], { OPS_SEAT: "seat:BIG-1:planner" });
ops("plan", "approve", "BIG-1", "--revision", "1", "--because", "Lannon pressed Approve on plan r1");

test("AC-3 (1 Dec): S1 alone starts; its approval starts nothing, S2 and S3 wait for it to merge", skip, () => {
  let c = crew("BIG-1");
  assert.deepEqual(Object.keys(c.plan.steps), ["S1"], "one at a time: S3 waits on nothing but still waits its turn");
  const s1 = c.plan.steps.S1;
  work(s1.worktree, "src/S1.ts", "s1\n");
  assert.equal(JSON.parse(raw(["agent", "done", "BIG-11", "--report", report("BIG-11", "src/S1.ts")], asSeat("S1", "builder"))).in_review, true);
  const v = JSON.parse(raw(["agent", "review", "BIG-11", "approve", "--notes", "ok", "--criterion", "AC-1 pass: npm test ok"], asSeat("S1", "reviewer")));
  assert.equal(v.approved, true);
  c = crew("BIG-1");
  assert.deepEqual(Object.keys(c.plan.steps), ["S1"], "S1 approved, not merged: nothing else starts");
  assert.equal(c.plan.stacks, undefined, "nothing stacked on S1's approved head");
  assert.deepEqual(ops("plan", "next", "BIG-1").started, [], "ops plan next starts nothing either");
});

test("S1 merges: ops plan next starts S2 alone, from main with S1's squash in it, with nothing to restack", skip, () => {
  const c0 = crew("BIG-1");
  const m = squash(c0.plan.steps.S1.branch, c0.plan.steps.S1.worktree);
  // GitHub said merged: the loop's watcher records it (here by hand, as loop-beat would).
  const file = path.join(OPS_HOME, "crew", "BIG-1.json");
  const cj = JSON.parse(fs.readFileSync(file, "utf8")); Object.assign(cj.plan.steps.S1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: new Date().toISOString() } }); fs.writeFileSync(file, JSON.stringify(cj));
  const r = ops("plan", "next", "BIG-1");
  assert.deepEqual([r.started, r.restacked], [["S2"], []]);
  const c = crew("BIG-1");
  assert.deepEqual(Object.keys(c.plan.steps).sort(), ["S1", "S2"], "S3 waits for S2");
  const s2 = c.plan.steps.S2;
  assert.equal(g(s2.worktree, "rev-parse", "HEAD"), m, "from main");
  assert.equal(s2.base, m);
  assert.ok(fs.existsSync(path.join(s2.worktree, "src/S1.ts")), "S1's work is on main under it");
  assert.equal(c.plan.stacks, undefined, "nothing stacked");
  assert.deepEqual(ops("plan", "next", "BIG-1").started, [], "S2 at work: nothing more");
});

test("a Builder mid-edit is never moved: S1 merges, the beat's restack leaves S2's uncommitted work alone; its done moves it, then review", { skip: "stacked steps retired 1 Dec: one sub-task at a time" }, () => {
  let c = crew("BIG-1");
  const s2 = c.plan.steps.S2;
  const b1 = work(s2.worktree, "src/S2.ts", "s2 part one\n");
  fs.writeFileSync(path.join(s2.worktree, "src/S2.ts"), "s2 part one\nand an edit not committed\n");
  fs.writeFileSync(path.join(s2.worktree, "src/S2-notes.md"), "untracked notes\n");
  const m = squash(c.plan.steps.S1.branch, c.plan.steps.S1.worktree);
  // GitHub said merged: the loop's watcher records it (here by hand, as loop-beat would).
  const file = path.join(OPS_HOME, "crew", "BIG-1.json");
  const cj = JSON.parse(fs.readFileSync(file, "utf8")); Object.assign(cj.plan.steps.S1.items[0], { state: "merged", pr: { number: 81, url: "u", merged: new Date().toISOString() } }); fs.writeFileSync(file, JSON.stringify(cj));
  const r = ops("plan", "next", "BIG-1");
  assert.deepEqual(r.restacked.map((x: { step: string; did: string }) => [x.step, x.did]), [["S2", "waits"]]);
  assert.equal(g(s2.worktree, "rev-parse", "HEAD"), b1, "not moved");
  assert.equal(fs.readFileSync(path.join(s2.worktree, "src/S2.ts"), "utf8"), "s2 part one\nand an edit not committed\n", "the uncommitted edit is there");
  assert.equal(fs.readFileSync(path.join(s2.worktree, "src/S2-notes.md"), "utf8"), "untracked notes\n", "so is the untracked file");
  // done refuses while it's dirty, and still moves nothing.
  assert.match(refused(["agent", "done", "BIG-12", "--report", report("BIG-12", "src/S2.ts")], asSeat("S2", "builder")), /uncommitted changes in the worktree/);
  assert.equal(g(s2.worktree, "rev-parse", "HEAD"), b1);
  // The Builder commits; done restacks onto main first, then goes to review on the new base.
  g(s2.worktree, "add", "-A"); g(s2.worktree, "commit", "-q", "-m", "s2 part two");
  const d = JSON.parse(raw(["agent", "done", "BIG-12", "--report", report("BIG-12", "src/S2.ts")], asSeat("S2", "builder")));
  assert.equal(d.in_review, true);
  c = crew("BIG-1");
  const l = c.plan.steps.S2;
  assert.equal(l.base, m, "on main now");
  assert.deepEqual(g(l.worktree, "log", "--format=%s", `${m}..HEAD`).split("\n"), ["s2 part two", "work on src/S2.ts"], "only S2's own commits on main");
  assert.equal(fs.readFileSync(path.join(l.worktree, "src/S2.ts"), "utf8"), "s2 part one\nand an edit not committed\n");
  assert.equal(fs.readFileSync(path.join(l.worktree, "src/S2-notes.md"), "utf8"), "untracked notes\n");
  assert.deepEqual(c.plan.stacks.S2.on, [], "nothing under it now");
  assert.equal(c.plan.steps.S2.items[0].state, "in review");
  assert.ok(c.log.some((e: { text: string }) => /^S2 \(BIG-12\) was restacked after S1 merged \(#81\)/.test(e.text)));
  const tag = c.plan.stacks.S2.restacks.at(-1).tag;
  assert.ok(g(l.worktree, "rev-parse", tag), "its old head is kept under a tag");
});

test("S2, started from main after S1 merged, is approved with nothing to restack, and its PR may then open (refused here only by gh)", skip, () => {
  const s2 = crew("BIG-1").plan.steps.S2;
  work(s2.worktree, "src/S2.ts", "s2\n");
  assert.equal(JSON.parse(raw(["agent", "done", "BIG-12", "--report", report("BIG-12", "src/S2.ts")], asSeat("S2", "builder"))).in_review, true);
  const v = JSON.parse(raw(["agent", "review", "BIG-12", "approve", "--notes", "ok", "--criterion", "AC-1 pass: npm test ok"], asSeat("S2", "reviewer")));
  assert.equal(v.approved, true);
  const c = crew("BIG-1");
  const n = ops("plan", "next", "BIG-1");
  assert.deepEqual([n.started, n.restacked], [[], []], "nothing to move, and S3 waits for S2 to merge");
  // Its PR is no longer held by the plan: the refusal is gh's (no GitHub in a test), not the plan's.
  const why = refused(["agent", "merge", "BIG-12", "--because", "open it"]);
  assert.doesNotMatch(why, /not merged yet: its PR opens/);
  assert.equal(c.plan.steps.S2.items[0].rounds.at(-1).verdict, "approved");
});
