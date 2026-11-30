// ops floor from the command line (gh#419, FLOOR-16), on a scratch ~/.ops and a board that can't be reached:
// refused without --because before anything is read; a PM seat started before roles were in its env (ticket
// 211's, 30 Nov) gets its role and scope from its office ticket, never from a flag; a rule lands end to end.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-floor-"));
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const base: NodeJS.ProcessEnv = { ...process.env, OPS_HOME: HOME, OPS_BOARD_URL: "http://127.0.0.1:9", OPS_TMUX: "0" };
for (const k of ["OPS_ROLE", "OPS_CHAIN_SCOPE", "OPS_SEAT", "OPS_WORKER", "OPS_SEGMENT_ID", "OPS_LAUNCH_TICKET", "OPS_TMUX_SESSION", "TMUX", "TMUX_PANE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID"]) delete base[k];
const run = (env: NodeJS.ProcessEnv, ...args: string[]) => {
  try { return { code: 0, out: execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }), err: "" }; }
  catch (e) { const x = e as { status: number; stdout?: string; stderr?: string }; return { code: x.status, out: x.stdout ?? "", err: x.stderr ?? "" }; }
};

// The PM's office, as `ops launch <EPIC> --pm` makes it; then a seat on it with no role in its env.
const office = (JSON.parse(run({ ...base, OPS_ROLE: "", OPS_CHAIN_SCOPE: "" }, "launch", "ENTAPPS-292", "--pm", "--dry").out) as { ticket_id: string }).ticket_id;
const oldPm = { ...base, OPS_LAUNCH_TICKET: office };

test("every action is refused without --because, before anything is read", () => {
  for (const args of [["approve", "plan", "ENTAPPS-831", "--revision", "2"], ["answer", "q_abc", "a"], ["answer", "menu:ENTAPPS-831.S1.builder", "1"], ["permit", "ENTAPPS-293.task-lead", "once"],
    ["merge", "Hadrian-MTV/litt#412"], ["done", "ENTAPPS-845"], ["append", "legal"], ["rule", "check commits"], ["fold", "r_1", "r_2", "--into", "one"]]) {
    const r = run(oldPm, "floor", ...args);
    assert.equal(r.code, 1, args.join(" "));
    assert.match(r.err, /only on Lannon's word: pass --because "<his words, quoted>"\. Nothing was done\./, args.join(" "));
    const r2 = run(oldPm, "floor", ...args, "--because", "<his words>");
    assert.match(r2.err, /only on Lannon's word/, `${args.join(" ")}: the usage's placeholder is no words`);
  }
  assert.equal(fs.existsSync(path.join(HOME, "decisions")), false, "nothing logged");
});

test("a PM seat with no OPS_ROLE in its env: its role and scope come from its office ticket; a rule lands, his words logged", () => {
  const r = run(oldPm, "floor", "rule", "--because", '"always check for a commit before counting a To Do sub-task as open"');
  assert.equal(r.code, 0, r.err);
  const x = JSON.parse(r.out) as { ok: boolean; key: string; by: string; seat: string; confirmed: string; words: string };
  assert.deepEqual([x.ok, x.key, x.by], [true, "ENTAPPS-292", "the ENTAPPS-292 project manager"]);
  assert.match(x.seat, /playbook/);
  assert.match(x.confirmed, /the playbook holds r_/);
  const rules = JSON.parse(fs.readFileSync(path.join(HOME, "playbook.json"), "utf8")) as { rule: string; why: string; from: string }[];
  assert.equal(rules[0].rule, "always check for a commit before counting a To Do sub-task as open", "his words are the rule");
  assert.equal(rules[0].from, "ENTAPPS-292");
  const log = fs.readFileSync(path.join(HOME, "decisions", "ENTAPPS-292.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { words: string; floor: string; by: string });
  assert.deepEqual([log.length, log[0].floor, log[0].by, log[0].words], [1, "rule", "Lannon", "always check for a commit before counting a To Do sub-task as open"]);
});

test("a role is never taken from what the caller passes", () => {
  const r = run(base, "floor", "rule", "x", "--role", "pm", "--scope", "all", "--because", "yes");
  assert.equal(r.code, 1);
  assert.match(r.err, /none of them/);
  const seat = run({ ...oldPm, OPS_SEAT: "seat:ENTAPPS-831:builder" }, "floor", "rule", "x", "--because", "yes");
  assert.match(seat.err, /never carries Lannon's words/, "a Builder's seat never falls back to a lead's role");
});

test("ops tell from the same seat: it speaks as its project manager (the board is what it can't reach), not as a stranger", () => {
  const r = run(oldPm, "tell", "ENTAPPS-737", "Your check-in: go ahead with S1");
  assert.equal(r.code, 1);
  assert.match(r.err, /can't check which project ENTAPPS-737 is in: Mission Control's board on :3010 isn't answering/);
  assert.doesNotMatch(r.err, /a task lead hears its project manager/);
});

test("approve as Lannon's own command still refuses a PM seat whose role came from its record", () => {
  assert.match(run(oldPm, "roadmap", "approve", "ENTAPPS-292", "--revision", "1", "--because", "yes").err, /approving a roadmap is Lannon's word/);
  assert.match(run(oldPm, "northstar", "approve", "ENTAPPS-292", "--version", "1", "--because", "yes").err, /approving a north star is Lannon's word/);
});

test("permit names the dialog when there's no seat to read, and never presses without his choice", () => {
  const r = run(oldPm, "floor", "permit", "ENTAPPS-293.task-lead", "--because", "yes");
  assert.equal(r.code, 1);
  assert.match(r.err, /no live window for ENTAPPS-293\.task-lead/);
});

test("OPS_ROLE set empty (every window launchEnv opens that's no lead, and the app's buttons) never falls back to the record", () => {
  const r = run({ ...oldPm, OPS_ROLE: "" }, "floor", "rule", "x", "--because", "yes");
  assert.match(r.err, /none of them/);
});
