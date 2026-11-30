// gh#174 piece 2 end to end, through the real `ops`: a big ticket refuses `hand` and starts with
// a Planner and nothing else; a bad draft is refused with its reasons and saves nothing; a good one
// is r1 on Needs you; Change reaches the Planner and r2 replaces r1; approve is pinned to the
// revision and builds nothing; a small ticket's hand makes today's loop. Scratch HOME and ~/.ops,
// a fake Jira (curl), a fake tmux, a real git repo.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-plan-"));
const OPS_HOME = path.join(HOME, ".ops"), BIN = path.join(HOME, "bin"), TM = path.join(HOME, "tmux");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const REPO = path.join(HOME, "app");
for (const d of [BIN, OPS_HOME, TM, path.join(HOME, "repos")]) fs.mkdirSync(d, { recursive: true });
// The Planner's context file for each planned ticket here (gh#291): no step's Builder starts without it.
const CONTEXT = "## Files that matter\n- src/app.ts\n\n## Conventions\n- Pure helpers\n\n## How to run the checks\n- npm test\n\n## What's decided\n- Filters are AND\n";
for (const k of ["BIG-1", "GH_191"]) { fs.mkdirSync(path.join(OPS_HOME, "drafts", k), { recursive: true }); fs.writeFileSync(path.join(OPS_HOME, "drafts", k, "context.md"), CONTEXT); }
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
const sub = (k: string, name: string, done = false) => `{"key":"${k}","fields":{"summary":"${name}","status":{"name":"${done ? "Done" : "To Do"}","statusCategory":{"key":"${done ? "done" : "new"}"}}}}`;
// BIG-1 has three open sub-tasks; SMALL-1 two. A sub-task resolves to its parent.
// Every URL asked of Jira is kept, so a test can say nothing was (the gh#191 spy).
const JIRA_LOG = path.join(HOME, "jira-urls.log");
fake("curl", `for u; do :; done
echo "$u" >> ${JSON.stringify(JIRA_LOG)}
case "$u" in
  */issuetype*) echo '[{"id":"5","name":"Story","subtask":false},{"id":"10003","name":"Sub-task","subtask":true}]' ;;
  */rest/api/2/issue) for x; do case "$x" in @*) cat "\${x#@}" >> ${JSON.stringify(path.join(HOME, "jira-created.jsonl"))}; echo >> ${JSON.stringify(path.join(HOME, "jira-created.jsonl"))} ;; esac; done; echo '{"key":"BIG-20"}' ;;
  */issue/BIG-1[1-3]*|*/issue/BIG-20*) k=$(echo "$u" | sed -E 's#.*/issue/(BIG-1[1-3]|BIG-20).*#\\1#'); echo '{"key":"'$k'","fields":{"summary":"A step","description":"h2. Acceptance criteria\\\\n* it works","status":{"name":"To Do"},"issuetype":{"subtask":true},"parent":{"key":"BIG-1","fields":{"summary":"The big story"}}}}' ;;
  */issue/BIG-1*) echo '{"key":"BIG-1","fields":{"summary":"The big story","project":{"key":"BIG"},"status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[${sub("BIG-11", "API filter")},${sub("BIG-12", "List filter")},${sub("BIG-13", "Saved views")},${sub("BIG-14", "Old work", true)}]}}' ;;
  */issue/SMALL-1[1-2]*) k=$(echo "$u" | sed -E 's#.*/issue/(SMALL-1[1-2]).*#\\1#'); echo '{"key":"'$k'","fields":{"summary":"A step","status":{"name":"To Do"},"issuetype":{"subtask":true},"parent":{"key":"SMALL-1","fields":{"summary":"The small story"}}}}' ;;
  */issue/SMALL-1*) echo '{"key":"SMALL-1","fields":{"summary":"The small story","status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[${sub("SMALL-11", "One")},${sub("SMALL-12", "Two")}]}}' ;;
  *) echo '{}' ;;
esac
printf '\\n200'`);
// The seats' Claude: records the command line it started with, then stays up like a real one. Written
// beside it and renamed in, so the file is whole once it's there: the brief in it is many lines, and the
// shell writes a long echo in pieces (gh#263).
fake("claude", `f=${JSON.stringify(path.join(TM, "claude-"))}"$OPS_SEGMENT_ID"; echo "$*" > "$f.part" && mv "$f.part" "$f"; exec sleep 60`);
fs.writeFileSync(path.join(HOME, ".zshrc"), `export PATH=${JSON.stringify(BIN)}:$PATH\nunset -f claude 2>/dev/null\n`);
fake("gh", "exit 1");
fake("wezterm", "exit 1");
// A tmux server of its own (mc-test-*), as ops-open.test.ts runs: real sessions, a fake claude in them.
const LABEL = `mc-test-plan-${process.pid}`;
process.env.OPS_HOME = OPS_HOME;
process.env.OPS_TMUX_LABEL = LABEL;
const tmux = await import("../../lib/tmux.ts");
const hasTmux = !!tmux.tmuxBin();
after(() => { if (hasTmux) tmux.killServerForTests(); });
const env = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "none", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX_LABEL: LABEL, PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", TMUX: "", TMUX_PANE: "",
  OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_RESUMED_FROM: "" };
const skip = { skip: !hasTmux && "no tmux here" };
const until = (f: () => boolean, ms = 30_000) => { const end = Date.now() + ms; while (Date.now() < end && !f()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); return f(); };
const raw = (args: string[], more: Record<string, string> = {}) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
const ops = (...args: string[]) => JSON.parse(raw(args));
const refused = (args: string[], more: Record<string, string> = {}) => { try { raw(args, more); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const crew = (k: string) => { try { return JSON.parse(fs.readFileSync(path.join(OPS_HOME, "crew", `${k}.json`), "utf8")); } catch { return null; } };
const planFile = () => JSON.parse(fs.readFileSync(path.join(OPS_HOME, "plans", "BIG-1.json"), "utf8"));
const sessions = () => (tmux.listSessions() ?? []).map((x) => x.name);
const pings = () => { try { return JSON.parse(fs.readFileSync(path.join(OPS_HOME, "pings.json"), "utf8")) as { kind: string; title: string; seen?: string }[]; } catch { return []; } };
const draft = (o: object) => { const f = path.join(OPS_HOME, "drafts", "BIG-1", "plan.json"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); return f; };
const step = (id: string, depends_on: string[], subtask: string | null, o: object = {}) => ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], size: { est: "S", loc: 80 }, ...o });
const GOOD = { summary: "Adds the filter: the API first, then the list and saved views.", steps: [step("S1", [], "BIG-11"), step("S2", ["S1"], "BIG-12"), step("S3", ["S1"], "BIG-13")], design: { parts: [{ id: "api", label: "GET /api/requests", kind: "route", steps: ["S1"], builds_on: ["app"] }, { id: "list", label: "Requests list", kind: "ui", steps: ["S2"], builds_on: ["app"] }], links: [{ from: "list", to: "api", label: "reads" }] } };

execFileSync("git", ["init", "-q", "-b", "main", REPO]);
execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);
ops("project", "create", "app", "--repo", REPO);
ops("create", "The big story", "--project", "app", "--alias", "BIG-1");
ops("create", "The small story", "--project", "app", "--alias", "SMALL-1");

test("AC-1: hand on a big ticket is refused with the way to plan it; nothing is made", skip, () => {
  const why = refused(["agent", "hand", "BIG-11", "--by", "task-lead", "--because", "go"]);
  assert.match(why, /^ops: BIG-1 is big \(3 open sub-tasks\): it starts with a Planner/);
  assert.equal(crew("BIG-1"), null, "no crew file, no loop");
  assert.deepEqual(sessions(), [], "no window");
});

test("AC-1: ops plan start opens the Planner and nothing else, in a read-only worktree off main", skip, () => {
  assert.match(refused(["plan", "start", "BIG-1", "--by", "task-lead"]), /starts a Planner only on Lannon's word/);
  assert.match(refused(["plan", "start", "BIG-1", "--because", "go"], { OPS_SEAT: "seat:BIG-1:builder" }), /only Lannon .* can start a plan; a seat can't/);
  const r = ops("plan", "start", "BIG-1", "--by", "task-lead", "--because", "yes, plan it first");
  assert.equal(r.plan, "drafting");
  const c = crew("BIG-1");
  assert.equal(c.loop, undefined, "no loop: no Builder, no Reviewer");
  assert.equal(c.plan.planner.id, "seat:BIG-1:planner");
  assert.equal(sessions().length, 1, "one window, the Planner's");
  const wt = c.plan.planner.worktree;
  assert.ok(wt.endsWith("/repos/app-big-1-plan"));
  assert.equal(execFileSync("git", ["-C", wt, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim(), "HEAD", "detached: it has no branch to commit to");
  assert.ok(!fs.existsSync(path.join(wt, "node_modules")), "no packages: it reads, never builds");
  const seg = sessions()[0].replace(/^mc-[^-]+-/, "");
  assert.ok(until(() => fs.existsSync(path.join(TM, `claude-${seg}`))), "its Claude started");
  assert.match(fs.readFileSync(path.join(TM, `claude-${seg}`), "utf8"), /--disallowedTools .*Bash\(git push\)/, "the seats' deny list");
  const briefs = path.join(OPS_HOME, "briefs");
  const brief = fs.readFileSync(path.join(briefs, fs.readdirSync(briefs).sort().at(-1)!), "utf8");
  assert.match(brief, /^You're the Planner for Jira ticket BIG-1/);
  assert.match(brief, /- BIG-11 API filter \[To Do\]\n {4}- AC-1: it works/, "each sub-task with its criteria");
  assert.match(brief, /- BIG-14 Old work \[Done\] \(done: no step needed\)/);
  assert.match(brief, /plan propose BIG-1 --file ~\/\.ops\/drafts\/BIG-1\/plan\.json/);
  assert.match(brief, /write ~\/\.ops\/drafts\/BIG-1\/context\.md[\s\S]*## Files that matter[\s\S]*## What's decided/, "the Planner is asked for the ticket's context file (gh#291)");
  assert.match(brief, /plan ask BIG-1 "<the question, one line>" --options/, "#171's question, on the Planner's command");
  // gh#357: the order is the plan's job, it proposes no checks, and a risky step names its risk in its why.
  assert.match(brief, /- The plan's job is the order: [^\n]*Foundations first[^\n]*main working after every PR\. Say that order in one line in the summary\./);
  assert.match(brief, /then one line: the order the steps build in/, "the summary's shape asks for the order");
  assert.match(brief, /Never propose agents\.checks: the plan adds no checks[^\n]*Lannon adds a check in Edit/);
  assert.doesNotMatch(brief, /"checks": \[|a verifier with its own brief|second reviewer on a step/, "the shape and the rules no longer offer checks");
  assert.match(brief, /A risky step \(it touches CUI, needs privileged access, or writes outside the app[^\n]*"Risk: <the risk, in a few words>"\. The shared Reviewer's brief for that step then asks for a strict review of exactly that risk\./);
  assert.match(brief, /cap is how many Builders build at once, 1 to 3/);
  assert.match(planFile().status, /^drafting$/);
  // Still refused at hand: nothing is built until he approves.
  assert.match(refused(["agent", "hand", "BIG-11"]), /BIG-1 is on a plan: nothing is built until Lannon approves it \(the Planner is drawing it\)/);
  assert.match(refused(["agent", "loop", "BIG-1"]), /BIG-1 is on a plan/);
});

test("AC-2: a draft with a cycle, a missing step and no criteria is refused with the reasons; nothing is proposed", skip, () => {
  const f = draft({ ...GOOD, steps: [step("S1", ["S3"], "BIG-11"), step("S2", ["S9"], "BIG-12", { criteria: [] }), step("S3", ["S1"], "BIG-13")] });
  const why = refused(["plan", "propose", "BIG-1", "--file", f], { OPS_SEAT: "seat:BIG-1:planner" });
  assert.equal(why.trim(), "ops: the plan is refused (3 problems):\n- S2 waits on S9, which isn't a step\n- the steps go round in a circle: S1 → S3 → S1\n- S2 has no acceptance criteria");
  const p = planFile();
  assert.deepEqual([p.status, p.revision], ["drafting", 0]);
  assert.equal(p.refused.findings.length, 3);
  assert.ok(!pings().some((x) => /waits on you/.test(x.title)), "Lannon isn't told of a refused draft");
});

test("a good draft is r1, proposed: on Needs you with Approve, and in the bell", skip, () => {
  const f = draft(GOOD);
  const r = JSON.parse(raw(["plan", "propose", "BIG-1", "--file", f], { OPS_SEAT: "seat:BIG-1:planner" }));
  assert.deepEqual([r.revision, r.status, r.steps], [1, "proposed", 3]);
  assert.equal(planFile().refused, undefined);
  assert.match(pings().at(-1)!.title, /^The plan for BIG-1 waits on you: r1, 3 steps, 1 can start at once$/);
  assert.match(raw(["plan", "show", "BIG-1"]), /^BIG-1 · plan r1 · proposed\n {2}Adds the filter[^\n]*\n {2}S1 Step S1 \(BIG-11\) · S ~80 lines\n {2}S2 Step S2 \(BIG-12\) · waits on S1/);
});

test("AC-4: Change goes to the Planner's inbox and the redrawn r2 replaces r1 (r1 kept beside it)", skip, () => {
  assert.match(refused(["plan", "change", "BIG-1", "more"], { OPS_SEAT: "seat:BIG-1:planner" }), /a seat can't/);
  const r = ops("plan", "change", "BIG-1", "Saved views first, then the list", "--because", "Lannon sent a change");
  assert.deepEqual([r.status, r.revision], ["changes", 1]);
  const inbox = path.join(OPS_HOME, "inbox", "BIG-1.planner");
  const msg = fs.readdirSync(inbox).filter((x) => x.endsWith(".md")).map((x) => fs.readFileSync(path.join(inbox, x), "utf8")).find((x) => /kind: plan-change/.test(x))!;
  assert.match(msg, /Lannon sent plan r1 back with a change: "Saved views first, then the list"/);
  assert.ok(pings().filter((x) => /waits on you: r1/.test(x.title)).every((x) => x.seen), "r1's approval line is settled");
  const f = draft({ ...GOOD, steps: [step("S1", [], "BIG-11", { why: "The filter's API. Risk: writes to Jira outside the app" }), step("S2", ["S1"], "BIG-13"), step("S3", ["S2"], "BIG-12"), step("S4", [], null)] });
  const r2 = JSON.parse(raw(["plan", "propose", "BIG-1", "--file", f], { OPS_SEAT: "seat:BIG-1:planner" }));
  assert.deepEqual([r2.revision, r2.status], [2, "proposed"]);
  assert.equal(planFile().steps[1].subtask, "BIG-13", "the redrawn plan is the one on file");
  assert.equal(JSON.parse(fs.readFileSync(path.join(OPS_HOME, "plans", "BIG-1.r1.json"), "utf8")).revision, 1, "r1 kept as history");
});

test("approve is Lannon's, pinned to the revision on the map; it makes the missing Jira sub-task and starts every step that can start, each from main", skip, () => {
  assert.match(refused(["plan", "approve", "BIG-1", "--revision", "2", "--by", "task-lead", "--because", "he said yes"]), /the task lead never approves one/);
  assert.match(refused(["plan", "approve", "BIG-1", "--revision", "2", "--because", "he said yes"], { OPS_ROLE: "manager" }), /the task lead never approves one/, "nor from its window without --by");
  assert.match(refused(["plan", "approve", "BIG-1", "--revision", "1", "--because", "Lannon pressed Approve on plan r1"]), /r1 isn't the plan on the map: r2 is/);
  const r = ops("plan", "approve", "BIG-1", "--revision", "2", "--because", "Lannon pressed Approve on plan r2");
  assert.deepEqual([r.approved, r.steps, r.started], [2, 4, ["S1", "S4"]], "S1 and S4 wait on nothing: both start (the cap is 3)");
  // S4 had no sub-task: Jira was asked for one under BIG-1, its criteria as the heading criteria.ts reads.
  const made = fs.readFileSync(path.join(HOME, "jira-created.jsonl"), "utf8").trim().split("\n").map((x) => JSON.parse(x));
  assert.equal(made.length, 1);
  assert.deepEqual([made[0].fields.parent.key, made[0].fields.issuetype.id, made[0].fields.summary], ["BIG-1", "10003", "Step S4 (BIG-1 plan S4)"]);
  assert.match(made[0].fields.description, /h2\. Acceptance criteria\n\* npm test: S4/);
  assert.equal(planFile().steps[3].subtask, "BIG-20");
  const c = crew("BIG-1");
  assert.equal(c.loop, undefined, "a planned ticket has no ticket-wide loop");
  assert.ok(until(() => !sessions().some((n) => n.includes(c.plan.planner.session ?? "none"))) && c.plan.planner.surface === null, "the Planner's window closed");
  assert.ok(!fs.existsSync(c.plan.planner.worktree), "its worktree went");
  // S1 started: its own loop, branch and worktree from main, one Builder.
  const s1 = c.plan.steps.S1;
  assert.deepEqual(Object.keys(c.plan.steps).sort(), ["S1", "S4"], "two at once, S2 and S3 wait for S1 to merge");
  assert.ok(c.plan.steps.S4.worktree.endsWith("/repos/app-big-1-s4") && fs.existsSync(c.plan.steps.S4.worktree), "each its own worktree");
  assert.deepEqual(c.plan.steps.S4.items.map((i: { key: string; state: string }) => [i.key, i.state]), [["BIG-20", "building"]], "S4's sub-task is the one Jira made");
  assert.equal(s1.branch, "agent/big-1-s1");
  assert.ok(s1.worktree.endsWith("/repos/app-big-1-s1") && fs.existsSync(s1.worktree));
  assert.equal(execFileSync("git", ["-C", s1.worktree, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim(), "agent/big-1-s1");
  assert.equal(execFileSync("git", ["-C", s1.worktree, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), execFileSync("git", ["-C", REPO, "rev-parse", "main"], { encoding: "utf8" }).trim(), "from main");
  assert.deepEqual(s1.items.map((i: { key: string; state: string }) => [i.key, i.state]), [["BIG-11", "building"]]);
  assert.ok(s1.seats.builder.surface, "its Builder's window opened");
  const briefs = path.join(OPS_HOME, "briefs");
  const brief = fs.readdirSync(briefs).map((f) => fs.readFileSync(path.join(briefs, f), "utf8")).find((x) => /Builder for step S1 /.test(x)) ?? assert.fail("no S1 brief");
  assert.match(brief, /You are the Builder for step S1 of BIG-1's plan r2, which Lannon approved: "Step S1" \(sub-task BIG-11\)/);
  assert.match(brief, /S2 \("Step S2"\) waits on it/);
  assert.doesNotMatch(brief, /the ticket's one branch/, "never the ticket-wide Builder's words");
  assert.match(brief, /----- context\.md -----\n## Files that matter\n- src\/app\.ts[\s\S]*Filters are AND\n----- end of context\.md -----/, "the step's Builder carries the ticket's context, whole (gh#291)");
  // hand stays refused; the loop's own commands run on the step's loop.
  assert.match(refused(["agent", "hand", "BIG-12"]), /BIG-12 is step S3 of BIG-1's plan r2: it starts by itself once everything it waits on is done \(S2\)/);
  assert.match(refused(["agent", "done", "BIG-13", "--report", "/x"]), /BIG-13 isn't a step that has started on BIG-1's plan/);
  const lst = ops("agent", "list", "BIG-11");
  assert.equal(lst.loop.branch, "agent/big-1-s1", "ops agent on a step's sub-task reads that step's loop");
  // Nothing else can start: S2 and S3 wait for S1 to merge.
  assert.deepEqual(ops("plan", "next", "BIG-1").started, []);
});

test("one Reviewer for both steps: S1's done opens it, S4's done waits in line, S1's verdict moves it to S4", skip, () => {
  const c0 = crew("BIG-1");
  // Each Builder has committed and written its report, as done requires.
  const ready = (id: string, sub: string) => {
    const wt = c0.plan.steps[id].worktree;
    fs.writeFileSync(path.join(wt, `${id}.txt`), "work\n");
    execFileSync("git", ["-C", wt, "add", "-A"]); execFileSync("git", ["-C", wt, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", `${id} work`]);
    const dir = path.join(OPS_HOME, "drafts", "BIG-1", sub);
    fs.mkdirSync(dir, { recursive: true });
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4000)]); // as report.test.ts makes one
    fs.writeFileSync(path.join(dir, "before.png"), png); fs.writeFileSync(path.join(dir, "after.png"), png);
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify({ title: `${id} done`, outcome: "shipped", summary: `built ${id}`, why: "the plan", changes: [{ where: `${id}.txt`, what: "work" }], checks: [{ name: "npm test", result: "ok", passed: true }], before_after: [{ before: { file: "before.png", caption: "before" }, after: { file: "after.png", caption: "after" } }], notes: [], next: "" }));
    return path.join(dir, "report.json");
  };
  const asSeat = (id: string, role: string) => ({ OPS_SEAT: `seat:BIG-1:${id}:${role}`, OPS_LAUNCH_JIRA: "BIG-1" });
  const d1 = JSON.parse(raw(["agent", "done", "BIG-11", "--report", ready("S1", "BIG-11")], asSeat("S1", "builder")));
  assert.equal(d1.in_review, true, d1.note ?? JSON.stringify(d1));
  const d4 = JSON.parse(raw(["agent", "done", "BIG-20", "--report", ready("S4", "BIG-20")], asSeat("S4", "builder")));
  assert.equal(d4.in_review, true);
  let c = crew("BIG-1");
  assert.equal(c.plan.desk.on, "S1", "the Reviewer is on S1");
  assert.deepEqual(c.plan.desk.line.map((x: { step: string }) => x.step), ["S4"], "S4 waits in line");
  assert.ok(c.plan.steps.S1.seats.reviewer.surface, "S1's Reviewer window is open");
  assert.equal(c.plan.steps.S4.seats.reviewer.surface, null, "no second Reviewer window");
  // S1's verdict: the Reviewer moves to S4; S1's Builder window closes (approved: its slot is free).
  const v = JSON.parse(raw(["agent", "review", "BIG-11", "approve", "--notes", "checked it", "--criterion", "AC-1 pass: npm test ok"], asSeat("S1", "reviewer")));
  assert.equal(v.approved, true);
  c = crew("BIG-1");
  assert.equal(c.plan.desk.on, "S4", "the Reviewer moved to S4");
  assert.deepEqual(c.plan.desk.line, []);
  assert.equal(c.plan.steps.S1.seats.reviewer.surface, null, "S1's Reviewer window closed");
  assert.ok(c.plan.steps.S4.seats.reviewer.surface, "S4's Reviewer window opened");
  assert.equal(c.plan.steps.S1.seats.builder.surface, null, "S1's Builder window closed: approved, slot free");
  assert.ok(c.log.some((e: { text: string }) => e.text === "The Reviewer moves to S4, next in line."));
  // gh#357: S1's why names a risk, so its review is strict on exactly that; S4's names none.
  const briefs = path.join(OPS_HOME, "briefs"), all = fs.readdirSync(briefs).map((f) => fs.readFileSync(path.join(briefs, f), "utf8"));
  const rev = (sub: string) => all.find((x) => x.startsWith(`You are the Reviewer for BIG-1: `) && x.includes(`finished sub-task ${sub}`)) ?? assert.fail(`no Reviewer brief for ${sub}`);
  assert.match(rev("BIG-11"), /\nThis step is risky: writes to Jira outside the app\. Review that risk strictly: read every line of the diff that touches it, and send the work back unless it's plainly safe\.\n/);
  assert.doesNotMatch(rev("BIG-20"), /This step is risky/, "a step with no risk gets the usual review");
});

test("Change on the running plan: S1 keeps going, the Planner is told it's started, nothing new starts", skip, () => {
  const r = ops("plan", "change", "BIG-1", "Drop the saved views step", "--because", "Lannon sent a change");
  assert.equal(r.status, "changes");
  // Its window closed on approve, so the Planner opens again with the change in its brief (an open window would get it in its inbox).
  const briefs = path.join(OPS_HOME, "briefs");
  const brief = fs.readFileSync(path.join(briefs, fs.readdirSync(briefs).sort().at(-1)!), "utf8");
  assert.match(brief, /^You're the Planner for Jira ticket BIG-1/);
  // S2 stacked on S1 once S1 was approved (piece 6), so three have started.
  assert.match(brief, /Lannon sent plan r2 back with a change: "Drop the saved views step" — S1 \(BIG-11\), S4 \(BIG-20\), S2 \(BIG-13\) have already started: keep each exactly as it is in your draft/);
  assert.ok(crew("BIG-1").plan.planner.surface, "its window is open again");
  assert.ok(fs.existsSync(crew("BIG-1").plan.planner.worktree), "the Planner has its read-only worktree back");
  const rewrite = draft({ ...GOOD, steps: [{ ...step("S1", [], "BIG-11"), criteria: ["something else"] }, step("S2", ["S1"], "BIG-13"), step("S4", [], "BIG-20")] });
  assert.match(refused(["plan", "propose", "BIG-1", "--file", rewrite], { OPS_SEAT: "seat:BIG-1:planner" }), /S1 has started: a Change can't rewrite it/);
  assert.equal(crew("BIG-1").plan.steps.S1.items[0].rounds.at(-1).verdict, "approved", "S1 untouched throughout: still its approved round");
  assert.deepEqual(ops("plan", "next", "BIG-1").started, [], "not approved again: nothing new starts");
});

test("AC-5: a small ticket's hand makes today's loop, exactly as before", skip, () => {
  const r = ops("agent", "hand", "SMALL-11", "--by", "task-lead", "--because", "go");
  assert.equal(r.started, true);
  const c = crew("SMALL-1");
  assert.equal(c.plan, undefined, "no plan");
  assert.equal(c.loop.branch, "agent/small-1");
  assert.deepEqual(c.loop.items.map((i: { key: string; state: string }) => [i.key, i.state]), [["SMALL-11", "building"]]);
});

// ── gh#191 (191-1): a plan's key can be one of Mission Control's own GitHub issues ──────────

const jiraCalls = () => { try { return fs.readFileSync(JIRA_LOG, "utf8").split("\n").filter(Boolean); } catch { return []; } };

test("gh#191: ops plan on an issue: show, a refused sub-task, r1, approve and next, and not one Jira call", () => {
  const before = jiraCalls().length;
  // No ticket and no plan yet: show says so, as for a Jira ticket.
  assert.equal(raw(["plan", "show", "gh#191"]).trim(), "gh#191: no plan.");
  assert.match(refused(["plan", "propose", "gh#191", "--file", "/nowhere.json"]), /can't read the draft/);
  ops("create", "Plan first for issues", "--project", "app", "--alias", "gh#191");
  // Its Planner's seat, as ops launch gh#N --plan will make it (191-2): the crew file is GH_191.json.
  fs.mkdirSync(path.join(OPS_HOME, "crew"), { recursive: true });
  fs.writeFileSync(path.join(OPS_HOME, "crew", "GH_191.json"), JSON.stringify({ key: "gh#191", workers: [], log: [], plan: { since: "2026-11-28T20:00:00.000Z", because: "Plan first", planner: { id: "seat:gh#191:planner", worktree: path.join(HOME, "repos", "nowhere-plan"), surface: null, history: [] } } }));
  const f = path.join(OPS_HOME, "drafts", "GH_191", "plan.json");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ ...GOOD, steps: [step("S1", [], "ENTAPPS-1"), step("S2", ["S1"], null)] }));
  assert.match(refused(["plan", "propose", "GH#191", "--file", f], { OPS_SEAT: "seat:gh#191:planner" }), /S1 names ENTAPPS-1, but an issue's steps have no Jira sub-task/);
  fs.writeFileSync(f, JSON.stringify({ ...GOOD, steps: [step("S1", [], null), step("S2", ["S1"], null), step("S3", ["S1"], null)] }));
  const r = JSON.parse(raw(["plan", "propose", "gh#191", "--file", f], { OPS_SEAT: "seat:gh#191:planner" }));
  assert.deepEqual([r.key, r.revision, r.status, r.steps], ["gh#191", 1, "proposed", 3]);
  assert.match(raw(["plan", "show", "gh#191"]), /^gh#191 · plan r1 · proposed\n[^\n]*\n {2}S1 Step S1 · S ~80 lines\n/);
  assert.match(pings().at(-1)!.title, /^The plan for gh#191 waits on you: r1/);
  // Approve (gh#221): S1 alone starts, on its own branch from main in the issue's worktree; S2 and S3 wait for it to merge.
  const a = ops("plan", "approve", "gh#191", "--revision", "1", "--because", "Lannon pressed Approve");
  assert.deepEqual([a.approved, a.started, a.branch], [1, "S1", "issue/191-s1-step-s1"]);
  const p = JSON.parse(fs.readFileSync(path.join(OPS_HOME, "plans", "GH_191.json"), "utf8"));
  assert.deepEqual([p.key, p.status, p.steps.map((x: { subtask: string | null }) => x.subtask)], ["gh#191", "approved", [null, null, null]]);
  const wt = path.join(HOME, "repos", `${path.basename(path.resolve(import.meta.dirname, "../../.."))}-191`); // launchIssue's name for the issue's worktree
  assert.equal(execFileSync("git", ["-C", wt, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim(), "issue/191-s1-step-s1", "its worktree is on S1's branch");
  assert.equal(ops("plan", "next", "gh#191").started, null, "one at a time: nothing else starts while S1 is unmerged");
  assert.equal(crew("GH_191").plan.steps, undefined, "no Jira step loops: the issue's steps are its own");
  assert.match(refused(["plan", "step", "gh#191", "S2", "done", "--summary", "x"]), /S2 hasn't started/);
  assert.equal(ops("plan", "step", "gh#191", "S1", "done", "--summary", "the key rules").step, "S1");
  assert.ok(crew("GH_191").plan.issue.S1.done, "S1 is ready for Lannon's review");
  assert.match(pings().at(-1)!.title, /^gh#191 S1 is ready for your review$/);
  assert.deepEqual(jiraCalls().slice(before), [], "no gh#N reached Jira: not resolveJira, not sub-tasks, not the check");
});
