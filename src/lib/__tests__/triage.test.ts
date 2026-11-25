// Triage (gh#172): a stuck, blocked or twice-sent-back item goes to the task lead first, one
// message in its inbox; it picks an outcome with a cause; Lannon hears only on escalate, or when
// it wasn't triaged in 30 minutes. The windows, the inbox and the worktree are stood in for.
import assert from "node:assert/strict";
import test from "node:test";
import { beatLoop, type LoopIo } from "../loop-beat.ts";
import { done, hand, review, triage } from "../loop-cli.ts";
import { newLoop, type Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import { parseAsk, type Ask } from "../ask.ts";
import { parseContract } from "../criteria.ts";
import { causesLine, triageRefusal, triageText } from "../triage.ts";
import { line, scoreOf } from "../scoreboard.ts";

type C = Crew & { loop: Loop };
const fresh = (): C => ({ key: "ENTAPPS-221", workers: [], log: [], loop: newLoop("ENTAPPS-221", { repo: "/repos/litt", worktree: "/repos/litt-entapps-221", base: "abc" }) });

/** A world with a task lead to tell: what reaches its inbox, Lannon's pings, and each seat's window. */
function world() {
  const open = new Set<string>(["wezterm:lead"]); let n = 0;
  const lead: { text: string; key: string }[] = [], pings: Parameters<LoopIo["ping"]>[0][] = [], told: [string, string][] = [], spawned: string[] = [], decided: unknown[] = [];
  let dirty: string[] = [];
  const io: LoopIo = {
    spawn: (role, _b, title) => { const s = `wezterm:${++n}`; open.add(s); spawned.push(`${role}: ${title}`); return s; },
    tell: (s, text) => { if (!open.has(s)) return false; told.push([s, text]); return true; },
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) open.delete(s); },
    brief: (role, item) => `${role} brief ${item.key}`,
    openPr: () => ({ number: 91, url: "u" }),
    baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: (p) => pings.push(p),
    nudge: () => {},
    prState: () => null,
    reset: () => ({ tag: null, leftovers: false }),
    progress: () => null,
    lead: () => null, // no loop update in these tests: the triage goes to the inbox on its own
    toLead: (text, key) => { if (!lead.some((x) => x.key === key)) lead.push({ text, key }); return true; },
    screen: () => "● Running npm test…\n  ⎿  412 passing\n\n> ",
    lastCommit: () => "a1b2c3d clamp the tiles (2 hours ago)",
    dirty: () => dirty,
    decide: (d) => decided.push(d),
    now: () => "2026-10-27T12:00:00.000Z",
    at: "2026-10-27T12:00:00.000Z",
  };
  return { io, open, lead, pings, told, spawned, decided, setDirty: (d: string[]) => { dirty = d; } };
}
const at = (w: ReturnType<typeof world>, iso: string) => { w.io.at = iso; w.io.now = () => iso; };

/** A-1 building since noon, quiet: a beat every 10 minutes up to `until`. */
function quietUntil(c: C, w: ReturnType<typeof world>, until: string) {
  for (let t = Date.parse("2026-10-27T12:10:00.000Z"); t <= Date.parse(until); t += 10 * 60_000) { at(w, new Date(t).toISOString()); beatLoop(c, w.io); }
}
function building(c: C, w: ReturnType<typeof world>) {
  hand(c, "A-1", { lead: false }, w.io);
  const i = c.loop.items[0];
  i.started = i.updated = "2026-10-27T12:00:00.000Z";
  w.io.lastActive = () => "2026-10-27T12:00:00.000Z";
  return i;
}
const q = (asked: string): Ask => parseAsk({ question: "Drop the 1280px layout from A-1?", options: "Drop it | Keep it", recommend: "a", because: "nobody uses it", default: "a", by: "2h", from: "the task lead" }, "q_tl", asked) as Ask;

// ── AC-1: stuck → one message in the task lead's inbox, nothing in Needs you ─────────────────

test("a seat that hits stuck puts one triage message in its task lead's inbox (last action, screen, commit, notes) and nothing in Needs you", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z"); // nudged at 13:30, stuck at 14:00
  assert.equal(w.lead.length, 1, "one triage message");
  assert.equal(w.pings.length, 0, "nothing in Needs you");
  const m = w.lead[0].text;
  assert.match(m, /Triage A-1 on ENTAPPS-221: A-1 has been quiet for 2 hours\. It's stuck, and it comes to you first: Lannon hasn't been told/);
  assert.match(m, /What the Builder last did: builder window opened for A-1/);
  assert.match(m, /Its last commit: a1b2c3d clamp the tiles/);
  assert.match(m, /Notes: No commit or message from the Builder since .*even after a nudge\./);
  assert.match(m, /412 passing/, "the tail of its window");
  for (const o of ["rewrite", "rerun", "split", "false-alarm", "escalate"]) assert.match(m, new RegExp(`agent triage A-1 ${o} --cause`));
  assert.equal(i.triage?.why, "stuck");
  quietUntil(c, w, "2026-10-27T14:20:00.000Z");
  assert.equal(w.lead.length, 1, "still one: the stretch was told");
  assert.match(c.log.map((e) => e.text).join("\n"), /A-1 is stuck: it went to the task lead for triage first/);
});

test("a blocked report and a second send-back go to the task lead too, not to Lannon; blocked keeps the item on the branch", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  const r = done(c, "A-1", { summary: "Jira's sandbox is down", tests: "", report: "/r/1", outcome: "blocked" }, w.io);
  assert.deepEqual([r.closed, i.state, w.pings.length, w.lead.length], [false, "building", 0, 1]);
  assert.match(w.lead[0].text, /A-1 is blocked · report ready\. It's blocked in its report/);
  assert.match(w.lead[0].text, /Its report: \/r\/1\/index\.html/);
  triage(c, "A-1", { outcome: "false-alarm", cause: "environment", why: "sandbox is back" }, w.io);

  done(c, "A-1", { summary: "s", tests: "t", report: "/r/2", outcome: "shipped" }, w.io);
  review(c, "A-1", "changes", "one", w.io);
  done(c, "A-1", { summary: "s", tests: "t", report: "/r/3", outcome: "shipped" }, w.io);
  review(c, "A-1", "changes", "two", w.io);
  assert.equal(w.pings.length, 0, "sent back twice: nothing in Needs you");
  assert.equal(w.lead.length, 2);
  assert.match(w.lead[1].text, /A-1 sent back 2 times\. It's sent back twice/);
});

test("with no task lead to tell, Lannon hears at once, as before", () => {
  const c = fresh(); const w = world(); w.io.toLead = () => false; building(c, w);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  assert.deepEqual(w.pings.map((p) => p.kind), ["stuck"]);
  assert.match(w.pings[0].body ?? "", /no task lead to triage it/);
  quietUntil(c, w, "2026-10-27T15:00:00.000Z");
  assert.equal(w.pings.length, 1, "and not again 30 minutes on");
});

// ── AC-2: each outcome does what it says; a missing cause is refused ─────────────────────────

test("a missing or unknown cause is refused, and so is a triage with nothing open", () => {
  const c = fresh(); const w = world(); building(c, w);
  assert.throws(() => triage(c, "A-1", { outcome: "rerun", cause: "budget", why: "x" }, w.io), /has no open triage/);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  assert.throws(() => triage(c, "A-1", { outcome: "rerun", why: "x" }, w.io), /every outcome needs a cause: --cause budget\|environment\|sub-task\|research\|model\|outside/);
  assert.throws(() => triage(c, "A-1", { outcome: "rerun", cause: "luck", why: "x" }, w.io), /"luck" isn't one of/);
  assert.throws(() => triage(c, "A-1", { outcome: "rerun", cause: "model" }, w.io), /say why/);
  assert.throws(() => triage(c, "A-1", { outcome: "shrug", cause: "model", why: "x" }, w.io), /say the outcome/);
  assert.equal(triageRefusal({ outcome: "rerun", cause: "outside", why: "waits on Christen" }), null);
  assert.ok(c.loop.items[0].triage, "still open: nothing was settled");
});

test("rewrite: the sub-task's wording and criteria change, the Builder is told, the cause is kept", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  i.contract = parseContract("h2. Acceptance criteria\n* tiles clamp at 1280px\n* tests pass", "A-1", "2026-10-27T12:00:00.000Z");
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  assert.throws(() => triage(c, "A-1", { outcome: "rewrite", cause: "sub-task", why: "x" }, w.io), /a rewrite says what changes/);
  triage(c, "A-1", { outcome: "rewrite", cause: "sub-task", why: "1280px clamp isn't needed", wording: "Equal-height tiles only.", criteria: ["AC-1: tiles are equal height"] }, w.io);
  const said = w.told.filter(([s]) => s === c.loop.seats.builder.surface).at(-1)![1];
  assert.match(said, /A-1 is rewritten \(triage: 1280px clamp isn't needed\)\. It now reads: Equal-height tiles only\. Its criteria now: AC-1: tiles are equal height; AC-2: tests pass/);
  assert.deepEqual(i.contract!.criteria.map((k) => k.text), ["tiles are equal height", "tests pass"]);
  assert.deepEqual([i.rewrite?.wording, i.triage, i.triaged?.[0].outcome, i.triaged?.[0].cause], ["Equal-height tiles only.", undefined, "rewrite", "sub-task"]);
  assert.equal(w.pings.length, 0);
});

test("rerun: the seat is woken again with the note; a closed window is reopened", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  w.open.delete(c.loop.seats.builder.surface!);
  triage(c, "A-1", { outcome: "rerun", cause: "model", why: "it lost the thread", note: "Start from the failing test in tiles.test.ts." }, w.io);
  assert.equal(w.spawned.length, 2, "a closed window: woken again");
  assert.equal(c.loop.seats.builder.surface, "wezterm:2");
  // A second stretch of quiet: the open window is told the note.
  quietUntil(c, w, "2026-10-27T17:00:00.000Z");
  triage(c, "A-1", { outcome: "rerun", cause: "model", why: "again", note: "Run just the one test." }, w.io);
  assert.match(w.told.filter(([s]) => s === "wezterm:2").at(-1)![1], /^\[From the task lead · not Lannon\] Run A-1 again: Run just the one test\.$/);
  assert.deepEqual(i.triaged!.map((t) => t.outcome), ["rerun", "rerun"]);
});

test("split: the item becomes the smaller sub-tasks, first in the queue; the branch frees and the first piece starts", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  hand(c, "A-9", { lead: false }, w.io);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  assert.throws(() => triage(c, "A-1", { outcome: "split", cause: "sub-task", why: "too big", into: ["A-7"] }, w.io), /two or more/);
  const r = triage(c, "A-1", { outcome: "split", cause: "sub-task", why: "too big for one go", into: ["A-7 | A-8"] }, w.io);
  assert.deepEqual(c.loop.items.map((x) => [x.key, x.state]), [["A-1", "closed"], ["A-7", "building"], ["A-8", "queued"], ["A-9", "queued"]]);
  assert.deepEqual([r.next?.key, i.split, i.triaged?.[0].into], ["A-7", ["A-7", "A-8"], ["A-7", "A-8"]]);
  assert.match(c.loop.items[1].because ?? "", /split from A-1: too big for one go/);
});

test("false-alarm: it wasn't stuck; the quiet clock restarts, and the nudge comes again only 90 minutes on", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  at(w, "2026-10-27T14:05:00.000Z");
  triage(c, "A-1", { outcome: "false-alarm", cause: "research", why: "a big read of the PDF corpus" }, w.io);
  assert.deepEqual([i.quiet, i.triage], [{ lastMove: "2026-10-27T14:05:00.000Z" }, undefined]);
  const nudges = () => w.told.filter(([, t]) => t.includes("Nothing new on A-1")).length;
  const before = nudges();
  quietUntil(c, w, "2026-10-27T15:30:00.000Z");
  assert.equal(nudges(), before, "85 minutes on: no nudge yet");
  quietUntil(c, w, "2026-10-27T15:40:00.000Z");
  assert.equal(nudges(), before + 1, "95 minutes on: nudged again, the threshold unchanged");
  assert.equal(w.pings.length, 0);
});

test("escalate: one Needs you line with its question and default; refused without a question or with a must-ask", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  assert.throws(() => triage(c, "A-1", { outcome: "escalate", cause: "outside", why: "x" }, w.io), /escalate asks Lannon one question, with a default/);
  const must = parseAsk({ question: "q?", options: "a | b", recommend: "a", because: "b", mustAsk: true, from: "the task lead" }, "q_m", "2026-10-27T14:00:00.000Z") as Ask;
  assert.throws(() => triage(c, "A-1", { outcome: "escalate", cause: "outside", why: "x" }, w.io, { ask: must }), /not --must-ask/);
  triage(c, "A-1", { outcome: "escalate", cause: "outside", why: "waits on Christen's call on the layout" }, w.io, { ask: q("2026-10-27T14:00:00.000Z") });
  assert.equal(w.pings.length, 1, "one line");
  assert.equal(w.pings[0].kind, "question");
  assert.equal(w.pings[0].title, "The task lead needs you on A-1");
  assert.match(w.pings[0].body ?? "", /^Drop the 1280px layout from A-1\?\n\(a\) Drop it · recommended\n\(b\) Keep it\nRecommended because nobody uses it\nGoes with \(a\) Drop it at /);
  assert.deepEqual([i.question, i.ask?.default, i.ask?.from], ["Drop the 1280px layout from A-1?", 0, "the task lead"]);
  quietUntil(c, w, "2026-10-27T15:00:00.000Z");
  assert.equal(w.pings.length, 1, "waiting on him: never stuck, no 30-minute ping");
});

// ── AC-3: no triage in 30 minutes → one ping saying so ─────────────────────────────────────

test("not triaged in 30 minutes: Lannon gets one ping saying the task lead didn't triage it", () => {
  const c = fresh(); const w = world(); building(c, w);
  quietUntil(c, w, "2026-10-27T14:20:00.000Z");
  assert.equal(w.pings.length, 0, "20 minutes: the task lead's turn");
  quietUntil(c, w, "2026-10-27T14:30:00.000Z");
  assert.equal(w.pings.length, 1);
  assert.equal(w.pings[0].kind, "stuck");
  assert.equal(w.pings[0].title, "A-1 has been quiet for 2 hours: the task lead didn't triage it");
  assert.match(w.pings[0].body ?? "", /^It went to the task lead 30 minutes ago and hasn't been triaged\./);
  quietUntil(c, w, "2026-10-27T16:00:00.000Z");
  assert.equal(w.pings.length, 1, "one ping");
  // It can still triage it after: the outcome is kept as usual.
  triage(c, "A-1", { outcome: "rerun", cause: "environment", why: "late, but: the dev server died" }, w.io);
  assert.equal(c.loop.items[0].triaged?.[0].cause, "environment");
});

// ── rework that would lose work waits for his OK ───────────────────────────────────────────

test("a rewrite or split that drops uncommitted work is held for Lannon's OK; with his OK, or decided already, it goes ahead", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  w.setDirty(["src/tiles.tsx", "src/tiles.css"]);
  const r = triage(c, "A-1", { outcome: "split", cause: "sub-task", why: "too big", into: ["A-7 | A-8"] }, w.io);
  assert.deepEqual(r.held, ["src/tiles.tsx", "src/tiles.css"]);
  assert.deepEqual([i.state, c.loop.items.length, i.triage?.held?.outcome], ["building", 1, "split"], "nothing changed");
  assert.equal(w.pings.length, 1);
  assert.match(w.pings[0].title, /would split A-1: OK to drop uncommitted work\?/);
  assert.match(w.pings[0].body ?? "", /Uncommitted: src\/tiles\.tsx, src\/tiles\.css/);
  quietUntil(c, w, "2026-10-27T15:00:00.000Z");
  assert.equal(w.pings.length, 1, "held for him: no 30-minute ping on top");
  triage(c, "A-1", { outcome: "split", cause: "sub-task", why: "too big", into: ["A-7 | A-8"], ok: "yes, split it" }, w.io);
  assert.equal(i.state, "closed");
  assert.match(JSON.stringify(w.decided.at(-1)), /Split A-1 though it drops uncommitted work in the worktree\?.*"choice":0.*yes, split it/);

  // Decided already: the same question with (a) in the decision log goes ahead without asking.
  const c2 = fresh(); const w2 = world(); const i2 = building(c2, w2);
  quietUntil(c2, w2, "2026-10-27T14:00:00.000Z");
  w2.setDirty(["x.ts"]);
  w2.io.decided = (question) => (question === "Rewrite A-1 though it drops uncommitted work in the worktree?" ? { choice: 0 } as never : null);
  const r2 = triage(c2, "A-1", { outcome: "rewrite", cause: "sub-task", why: "w", wording: "new words" }, w2.io);
  assert.equal(r2.held, undefined);
  assert.equal(i2.rewrite?.wording, "new words");
  // Clean worktree, rerun or false-alarm: never held.
  assert.equal(triageRefusal({ outcome: "rerun", cause: "model", why: "x" }), null);
});

// ── the cause is kept, for the scoreboard ──────────────────────────────────────────────────

test("the scoreboard counts the causes: per item and on the ticket's line", () => {
  const c = fresh(); const w = world(); const i = building(c, w);
  quietUntil(c, w, "2026-10-27T14:00:00.000Z");
  triage(c, "A-1", { outcome: "false-alarm", cause: "research", why: "big read" }, w.io);
  quietUntil(c, w, "2026-10-27T16:10:00.000Z");
  triage(c, "A-1", { outcome: "rerun", cause: "environment", why: "dev server died" }, w.io);
  const s = scoreOf(c.key, c.loop, c.log, () => null);
  assert.deepEqual(s.rows[0].causes, ["research", "environment"]);
  assert.deepEqual(s.causes, { research: 1, environment: 1 });
  assert.match(line(s), / · triaged: environment 1, research 1$/);
  assert.equal(causesLine({}), "");
  assert.equal(i.triaged!.length, 2);
});

test("the triage message: a closed window says so instead of a screen", () => {
  const t = { id: "tr_1", why: "stuck" as const, seat: "reviewer" as const, at: "2026-10-27T12:00:00.000Z", title: "A-1 has been quiet in review for 2 hours", body: "No verdict." };
  const m = triageText({ key: "K-1", sub: "A-1", t, last: "nothing on record", commit: null, screen: null });
  assert.match(m, /What the Reviewer last did: nothing on record\nIts last commit: none on the branch yet/);
  assert.match(m, /\(its window is closed, or couldn't be read\)/);
});
