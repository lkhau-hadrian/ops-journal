// gh#443, the pure parts: a session's transcript where claude --resume from a cwd looks, copied
// there without touching the original; its last report; a wake whose conversation can't be reached
// opens fresh and says so; a new window watched for 30 s; an approved Builder with a PR opened by hand.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wake-reach-")));
process.env.HOME = HOME; // CLAUDE_PROJECTS is read from it on import
const { carryTranscript, lastReport, projectDirOf, transcriptFrom } = await import("../harvest.ts");
const { windowHolds } = await import("../seat-panes.ts");
const { wake, wakeFailed } = await import("../loop-cli.ts");
const { newLoop } = await import("../build-loop.ts");
const { settleBuilder } = await import("../plan-desk.ts");
type C = Parameters<typeof wake>[0];

const OLD = path.join(HOME, "repos", "lms-entapps-746-s1"), NEW = path.join(HOME, "repos", "litt-entapps-746-s1");
for (const d of [OLD, NEW]) fs.mkdirSync(d, { recursive: true });
const line = (x: object) => JSON.stringify(x) + "\n";
const SAID = line({ type: "user", timestamp: "2026-11-30T10:00:00.000Z", message: { role: "user", content: "build the seed" } })
  + line({ type: "assistant", timestamp: "2026-11-30T10:01:00.000Z", requestId: "r1", message: { role: "assistant", content: [{ type: "text", text: "First pass." }], usage: {} } })
  + line({ type: "assistant", timestamp: "2026-11-30T10:05:00.000Z", requestId: "r2", message: { role: "assistant", content: [{ type: "text", text: "S1 is half done: the users table is next." }, { type: "tool_use", name: "Bash", input: { command: "ls" } }], usage: {} } });

test("a cwd's project folder is Claude's: its real path, every character but a letter or digit as -", () => {
  assert.equal(path.basename(projectDirOf("/Users/lannon.khau/repos/lms-training_dashboard")), "-Users-lannon-khau-repos-lms-training-dashboard");
  assert.equal(path.dirname(projectDirOf(NEW)), path.join(HOME, ".claude", "projects"));
});

test("carryTranscript copies a session into the new cwd's folder, with its side folder; the original stays, and a second carry is a no-op", () => {
  const dir = projectDirOf(OLD), from = path.join(dir, "b810725c.jsonl");
  fs.mkdirSync(path.join(dir, "b810725c", "subagents"), { recursive: true });
  fs.writeFileSync(from, SAID);
  fs.writeFileSync(path.join(dir, "b810725c", "subagents", "a.jsonl"), "{}\n");
  assert.equal(transcriptFrom(NEW, "b810725c"), null, "before: a resume from the new worktree finds nothing (746's S1)");
  const r = carryTranscript("b810725c", NEW);
  assert.deepEqual(r, { from, to: path.join(projectDirOf(NEW), "b810725c.jsonl") });
  assert.equal(transcriptFrom(NEW, "b810725c"), path.join(projectDirOf(NEW), "b810725c.jsonl"));
  assert.equal(fs.readFileSync(transcriptFrom(NEW, "b810725c")!, "utf8"), SAID);
  assert.ok(fs.existsSync(path.join(projectDirOf(NEW), "b810725c", "subagents", "a.jsonl")), "its subagents come too");
  assert.equal(fs.readFileSync(from, "utf8"), SAID, "never moved or changed");
  assert.equal(carryTranscript("b810725c", NEW), "there");
  assert.equal(carryTranscript("no-such-session", NEW), null);
});

test("lastReport is the conversation's newest assistant words, cut from the front past max", () => {
  const f = path.join(projectDirOf(OLD), "b810725c.jsonl");
  assert.equal(lastReport(f), "S1 is half done: the users table is next.");
  assert.equal(lastReport(f, 10), "…e is next.");
  const none = path.join(HOME, "none.jsonl");
  fs.writeFileSync(none, line({ type: "user", timestamp: "2026-11-30T10:00:00.000Z", message: { role: "user", content: "hi" } }));
  assert.equal(lastReport(none), null);
});

// ── a wake whose conversation can't be reached from its window's folder ─────────────────────────
const crew = (): C => ({ key: "ENTAPPS-746", workers: [], log: [], loop: newLoop("ENTAPPS-746", { repo: "/r", worktree: NEW, base: "a" }, "S1") });
const item = { key: "ENTAPPS-818", state: "building" as const, queued: "2026-11-30T10:00:00.000Z", updated: "2026-11-30T10:00:00.000Z", rounds: [] };
const ioOf = (o: { report?: { file: string | null; text: string | null } | null; spawn?: string }) => {
  const briefs: (string | undefined)[] = [];
  return { briefs, io: {
    spawn: () => o.spawn ?? "tmux:mc-1-s_new", alive: () => false, close: () => {}, brief: (_r: string, _i: unknown, note?: string) => { briefs.push(note); return "brief"; },
    openPr: () => ({ number: 1, url: "" }), baseOnMain: () => ({ ok: true, basedOn: null }), ping: () => {}, nudge: () => {},
    tell: () => true, resume: () => null, lastReport: () => o.report ?? null,
  } };
};

test("a session the folder can't reach opens fresh with its last report in the brief, and the log says so", () => {
  const c = crew(), { io, briefs } = ioOf({ report: { file: "/x/b810725c.jsonl", text: "S1 is half done." } });
  c.loop.seats.builder.session = "b810725c-aaaa";
  assert.equal(wake(c, "builder", item, io, "carry on"), "tmux:mc-1-s_new");
  assert.equal(briefs[0], "carry on\n\nYour earlier conversation (b810725c) couldn't be resumed from this folder; its transcript is /x/b810725c.jsonl. Its last report, to carry on from:\n\nS1 is half done.");
  assert.equal(c.loop.seats.builder.session, undefined);
  assert.deepEqual(c.log.map((e) => e.text), ["The builder's conversation b810725c can't be resumed from its window's folder (its transcript is /x/b810725c.jsonl): a new window opened for ENTAPPS-818 with its brief and that conversation's last report."]);
});

test("a session with no transcript anywhere says so; one the folder reaches (the desk held it) logs nothing", () => {
  const gone = crew(), a = ioOf({ report: { file: null, text: null } });
  gone.loop.seats.builder.session = "dead0000";
  wake(gone, "builder", item, a.io);
  assert.equal(a.briefs[0], undefined, "the brief alone");
  assert.match(gone.log[0].text, /^The builder's conversation dead0000 has no transcript on this machine: a new window opened for ENTAPPS-818 with its brief\.$/);
  const held = crew(), b = ioOf({ report: null, spawn: "" });
  held.loop.seats.reviewer.session = "rev00000";
  wake(held, "reviewer", item, b.io, "look");
  assert.deepEqual(held.log, [], "a Reviewer waiting in line isn't a lost conversation");
  assert.equal(b.briefs[0], "look");
});

// ── a window watched for 30 s after a wake ───────────────────────────────────────────────────────
const BOX = "──────────\n❯ \n──────────";
const seq = (...looks: ({ command: string; screen: string | null } | null)[]) => { let i = 0; return () => looks[Math.min(i++, looks.length - 1)]; };
const noWait = () => {};

test("windowHolds: up when its box shows; failed when it closes or its Claude exits to the shell; a slow start isn't a failure", () => {
  assert.equal(windowHolds("s", seq({ command: "zsh", screen: "" }, { command: "claude", screen: "" }, { command: "claude", screen: BOX }), 30_000, noWait), null);
  assert.equal(windowHolds("s", seq({ command: "claude", screen: "" }, null), 30_000, noWait), "its window closed within 1 s of opening");
  assert.equal(windowHolds("s", seq({ command: "claude", screen: "" }, { command: "-zsh", screen: "$ " }), 30_000, noWait), "its Claude exited to the shell within 1 s of opening");
  assert.equal(windowHolds("s", seq({ command: "zsh", screen: "No conversation found\n$ " }), 2_000, noWait), "its Claude never came up in 2 s: the window sits at its shell");
  assert.equal(windowHolds("s", seq({ command: "npm", screen: "installing" }), 2_000, noWait), null, "still starting at the end");
  assert.equal(windowHolds("wezterm:4", seq({ command: "", screen: "" }), 1_000, noWait), null, "a WezTerm pane can't tell its command: only gone fails");
});

test("wakeFailed: a window that didn't hold is let go, and the log says the wake failed; a told window or one waiting in line isn't checked", () => {
  const c = crew();
  c.loop.seats.builder.surface = "tmux:mc-1-s_new";
  assert.equal(wakeFailed(c, "builder", item, "tmux:mc-1-s_new", false, { holds: () => "x" }), null, "only told: nothing opened");
  assert.equal(wakeFailed(c, "builder", item, "", true, { holds: () => "x" }), null, "waits in line for the Reviewer");
  assert.equal(wakeFailed(c, "builder", item, "tmux:mc-1-s_new", true, { holds: () => null }), null);
  assert.equal(wakeFailed(c, "builder", item, "tmux:mc-1-s_new", true, { holds: () => "its window closed within 2 s of opening" }), "its window closed within 2 s of opening");
  assert.equal(c.loop.seats.builder.surface, null);
  assert.deepEqual(c.log.map((e) => e.text), ["The builder's wake for ENTAPPS-818 failed: its window closed within 2 s of opening."]);
});

// ── an approved Builder after a command (agent.ts settleStep) ───────────────────────────────────
test("settleBuilder: a PR opened by hand on the branch is recorded and the window stays; with none, the window closes", () => {
  const planned = () => {
    const l = newLoop("ENTAPPS-746", { repo: "/r", worktree: NEW, base: "a" }, "S1");
    l.items.push({ ...item, state: "in review", rounds: [{ n: 1, at: "2026-11-30T11:00:00.000Z", verdict: "approved" }] });
    l.seats.builder.surface = "tmux:mc-1-s_b";
    return { key: "ENTAPPS-746", workers: [], log: [], plan: { since: "", because: "", steps: { S1: l } } } as unknown as Parameters<typeof settleBuilder>[0];
  };
  const closed: string[] = [];
  const a = planned();
  assert.equal(settleBuilder(a, "S1", () => ({ number: 213, url: "https://github.com/o/litt/pull/213" }), (s) => closed.push(s)), "recorded");
  const s1 = a.plan.steps!.S1;
  assert.deepEqual([s1.items[0].state, s1.items[0].pr, s1.seats.builder.surface, closed], ["pr-open", { number: 213, url: "https://github.com/o/litt/pull/213" }, "tmux:mc-1-s_b", []]);
  assert.match(a.log[0].text, /^ENTAPPS-818's PR #213 is open on agent\/entapps-746-s1 but was never recorded \(opened by hand\): it is now/);
  const b = planned();
  assert.equal(settleBuilder(b, "S1", () => null, (s) => closed.push(s)), "closed");
  assert.deepEqual([b.plan.steps!.S1.seats.builder.surface, closed], [null, ["tmux:mc-1-s_b"]]);
  assert.equal(settleBuilder(b, "S1", () => { throw new Error("not asked"); }, () => {}), null, "no window: nothing to do, GitHub not asked");
});
