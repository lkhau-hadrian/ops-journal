// gh#400 FLOOR-8, through the real `ops`: a task lead started from each of the four paths (the
// floor's Start, the Workshop's Kick off, the PM's ops kickoff, ops launch in a terminal) gets the
// same seat, the same brief apart from who and why, the same floor row, and one check-in in its
// epic PM's inbox. Then ops claim on a seeded claims file, and the PM's answer through ops tell.
// Each path runs on its own scratch ~/.ops, seeded alike; a fake Jira and board (curl), a fake gh,
// a fake WezTerm that runs the window's command, and a fake Claude that binds as ops bind would.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { kickoffCall } from "../../../v2/src/lib/workshop-doors.ts";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ops-lead-start-"))); // /var is /private/var: the folder a window binds in is the real one
const BIN = path.join(HOME, "bin"), REPO = path.join(HOME, "app");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
for (const d of [BIN, path.join(HOME, "repos")]) fs.mkdirSync(d, { recursive: true });
const EPIC = "ENTAPPS-292", KEY = "ENTAPPS-320", SUB = "ENTAPPS-321", OTHER = "ENTAPPS-313";
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };
const row = (key: string, title: string, epic = EPIC, isEpic = false) => ({ key, title, status: "In Progress", statusCategory: "indeterminate", owner: "", epic: isEpic ? "" : epic, isEpic, planStart: "", planEnd: "", blockedBy: [] });
fs.writeFileSync(path.join(HOME, "board.json"), JSON.stringify({ tasks: [row(KEY, "My Legal Requests"), row(OTHER, "NDA Portal")], epics: [row(EPIC, "Legal intake", "", true)] }));
const issue = JSON.stringify({ key: KEY, fields: { summary: "[Legal] - My Legal Requests", status: { name: "In Progress" }, duedate: null, description: "The requests list.", issuetype: { subtask: false }, subtasks: [{ key: SUB, fields: { summary: "The list", status: { name: "To Do", statusCategory: { key: "new" } } } }] } });
const subIssue = JSON.stringify({ key: SUB, fields: { summary: "The list", status: { name: "To Do" }, description: "h2. Acceptance criteria\\n* it lists", issuetype: { subtask: true }, parent: { key: KEY, fields: { summary: "My Legal Requests" } } } });
// Jira answers with its status code last (-w); the board and the departments list don't.
fake("curl", `for u; do :; done
case "$u" in
  */api/pm/legal/board) cat ${JSON.stringify(path.join(HOME, "board.json"))} ;;
  */api/pm/departments) echo '{"departments":[]}' ;;
  */api/pm/*/board) echo '{"tasks":[]}' ;;
  */issue/${SUB}*) echo '${subIssue}'; printf '\\n200' ;;
  */issue/${KEY}*) echo '${issue}'; printf '\\n200' ;;
  *) echo '{}'; printf '\\n404' ;;
esac`);
fake("gh", "exit 1");
fake("osascript", "exit 1"); // no app in front: nothing to put back
// WezTerm runs the window's command (up to Claude, not the login shell after it) and gives a pane.
fs.writeFileSync(path.join(HOME, "wez.mjs"), `import { execFileSync } from "node:child_process";
const s = process.argv.at(-1).replace(/; exec \\$SHELL -l$/, "");
execFileSync("sh", ["-c", s], { stdio: "ignore", env: process.env });
console.log(String(4000 + Math.floor(Math.random() * 999)));`);
fake("wezterm", `exec node ${JSON.stringify(path.join(HOME, "wez.mjs"))} "$@"`);
// Claude: keeps the brief it was started with (a task lead's), then its SessionStart hook binds.
fake("claude", `[ "$OPS_ROLE" = manager ] && printf '%s' "$1" > "$OPS_HOME/lead-brief.md"
CLAUDE_CODE_SESSION_ID="sess-$$-$(date +%s)" exec node --no-warnings ${JSON.stringify(OPS)} bind`);

execFileSync("git", ["init", "-q", "-b", "main", REPO]);
execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one"]);

const base = { ...process.env, HOME, OPS_BOARD_URL: "http://board.test", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", OPS_TMUX: "0", PATH: `${BIN}:${process.env.PATH}`, TERM_PROGRAM: "", WEZTERM_PANE: "", TMUX: "", TMUX_PANE: "",
  OPS_SEGMENT_ID: "", OPS_TMUX_SESSION: "", CLAUDE_CODE_SESSION_ID: "", CLAUDE_SESSION_ID: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "", OPS_LAUNCH_TICKET: "", OPS_LAUNCH_JIRA: "", OPS_LAUNCH_SUB: "", OPS_RESUMED_FROM: "" };
const run = (home: string, args: string[], more: Record<string, string> = {}) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...base, OPS_HOME: home, ...more }, stdio: ["ignore", "pipe", "pipe"] });
const ops = (home: string, args: string[], more: Record<string, string> = {}) => JSON.parse(run(home, args, more));
const refused = (home: string, args: string[], more: Record<string, string> = {}) => { try { run(home, args, more); } catch (e) { return String((e as { stderr?: string }).stderr); } return assert.fail(`ops ${args.join(" ")} wasn't refused`); };
const at = (h: string, ...p: string[]) => path.join(h, ...p);
const readJ = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

/** A ~/.ops seeded alike for every path: the project, the ticket, an earlier lead on the epic, and its claims. */
function seed(name: string): string {
  const h = at(HOME, name);
  ops(h, ["project", "create", "app", "--repo", REPO]);
  ops(h, ["create", "My Legal Requests", "--project", "app", "--alias", KEY]);
  const other = ops(h, ["create", "NDA Portal", "--project", "app", "--alias", OTHER]).ticket.id as string;
  const f = at(h, "tickets", `${other}.json`), doc = readJ(f);
  doc.segments = [{ id: "s_other", started_at: "2026-11-29T18:00:00.000Z", ended_at: "2026-11-29T19:00:00.000Z", session_id: "other", term_id: null, surface_id: null, session_ref: null, cwd: REPO, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: "idle", role: "manager", jira_key: OTHER }];
  fs.writeFileSync(f, JSON.stringify(doc));
  fs.mkdirSync(at(h, "claims"), { recursive: true });
  fs.writeFileSync(at(h, "claims", `${EPIC}.json`), JSON.stringify({ epic: EPIC, claims: [
    { kind: "migration", value: "00031", key: "ENTAPPS-301", at: "2026-11-20T18:00:00.000Z", released: "2026-11-25T18:00:00.000Z" },
    { kind: "migration", value: "00032", key: OTHER, ref: "#212", at: "2026-11-29T18:00:00.000Z" },
    { kind: "migration", value: "00033", key: "ENTAPPS-314", ref: "#213", at: "2026-11-29T18:00:00.000Z" },
    { kind: "migration", value: "00034", key: "ENTAPPS-314", ref: "#213", at: "2026-11-29T18:00:00.000Z" },
  ] }));
  return h;
}

// The four ways in, each exactly as its caller sends it: /api/launch's manager (the floor's Start), the
// Workshop's Kick off (kickoffCall, /api/kickoff), the PM's ops kickoff from its own window, and a terminal.
const WORDS = "let's work on 320";
const PATHS = {
  floor: { args: ["launch", KEY, "--task-lead", "--by", "floor"], env: {} },
  workshop: { args: kickoffCall(KEY, { dry: false, words: WORDS }), env: {} },
  pm: { args: ["kickoff", KEY, "--because", WORDS], env: { OPS_ROLE: "pm", OPS_CHAIN_SCOPE: EPIC } },
  terminal: { args: ["launch", KEY, "--task-lead"], env: {} },
} as const;
type Got = { home: string; out: { seat: object; by: string; checkin: { seat: string } | null }; brief: string; rows: object[]; inbox: string[] };
const got: Record<string, Got> = {};

test("a task lead started from each of the four paths: one start", async (t) => {
  for (const [name, p] of Object.entries(PATHS)) {
    const home = seed(name);
    const r = ops(home, [...p.args], p.env);
    const out = name === "floor" || name === "terminal" ? r : r.lead;
    assert.ok(out, `${name}: a task lead started (${JSON.stringify(r).slice(0, 300)})`);
    const rows = fs.readdirSync(at(home, "tickets")).flatMap((f) => (readJ(at(home, "tickets", f)).segments as Record<string, unknown>[]))
      .filter((g) => g.role === "manager" && g.jira_key === KEY).map((g) => ({ role: g.role, jira_key: g.jira_key, jira_subtask: g.jira_subtask ?? null, chain_scope: g.chain_scope ?? null, seat_id: g.seat_id ?? null, worker_id: g.worker_id ?? null, cwd: g.cwd, ended: g.ended_at }));
    const box = at(home, "inbox", `pm.${EPIC}`);
    got[name] = { home, out, brief: fs.readFileSync(at(home, "lead-brief.md"), "utf8"), rows, inbox: fs.existsSync(box) ? fs.readdirSync(box).filter((f) => f.endsWith(".md")) : [] };
  }

  await t.test("the same seat: its env, its folder, its title", () => {
    for (const n of ["workshop", "pm", "terminal"]) assert.deepEqual(got[n].out.seat, got.floor.out.seat, n);
    assert.deepEqual(got.floor.out.seat, { env: { OPS_LAUNCH_TICKET: "001", OPS_LAUNCH_JIRA: KEY, OPS_LAUNCH_SUB: "", OPS_ROLE: "manager" }, cwd: REPO, title: `001 · ${KEY} task lead · starting…` });
    assert.deepEqual(Object.fromEntries(Object.entries(got).map(([n, g]) => [n, g.out.by])), { floor: "floor", workshop: "workshop", pm: "pm", terminal: "terminal" });
  });

  await t.test("the same floor row: one task lead segment, bound from the same env", () => {
    for (const [n, g] of Object.entries(got)) assert.equal(g.rows.length, 1, `${n}: one task lead on the floor`);
    for (const n of ["workshop", "pm", "terminal"]) assert.deepEqual(got[n].rows, got.floor.rows, n);
    assert.deepEqual(got.floor.rows[0], { role: "manager", jira_key: KEY, jira_subtask: null, chain_scope: null, seat_id: null, worker_id: null, cwd: REPO, ended: null });
  });

  await t.test("the same brief, apart from who and why; it carries the PM's context, the other leads' claims and the check-in", () => {
    const strip = (b: string) => b.replace(/^As of .*$/gm, "").replace(/^- Started .* PT by .*$/m, "- Started <when> by <who>");
    for (const n of ["workshop", "pm", "terminal"]) assert.equal(strip(got[n].brief), strip(got.floor.brief), n);
    const b = got.floor.brief;
    assert.match(b, /^You're the task lead for Jira ticket ENTAPPS-320/);
    assert.match(b, /How you started, and your project manager:/);
    assert.match(b, /Before your first `\S+ agent hand` or kick-off, run `\S+ inbox` and read its reply/);
    assert.match(b, /Your project manager's context for ENTAPPS-320 \(project ENTAPPS-292\), from its own records/);
    assert.match(b, /- ENTAPPS-313's task lead · closed · migration 00032 \(#212\)/);
    assert.match(b, /- ENTAPPS-314: migration 00033 \(#213\)/);
    assert.match(b, /claim next ENTAPPS-292 migration --key ENTAPPS-320/);
    assert.ok(b.indexOf("How you started") < b.lastIndexOf("Start with three lines"), "the block sits before the brief's last line");
    assert.match(got.floor.brief, /by Lannon, from the floor's Start\. The words: "Lannon pressed Start on the floor"/);
    assert.match(got.workshop.brief, /by Lannon, from the Workshop's Kick off\. The words: "Lannon pressed Kick off in the Workshop: "let's work on 320""/);
    assert.match(got.pm.brief, /by the project manager, through its kick-off\. The words: "let's work on 320"/);
  });

  await t.test("one check-in in the epic PM's inbox, naming who started it", () => {
    for (const [n, g] of Object.entries(got)) {
      assert.equal(g.inbox.length, 1, `${n}: one check-in`);
      const text = fs.readFileSync(at(g.home, "inbox", `pm.${EPIC}`, g.inbox[0]), "utf8");
      assert.match(text, /^---\nkind: lead-start\n/);
      assert.match(text, new RegExp(`ENTAPPS-320's task lead started \\(by ${{ floor: "Lannon, from the floor's Start", workshop: "Lannon, from the Workshop's Kick off", pm: "the project manager, through its kick-off", terminal: "Lannon, from a terminal \\(ops launch --task-lead\\)" }[n]}\\): `));
      assert.match(text, /tell ENTAPPS-320 "<your reply>"/);
    }
  });

  await t.test("the same log line on the crew, and the kick-off still reaches the lead it started", () => {
    for (const [n, g] of Object.entries(got)) {
      const c = readJ(at(g.home, "crew", `${KEY}.json`));
      assert.equal(c.leadStart.by, n);
      assert.ok(c.log.some((l: { text: string }) => /^ENTAPPS-320's task lead started \(by .*\): ".*"\. Its check-in is in the ENTAPPS-292 project manager's inbox\.$/.test(l.text)), n);
    }
    for (const n of ["workshop", "pm"]) assert.ok(fs.readdirSync(at(got[n].home, "inbox", `${KEY}.task-lead`)).some((f) => f.endsWith("-plan.md")), `${n}: the kick-off's note to the lead`);
  });

});

test("ops claim: the next free migration number, a held one refused naming its holder, one claimed and released", () => {
  const h = seed("claims");
  assert.equal(ops(h, ["claim", "next", EPIC, "migration"]).next, "00035");
  const no = refused(h, ["claim", EPIC, "migration", "00032", "--key", KEY]);
  assert.match(no, /migration 00032 on ENTAPPS-292 is held by ENTAPPS-313 \(#212\), since 29 Nov/);
  assert.match(refused(h, ["claim", EPIC, "migration", "32", "--key", KEY]), /held by ENTAPPS-313 \(#212\)/, "32 is 00032");
  // 00031 was released on merge: never handed out again, but free to nothing.
  const mine = ops(h, ["claim", "next", EPIC, "migration", "--key", KEY, "--ref", "#220"]);
  assert.deepEqual([mine.next, mine.claimed], ["00035", true]);
  assert.equal(ops(h, ["claim", "next", EPIC, "migration"]).next, "00036");
  assert.equal(ops(h, ["claim", EPIC, "file", "./supabase/migrations/", "--key", KEY]).fresh, true);
  assert.match(refused(h, ["claim", EPIC, "file", "supabase/migrations", "--key", OTHER]), /file supabase\/migrations on ENTAPPS-292 is held by ENTAPPS-320/);
  assert.match(refused(h, ["claim", EPIC, "migration", "00040", "--key", OTHER], { OPS_ROLE: "manager", OPS_LAUNCH_JIRA: KEY }), /you're ENTAPPS-320's task lead/);
  assert.match(run(h, ["claim", "list", EPIC]), /ENTAPPS-320: migration 00035 \(#220\)/);
  assert.equal(ops(h, ["claim", "release", EPIC, "--key", KEY]).released.length, 2);
  assert.equal(ops(h, ["claim", "next", EPIC, "migration"]).next, "00036", "a released number is never handed out again");
  // A migrations folder's numbers count too.
  const dir = at(HOME, "migrations"); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, "00041_add_requests.sql"), "");
  assert.equal(ops(h, ["claim", "next", EPIC, "migration", "--dir", dir]).next, "00042");
});

test("the PM answers the check-in with ops tell <KEY>: to the lead's inbox, once without --because", () => {
  const h = got.floor?.home ?? assert.fail("the four-path test runs first");
  const pm = { OPS_ROLE: "pm", OPS_CHAIN_SCOPE: EPIC };
  const r = ops(h, ["tell", KEY, "You're step 2: 313 holds 00032; take 00035."], pm);
  assert.deepEqual([r.seat, r.checkin_reply], [`${KEY}.task-lead`, true]);
  const box = at(h, "inbox", `${KEY}.task-lead`);
  const f = fs.readdirSync(box).find((x) => x.endsWith("-checkin-reply.md"))!;
  assert.match(fs.readFileSync(path.join(box, f), "utf8"), /from: the ENTAPPS-292 project manager, through Mission Control\n[\s\S]*The answer to your check-in: You're step 2/);
  assert.match(refused(h, ["tell", KEY, "And another thing."], pm), /only on Lannon's word/);
  assert.match(refused(h, ["tell", KEY, "Hello."], { OPS_ROLE: "pm", OPS_CHAIN_SCOPE: "ENTAPPS-999" }), /not in ENTAPPS-999/);
  assert.match(refused(h, ["tell", KEY, "Hello."]), /a task lead hears its project manager/);
});
