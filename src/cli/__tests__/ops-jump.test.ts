// gh#422 FLOOR-17, through the real `ops`: a seeded epic on an approved roadmap (744, 746, 748, in that order),
// and 746 started out of order. From a chat (`ops kickoff 746 --jump`) and from Kick off (the map's and the
// Workshop's, kickoffCall), the jump is recorded and absorbed: roadmap r3 has the new order and every date as it
// was, each affected task lead gets one line (read back from its inbox), and so does he. A jump onto a part a
// running ticket holds is one Needs you row with three buttons and nothing starts until he picks (ops floor jump).
// A jump that waits on what it jumped moves a date: a proposed revision for his Approve, and Jira untouched.
// Each case on its own scratch ~/.ops; a fake board and Jira (curl), a fake gh, WezTerm and Claude.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { kickoffCall } from "../../../v2/src/lib/workshop-doors.ts";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ops-jump-")));
const BIN = path.join(HOME, "bin"), REPO = path.join(HOME, "app");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
fs.mkdirSync(BIN, { recursive: true });
const EPIC = "ENTAPPS-700", A = "ENTAPPS-744", K = "ENTAPPS-746", C = "ENTAPPS-748";
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
const row = (key: string, isEpic = false) => ({ key, title: key, status: "To Do", statusCategory: "new", owner: "", epic: isEpic ? "" : EPIC, isEpic, planStart: "", planEnd: "", blockedBy: [], actualStart: "", actualEnd: "" });
fs.writeFileSync(path.join(HOME, "board.json"), JSON.stringify({ tasks: [row(A), row(K), row(C)], epics: [row(EPIC, true)] }));
fake("curl", `for u; do :; done
case "$u" in
  */api/pm/legal/board) cat ${JSON.stringify(path.join(HOME, "board.json"))} ;;
  */api/pm/departments) echo '{"departments":[]}' ;;
  */api/pm/*/board) echo '{"tasks":[]}' ;;
  *) echo '{}'; printf '\\n404' ;;
esac`);
fake("gh", "exit 1");
fake("osascript", "exit 1");
fs.writeFileSync(path.join(HOME, "wez.mjs"), `import { execFileSync } from "node:child_process";
const s = process.argv.at(-1).replace(/; exec \\$SHELL -l$/, "");
execFileSync("sh", ["-c", s], { stdio: "ignore", env: process.env });
console.log(String(4000 + Math.floor(Math.random() * 999)));`);
fake("wezterm", `exec node ${JSON.stringify(path.join(HOME, "wez.mjs"))} "$@"`);
fake("claude", `CLAUDE_CODE_SESSION_ID="sess-$$-$(date +%s)" exec node --no-warnings ${JSON.stringify(OPS)} bind`);
execFileSync("git", ["init", "-q", "-b", "main", REPO]);
execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);

const base = { ...process.env, HOME, OPS_BOARD_URL: "http://board.test", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX: "0", PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", TMUX: "", TMUX_PANE: "",
  OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_RESUMED_FROM: "" };
const PM = { OPS_ROLE: "pm", OPS_CHAIN_SCOPE: EPIC };
const run = (home: string, args: string[], more: Record<string, string> = {}) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...base, OPS_HOME: home, ...more }, stdio: ["ignore", "pipe", "pipe"], timeout: 240_000 });
const ops = (home: string, args: string[], more: Record<string, string> = {}) => JSON.parse(run(home, args, more));
const refused = (home: string, args: string[], more: Record<string, string> = {}) => { try { run(home, args, more); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const at = (h: string, ...p: string[]) => path.join(h, ...p);
const readJ = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const inbox = (h: string, seat: string) => { const d = at(h, "inbox", seat); return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(d, f), "utf8")) : []; };
const jumps = (h: string) => (fs.existsSync(at(h, "jumps.json")) ? readJ(at(h, "jumps.json")).jumps : []) as { id: string; key: string; state: string; by: string; words: string; ahead: string[]; conflict?: { with: string[] }; pick?: { choice: string } }[];
const leadsOf = (h: string, key: string) => fs.readdirSync(at(h, "tickets")).flatMap((f) => readJ(at(h, "tickets", f)).segments as { role: string; jira_key: string }[]).filter((g) => g.role === "manager" && g.jira_key === key);

const AT = "2026-11-29T18:00:00.000Z";
const r = (key: string, start: string, end: string, after: string[] = []) => ({ key, after, start, end, why: "placed", est: { days: 3, p25: null, p75: null, text: "3 working days", history: false } });
/** A ~/.ops with the project, a ticket per key, a task lead that ran on 744, and roadmap r2 approved: 744, 746, 748. */
function seed(name: string, o: { after746?: string[] } = {}): string {
  const h = at(HOME, name);
  ops(h, ["project", "create", "app", "--repo", REPO]);
  for (const k of [A, K, C]) ops(h, ["create", k, "--project", "app", "--alias", k]);
  const f = fs.readdirSync(at(h, "tickets")).map((x) => at(h, "tickets", x)).find((x) => readJ(x).aliases.includes(A))!, t = readJ(f);
  t.segments = [{ id: "s_a", started_at: AT, ended_at: AT, session_id: "a", term_id: null, surface_id: null, session_ref: null, cwd: REPO, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: "idle", role: "manager", jira_key: A }];
  fs.writeFileSync(f, JSON.stringify(t));
  fs.mkdirSync(at(h, "roadmaps"), { recursive: true });
  const rows = [r(A, "2026-12-01", "2026-12-03"), r(K, "2026-12-04", "2026-12-08", o.after746 ?? []), r(C, "2026-12-09", "2026-12-11", [K])];
  fs.writeFileSync(at(h, "roadmaps", `${EPIC}.json`), JSON.stringify({ epic: EPIC, dept: "legal", revision: 2, status: "approved", written: AT, summary: "", window: { start: null, due: null, from: "jira" }, wip: 2, rows, dropped: [], approved: { at: AT, revision: 2, words: "go" }, changes: [] }));
  return h;
}
const map = (h: string) => readJ(at(h, "roadmaps", `${EPIC}.json`));
const dates = (rows: { key: string; start: string; end: string }[]) => Object.fromEntries(rows.map((x) => [x.key, `${x.start}..${x.end}`]));

test("AC-1: ops kickoff <KEY> --jump --because records the jump, and its PM absorbs it: the new order, no date moved, one line each", () => {
  const h = seed("chat"), r2 = map(h);
  // From a chat, out of order, without --jump: refused, nothing written, nothing started.
  assert.match(refused(h, ["kickoff", K, "--because", "start 746 now"], PM), /ENTAPPS-746 is out of order on ENTAPPS-700's roadmap r2: ENTAPPS-744 comes first\. Starting it now is a jump.*--jump/);
  assert.deepEqual([jumps(h).length, leadsOf(h, K).length], [0, 0]);

  const out = ops(h, ["kickoff", K, "--jump", "--because", "start 746 now"], PM);
  const SAID = "Jumped ENTAPPS-746 ahead of ENTAPPS-744. Nothing else moves. ENTAPPS-744 starts after ENTAPPS-746 merges.";
  assert.equal(out.ok, true);
  assert.ok(out.lead, "746's task lead started: the one start (gh#411)");
  assert.deepEqual([out.jump.state, out.jump.ahead, out.jump.roadmap, out.jump.said], ["started", [A], { as: "absorbed", revision: 3 }, SAID]);

  // The jump: who, what, his words, when.
  const [j] = jumps(h);
  assert.deepEqual([jumps(h).length, j.key, j.by, j.words, j.state], [1, K, "pm", "start 746 now", "started"]);

  // The absorbed revision: r3, the new order and his words, every date as r2 had it, still r2's approval, and Jira not written.
  const r3 = map(h);
  assert.deepEqual([r3.revision, r3.status, r3.approved.revision, r3.rows.map((x: { key: string }) => x.key)], [3, "approved", 2, [K, A, C]]);
  assert.deepEqual(dates(r3.rows), dates(r2.rows), "no date moved");
  assert.deepEqual([r3.absorbed.key, r3.absorbed.ahead, r3.absorbed.words, r3.absorbed.from], [K, [A], "start 746 now", 2]);
  assert.match(r3.changes.at(-1).note, /^absorbed: ENTAPPS-746 jumped ahead of ENTAPPS-744; order only, no date moved$/);
  assert.equal(r3.jira, undefined, "the absorb writes nothing to Jira");
  assert.deepEqual(readJ(at(h, "roadmaps", `${EPIC}.r2.json`)).rows, r2.rows, "r2 kept as it was");

  // One line to each affected task lead, read back from its inbox: 744 (jumped over) and 746 (the jump).
  assert.deepEqual(out.jump.told, [{ seat: `${K}.task-lead`, confirmed: true }, { seat: `${A}.task-lead`, confirmed: true }]);
  const toA = inbox(h, `${A}.task-lead`);
  assert.equal(toA.length, 1);
  assert.match(toA[0], /^---\nkind: jump\n/);
  assert.match(toA[0], /ENTAPPS-746 jumped ahead of ENTAPPS-744 on Lannon's word \("start 746 now"\)\. ENTAPPS-744 keeps its place in line and its dates; it starts after ENTAPPS-746 merges\. Nothing to do now\./);
  assert.ok(inbox(h, `${K}.task-lead`).some((m) => /kind: jump/.test(m) && /goes ahead of ENTAPPS-744\. Order only: no date moved\. Build it as usual\./.test(m)));
  // The PM: kind jump at once, with the line for him; and the line on his bell.
  const toPm = inbox(h, `pm.${EPIC}`).filter((m) => /^---\nkind: jump\n/.test(m));
  assert.equal(toPm.length, 1);
  assert.match(toPm[0], /Absorbed as roadmap r3: the new order with his words, no date moved, nothing for him to approve\. Jira isn't written\./);
  assert.ok(toPm[0].includes(`"${SAID}"`));
  assert.ok((readJ(at(h, "pings.json")) as { title: string }[]).some((p) => p.title === SAID));

  // A second kick-off reaches the Planner already drawing: no second jump.
  ops(h, ["kickoff", K, "--jump", "--because", "start 746 now"], PM);
  assert.equal(jumps(h).length, 1);
});

test("AC-1: the map's and the Workshop's Kick off on an out-of-order ticket is a jump without --jump; its preview records nothing", () => {
  const h = seed("workshop");
  const dry = ops(h, kickoffCall(K, { dry: true }));
  assert.deepEqual([dry.dry, dry.jump?.would, dry.jump?.ahead, jumps(h).length], [true, "be a jump the PM absorbs", [A], 0]);
  const out = ops(h, kickoffCall(K, { dry: false, words: "do 746 first" }));
  assert.deepEqual([out.jump.state, out.jump.roadmap.as], ["started", "absorbed"]);
  const [j] = jumps(h);
  assert.deepEqual([j.by, j.words], ["workshop", `Lannon pressed Kick off in the Workshop: "do 746 first"`]);
  assert.deepEqual(map(h).rows.map((x: { key: string }) => x.key), [K, A, C]);
});

test("AC-2: a jump onto a part a running ticket holds is one Needs you row with three buttons; nothing starts until he picks", async () => {
  const h = seed("held");
  // 744 is in flight: its Planner drawing, no plan yet, so it holds every part.
  const crew = { key: A, workers: [], log: [], plan: { since: AT, because: "go", planner: { id: `seat:${A}:planner`, worktree: "/tmp/x", surface: null, history: [] } } };
  fs.mkdirSync(at(h, "crew"), { recursive: true });
  fs.writeFileSync(at(h, "crew", `${A}.json`), JSON.stringify(crew));
  const out = ops(h, ["kickoff", K, "--jump", "--because", "746 can't wait"], PM);
  assert.deepEqual([out.held, out.jump.state, out.jump.conflict.with], [true, "held", [A]]);
  assert.match(out.note, /^Nothing started: ENTAPPS-744 is in flight on every part \(ENTAPPS-746 has no plan yet: it touches every part\)\./);
  const nothing = () => assert.deepEqual([leadsOf(h, K).length, fs.existsSync(at(h, "plans", `${K}.kickoff.json`)), map(h).revision], [0, false, 2], "nothing started, the map untouched");
  nothing();
  // Again: the same jump, still one row, still nothing started.
  ops(h, ["kickoff", K, "--jump", "--because", "746 can't wait"], PM);
  nothing();
  process.env.OPS_HOME = h;
  const { heldJumps, jumpRow } = await import("../../lib/jump.ts");
  const rows = heldJumps().map(jumpRow);
  assert.equal(rows.length, 1, "exactly one Needs you row");
  assert.deepEqual(rows[0].actions.map((a) => a.label), ["Run side by side (rebase risk)", `Pause ${A} until this merges`, "Cancel the jump"]);
  assert.match(inbox(h, `pm.${EPIC}`).find((m) => /kind: jump/.test(m))!, /Nothing started: .*\n.*Run side by side \(rebase risk\) \/ Pause ENTAPPS-744 until this merges \/ Cancel the jump.*\n\s+ops floor jump j_ENTAPPS746_\d+ side\|pause\|cancel --because/);

  // He picks, through his PM (gh#419): no pick, no words, refused; Pause starts 746 and pauses 744.
  const id = jumps(h)[0].id;
  assert.match(refused(h, ["floor", "jump", id, "--because", "pause 744"], PM), /say his pick exactly: side, pause or cancel; there is no default/);
  assert.match(refused(h, ["floor", "jump", id, "pause"], PM), /only on Lannon's word/);
  nothing();
  const done = ops(h, ["floor", "jump", id, "pause", "--because", "pause 744 until 746 merges"], PM);
  assert.equal(done.ok, true, done.note);
  assert.match(done.confirmed, /the jump of ENTAPPS-746 reads started/);
  const [j] = jumps(h);
  assert.deepEqual([j.state, j.pick?.choice, leadsOf(h, K).length], ["started", "pause", 1]);
  assert.ok(inbox(h, `${A}.task-lead`).some((m) => /Lannon paused ENTAPPS-744 until ENTAPPS-746 merges \("pause 744 until 746 merges"\): no new change set of ENTAPPS-744 starts until then/.test(m)));
  assert.equal(heldJumps().length, 0, "the row is gone once he picked");
  const { pausedBy } = await import("../../lib/jump.ts");
  assert.match(pausedBy(A) ?? "", /^paused on Lannon's word until ENTAPPS-746 merges/);
});

test("AC-2: Cancel the jump ends it; nothing started, and the order stays", () => {
  const h = seed("cancel");
  fs.mkdirSync(at(h, "crew"), { recursive: true });
  fs.writeFileSync(at(h, "crew", `${A}.json`), JSON.stringify({ key: A, workers: [], log: [], plan: { since: AT, because: "go", planner: { id: `seat:${A}:planner`, worktree: "/tmp/x", surface: null, history: [] } } }));
  ops(h, ["kickoff", K, "--jump", "--because", "746 now"], PM);
  const id = jumps(h)[0].id;
  const r = ops(h, ["floor", "jump", id, "cancel", "--because", "cancel it, 744 first"], PM);
  assert.deepEqual([r.ok, jumps(h)[0].state, leadsOf(h, K).length, map(h).revision], [true, "cancelled", 0, 2]);
});

test("AC-3: a jump that would move a date is a normal proposed revision for his Approve; Jira untouched", () => {
  const h = seed("dates", { after746: [A] }), r2 = map(h);
  const out = ops(h, ["kickoff", K, "--jump", "--because", "746 before 744"], PM);
  assert.deepEqual([out.jump.state, out.jump.roadmap.as, out.jump.roadmap.revision], ["started", "proposed", 3]);
  assert.match(out.jump.said, /^Jumped ENTAPPS-746 ahead of ENTAPPS-744\. That moves dates \(ENTAPPS-746 waits on ENTAPPS-744, not started yet: .*\): roadmap r3 waits on your Approve, and Jira keeps its dates until then\.$/);
  const r3 = map(h);
  assert.deepEqual([r3.status, r3.approved.revision, r3.jump, r3.absorbed], ["proposed", 2, jumps(h)[0].id, undefined]);
  assert.deepEqual(r3.rows.map((x: { key: string }) => x.key), [K, A, C]);
  assert.deepEqual(r3.rows[0].after, [], "his word drops the wait he jumped");
  assert.notDeepEqual(dates(r3.rows), dates(r2.rows), "the dates move, for his Approve");
  assert.equal(r3.jira, undefined, "nothing written to Jira before he approves");
  assert.match(inbox(h, `pm.${EPIC}`).find((m) => /kind: jump/.test(m))!, /roadmap r3 is proposed and waits on his Approve; only that writes Jira\./);
});
