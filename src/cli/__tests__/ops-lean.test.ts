// gh#509 AC-1 end to end, through the real `ops`: a Builder whose `ops agent done` is refused hears how its
// work goes on without it, and the refusal is a defect (gh#461); `ops agent push` pushes its branch (real git,
// a bare origin) and opens its PR (a fake gh); the next beat adopts that PR with no hand action, and the
// stop counts as MC time from the refusal to the adoption. Then `ops chain director mc` (AC-3) totals the
// week's stops by root in minutes. Scratch HOME and ~/.ops, a fake Jira (curl), gh and tmux; no real writes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-lean-"));
const OPS_HOME = path.join(HOME, ".ops"), BIN = path.join(HOME, "bin");
process.env.OPS_HOME = OPS_HOME; // before the in-process imports below read it
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const ORIGIN = path.join(HOME, "origin.git"), REPO = path.join(HOME, "repo"), WT = path.join(HOME, "repo-test-1");
for (const d of [BIN, OPS_HOME]) fs.mkdirSync(d, { recursive: true });
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
fake("curl", `for u; do :; done
case "$u" in
  */issue/TEST-2*) echo '{"key":"TEST-2","fields":{"summary":"Build it","status":{"name":"In Progress"},"issuetype":{"subtask":true},"parent":{"key":"TEST-1","fields":{"summary":"The story"}}}}' ;;
  *) echo '{"key":"TEST-1","fields":{"summary":"The story","status":{"name":"In Progress"},"issuetype":{"subtask":false},"subtasks":[]}}' ;;
esac
printf '\\n200'`);
fake("tmux", "echo 'no server running' >&2; exit 1");
fake("claude", "exit 0");
// gh: pr create records its arguments and answers with PR #77's URL; pr list --head answers [] (none open yet).
fake("gh", `if [ "$1 $2" = "pr create" ]; then printf '%s\\n' "$@" > ${HOME}/gh-create; echo "https://github.com/o/r/pull/77"; exit 0; fi
if [ "$1 $2" = "pr list" ]; then echo '[]'; exit 0; fi
exit 1`);
const env = { ...process.env, HOME, OPS_HOME, OPS_BOARD_URL: "http://127.0.0.1:9", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX_BIN: path.join(BIN, "tmux"), PATH: `${BIN}:${process.env.PATH}`,
  OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_BIN: "" };
const SEAT = { OPS_SEAT: "seat:TEST-1:builder", OPS_LAUNCH_JIRA: "TEST-1", OPS_LAUNCH_SUB: "TEST-2" };
const run = (args: string[], more: Record<string, string> = {}, cwd = HOME) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", cwd, env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
const ops = (...args: string[]) => JSON.parse(run(args));
const refusedWith = (args: string[], more: Record<string, string>, cwd = HOME) => { try { run(args, more, cwd); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" }).trim();

// origin with main; the project's repo cloned from it; the ticket's worktree on agent/test-1 with one commit.
execFileSync("git", ["init", "-q", "--bare", "-b", "main", ORIGIN]);
execFileSync("git", ["clone", "-q", ORIGIN, REPO]);
g(REPO, "commit", "-q", "--allow-empty", "-m", "one"); g(REPO, "push", "-q", "origin", "main");
g(REPO, "worktree", "add", "-q", "-b", "agent/test-1", WT);
fs.writeFileSync(path.join(WT, "a.txt"), "built\n"); g(WT, "add", "a.txt"); g(WT, "commit", "-q", "-m", "Build the thing");

const { newLoop, enqueue } = await import("../../lib/build-loop.ts");
const { readCrew, saveCrew } = await import("../../lib/crew.ts");
const { beatLoop } = await import("../../lib/loop-beat.ts");
const { parsePrs } = await import("../../lib/prs.ts");
const { readDefects } = await import("../../lib/defects.ts");
const { overheadOf } = await import("../../lib/lean.ts");

ops("project", "create", "p", "--repo", REPO);
ops("create", "The story", "--project", "p", "--alias", "TEST-1");
const STARTED = new Date(Date.now() - 2 * 3_600_000).toISOString();
{
  const l = newLoop("TEST-1", { repo: REPO, worktree: WT, base: g(REPO, "rev-parse", "main") });
  enqueue(l, "TEST-2");
  Object.assign(l.items[0], { state: "building", started: STARTED });
  fs.mkdirSync(path.join(OPS_HOME, "crew"), { recursive: true });
  fs.writeFileSync(path.join(OPS_HOME, "crew", "TEST-1.json"), JSON.stringify({ key: "TEST-1", workers: [], log: [{ ts: STARTED, text: "Lannon handed TEST-2 to the builder; it starts now.", subtask: "TEST-2" }], loop: l }));
}

test("AC-1: the Builder's done is refused, it's told how to go on, and the refusal is a defect", () => {
  const err = refusedWith(["agent", "done", "TEST-2", "--report", path.join(HOME, "no-report.json")], SEAT, WT);
  assert.match(err, /ops: can't read .*no-report\.json/);
  assert.match(err, /Your work doesn't wait on this \(gh#509\)\. Once it's committed and tested, run {2}ops agent push TEST-2 {2}:/);
  const d = readDefects().filter((x) => x.kind === "refusal");
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].seat, d[0].key], ["seat:TEST-1:builder", "TEST-2"]);
  assert.match(d[0].command!, /^ops agent done TEST-2 --report /);
});

test("AC-1: ops agent push from the Builder's worktree pushes its branch and opens its PR naming the sub-task", () => {
  const r = JSON.parse(run(["agent", "push", "TEST-2"], SEAT, WT));
  assert.deepEqual([r.ok, r.branch, r.already, r.commits, r.pr.number], [true, "agent/test-1", false, 1, 77]);
  assert.equal(g(ORIGIN, "rev-parse", "agent/test-1"), g(WT, "rev-parse", "HEAD"), "origin has the Builder's head");
  const args = fs.readFileSync(path.join(HOME, "gh-create"), "utf8").split("\n");
  assert.equal(args[args.indexOf("--title") + 1], "TEST-2: Build the thing");
  assert.equal(args[args.indexOf("--head") + 1], "agent/test-1");
  assert.equal(readDefects().filter((x) => x.kind === "refusal").length, 1, "push itself wasn't refused");
});

test("AC-1: the next beat adopts the PR with no hand action, and the refusal counts as MC time until then", () => {
  const c = readCrew("TEST-1") as Parameters<typeof beatLoop>[0];
  const prs = parsePrs(JSON.stringify([{ number: 77, title: "TEST-2: Build the thing", url: "https://github.com/o/r/pull/77", headRefName: "agent/test-1", baseRefName: "main", isDraft: false, state: "OPEN", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), mergedAt: null }]), "o/r", false);
  const io = { spawn: () => "", tell: () => false, alive: () => false, close: () => {}, brief: () => "", openPr: () => assert.fail("Mission Control opens no PR"), baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: () => {}, nudge: () => {}, head: () => null, prState: () => ({ state: "open" as const, mergedAt: null }), reset: () => ({ tag: null, leftovers: false }), lead: () => null, prsNaming: () => prs };
  beatLoop(c, io);
  saveCrew(c);
  const i = readCrew("TEST-1").loop!.items[0];
  assert.deepEqual([i.state, i.pr?.number], ["pr-open", 77]);
  const adopted = readCrew("TEST-1").log.filter((l) => l.text.startsWith("adopted: PR #77"));
  assert.equal(adopted.length, 1);
  // From the start to the refusal it was building; from the refusal to the adoption, MC; then the PR waits on people.
  const o = overheadOf(readCrew("TEST-1"), readDefects(), new Date(Date.parse(adopted[0].ts) + 60_000).toISOString());
  assert.ok(o.building > 1.9 * 3_600_000, "two hours building");
  assert.ok(o.mc > 0 && o.mc < 60_000, "the refusal held it until the adoption");
  assert.ok(o.people >= 59_000 && o.people <= 61_000, "after the adoption, the PR waits on the merge");
});

test("AC-1: push is refused, saying why, on a dirty worktree and on a parked plan; nothing is pushed", () => {
  fs.writeFileSync(path.join(WT, "b.txt"), "half\n");
  assert.match(refusedWith(["agent", "push", "TEST-2"], SEAT, WT), /uncommitted changes in the worktree:\n\?\? b\.txt\ncommit them/);
  fs.rmSync(path.join(WT, "b.txt"));
  const c = JSON.parse(fs.readFileSync(path.join(OPS_HOME, "crew", "TEST-1.json"), "utf8"));
  c.plan = { parked: { at: new Date().toISOString(), because: "hold Legal until Monday", by: "lannon" } };
  fs.writeFileSync(path.join(OPS_HOME, "crew", "TEST-1.json"), JSON.stringify(c));
  assert.match(refusedWith(["agent", "push", "TEST-2"], SEAT, WT), /parked on Lannon's word \("hold Legal until Monday"\)/);
  assert.doesNotMatch(refusedWith(["agent", "push", "TEST-2"], SEAT, WT), /gh#509\)\. Once/, "push's own refusal doesn't point at push");
});

test("AC-3: ops chain director mc totals the week's MC stops by root in minutes", () => {
  // ENTAPPS-763's stall in small: done refused 50 minutes ago, its item next moved 30 minutes after; and a 12-minute permission dialog.
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  fs.appendFileSync(path.join(OPS_HOME, "defects.jsonl"), [
    { id: "refusal:763", kind: "refusal", seat: "seat:ENTAPPS-292:S1:builder", title: "seat:ENTAPPS-292:S1:builder", key: "ENTAPPS-763", command: "ops agent done ENTAPPS-763 --report r.json", message: "no agent ENTAPPS-763", since: ago(50), ended: ago(50), waited_ms: 0, sig: "refusal: ops agent: no agent KEY" },
    { id: "permission:p@1", kind: "permission", seat: "seat:ENTAPPS-292:S1:builder", title: "Builder", key: "ENTAPPS-763", command: "npm test", since: ago(45), ended: ago(33), waited_ms: 12 * 60_000, sig: "permission: npm test" },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");
  fs.writeFileSync(path.join(OPS_HOME, "crew", "ENTAPPS-292.json"), JSON.stringify({ key: "ENTAPPS-292", workers: [], log: [{ ts: ago(20), text: "The builder finished ENTAPPS-763: done.", subtask: "ENTAPPS-763" }] }));
  const out = run(["chain", "director", "mc"]);
  assert.match(out, /^Mission Control stopped work 42 min in all this week \(a refused command counts until its item next moved\)\. By root, most first:$/m);
  assert.match(out, /^- 1× refusal: ops agent: no agent KEY · not filed yet · last .* PT · 30 min$/m);
  assert.match(out, /^- 1× permission: npm test · not filed yet · last .* PT · 12 min$/m);
});
