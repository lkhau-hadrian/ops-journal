// Every stop for Lannon that isn't a real decision is a defect (gh#461): logged once with the seat,
// ticket and command, ended with how long it waited, filed on one GitHub issue per root, and counted
// by kind in `ops chain director mc`. Seeded screens and a scratch ~/.ops; GitHub is a fake.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { execFileSync, spawnSync } from "node:child_process";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-defects-"));
process.env.OPS_HOME = HOME;
const { refreshPermissions } = await import("../permission.ts");
const { refreshChoices } = await import("../choice.ts");
const d = await import("../defects.ts");
const { leadDown } = await import("../lead-down.ts");

const FILE = path.join(HOME, "defects.jsonl");
const lines = () => (fs.existsSync(FILE) ? fs.readFileSync(FILE, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const reset = () => { for (const f of ["defects.jsonl", "defect-issues.json", "permissions.json", "choices.json"]) fs.rmSync(path.join(HOME, f), { force: true }); };
const T = (m: number) => new Date(Date.parse("2026-11-30T20:00:00Z") + m * 60_000).toISOString();

const DIALOG = (cmd: string) => `⏺ Reading my inbox.
╭──────────────────────────────────────────────────────────────╮
│ Bash command                                                 │
│                                                              │
│   ${cmd}
│   Read the task lead's inbox                                 │
│                                                              │
│ Do you want to proceed?                                      │
│ ❯ 1. Yes                                                     │
│   2. Yes, and don't ask again for ops inbox commands in /Users/x/repos/litt │
│   3. No, and tell Claude what to do differently (esc)        │
╰──────────────────────────────────────────────────────────────╯`;
const BOX = "✻ Worked for 1m 8s\n────────────\n❯ \n────────────\n  ⏵⏵ auto mode on";
const LEAD = { surface: "tmux:mc-293-lead", title: "ENTAPPS-293 task lead", seat: "mgr:ENTAPPS-293", key: "ENTAPPS-293" };
const beat = (screen: string, at: string) => d.noteStops("permission", d.permissionStops(refreshPermissions([{ ...LEAD, screen }], at)), at);

test("AC-1: a permission dialog on a task lead seat is one defect naming the command; a second beat doesn't duplicate it; it ends with how long it waited", () => {
  reset();
  const first = beat(DIALOG("ops inbox ENTAPPS-293.task-lead"), T(0));
  assert.equal(first.opened.length, 1);
  const again = beat(DIALOG("ops inbox ENTAPPS-293.task-lead"), T(10));
  assert.deepEqual(again, { opened: [], ended: [] }, "the same dialog a beat later is the same defect");
  assert.equal(lines().length, 1, "one line in defects.jsonl");
  const [row] = d.readDefects();
  assert.equal(row.kind, "permission");
  assert.equal(row.command, "ops inbox ENTAPPS-293.task-lead");
  assert.equal(row.seat, "mgr:ENTAPPS-293");
  assert.equal(row.key, "ENTAPPS-293");
  assert.equal(row.since, T(0));
  assert.equal(row.sig, "permission: ops inbox KEY.task-lead", "one root for every ticket's task lead");
  // The floor row says it: who, the command, how long so far.
  const floor = d.defectLine(row, T(10));
  assert.equal(floor.title, "Defect: ENTAPPS-293 task lead stopped on a permission dialog for `ops inbox ENTAPPS-293.task-lead`");
  assert.match(floor.detail, /waiting 10 min so far/);
  // The pane moves on: the defect ends, with the wait.
  const gone = beat(BOX, T(25));
  assert.equal(gone.ended.length, 1);
  assert.equal(d.readDefects()[0].waited_ms, 25 * 60_000);
  assert.match(d.defectLine(d.readDefects()[0], T(26)).detail, /waited 25 min/);
  // The same command asked again later is a new stop, a second defect.
  beat(DIALOG("ops inbox ENTAPPS-293.task-lead"), T(40));
  assert.equal(d.readDefects().length, 2);
});

test("an unread pane keeps its defect open: no answer isn't an end", () => {
  reset();
  beat(DIALOG("gh pr create --fill"), T(0));
  d.noteStops("permission", d.permissionStops(refreshPermissions([{ ...LEAD, screen: null }], T(10))), T(10));
  assert.equal(d.readDefects()[0].ended, undefined);
});

const MENU = (q: string, a: string, b: string) => ` ☐ Next\n\n${q}\n\n❯ 1. ${a}\n  2. ${b}\n  3. Type something.\n\nEnter to select · ↑/↓ to navigate · Esc to cancel`;

test("a choice menu is a defect unless it's one of his real decisions (production data, legal wording, scope, dates)", () => {
  reset();
  const w = (screen: string) => [{ surface: "tmux:mc-831-b", title: "ENTAPPS-831 S1 Builder", seat: "seat:ENTAPPS-831:S1:builder", key: "ENTAPPS-831", screen }];
  const go = d.noteStops("choice", d.choiceStops(refreshChoices(w(MENU("Shall I go ahead and open the PR?", "Go", "Wait")), T(0))), T(0));
  assert.equal(go.opened.length, 1, "a 'say go' is a defect");
  assert.equal(go.opened[0].command, "Next: Shall I go ahead and open the PR?");
  reset();
  const scope = d.noteStops("choice", d.choiceStops(refreshChoices(w(MENU("Which scope for S1?", "Only the list", "List and detail")), T(0))), T(0));
  assert.deepEqual(scope.opened, [], "a scope question is his to answer, never a defect");
});

test("AC-2: a seat's ops command refused (exit 1) is recorded with the command and the message", () => {
  reset();
  const OPS = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
  const env = { ...process.env, OPS_HOME: HOME, OPS_SEAT: "seat:ENTAPPS-831:S1:builder", OPS_LAUNCH_JIRA: "ENTAPPS-831", OPS_LAUNCH_SUB: "ENTAPPS-840", OPS_ROLE: "", OPS_WORKER: "" };
  const r = spawnSync("node", ["--no-warnings", OPS, "labels", "automerge", "acme/litt", "on"], { env, encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  const [row] = d.readDefects();
  assert.equal(row.kind, "refusal");
  assert.equal(row.seat, "seat:ENTAPPS-831:S1:builder");
  assert.equal(row.key, "ENTAPPS-840");
  assert.equal(row.command, "ops labels automerge acme/litt on");
  assert.equal(row.message, "auto-merge is Lannon's switch: run this in your own terminal, not from an agent's session");
  assert.doesNotMatch(row.message!, /^ops: /, "the message as said, without the prefix");
  // From Lannon's own terminal (no seat), a refusal is his, not a defect.
  reset();
  const mine = spawnSync("node", ["--no-warnings", OPS, "nosuchcommand"], { env: { ...process.env, OPS_HOME: HOME, OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "" }, encoding: "utf8" });
  assert.equal(mine.status, 1);
  assert.deepEqual(d.readDefects(), []);
});

test("a task lead not running with unread work is one not-running defect per message (gh#442's wake feeds it)", () => {
  reset();
  const c = { key: "ENTAPPS-746", workers: [], log: [], loop: { items: [{ key: "ENTAPPS-818", state: "building" }] } } as never;
  const m = { name: "20261130T231000-tell.md", kind: "tell", key: "tell:x", from: "the PM", at: "2026-11-30T23:10:00.000Z", text: "…" };
  const io = { unread: () => [m], live: () => null, open: () => true, wake: () => ({ surface: "tmux:lead" }), ping: () => {}, at: "2026-11-30T23:40:00.000Z",
    defect: (msg: typeof m) => { d.noteNotRunning({ seat: "mgr:ENTAPPS-746", title: "ENTAPPS-746 task lead", key: "ENTAPPS-746", msg }, "2026-11-30T23:40:00.000Z"); } };
  leadDown(c, io);
  leadDown(c, io);
  const all = d.readDefects();
  assert.equal(all.length, 1);
  assert.equal(all[0].kind, "not-running");
  assert.equal(all[0].waited_ms, 30 * 60_000, "it waited half an hour unread before the wake");
  assert.equal(all[0].sig, "not-running: task lead");
});

test("filing: one issue per root, each later stop counted onto it as a comment; an open prompt waits 30 min before filing", () => {
  reset();
  const made: { title: string; body: string }[] = [], comments: { n: number; body: string }[] = [];
  const io: import("../defects.ts").FileIo = { find: () => null, create: (title, body) => { made.push({ title, body }); return 901; }, comment: (n, body) => { comments.push({ n, body }); return true; } };
  beat(DIALOG("ops inbox ENTAPPS-293.task-lead"), T(0));
  assert.deepEqual(d.fileDefects(io, T(5)), [], "still open and young: not filed yet");
  const f = d.fileDefects(io, T(31));
  assert.deepEqual(f, [{ issue: 901, sig: "permission: ops inbox KEY.task-lead", count: 1, created: true }]);
  assert.equal(made[0].title, "Defect: permission: ops inbox KEY.task-lead");
  assert.match(made[0].body, /ENTAPPS-293 task lead \(`mgr:ENTAPPS-293`\) · ENTAPPS-293 · `ops inbox ENTAPPS-293\.task-lead`/);
  assert.deepEqual(d.fileDefects(io, T(32)), [], "filed once");
  // The same root again: counted onto gh#901, no new issue.
  beat(BOX, T(33));
  beat(DIALOG("ops inbox ENTAPPS-293.task-lead"), T(40));
  beat(BOX, T(41));
  const g = d.fileDefects(io, T(42));
  assert.deepEqual(g.map((x) => [x.issue, x.created, x.count]), [[901, false, 1]]);
  assert.equal(made.length, 1);
  assert.match(comments[0].body, /^1 more \(2 in all\):/);
  assert.ok(d.readDefects().every((x) => x.issue === 901));
});

test("filing finds an open issue of the same root before creating one, and a failed create leaves it to the next beat", () => {
  reset();
  d.recordDefect({ kind: "refusal", id: "refusal:a", seat: "mgr:X-1", title: "mgr:X-1", key: "X-1", command: "ops floor show X", message: "no live window for X", since: T(0) }, T(0));
  const none: import("../defects.ts").FileIo = { find: () => null, create: () => null, comment: () => true };
  assert.deepEqual(d.fileDefects(none, T(1)), []);
  assert.equal(d.readDefects()[0].issue, undefined);
  const comments: number[] = [];
  const found: import("../defects.ts").FileIo = { find: (t) => (t === "Defect: refusal: ops floor: no live window for X" ? 77 : null), create: () => { throw new Error("must not create"); }, comment: (n) => { comments.push(n); return true; } };
  assert.equal(d.fileDefects(found, T(2))[0].issue, 77);
  assert.deepEqual(comments, [77]);
});

test("AC-3: ops chain director mc shows the week's defects by kind and count", () => {
  reset();
  beat(DIALOG("ops inbox ENTAPPS-293.task-lead"), T(0));
  beat(BOX, T(12));
  beat(DIALOG("ops inbox ENTAPPS-293.task-lead"), T(20));
  d.recordDefect({ kind: "refusal", id: "refusal:b", seat: "seat:ENTAPPS-831:S1:builder", title: "seat:ENTAPPS-831:S1:builder", key: "ENTAPPS-831", command: "ops kickoff ENTAPPS-831", message: "a seat can't kick off a plan", since: T(5) }, T(5));
  d.recordDefect({ kind: "refusal", id: "refusal:old", seat: "x", title: "x", key: null, command: "ops tell", message: "old", since: "2026-11-01T00:00:00.000Z" }, "2026-11-01T00:00:00.000Z");
  const sec = d.defectsSection(d.readDefects(), T(30)).join("\n");
  assert.match(sec, /^## Defects this week \(gh#461\): 3 stops for Lannon that weren't real decisions/);
  assert.match(sec, /^- permission dialog: 2 \(1 still waiting\) · 12 min waited in all$/m);
  assert.match(sec, /^- ops refusal: 1$/m);
  assert.match(sec, /^- 2× permission: ops inbox KEY\.task-lead · not filed yet/m);
  assert.doesNotMatch(sec, /old/, "only the last seven days");

  // The command itself, with gh unreachable (a stub that fails): the section is there all the same.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "ops-defects-bin-"));
  fs.writeFileSync(path.join(bin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const OPS = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
  const out = execFileSync("node", ["--no-warnings", OPS, "chain", "director", "mc"], { env: { ...process.env, OPS_HOME: HOME, PATH: `${bin}:${process.env.PATH}`, OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "" }, encoding: "utf8" });
  assert.match(out, /## Defects this week \(gh#461\): \d+ stops?/);
  assert.match(out, /- permission dialog: 2/);
  assert.match(out, /- ops refusal: 1/);
});

test("sigOf: one root per command's leading words, keys and numbers folded", () => {
  assert.equal(d.sigOf({ kind: "permission", command: "gh pr create --fill", seat: null, title: "" }), "permission: gh pr create");
  assert.equal(d.sigOf({ kind: "refusal", command: "ops floor show ENTAPPS-12", message: "no live window for ENTAPPS-12 after 3 tries", seat: null, title: "" }), "refusal: ops floor: no live window for KEY after N tries");
  assert.equal(d.sigOf({ kind: "not-running", command: null, seat: "seat:ENTAPPS-746:S1:builder", title: "" }), "not-running: Builder");
});
