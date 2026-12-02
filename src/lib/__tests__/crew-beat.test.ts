// The crew's cadence: working agents report a line, closed windows are marked stopped,
// and the live manager hears everything new exactly once.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-crew-"));
const { beatCrew, progressLine } = await import("../crew-beat.ts");
const { addWorker, log } = await import("../crew.ts");
import type { Crew, Worker } from "../crew.ts";

const fresh = (): Crew => ({ key: "ENTAPPS-99", workers: [], log: [] });
const worker = (c: Crew, over: Partial<Worker> = {}) => {
  const w = addWorker(c, { role: "worker", subtask: "ENTAPPS-143", ticketId: "119", state: "working", branch: "agent/x", worktree: "/tmp/x", repo: "/tmp", base: "abc", surface: "wezterm:9", ...over });
  w.started = "2026-10-20T10:00:00.000Z";
  return w;
};

test("a progress line names the agent, the sub-task, its commits and its last words", () => {
  const c = fresh(); const w = worker(c);
  const line = progressLine(w, "x", { commits: () => ["add the check", "test it", "fix lint"], said: () => "Running the tests now." });
  assert.equal(line, 'Agent 1 on ENTAPPS-143: 3 new commits ("add the check", "test it", …); last said: "Running the tests now."');
  assert.equal(progressLine(w, "x", { commits: () => [], said: () => null }), null, "nothing happened: no line");
});

test("a beat logs progress, and the live manager is told once", () => {
  const c = fresh(); worker(c);
  const told: string[] = [];
  const io = { alive: () => true, progress: () => "Agent 1 on ENTAPPS-143: last said: \"halfway\"", manager: () => "wezterm:5", tell: (_s: string, t: string) => { told.push(t); return true; }, at: "2026-10-20T10:10:00.000Z" };
  const b = beatCrew(c, io);
  assert.deepEqual(b.lines, ['Agent 1 on ENTAPPS-143: last said: "halfway"']);
  assert.equal(told.length, 1);
  // pin the logged line's time to the beat's, so "told since" doesn't depend on today's clock
  for (const e of c.log) e.ts = "2026-10-20T10:10:00.000Z";
  assert.match(told[0], /^Crew update for ENTAPPS-99 \(via Mission Control's heartbeat, not Lannon\), 1 line: - \[From Agent 1 · worker on ENTAPPS-143\] Agent 1 on ENTAPPS-143/);
  // next beat, nothing new: no line and nothing told
  const again = beatCrew(c, { ...io, progress: () => null, at: "2026-10-20T10:20:00.000Z" });
  assert.deepEqual(again.lines, []);
  assert.equal(told.length, 1);
});

test("reports the agents made themselves reach the manager on the next beat", () => {
  const c = fresh(); const w = worker(c, { state: "needs-you" });
  c.told = "2026-10-20T10:00:00.000Z";
  log(c, "Agent 1 needs you: \"which wording?\"", w);
  c.log.at(-1)!.ts = "2026-10-20T10:05:00.000Z"; // after the manager was last told
  const told: string[] = [];
  beatCrew(c, { alive: () => true, progress: () => "never asked: needs-you isn't a progress state", manager: () => "wezterm:5", tell: (_s, t) => { told.push(t); return true; } });
  assert.equal(told.length, 1);
  assert.match(told[0], /needs you: "which wording\?"/);
  assert.doesNotMatch(told[0], /never asked/);
});

test("an agent whose window closed is marked stopped, and its branch is named", () => {
  const c = fresh(); const w = worker(c);
  const b = beatCrew(c, { alive: () => false, progress: () => null, manager: () => null, tell: () => true });
  assert.equal(w.state, "stopped");
  assert.match(b.lines[0], /window closed before it finished ENTAPPS-143.*agent\/x/);
});

test("with no manager open, nothing is told and the backlog waits for it", () => {
  const c = fresh(); worker(c);
  const b = beatCrew(c, { alive: () => true, progress: () => "Agent 1 on ENTAPPS-143: last said: \"x\"", manager: () => null, tell: () => true });
  assert.equal(b.told, false);
  assert.equal(c.told, undefined, "the manager hears it all when it next opens a window");
});

test("a question the manager missed is delivered on the next beat, then cleared", () => {
  const c = fresh(); c.pendingAsk = ["From Mission Control (not Lannon): Agent 1 closed ENTAPPS-124. What's next?"];
  const told: string[] = [];
  beatCrew(c, { alive: () => true, progress: () => null, manager: () => "wezterm:5", tell: (_s, t) => { told.push(t); return true; } });
  assert.match(told[0], /What's next\?/);
  assert.equal(c.pendingAsk, undefined);
  // no manager open: it waits
  const d = fresh(); d.pendingAsk = ["q"];
  beatCrew(d, { alive: () => true, progress: () => null, manager: () => null, tell: () => true });
  assert.deepEqual(d.pendingAsk, ["q"]);
});

test("a session the manager is following brings its new reply to the manager, once", () => {
  const c = fresh(); c.following = [{ segmentId: "s_main", ticketId: "119", since: "2026-10-20T04:51:00.000Z" }];
  const told: string[] = [];
  let reply: { text: string; ts: string } | null = { text: "Here's the draft. All NDAs or Hadrian paper only?", ts: "2026-10-20T04:52:00.000Z" };
  const io = { alive: () => true, progress: () => null, manager: () => "wezterm:5", tell: (_s: string, t: string) => { told.push(t); return true; }, reply: () => reply };
  beatCrew(c, io);
  assert.equal(told.length, 1);
  assert.match(told[0], /^\[From session \[s_main\] · via Mission Control's heartbeat, not Lannon\] It replied: "Here's the draft/);
  assert.equal(c.following![0].since, "2026-10-20T04:52:00.000Z", "it won't be told the same reply twice");
  reply = null;
  beatCrew(c, io);
  assert.equal(told.length, 1);
});

test("a follow on an agent's own window is dropped, so a manager never hears its own replies back", () => {
  const c = fresh(); c.following = [{ segmentId: "s_mgr", ticketId: "151", since: "2026-10-20T04:51:00.000Z" }, { segmentId: "s_main", ticketId: "119", since: "2026-10-20T04:51:00.000Z" }];
  const told: string[] = [];
  const io = { alive: () => true, progress: () => null, manager: () => "wezterm:5", tell: (_s: string, t: string) => { told.push(t); return true; }, reply: (_t: string, seg: string) => ({ text: `reply from ${seg}`, ts: "2026-10-20T04:52:00.000Z" }), isAgent: (_t: string, seg: string) => seg === "s_mgr" };
  beatCrew(c, io);
  assert.deepEqual(c.following!.map((f) => f.segmentId), ["s_main"]);
  assert.equal(told.length, 1);
  assert.match(told[0], /reply from s_main/);
});

test("the sweep closes every window with nothing left to do, and nothing else", () => {
  const c = fresh();
  const merged = worker(c, { state: "merged", surface: "wezterm:1" });
  const done = worker(c, { state: "closed", surface: "wezterm:2" });
  const reviewed = addWorker(c, { role: "reviewer", subtask: "ENTAPPS-143", ticketId: "119", for: merged.id, state: "finished", branch: "b", worktree: "/tmp/x", repo: "/tmp", base: "a", surface: "wezterm:3" });
  const busy = worker(c, { state: "working", surface: "wezterm:4" });
  const fixing = worker(c, { state: "changes", surface: "wezterm:5" });
  const asking = worker(c, { state: "needs-you", surface: "wezterm:6" });
  const closed: string[] = [];
  const b = beatCrew(c, { alive: () => true, progress: () => null, manager: () => null, tell: () => true, close: (s) => { closed.push(s); return true; } });
  assert.deepEqual(closed.sort(), ["wezterm:1", "wezterm:2", "wezterm:3"]);
  assert.deepEqual(b.closed.sort(), [merged.name, done.name, reviewed.name].sort());
  for (const w of [busy, fixing, asking]) assert.notEqual(w.state, "stopped");
});

test("a reviewer waiting on a resubmission keeps its window, then retires after 45 minutes", () => {
  const c = fresh();
  const w = worker(c, { state: "changes", surface: "wezterm:5" });
  const r = addWorker(c, { role: "reviewer", subtask: "ENTAPPS-143", ticketId: "119", for: w.id, state: "working", branch: "b", worktree: "/tmp/x", repo: "/tmp", base: "a", surface: "wezterm:7" });
  r.updated = "2026-10-20T10:00:00.000Z";
  const closed: string[] = [];
  const io = { alive: () => true, progress: () => null, manager: () => null, tell: () => true, close: (s: string) => { closed.push(s); return true; } };
  beatCrew(c, { ...io, at: "2026-10-20T10:30:00.000Z" });
  assert.deepEqual(closed, [], "30 minutes in: still waiting for the second round");
  assert.equal(r.state, "working");
  beatCrew(c, { ...io, at: "2026-10-20T10:50:00.000Z" });
  assert.deepEqual(closed, ["wezterm:7"]);
  assert.equal(r.state, "finished");
  assert.equal(w.state, "changes", "the worker keeps fixing; a new reviewer starts when it resubmits");
});

test("each line in an update names its sender, so two agents never blur together", async () => {
  const { senderOf } = await import("../crew-beat.ts");
  const c = fresh(); const w = worker(c);
  const r = addWorker(c, { role: "reviewer", subtask: "ENTAPPS-143", ticketId: "119", for: w.id, state: "working", branch: "b", worktree: "/tmp/x", repo: "/tmp", base: "a", surface: null });
  assert.equal(senderOf(c, { worker: w.id, subtask: "ENTAPPS-143", text: "x" }), "Agent 1 · worker on ENTAPPS-143");
  assert.equal(senderOf(c, { worker: r.id, subtask: "ENTAPPS-143", text: "x" }), "Agent 2 · reviewer of Agent 1 on ENTAPPS-143");
  assert.equal(senderOf(c, { text: "Lannon told ENTAPPS-99-B: \"go\"" }), "Lannon");
  assert.equal(senderOf(c, { text: "The manager moved ENTAPPS-124…" }), "you (the task lead)");
  const told: string[] = [];
  log(c, "Agent 1 finished ENTAPPS-143", w); log(c, "Agent 2 approved Agent 1's work", r);
  beatCrew(c, { alive: () => true, progress: () => null, manager: () => "wezterm:5", tell: (_s, t) => { told.push(t); return true; } });
  assert.match(told[0], /- \[From Agent 1 · worker on ENTAPPS-143\] Agent 1 finished ENTAPPS-143 - \[From Agent 2 · reviewer of Agent 1 on ENTAPPS-143\] Agent 2 approved/);
});

test("the task lead's own lines, old wording or new, are told back to it as its own", async () => {
  const { senderOf } = await import("../crew-beat.ts");
  const c = { key: "ENTAPPS-1", workers: [], log: [] } as unknown as Parameters<typeof senderOf>[0];
  assert.equal(senderOf(c, { text: "The manager moved ENTAPPS-124 from To Do to Done in Jira" }), "you (the task lead)");
  assert.equal(senderOf(c, { text: "The task lead moved ENTAPPS-124 from To Do to Done in Jira" }), "you (the task lead)");
});

test("beatAllCrews: one crew whose fetch can't authenticate is logged; the crews before and after it still beat (gh#120)", async () => {
  const { beatAllCrews } = await import("../crew-beat.ts");
  const { saveCrew } = await import("../crew.ts");
  for (const k of ["G-1", "G-2", "G-3"]) saveCrew({ key: k, workers: [], log: [] });
  const fetch = "git -C /Users/x/repos/ap-gatekeeper-g-2 fetch --quiet origin main";
  const beaten: string[] = [], logged: string[] = [];
  let got: ReturnType<typeof beatAllCrews> = [];
  assert.doesNotThrow(() => {
    got = beatAllCrews({
      open: new Set(),
      beat: (c) => {
        if (c.key === "G-2") throw new Error(`Command failed: ${fetch}\nfatal: could not read Username for 'https://github.com': Device not configured\n`);
        beaten.push(c.key);
        return { key: c.key, lines: [], told: false, closed: [] };
      },
      report: (c, file, e) => logged.push(`${c?.key ?? file}: ${(e as Error).message.split("\n")[0]}`),
    });
  });
  assert.deepEqual(beaten.filter((k) => k.startsWith("G-")), ["G-1", "G-3"]);
  assert.deepEqual(got.map((b) => b.key).filter((k) => k.startsWith("G-")), ["G-1", "G-3"]);
  assert.deepEqual(logged, [`G-2: Command failed: ${fetch}`], "logged once, with the crew and the command");
});

test("a fetch GitHub refused tells the task lead once a day; any other failure is only logged", async () => {
  const { reportFailure } = await import("../crew-beat.ts");
  const { post, unread } = await import("../inbox.ts");
  const c: Crew = { key: "G-4", workers: [], log: [], loop: { worktree: "/Users/x/repos/ap-gatekeeper-g-4" } as Crew["loop"] };
  const auth = new Error("Command failed: git -C /Users/x/repos/ap-gatekeeper-g-4 fetch --quiet origin main\nfatal: could not read Username for 'https://github.com': Device not configured\n");
  const errors: string[] = [];
  const io = (at: string) => ({ error: (s: string) => errors.push(s), post, at });
  reportFailure(c, "G-4", auth, io("2026-11-18T20:52:00.000Z"));
  reportFailure(c, "G-4", auth, io("2026-11-18T21:02:00.000Z"));
  assert.equal(errors.length, 2, "the log line is once per beat");
  assert.equal(errors[0], "[crew G-4] beat failed: git -C /Users/x/repos/ap-gatekeeper-g-4 fetch --quiet origin main: fatal: could not read Username for 'https://github.com': Device not configured");
  const told = unread("G-4.task-lead");
  assert.equal(told.length, 1, "the task lead hears it once that day");
  assert.match(told[0].text, /can't reach GitHub from \/Users\/x\/repos\/ap-gatekeeper-g-4: fatal: could not read Username for 'https:\/\/github\.com': Device not configured/);
  reportFailure(c, "G-4", auth, io("2026-11-19T09:00:00.000Z"));
  assert.equal(unread("G-4.task-lead").length, 2, "and again the next day, if it's still failing");
  reportFailure({ ...c, key: "G-5" }, "G-5", new Error("Command failed: gh pr view 3\nHTTP 502"), io("2026-11-18T20:52:00.000Z"));
  assert.equal(unread("G-5.task-lead").length, 0, "not an authentication failure: logged, not told");
  assert.match(errors.at(-1)!, /^\[crew G-5\] beat failed: gh pr view 3: HTTP 502$/);
});

test("gh#171 on the per-agent path: a worker's question past its --by goes with its default, once; a must-ask stays needs-you", async () => {
  const { parseAsk } = await import("../ask.ts");
  type Ask = import("../ask.ts").Ask;
  const c = fresh();
  const ask = parseAsk({ question: "Which wording?", options: "Short | Long", recommend: "a", because: "it fits", default: "a", by: "2026-10-20T12:00:00.000Z", from: "Agent 1" }, "q_w1", "2026-10-20T10:00:00.000Z") as Ask;
  const must = parseAsk({ question: "Email the customer?", options: "Yes | No", recommend: "b", because: "not ours", mustAsk: true, from: "Agent 2" }, "q_w2", "2026-10-20T10:00:00.000Z") as Ask;
  const w = worker(c, { state: "needs-you", question: ask.question, ask });
  const m = worker(c, { state: "needs-you", question: must.question, ask: must, subtask: "ENTAPPS-144" });
  const told: string[] = [], decided: { id: string; by: string; answer: string }[] = [], seen: string[] = [];
  const io = { alive: () => true, progress: () => null, manager: () => null, tell: (_s: string, t: string) => { told.push(t); return true; }, decide: (d: { id: string; by: string; answer: string }) => decided.push(d), answered: (s: string) => seen.push(s) };
  beatCrew(c, { ...io, at: "2026-10-20T11:59:00.000Z" });
  assert.deepEqual([decided.length, w.state], [0, "needs-you"]);
  beatCrew(c, { ...io, at: "2026-10-20T12:00:00.000Z" });
  beatCrew(c, { ...io, at: "2026-10-20T13:00:00.000Z" });
  assert.deepEqual(decided.map((d) => [d.id, d.by, d.answer]), [["q_w1", "default", "(a) Short"]]);
  assert.deepEqual([w.state, w.question, w.ask, seen], ["working", undefined, undefined, ["ENTAPPS-143"]]);
  assert.equal(told.filter((t) => /No answer from Lannon by 5:00am: going with \(a\) Short\./.test(t)).length, 1, "heard once, in his time");
  assert.deepEqual([m.state, m.ask?.id], ["needs-you", "q_w2"], "a must-ask never defaults");
});

test("the merge watch (2 Dec): only a ticket whose open PR merged or closed is beaten, at once; open PRs cost one look each", async () => {
  const { beatMerges } = await import("../crew-beat.ts");
  const { saveCrew } = await import("../crew.ts");
  const { newLoop } = await import("../build-loop.ts");
  const withPr = (key: string, n: number) => {
    const loop = newLoop(key, { repo: "/r", worktree: `/r-${key.toLowerCase()}`, base: "abc" });
    loop.items.push({ key: `${key}-SUB`, state: "pr-open", queued: "x", updated: "x", rounds: [], pr: { number: n, url: `u${n}` } } as never);
    saveCrew({ key, workers: [], log: [], loop });
  };
  withPr("M-1", 1); withPr("M-2", 2); saveCrew({ key: "M-3", workers: [], log: [] });
  const asked: number[] = [], beaten: string[] = [];
  const got = beatMerges({
    open: new Set(), slug: () => "org/repo",
    state: (_s, n) => { asked.push(n); return { state: n === 2 ? "merged" : "open", mergedAt: null }; },
    beat: (c) => { beaten.push(c.key); return { key: c.key, lines: [], told: false, closed: [], loop: { merged: [`${c.key}-SUB`], started: [] } }; },
  });
  assert.deepEqual([asked.sort(), beaten, got.map((b) => b.key)], [[1, 2], ["M-2"], ["M-2"]]);
});
