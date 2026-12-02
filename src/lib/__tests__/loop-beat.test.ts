// The loop's watcher: GitHub says merged → the item leaves → the branch resets while free →
// the next item starts → the Builder wakes; a closed window is noted; the task lead hears
// what's new once. GitHub, git and the windows are stood in for.
import assert from "node:assert/strict";
import test from "node:test";
import { beatLoop, branchFree, type LoopIo } from "../loop-beat.ts";
import { ask, done, hand, merge, review, tell } from "../loop-cli.ts";
import { newLoop, type Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import { parsePrs } from "../prs.ts";
import { parseAsk, type Ask } from "../ask.ts";

/** A question as the Builder asks it, at `asked`, with its default due at `by` (or a must-ask). */
const q = (question: string, asked: string, more: Partial<Parameters<typeof parseAsk>[0]> = {}) => parseAsk({ question, options: "Clamp | Equal height", recommend: "b", because: "fewer jumps", default: "b", by: "2026-10-30T12:00:00.000Z", from: "the Builder", ...more }, "q_7", asked) as Ask;

type C = Crew & { loop: Loop };
const fresh = (): C => ({ key: "ENTAPPS-221", workers: [], log: [], loop: newLoop("ENTAPPS-221", { repo: "/repos/litt", worktree: "/repos/litt-entapps-221", base: "abc" }) });

function world(prs: Record<number, { state: "open" | "merged" | "closed"; mergedAt: string | null } | null> = {}) {
  const open = new Set<string>(); let n = 0;
  const events: string[] = [], told: string[] = [], spawned: string[] = [];
  const pings: Parameters<LoopIo["ping"]>[0][] = [];
  const io: LoopIo = {
    spawn: (role, _b, title) => { const s = `wezterm:${++n}`; open.add(s); spawned.push(`${role}: ${title}`); return s; },
    tell: (s, text) => { if (!open.has(s)) return false; told.push(text); return true; },
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) open.delete(s); },
    brief: (role, item) => `${role} brief ${item.key}`,
    openPr: () => ({ number: 91, url: "u" }),
    baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: (p) => { pings.push(p); events.push(`ping ${p.kind} ${p.subtask}`); },
    nudge: (w) => events.push(`nudge: ${w.slice(0, 60)}`),
    prState: (num) => prs[num] ?? null,
    reset: (sub, merged, held) => { events.push(`reset ${sub} merged=${merged} held=${held}`); return { tag: merged ? null : `ops/ENTAPPS-221/${sub}/20261027`, leftovers: false }; },
    progress: () => null,
    lead: () => "wezterm:lead",
    at: "2026-10-27T14:00:00.000Z",
  };
  open.add("wezterm:lead");
  return { io, open, events, told, spawned, prs, pings };
}

/** A-1 through to pr-open on PR #91, A-2 queued behind it. */
function toPrOpen(c: C, io: LoopIo) {
  hand(c, "A-1", { lead: false }, io); hand(c, "A-2", { lead: false }, io);
  done(c, "A-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, io);
  review(c, "A-1", "approve", "ok", io);
  merge(c, "A-1", { lead: false }, { title: "t", body: "b" }, io);
}

test("an open PR: nothing happens; GitHub unreachable: nothing happens, ask again next beat", () => {
  const c = fresh(); const w = world({ 91: { state: "open", mergedAt: null } });
  toPrOpen(c, w.io);
  c.told = "2026-10-27T13:59:00.000Z"; for (const e of c.log) e.ts = "2026-10-27T13:00:00.000Z";
  const b = beatLoop(c, w.io);
  assert.deepEqual([b.merged, b.started, c.loop.items[0].state, c.loop.items[1].state], [[], [], "pr-open", "queued"]);
  assert.equal(w.events.filter((e) => e.startsWith("reset")).length, 0);
  w.prs[91] = null;
  assert.deepEqual(beatLoop(c, w.io).merged, []);
  assert.equal(branchFree(c.loop), false);
});

test("GitHub says merged: item merged → reset with the branch free → A-2 starts from main → the Builder wakes → the Reviewer's window closes", () => {
  const c = fresh(); const w = world({ 91: { state: "merged", mergedAt: "2026-10-27T13:45:00.000Z" } });
  toPrOpen(c, w.io);
  const reviewerWin = c.loop.seats.reviewer.surface!;
  const b = beatLoop(c, w.io);
  assert.deepEqual([b.merged, b.started], [["A-1"], ["A-2"]]);
  assert.deepEqual([c.loop.items[0].state, c.loop.items[0].pr?.merged, c.loop.items[1].state], ["merged", "2026-10-27T13:45:00.000Z", "building"]);
  assert.deepEqual(w.events.filter((e) => e.startsWith("reset")), ["reset A-1 merged=true held=null"], "the reset ran once, with the branch free");
  assert.equal(w.open.has(reviewerWin), false);
  assert.equal(w.open.has(c.loop.seats.builder.surface!), true, "the Builder's window stays and is told about A-2");
  assert.match(c.log.map((e) => e.text).join("\n"), /PR #91 for A-1 merged[\s\S]*A-2 is next on the branch, from main/);
  // told once, with the merge and the next item, and not again when nothing new happens
  assert.equal(b.told, true);
  assert.match(w.told.at(-1)!, /^Loop update for ENTAPPS-221 [^]*merged[^]*A-2 is next/);
  assert.equal(beatLoop(c, { ...w.io, at: "2026-10-27T14:10:00.000Z" }).told, false);
});

test("a PR closed on GitHub without merging takes the same tail as a merge: item closed, commits tagged by the reset, next item building, the Builder woke, the Reviewer's window closed", () => {
  const c = fresh(); const w = world({ 91: { state: "closed", mergedAt: null } });
  toPrOpen(c, w.io);
  const reviewerWin = c.loop.seats.reviewer.surface!;
  const toldBefore = w.told.length;
  const b = beatLoop(c, w.io);
  assert.deepEqual([b.merged, b.started, c.loop.items[0].state, c.loop.items[1].state], [[], ["A-2"], "closed", "building"]);
  assert.deepEqual(w.events.filter((e) => e.startsWith("reset")), ["reset A-1 merged=false held=null"]);
  assert.match(c.log.map((e) => e.text).join("\n"), /closed on GitHub without merging[^]*A-1's commits were kept under tag ops\/ENTAPPS-221\/A-1\/20261027[^]*A-2 is next on the branch, from main/);
  assert.equal(w.open.has(reviewerWin), false, "the Reviewer's window closed");
  assert.equal(c.loop.seats.reviewer.session, undefined, "and its session is dropped: the next item's review is a real second look");
  assert.ok(w.told.slice(toldBefore).some((t) => t === "builder brief A-2" || /A-2/.test(t)) || w.spawned.some((s) => /A-2/.test(s)) || w.open.has(c.loop.seats.builder.surface!), "the Builder woke on A-2");
});

test("a seat resumes its own conversation when its window is gone; only a seat with no session (or a gone one) starts fresh with a brief", () => {
  const c = fresh(); const w = world();
  const resumed: string[] = [];
  const io: LoopIo = { ...w.io, resume: (role, session, title) => (session === "gone" ? null : (resumed.push(`${role} ${session} ${title}`), w.open.add("wezterm:resumed"), "wezterm:resumed")) };
  hand(c, "A-1", { lead: false }, io);
  assert.deepEqual([w.spawned.length, resumed.length], [1, 0], "first wake: no session yet, so a fresh brief");
  // the SessionStart hook bound the Builder's window: its session is known now
  c.loop.seats.builder.session = "sess-builder-1";
  w.open.delete(c.loop.seats.builder.surface!); // the window closes mid-item
  beatLoop(c, io);
  assert.equal(c.loop.seats.builder.surface, null);
  done(c, "A-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, io);
  review(c, "A-1", "changes", "a note", io);
  assert.deepEqual([resumed, w.spawned.length, c.loop.seats.builder.surface], [["builder sess-builder-1 ENTAPPS-221 · builder · A-1"], 2, "wezterm:resumed"], "the same conversation came back: no new builder brief (the one new spawn is the Reviewer's)");
  assert.equal(c.loop.seats.builder.session, "sess-builder-1");
  assert.match(c.loop.seats.builder.history.at(-1)!.what, /resumed its conversation for A-1/);
  // a session that no longer exists: fresh brief, and the stale id is dropped
  c.loop.seats.builder.session = "gone"; w.open.delete("wezterm:resumed");
  done(c, "A-1", { summary: "s2", tests: "t", report: "/r2", outcome: "shipped" }, io);
  review(c, "A-1", "changes", "another note", io);
  assert.deepEqual([c.loop.seats.builder.session, w.spawned.length], [undefined, 3]);
});

test("a seat whose window closed mid-item: noted in the log, the item stays on the branch, the seat wakes on the next command", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  w.open.delete(c.loop.seats.builder.surface!);
  const b = beatLoop(c, w.io);
  assert.match(b.lines[0], /The builder's window closed while A-1 was building\. Its work is on the branch/);
  assert.deepEqual([c.loop.items[0].state, c.loop.seats.builder.surface], ["building", null]);
  // the next hand-off or wake opens a fresh window for the same seat
  done(c, "A-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, w.io);
  review(c, "A-1", "changes", "note", w.io);
  assert.equal(c.loop.seats.builder.surface, "wezterm:3", "a new window for the same Builder seat, with the notes");
});

test("progress: a line for the item being built, from the branch, since the item's last log line", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  const seen: string[] = [];
  const b = beatLoop(c, { ...w.io, progress: (item, since) => { seen.push(`${item.key} since ${since}`); return 'Builder on A-1: 2 new commits ("add", "test"); last said: "running tests"'; } });
  assert.match(b.lines[0], /Builder on A-1: 2 new commits/);
  assert.match(seen[0], /^A-1 since 2026-/);
});

test("with no task lead window, nothing is told and the backlog waits", () => {
  const c = fresh(); const w = world({ 91: { state: "merged", mergedAt: "x" } });
  toPrOpen(c, w.io);
  const b = beatLoop(c, { ...w.io, lead: () => null });
  assert.deepEqual([b.merged, b.told, c.told], [["A-1"], false, undefined]);
});

// ── ENTAPPS-221's real crew shape (28 Oct): nothing already shipped is ever rebuilt ──────
import { fromWorkers } from "../build-loop.ts";
import type { Worker } from "../crew.ts";
const wk = (n: number, role: Worker["role"], subtask: string, state: Worker["state"], more: Partial<Worker> = {}): Worker =>
  ({ id: `w_a${n}`, name: `Agent ${n}`, role, subtask, ticketId: "188", state, branch: `agent/${subtask.toLowerCase()}-x-${n}`, worktree: `/w${n}`, repo: "/r", base: "b", surface: null, started: `2026-10-27T${String(n).padStart(2, "0")}:00:00.000Z`, updated: `2026-10-27T${String(n).padStart(2, "0")}:30:00.000Z`, ...more });
const real221: Worker[] = [
  wk(1, "worker", "ENTAPPS-269", "stopped"), wk(2, "reviewer", "ENTAPPS-269", "finished"), wk(3, "reviewer", "ENTAPPS-269", "finished"), wk(4, "reviewer", "ENTAPPS-269", "finished"), wk(5, "reviewer", "ENTAPPS-269", "finished"),
  wk(6, "worker", "ENTAPPS-283", "merged", { pr: { number: 77, url: "u" } }), wk(7, "reviewer", "ENTAPPS-283", "finished"),
  wk(8, "worker", "ENTAPPS-284", "merged", { pr: { number: 79, url: "u" } }), wk(9, "reviewer", "ENTAPPS-284", "finished"),
  wk(10, "worker", "ENTAPPS-312", "merged", { pr: { number: 80, url: "u" } }), wk(11, "reviewer", "ENTAPPS-312", "finished"),
  wk(12, "worker", "ENTAPPS-321", "merged", { pr: { number: 85, url: "u" } }), wk(13, "reviewer", "ENTAPPS-321", "finished"),
  wk(14, "worker", "ENTAPPS-321", "changes"), wk(15, "reviewer", "ENTAPPS-321", "finished"), wk(16, "reviewer", "ENTAPPS-321", "finished"),
];

test("221's real crew through one beat with #77/#79/#80 merged: 269 closed, 283/284/312 merged, 321 changes with Agent 14; no window, no reset, nothing building", () => {
  const c: C = { key: "ENTAPPS-221", workers: real221, log: [], loop: fromWorkers("ENTAPPS-221", real221) };
  const w = world({ 77: { state: "merged", mergedAt: "2026-10-27T12:00:00.000Z" }, 79: { state: "merged", mergedAt: "2026-10-27T13:00:00.000Z" }, 80: { state: "merged", mergedAt: "2026-10-27T14:00:00.000Z" }, 85: { state: "open", mergedAt: null } });
  const st = () => Object.fromEntries(c.loop.items.map((i) => [i.key.replace("ENTAPPS-", ""), i.state]));
  assert.deepEqual(st(), { "269": "closed", "283": "pr-open", "284": "pr-open", "312": "pr-open", "321": "changes" }, "before the beat: nothing shipped is queued");
  const b = beatLoop(c, w.io);
  assert.deepEqual(st(), { "269": "closed", "283": "merged", "284": "merged", "312": "merged", "321": "changes" });
  assert.deepEqual(b.merged.sort(), ["ENTAPPS-283", "ENTAPPS-284", "ENTAPPS-312"]);
  assert.deepEqual(b.started, [], "nothing started");
  assert.deepEqual(w.spawned, [], "no window opened");
  assert.deepEqual(w.events.filter((e) => e.startsWith("reset")), [], "the loop's worktree was never reset: those commits were on the agents' own branches");
  assert.equal(c.loop.items.find((i) => i.key === "ENTAPPS-321")!.legacy, true);
  assert.equal(w.open.has("wezterm:lead") , true, "the lead's window is untouched");
});

test("a Builder quiet for 90 minutes is nudged once; 30 more and Lannon hears it's stuck; anything new resets it", (t) => {
  // The machine's clock reads the beat's time: log lines are stamped by now(), and a millisecond
  // ticking between beats (a busy full suite) used to decide whether the task lead heard the nudge (gh#102).
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-27T12:00:00.000Z") });
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  const item = c.loop.items[0];
  item.started = item.updated = "2026-10-27T12:00:00.000Z";
  w.io.lastActive = () => "2026-10-27T12:00:00.000Z";
  // What reached the Builder's window, apart from the task lead's: the lead hears of the nudge in its loop update.
  const builder = c.loop.seats.builder.surface!, inBuilder: string[] = [], tell = w.io.tell;
  w.io.tell = (s, text, m) => { const ok = tell(s, text, m); if (ok && s === builder) inBuilder.push(text); return ok; };
  const at = (iso: string) => { t.mock.timers.setTime(Date.parse(iso)); w.io.at = iso; return beatLoop(c, w.io); };
  at("2026-10-27T13:00:00.000Z");
  assert.ok(!w.told.some((t) => t.includes("Nothing new on A-1")), "an hour in: nothing yet");
  at("2026-10-27T13:31:00.000Z");
  assert.equal(inBuilder.filter((t) => t.includes("Nothing new on A-1 for 91 minutes")).length, 1, "nudged in the Builder's window");
  at("2026-10-27T13:45:00.000Z");
  assert.equal(inBuilder.filter((t) => t.includes("Nothing new on A-1")).length, 1, "nudged once");
  assert.equal(w.told.filter((t) => t.startsWith("Loop update") && t.includes("Mission Control nudged the Builder")).length, 1, "the task lead heard of it once");
  at("2026-10-27T14:02:00.000Z");
  assert.ok(w.events.includes("ping stuck A-1"), "30 minutes after the nudge: stuck, Lannon hears");
  at("2026-10-27T15:00:00.000Z");
  assert.equal(w.events.filter((e) => e === "ping stuck A-1").length, 1, "told once");
  // The Builder commits: the clock starts again.
  w.io.lastActive = () => "2026-10-27T15:10:00.000Z";
  at("2026-10-27T16:00:00.000Z");
  assert.equal(w.events.filter((e) => e === "ping stuck A-1").length, 1);
  assert.equal(c.loop.items[0].quiet!.lastMove, "2026-10-27T15:10:00.000Z");
});

test("a nudge that can't be typed (a dialog on screen) is kept; 30 minutes of failed tries and Lannon hears why, once", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  const item = c.loop.items[0];
  item.started = item.updated = "2026-10-27T12:00:00.000Z";
  w.io.lastActive = () => "2026-10-27T12:00:00.000Z";
  const builder = c.loop.seats.builder.surface!;
  const tell = w.io.tell;
  w.io.tell = (s, text) => (s === builder ? false : tell(s, text)); // its window is open, but nothing can be typed
  w.io.showing = () => "the window is at a prompt: waiting for a permission answer";
  const at = (t: string) => { w.io.at = t; return beatLoop(c, w.io); };
  const stuck = () => w.events.filter((e) => e === "ping stuck A-1").length;
  at("2026-10-27T13:30:00.000Z");
  assert.equal(item.quiet!.untyped!.since, "2026-10-27T13:30:00.000Z", "the failed try is kept");
  assert.ok(c.log.some((e) => e.text.includes("the nudge couldn't be typed")));
  for (const t of ["13:40", "13:50", "13:59"]) at(`2026-10-27T${t}:00.000Z`);
  assert.equal(stuck(), 0, "under 30 minutes of failed tries: not yet");
  assert.equal(item.quiet!.untyped!.since, "2026-10-27T13:30:00.000Z", "tried every beat, counted from the first");
  at("2026-10-27T14:00:00.000Z");
  assert.equal(stuck(), 1, "30 minutes of failed tries: stuck");
  const ping = w.pings.at(-1)!;
  assert.match(ping.body ?? "", /the nudge couldn't be typed into its window for 30 minutes: the window is at a prompt: waiting for a permission answer/);
  for (const t of ["14:10", "15:00", "17:00"]) at(`2026-10-27T${t}:00.000Z`);
  assert.equal(stuck(), 1, "no second ping");
});

test("the nudge and the task lead's loop update go to inboxes, keyed on the fact: the quiet stretch, the newest line told (TE-25)", () => {
  const c = fresh(); const w = world();
  const msgs: { kind: string; key: string; seat?: string | null }[] = [];
  const type = w.io.tell;
  w.io.tell = (s, text, m) => { if (m) msgs.push(m); return type(s, text, m); };
  hand(c, "A-1", { lead: false }, w.io);
  const item = c.loop.items[0];
  item.started = item.updated = "2026-10-27T12:00:00.000Z";
  w.io.lastActive = () => "2026-10-27T12:00:00.000Z";
  w.io.at = "2026-10-27T13:31:00.000Z";
  beatLoop(c, w.io);
  assert.deepEqual(msgs.find((m) => m.kind === "nudge"), { kind: "nudge", key: "nudge:A-1:2026-10-27T12:00:00.000Z", seat: "seat:ENTAPPS-221:builder" });
  const up = msgs.find((m) => m.kind === "loop-update")!;
  assert.equal(up.seat, "ENTAPPS-221.task-lead");
  assert.equal(up.key, `loop-update:ENTAPPS-221:${c.told}`, "the key is what was told up to: the same lines again are the same file");
});

// ── a PR opened or merged outside the loop (#110, Trailboss G102–G104) ──────────
const ghPr = (number: number, title: string, branch: string, state: "OPEN" | "MERGED" | "CLOSED", createdAt: string, mergedAt: string | null = null) =>
  ({ number, title, url: `https://github.com/o/r/pull/${number}`, headRefName: branch, baseRefName: "main", isDraft: false, state, createdAt, updatedAt: createdAt, mergedAt });
const listed = (...raw: ReturnType<typeof ghPr>[]) => parsePrs(JSON.stringify(raw), "o/r", false);

/** ENT-1 in review with no PR (ENT-2 queued behind it), started at 13:00. */
function inReview(c: C, io: LoopIo) {
  hand(c, "ENT-1", { lead: false }, io); hand(c, "ENT-2", { lead: false }, io);
  c.loop.items[0].started = "2026-10-27T13:00:00.000Z";
  done(c, "ENT-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, io);
}

test("an in-review item with no PR meets a merged [ENT-1] PR: ENT-1 merged by it, the branch resets, ENT-2 starts", () => {
  const c = fresh(); const w = world();
  inReview(c, w.io);
  w.io.prsNaming = () => listed(ghPr(95, "[ENT-1] by hand", "agent/ent-1", "MERGED", "2026-10-27T13:20:00Z", "2026-10-27T13:40:00Z"));
  const b = beatLoop(c, w.io);
  assert.deepEqual([b.merged, b.started], [["ENT-1"], ["ENT-2"]]);
  assert.deepEqual([c.loop.items[0].state, c.loop.items[0].pr], ["merged", { number: 95, url: "https://github.com/o/r/pull/95", merged: "2026-10-27T13:40:00Z" }]);
  assert.equal(c.loop.items[1].state, "building");
  assert.deepEqual(w.events.filter((e) => e.startsWith("reset")), ["reset ENT-1 merged=true held=null"]);
  assert.match(c.log.map((e) => e.text).join("\n"), /PR #95 \(agent\/ent-1\) names ENT-1 and is merged on GitHub, though the loop never opened it[\s\S]*PR #95 for ENT-1 merged[\s\S]*ENT-2 is next on the branch/);
});

test("an open PR found that way: the item is pr-open on it, logged once; GitHub's word on it is then asked like any PR", () => {
  const c = fresh(); const w = world({ 96: { state: "open", mergedAt: null } });
  inReview(c, w.io);
  let asked = 0;
  w.io.prsNaming = () => { asked++; return listed(ghPr(96, "Sign-in fix", "agent/ent-1", "OPEN", "2026-10-27T13:30:00Z")); };
  beatLoop(c, w.io);
  assert.deepEqual([c.loop.items[0].state, c.loop.items[0].pr?.number, c.loop.items[1].state], ["pr-open", 96, "queued"]);
  beatLoop(c, { ...w.io, at: "2026-10-27T14:10:00.000Z" });
  assert.equal(c.log.filter((e) => e.text.includes("though the loop never opened it")).length, 1, "logged once");
  assert.equal(asked, 1, "the repo's list isn't read again once the item has its PR");
  w.prs[96] = { state: "closed", mergedAt: null };
  beatLoop(c, { ...w.io, at: "2026-10-27T14:20:00.000Z" });
  assert.deepEqual([c.loop.items[0].state, c.loop.items[1].state], ["closed", "building"], "closed on GitHub: afterClosed, the next item starts");
});

test("a PR naming the item but created before it started is ignored; gh unreachable changes nothing", () => {
  const c = fresh(); const w = world();
  inReview(c, w.io);
  w.io.prsNaming = () => listed(ghPr(60, "[ENT-1] an old try", "agent/ent-1", "MERGED", "2026-10-26T09:00:00Z", "2026-10-26T10:00:00Z"), ghPr(61, "[ENT-2] the next one", "agent/ent-2", "OPEN", "2026-10-27T13:30:00Z"));
  const b = beatLoop(c, w.io);
  assert.deepEqual([b.merged, c.loop.items[0].state, c.loop.items[0].pr], [[], "in review", undefined]);
  assert.equal(c.loop.items[1].pr, undefined, "a queued item isn't looked for");
  w.io.prsNaming = () => null;
  assert.deepEqual([beatLoop(c, w.io).merged, c.loop.items[0].state], [[], "in review"]);
});

test("407's real loop (17 Nov): ENTAPPS-577 in review with no PR settles as merged by #70, opened by hand on agent/entapps-577", () => {
  const l = newLoop("ENTAPPS-407", { repo: "/repos/lms-training-dashboard", worktree: "/repos/lms-training-dashboard-entapps-407", base: "07a9fd3" });
  l.items = [
    { key: "ENTAPPS-409", state: "merged", queued: "2026-11-02T19:43:33.143Z", started: "2026-11-02T19:43:33.143Z", updated: "2026-11-02T21:34:28Z", rounds: [], pr: { number: 63, url: "u", merged: "2026-11-02T21:34:28Z" } },
    { key: "ENTAPPS-475", state: "merged", queued: "2026-11-04T23:52:21.389Z", started: "2026-11-04T23:52:21.389Z", updated: "2026-11-13T02:16:23Z", rounds: [], pr: { number: 64, url: "u", merged: "2026-11-13T02:16:23Z" } },
    { key: "ENTAPPS-577", state: "in review", queued: "2026-11-14T00:12:57.927Z", started: "2026-11-14T00:12:57.927Z", updated: "2026-11-14T00:12:57.927Z", rounds: [] },
  ];
  const c: C = { key: "ENTAPPS-407", workers: [], log: [], loop: l };
  const w = world();
  w.io.prsNaming = () => listed(
    ghPr(71, "fix: check only the DB in the health probes (ENTAPPS-578)", "fix/cbathon-hadrian/lms-liveness-livez", "MERGED", "2026-11-16T17:22:28Z", "2026-11-16T17:43:27Z"),
    ghPr(70, "[ENTAPPS-577] Sign-in keeps only the dashboard's own groups in the session cookie", "agent/entapps-577", "MERGED", "2026-11-16T17:13:06Z", "2026-11-16T17:21:04Z"),
    ghPr(64, "[ENTAPPS-475] LMS sign-in", "agent/entapps-407", "MERGED", "2026-11-05T00:14:51Z", "2026-11-13T02:16:23Z"),
  );
  const b = beatLoop(c, w.io);
  assert.deepEqual(b.merged, ["ENTAPPS-577"]);
  assert.deepEqual(l.items[2].pr, { number: 70, url: "https://github.com/o/r/pull/70", merged: "2026-11-16T17:21:04Z" });
  assert.deepEqual([l.items[2].state, b.started], ["merged", []], "nothing queued behind it");
  assert.deepEqual(w.events.filter((e) => e.startsWith("reset")), ["reset ENTAPPS-577 merged=true held=null"]);
});

test("each live seat's window is read every beat: 10 minutes at the same dialog is one stuck ping naming it; unread keeps it, gone clears it (gh#111)", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  const item = c.loop.items[0];
  item.started = item.updated = "2026-10-27T13:55:00.000Z";
  w.io.lastActive = () => "2026-10-27T13:55:00.000Z";
  const builder = c.loop.seats.builder.surface!;
  const push = { kind: "permission" as const, text: "Bash command · git push origin agent/entapps-221 · Do you want to proceed?" };
  const screens = new Map<string, ReturnType<NonNullable<LoopIo["dialog"]>>>([[builder, push], ["wezterm:lead", null]]);
  const read: string[] = [];
  w.io.dialog = (s) => { read.push(s); return screens.has(s) ? screens.get(s) : null; };
  const at = (t: string) => { w.io.at = `2026-10-27T${t}:00.000Z`; read.length = 0; return beatLoop(c, w.io); };
  const stuck = () => w.pings.filter((p) => p.kind === "stuck");

  at("14:00");
  assert.deepEqual(read.sort(), [builder, "wezterm:lead"].sort(), "the Builder's and the task lead's windows read; the Reviewer has none");
  assert.equal(item.dialog!.builder!.since, "2026-10-27T14:00:00.000Z");
  assert.equal(item.dialog!.lead, undefined, "the task lead's window is at no dialog");
  at("14:05");
  assert.equal(item.dialog!.builder!.since, "2026-10-27T14:00:00.000Z", "same dialog over two beats: since kept");
  screens.set(builder, undefined); // WezTerm unreachable this beat
  at("14:07");
  assert.equal(item.dialog!.builder!.since, "2026-10-27T14:00:00.000Z", "a window that can't be read keeps the last known dialog");
  assert.equal(stuck().length, 0, "under 10 minutes: nothing yet");
  screens.set(builder, push);
  at("14:10");
  assert.equal(stuck().length, 1, "10 minutes: stuck");
  assert.match(stuck()[0].title, /^Builder on A-1: at a permission prompt for 10 min$/);
  assert.match(stuck()[0].body ?? "", /git push origin agent\/entapps-221/, "the ping names the dialog");
  assert.ok(c.log.some((e) => e.text.includes("at a dialog for 10 minutes")), "the task lead hears it in its loop update");
  for (const t of ["14:20", "14:30", "15:00"]) at(t);
  assert.equal(stuck().length, 1, "exactly one ping per dialog");

  // The task lead's window stops at a dialog of its own: its own clock and its own ping.
  screens.set("wezterm:lead", { kind: "permission", text: "Bash command · ops tell · Do you want to proceed?" });
  at("15:05"); at("15:15");
  assert.equal(stuck().length, 2);
  assert.match(stuck()[1].title, /^Task lead on A-1/);

  // A different dialog in the Builder's window restarts its clock; none clears it.
  screens.set(builder, { ...push, text: "Bash command · rm -rf dist · Do you want to proceed?" });
  at("15:20");
  assert.equal(item.dialog!.builder!.since, "2026-10-27T15:20:00.000Z", "a different dialog restarts since");
  screens.set(builder, null);
  at("15:25");
  assert.equal(item.dialog!.builder, undefined, "dialog gone: cleared");
  assert.equal(stuck().length, 2, "the second dialog went before 10 minutes: no ping");
});

test("a Builder held at a dialog past 90 quiet minutes: Lannon already heard of the dialog, so the quiet rule adds no second ping", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  const item = c.loop.items[0];
  item.started = item.updated = "2026-10-27T12:00:00.000Z";
  w.io.lastActive = () => "2026-10-27T12:00:00.000Z";
  const builder = c.loop.seats.builder.surface!;
  const tell = w.io.tell;
  w.io.tell = (s, text, m) => (s === builder ? false : tell(s, text, m));
  w.io.dialog = (s) => (s === builder ? { kind: "permission", text: "git push" } : null);
  for (let m = 0; m <= 180; m += 10) { w.io.at = new Date(Date.parse("2026-10-27T12:00:00.000Z") + m * 60_000).toISOString(); beatLoop(c, w.io); }
  assert.equal(w.pings.filter((p) => p.kind === "stuck").length, 1, "one ping, the dialog's, ten minutes in");
  assert.equal(item.quiet!.stuck !== undefined, true, "the quiet rule marks its stretch told");
});

// ── Trailboss #374 and TP-3 (gh#115): in review, closed seats, and what waits on Lannon ──────

test("a Reviewer quiet in review for 90 minutes is nudged in its own window; 30 more and Lannon hears it's stuck in review", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  done(c, "A-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, w.io);
  const item = c.loop.items[0], reviewer = c.loop.seats.reviewer.surface!;
  item.started = item.updated = "2026-10-27T12:00:00.000Z";
  const asked: string[] = [];
  w.io.lastActive = (seat) => { asked.push(seat); return "2026-10-27T12:00:00.000Z"; };
  const inReviewer: string[] = [], tell = w.io.tell;
  w.io.tell = (s, text, m) => { const ok = tell(s, text, m); if (ok && s === reviewer) inReviewer.push(text); return ok; };
  const at = (t: string) => { w.io.at = t; return beatLoop(c, w.io); };
  at("2026-10-27T13:29:00.000Z");
  assert.equal(inReviewer.filter((t) => t.includes("your review of A-1")).length, 0, "89 minutes: nothing yet");
  assert.deepEqual([...new Set(asked)], ["reviewer"], "the Reviewer's activity is what counts in review");
  at("2026-10-27T13:31:00.000Z");
  assert.equal(inReviewer.filter((t) => t.includes("Nothing new on your review of A-1 for 91 minutes")).length, 1);
  assert.ok(c.log.some((e) => e.text === "Nothing new on A-1 for 90 minutes: Mission Control nudged the Reviewer."));
  at("2026-10-27T14:01:00.000Z");
  const stuck = w.pings.filter((p) => p.kind === "stuck" && p.subtask === "A-1");
  assert.equal(stuck.length, 1);
  assert.match(stuck[0].title, /A-1 has been quiet in review for 2 hours/);
  assert.match(stuck[0].body ?? "", /No verdict or message from the Reviewer/);
  at("2026-10-27T15:00:00.000Z");
  assert.equal(w.pings.filter((p) => p.kind === "stuck").length, 1, "told once");
});

test("a Reviewer whose window closed mid-review: one ping now, and stuck at 2 hours with no window to nudge", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  done(c, "A-1", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, w.io);
  const item = c.loop.items[0];
  item.started = item.updated = "2026-10-27T12:00:00.000Z";
  w.io.lastActive = () => null;
  w.open.delete(c.loop.seats.reviewer.surface!);
  const at = (t: string) => { w.io.at = t; return beatLoop(c, w.io); };
  const b = at("2026-10-27T12:10:00.000Z");
  assert.match(b.lines.join("\n"), /The reviewer's window closed while A-1 was in review\. Its work is on the branch/);
  assert.deepEqual(w.pings.map((p) => [p.kind, p.title]), [["stuck", "The Reviewer's window closed on A-1 (in review)"]], "a ping, not just a log line");
  at("2026-10-27T12:20:00.000Z");
  assert.equal(w.pings.length, 1, "once: the seat is marked closed");
  at("2026-10-27T13:30:00.000Z");
  assert.equal(item.quiet!.nudged, "2026-10-27T13:30:00.000Z", "no window to nudge: the clock runs on");
  at("2026-10-27T14:00:00.000Z");
  assert.match(w.pings.at(-1)!.body ?? "", /from the Reviewer since [^]*and its window is closed/);
  assert.equal(w.pings.filter((p) => p.kind === "stuck").length, 2);
});

test("a Builder's window closing mid-build pings too; building's quiet rule is unchanged (the Builder's activity, the Builder's window)", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  const asked: string[] = [];
  w.io.lastActive = (seat) => { asked.push(seat); return null; };
  w.open.delete(c.loop.seats.builder.surface!);
  beatLoop(c, w.io);
  assert.deepEqual(w.pings.map((p) => p.title), ["The Builder's window closed on A-1 (building)"]);
  assert.deepEqual([...new Set(asked)], ["builder"]);
});

test("approved and waiting on Lannon to open the PR: never quiet or stuck; at 24 hours one reminder to the task lead, a ping and the director's chat; at 48 one more; opened, it clears", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-10-27T12:00:00.000Z") }); // log lines are stamped by now(): the beat's clock
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  done(c, "A-1", { summary: "Tiles even per row", tests: "t", report: "/r", outcome: "shipped" }, w.io);
  review(c, "A-1", "approve", "ok", w.io);
  const item = c.loop.items[0];
  item.rounds.at(-1)!.at = item.updated = "2026-10-27T12:00:00.000Z";
  w.open.delete(c.loop.seats.reviewer.surface!); // the Reviewer is done: its window closing is no news
  const dir: { text: string; key: string }[] = [];
  w.io.director = (text, key) => (dir.push({ text, key }), true);
  w.io.link = (sub) => `http://localhost:3010/t/legal/ENTAPPS-221?sub=${sub}`;
  const at = (iso: string) => { t.mock.timers.setTime(Date.parse(iso)); w.io.at = iso; return beatLoop(c, w.io); };
  const before = w.pings.length;
  for (const h of ["2026-10-27T14:00", "2026-10-27T18:00", "2026-10-28T11:59"]) at(`${h}:00.000Z`);
  assert.deepEqual([w.pings.length - before, dir.length], [0, 0], "under a day: his turn, nothing raised, nothing stuck");
  at("2026-10-28T12:00:00.000Z");
  assert.deepEqual(w.pings.slice(before).map((p) => [p.kind, p.title]), [["question", "A-1, approved by the Reviewer, has waited on you a day"]]);
  assert.equal(dir.length, 1);
  assert.match(dir[0].text, /waited on Lannon a day[^]*Its PR opens on his word: Tiles even per row[^]*with its link: http:\/\/localhost:3010\/t\/legal\/ENTAPPS-221\?sub=A-1/);
  const reminders = () => w.told.filter((x) => x.includes("A-1 was approved a day ago and its PR still waits on Lannon's word")).length;
  assert.equal(reminders(), 1, "the task lead heard once");
  for (const h of ["2026-10-28T12:10", "2026-10-28T20:00", "2026-10-29T11:59"]) at(`${h}:00.000Z`);
  assert.deepEqual([w.pings.length - before, dir.length], [1, 1], "never twice a day");
  at("2026-10-29T12:00:00.000Z");
  assert.deepEqual([w.pings.length - before, dir.length, w.pings.at(-1)!.title], [2, 2, "A-1, approved by the Reviewer, has waited on you 2 days"]);
  assert.equal(reminders(), 1, "the task lead's reminder is one, not one a day");
  assert.notEqual(dir[0].key, dir[1].key, "each day's raise is its own inbox message");
  merge(c, "A-1", { lead: false }, { title: "t", body: "b" }, w.io);
  at("2026-10-30T12:00:00.000Z");
  assert.deepEqual([item.waiting, dir.length], [undefined, 2], "the PR opened: cleared");
});

test("a question waiting on Lannon: raised at 24 and 48 hours, never twice a day; answered, it clears and its open pings are marked seen", () => {
  const c = fresh(); const w = world();
  hand(c, "A-1", { lead: false }, w.io);
  const ioAt = { ...w.io, now: () => "2026-10-27T12:00:00.000Z" };
  ask(c, "A-1", q("Clamp or equal height?", "2026-10-27T12:00:00.000Z", { mustAsk: true }), ioAt);
  const item = c.loop.items[0];
  assert.equal(item.asked, "2026-10-27T12:00:00.000Z");
  const dir: string[] = [], seen: string[] = [];
  w.io.director = (text) => (dir.push(text), true);
  w.io.answered = (sub) => seen.push(sub);
  w.io.lastActive = () => "2026-10-27T12:00:00.000Z";
  const at = (t: string) => { w.io.at = t; return beatLoop(c, w.io); };
  for (const t of ["2026-10-27T15:00", "2026-10-28T11:00", "2026-10-28T12:00", "2026-10-28T13:00", "2026-10-29T11:00", "2026-10-29T12:05", "2026-10-29T18:00"]) at(`${t}:00.000Z`);
  assert.equal(dir.length, 2, "at 24 and 48 hours only");
  assert.match(dir[0], /The builder's question on A-1 has waited on Lannon a day[^]*"Clamp or equal height\?"/);
  assert.match(dir[1], /2 days/);
  assert.equal(w.pings.filter((p) => p.kind === "stuck").length, 0, "waiting on him is never stuck");
  c.loop.seats.builder.surface && tell(c, "builder", "Equal height", w.io);
  at("2026-10-30T12:00:00.000Z");
  assert.deepEqual([item.waiting, seen, dir.length], [undefined, ["A-1"], 2], "answered: cleared, pings seen, never raised again");
});

test("ENTAPPS-507's real shape (6 Nov question, pinged once, no asked stamp): it shows up today, once, in the director's chat", () => {
  const c = fresh(); const w = world();
  hand(c, "ENTAPPS-507", { lead: false }, w.io);
  done(c, "ENTAPPS-507", { summary: "s", tests: "t", report: "/r", outcome: "shipped" }, w.io);
  review(c, "ENTAPPS-507", "changes", "6) ask Lannon clamp vs equal height", w.io);
  const item = c.loop.items[0];
  // As it sits in ~/.ops/crew/ENTAPPS-497.json: changes, the question set before `asked` existed, both windows gone.
  Object.assign(item, { updated: "2026-11-06T17:58:36.212Z", question: "Tiles at 1280px: (a)… (b)… (c)… Recommend (b). Which?", quiet: { lastMove: "2026-11-15T15:53:28.477Z" } });
  c.log.push({ ts: "2026-11-06T18:04:21.856Z", text: `The builder needs Lannon on ENTAPPS-507: "Tiles at 1280px…"`, subtask: "ENTAPPS-507" } as C["log"][number]);
  for (const s of [c.loop.seats.builder, c.loop.seats.reviewer]) { if (s.surface) w.open.delete(s.surface); s.surface = null; }
  const dir: string[] = [];
  w.io.director = (text) => (dir.push(text), true);
  w.io.link = (sub) => `http://localhost:3010/t/legal/ENTAPPS-497?sub=${sub}`;
  w.io.at = "2026-11-23T09:00:00.000Z"; beatLoop(c, w.io);
  assert.equal(dir.length, 1);
  assert.match(dir[0], /The builder's question on ENTAPPS-507 has waited on Lannon 16 days \(since Fri 6 Nov[^]*Which\?[^]*t\/legal\/ENTAPPS-497\?sub=ENTAPPS-507/);
  assert.equal(w.pings.at(-1)!.title, "The builder's question on ENTAPPS-507 has waited on you 16 days");
  w.io.at = "2026-11-23T19:00:00.000Z"; beatLoop(c, w.io);
  assert.equal(dir.length, 1, "not twice today");
});

test("a question past its --by goes with its default: the Builder hears it once, the log says defaulted, the wait on Lannon ends", () => {
  const c = fresh(); const w = world();
  const decided: { by: string; choice: number | null }[] = [], msgs: { kind: string; key: string }[] = [], seen: string[] = [];
  w.io.decide = (d) => decided.push(d);
  w.io.answered = (sub) => seen.push(sub);
  const type = w.io.tell;
  w.io.tell = (s, text, m) => { if (m) msgs.push(m); return type(s, text, m); };
  hand(c, "A-1", { lead: false }, w.io);
  ask(c, "A-1", q("Clamp or equal height?", "2026-10-27T12:00:00.000Z", { by: "2026-10-27T16:00:00.000Z" }), w.io);
  const item = c.loop.items[0];
  w.io.at = "2026-10-27T15:59:00.000Z"; beatLoop(c, w.io);
  assert.deepEqual([decided.length, item.question], [0, "Clamp or equal height?"], "not yet");
  assert.equal(item.waiting?.on, "question", "it waits on Lannon until then");
  w.io.at = "2026-10-27T16:00:00.000Z"; beatLoop(c, w.io);
  assert.deepEqual(decided.map((d) => [d.by, d.choice]), [["default", 1]]);
  const heard = w.told.filter((t) => t.includes("No answer from Lannon by"));
  assert.equal(heard.length, 1);
  assert.match(heard[0], /No answer from Lannon by 9:00am: going with \(b\) Equal height\./, "his time, Pacific");
  assert.deepEqual(msgs.find((m) => m.kind === "default"), { kind: "default", key: "default:q_7", seat: "seat:ENTAPPS-221:builder" });
  assert.deepEqual([item.question, item.ask, item.waiting, seen], [undefined, undefined, undefined, ["A-1"]], "the wait on Lannon ends with it");
  assert.match(c.log.find((e) => e.text.startsWith("No answer from Lannon on A-1"))!.text, /goes with its default, \(b\) Equal height/);
  w.io.at = "2026-10-27T18:00:00.000Z"; beatLoop(c, w.io);
  assert.equal(decided.length, 1, "once");
});

test("a --must-ask question never defaults: days later it still waits on Lannon", () => {
  const c = fresh(); const w = world();
  const decided: unknown[] = [];
  w.io.decide = (d) => decided.push(d);
  hand(c, "A-1", { lead: false }, w.io);
  ask(c, "A-1", q("Drop the prod table?", "2026-10-27T12:00:00.000Z", { mustAsk: true }), w.io);
  for (const t of ["2026-10-27T17:00", "2026-10-29T17:00", "2026-11-03T17:00"]) { w.io.at = `${t}:00.000Z`; beatLoop(c, w.io); }
  assert.deepEqual([decided.length, c.loop.items[0].question, c.loop.items[0].waiting?.on], [0, "Drop the prod table?", "question"]);
  assert.equal(w.told.filter((t) => t.includes("going with")).length, 0);
});
