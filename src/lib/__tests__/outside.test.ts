// The floor tells the truth (gh#399, FLOOR-7). Seeded as 30 Nov found it: ENTAPPS-742 built by the 292
// PM's own subagents, PR #205 merged on agent/entapps-742-form with no task lead seat; ENTAPPS-737
// whose task lead opened only after its PR #201 merged; a ticket on the loop whose PR the loop
// recorded; and a Builder whose item waits on the Reviewer with its window closed. Then the PM
// seat's tell, flagged to its director, and the reports that name the work built outside.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-outside-"));
process.env.OPS_HOME = HOME;
process.env.OPS_BOARD_URL = "http://127.0.0.1:9"; // nothing answers: the CLI's pictures say so
const { keysOf, outsidePrs, outsideWord, outsideList, movedToday, floorLine, ptDay, OUTSIDE_FLOOR } = await import("../outside.ts");
const { seatTrace, outsideByTicket, outsideLines } = await import("../outside-read.ts");
const { newLoop } = await import("../build-loop.ts");
const { saveCrew } = await import("../crew.ts");
const { itemWord, builderSlot } = await import("../../../v2/src/lib/status-dot.ts");
const { tellsIn, beatPmTells, tellLines, readTells } = await import("../pm-tell.ts");
const { render, rollup, writeReport, readReport } = await import("../chain.ts");
const { beatChain } = await import("../chain-beat.ts");
type PrFact = import("../outside.ts").PrFact;
type Ticket = import("../types.ts").Ticket;

const LITT = "Hadrian-MTV/litt", url = (n: number) => `https://github.com/${LITT}/pull/${n}`;
const pr = (n: number, o: Partial<PrFact>): PrFact => ({ repo: LITT, number: n, url: url(n), title: "", branch: "", state: "merged", created: "2026-11-25T20:31:00Z", merged: "2026-11-30T17:22:20Z", ticket: null, ...o });
const PRS: PrFact[] = [
  pr(205, { title: "New Request Form: Christen's items 42–58", branch: "agent/entapps-742-form", ticket: "ENTAPPS-742" }),
  pr(201, { title: "All pages: Christen's items 1–7", branch: "agent/entapps-737-all-pages", ticket: "ENTAPPS-737", merged: "2026-11-28T21:07:01Z" }),
  pr(213, { title: "Request to Be Added: Christen's items 79 and 80", branch: "agent/entapps-746-add-requests", ticket: "ENTAPPS-746", state: "open", merged: null, created: "2026-11-30T18:10:00Z" }),
  pr(211, { title: "[ENTAPPS-1072] Page text", branch: "agent/entapps-293-s2", ticket: "ENTAPPS-1072", state: "open", merged: null, created: "2026-11-30T21:40:00Z" }),
  pr(208, { title: "Follow-up: CodeRabbit's small notes", branch: "agent/v2-minors-cleanup", ticket: null }),
  pr(150, { title: "[ENTAPPS-742] an abandoned try", branch: "agent/entapps-742-old", ticket: "ENTAPPS-742", state: "closed", merged: null }),
];
// 737's task lead opened on 30 Nov at 22:16, after #201 merged; 293's seats were on it from 29 Nov.
const seg = (o: Partial<Ticket["segments"][number]>) => ({ id: `s_${Math.random().toString(36).slice(2, 8)}`, started_at: "2026-11-30T22:16:26Z", ended_at: null, cwd: "/x", ...o }) as Ticket["segments"][number];
const TICKETS = [
  { id: "300", aliases: ["ENTAPPS-737"], segments: [seg({ role: "manager", jira_key: "ENTAPPS-737" })] },
  { id: "301", aliases: ["ENTAPPS-293"], segments: [seg({ seat_id: "seat:ENTAPPS-293:S2:builder", jira_key: "ENTAPPS-293", started_at: "2026-11-29T19:50:00Z" })] },
] as unknown as Ticket[];

test("a PR is on a ticket by its key in the title or the branch; a v2-… branch names no ticket", () => {
  assert.deepEqual([...keysOf(PRS[0])], ["ENTAPPS-742"]);
  assert.deepEqual([...keysOf(PRS[3])].sort(), ["ENTAPPS-1072", "ENTAPPS-293"], "a step branch names its ticket, the title its sub-task");
  assert.deepEqual([...keysOf({ ticket: "ENTAPPS-742", title: "[ENTAPPS-743] New Request Form", branch: "agent/entapps-742-form" })].sort(), ["ENTAPPS-742", "ENTAPPS-743"]);
  assert.deepEqual([...keysOf(PRS[4])], []);
  assert.deepEqual([...keysOf({ ticket: null, title: "Approve works on a ticket that is itself a sub-task (ENTAPPS-831)", branch: "fix/plan-on-subtask" })], [], "a key mentioned in passing (ops-journal #405) isn't the PR's ticket");
  assert.deepEqual([...keysOf({ ticket: null, title: "ENTAPPS-831: staging-only View as", branch: "x" })], ["ENTAPPS-831"], "a key that leads the title is");
});

test("AC-1: a ticket built outside Mission Control (a merged PR on its branch, no seat) reads so on its card: PR #205 merged", () => {
  const o = outsidePrs(["ENTAPPS-742"], PRS, seatTrace("ENTAPPS-742", TICKETS));
  assert.deepEqual(o.map((p) => [p.number, p.state]), [[205, "merged"]], "a closed PR isn't work");
  assert.equal(outsideWord(o), "built outside Mission Control · PR #205 merged");
  assert.equal(outsideList(o), "PR #205 merged 30 Nov");
});

test("a seat that opened after the PR doesn't make it the floor's; a seat before it does; a PR its loop recorded is the floor's", () => {
  assert.equal(outsideWord(outsidePrs(["ENTAPPS-737"], PRS, seatTrace("ENTAPPS-737", TICKETS))), "built outside Mission Control · PR #201 merged", "737's task lead came after #201");
  assert.deepEqual(outsidePrs(["ENTAPPS-293", "ENTAPPS-1072"], PRS, seatTrace("ENTAPPS-293", TICKETS)), [], "293's Builder was on it before #211 opened");
  const l = newLoop("ENTAPPS-746", { repo: "/x/litt", worktree: "/x/litt-746", base: "abc" });
  l.items = [{ key: "ENTAPPS-818", state: "pr-open", queued: "2026-11-30T19:00:00Z", updated: "2026-11-30T19:00:00Z", rounds: [], pr: { number: 213, url: url(213) } }];
  saveCrew({ key: "ENTAPPS-746", workers: [], log: [], loop: l });
  const t = seatTrace("ENTAPPS-746", []);
  assert.ok(t.prs.has(url(213)));
  assert.deepEqual(outsidePrs(["ENTAPPS-746"], PRS, t), []);
});

test("a sub-task's PR counts for its ticket; each ticket once, only the ones with outside work", () => {
  const m = outsideByTicket(["ENTAPPS-725", "ENTAPPS-742", "ENTAPPS-737"], [...PRS, pr(209, { title: "[ENTAPPS-831] cleanup", branch: "agent/entapps-831-x", ticket: "ENTAPPS-831" })], (k) => (k === "ENTAPPS-725" ? ["ENTAPPS-831"] : []), TICKETS);
  assert.deepEqual([...m.keys()], ["ENTAPPS-725", "ENTAPPS-742", "ENTAPPS-737"]);
  assert.deepEqual(outsideLines(["ENTAPPS-742", "ENTAPPS-737", "ENTAPPS-293"], PRS, TICKETS), [`ENTAPPS-742 · ${OUTSIDE_FLOOR} · PR #205 merged 30 Nov`, `ENTAPPS-737 · ${OUTSIDE_FLOOR} · PR #201 merged 28 Nov`]);
  assert.equal(outsideWord([...m.get("ENTAPPS-725")!, ...m.get("ENTAPPS-742")!]), "built outside Mission Control · PR #209 merged · 1 more");
});

test("the header's floor-wide count, today in Pacific time", () => {
  assert.equal(floorLine(3, 8), "3 task leads running in Mission Control · 8 tickets moved outside it today");
  assert.equal(floorLine(1, 1), "1 task lead running in Mission Control · 1 ticket moved outside it today");
  const o = outsidePrs(["ENTAPPS-742"], PRS, { since: null, prs: new Set() });
  assert.equal(ptDay("2026-12-01T05:00:00Z"), "2026-11-30", "9 pm Pacific is still the 30th");
  assert.equal(movedToday(o, "2026-12-01T05:00:00Z"), true);
  assert.equal(movedToday(o, "2026-12-01T09:00:00Z"), false);
});

test("AC-1: a Builder whose item is in review reads 'waiting for the Reviewer', never NOT RUNNING beside an item at work", () => {
  assert.equal(itemWord("in review"), "waiting for the Reviewer");
  assert.equal(itemWord("changes", 1), "fixing round 2");
  assert.equal(itemWord("pr-open", 1, "you"), "PR open, waiting on you");
  assert.equal(itemWord("merged"), "done, merged");
  // Its window closed (ENTAPPS-692 in review, 30 Nov): the hollow ring and the item's words.
  assert.deepEqual(builderSlot("off", null, itemWord("in review")), { dot: "off", word: "waiting for the Reviewer" });
  assert.deepEqual(builderSlot("working", null, itemWord("building")), { dot: "working", word: "working" }, "a window at work shows its light");
  assert.deepEqual(builderSlot("off", "Logged out", itemWord("building")), { dot: "stuck", word: "stuck: Logged out" }, "stuck still wins");
  assert.deepEqual(builderSlot("off", null, null), { dot: "off", word: "not running" }, "no item: the window's state, as before");
});

// ── the tell, flagged ───────────────────────────────────────────────────────
const line = (ts: string, name: string, input: Record<string, unknown>, side = false) => JSON.stringify({ type: "assistant", timestamp: ts, isSidechain: side, message: { content: [{ type: "tool_use", name, input }] } });
const inRepo = (f: string) => f.startsWith("/Users/x/repos/");

test("a PM's tells: Agent-tool builders and its own code in a repo worktree; research, its notes and a subagent's own turns aren't", () => {
  const t = tellsIn([
    line("2026-11-25T20:31:00Z", "Agent", { description: "V2 742+743 New Request Form items", subagent_type: "general-purpose", prompt: "Build it in the worktree" }),
    line("2026-11-25T20:32:00Z", "Agent", { description: "Fix #205's 2 Majors", prompt: "…" }),
    line("2026-11-25T20:33:00Z", "Agent", { description: "Verify 56 Done items against the memo", subagent_type: "Explore", prompt: "open a PR" }),
    line("2026-11-25T20:34:00Z", "Agent", { description: "Diff Christen transcript vs Jira", subagent_type: "general-purpose", prompt: "compare" }),
    line("2026-11-25T04:21:00Z", "Edit", { file_path: "/Users/x/repos/litt-831/backend/internal/api/middleware.go" }),
    line("2026-11-25T04:22:00Z", "Write", { file_path: "/Users/x/.ops/artifacts/211/digest.html" }),
    line("2026-11-25T04:23:00Z", "Bash", { command: "git -C /Users/x/repos/litt-831 commit -m 'x'" }),
    line("2026-11-25T04:24:00Z", "Bash", { command: "gh pr merge 205 --squash" }),
    line("2026-11-25T04:24:30Z", "Bash", { command: "cd ~/repos/litt-590/backend && DB=\"postgres://u:s3cret@localhost/x\" go test ./... && git push -q origin HEAD" }),
    line("2026-11-25T04:25:00Z", "Edit", { file_path: "/Users/x/repos/litt-742/web/form.tsx" }, true),
  ], inRepo);
  assert.deepEqual(t.map((x) => [x.kind, x.what]), [
    ["agent", "V2 742+743 New Request Form items"], ["agent", "Fix #205's 2 Majors"],
    ["code", "/Users/x/repos/litt-831/backend/internal/api/middleware.go"], ["code", "git commit in litt-831"], ["code", "git push in litt-590"],
  ]);
  assert.ok(t.every((x) => !x.what.includes("s3cret")), "a command's text, and any secret in it, never leaves the transcript");
});

test("the tell goes to its director's inbox once a day per PM and kind, flagged not blocked; ops chain lists the week's", () => {
  const ref = path.join(HOME, "pm-292.jsonl");
  fs.writeFileSync(ref, [line("2026-11-30T17:16:00Z", "Agent", { description: "Build ENTAPPS-746 items 79–80" }), line("2026-11-25T20:02:00Z", "Agent", { description: "Build V2 section 737" })].join("\n") + "\n");
  const posts: { seat: string; key: string; text: string }[] = [];
  const io = { pms: [{ epic: "ENTAPPS-292", ref }], deptOf: () => "legal", post: (seat: string, m: { key: string; text: string }) => (posts.push({ seat, ...m }), true), inRepo, at: "2026-11-30T21:00:00Z" };
  assert.deepEqual(beatPmTells(io), ["ENTAPPS-292 agent ×1 → director.legal"], "the 25 Nov one is kept, not said: only the last day's");
  assert.equal(posts[0].seat, "director.legal");
  assert.match(posts[0].text, /Flag, not a block: the ENTAPPS-292 project manager sent 1 Agent-tool subagent to build/);
  assert.match(posts[0].text, /r_oi1t27g9/);
  // Later the same day: read from where it stopped, kept, not said again.
  fs.appendFileSync(ref, line("2026-11-30T18:00:00Z", "Agent", { description: "Fix #209's SQL-injection Major" }) + "\n");
  assert.deepEqual(beatPmTells(io), []);
  assert.equal(posts.length, 1);
  assert.equal(readTells().flags.length, 3);
  assert.deepEqual(tellLines("legal", "2026-11-30T21:00:00Z"), [
    "- 2026-11-30 · ENTAPPS-292 project manager · 2 Agent-tool builders: Build ENTAPPS-746 items 79–80; Fix #209's SQL-injection Major",
    "- 2026-11-25 · ENTAPPS-292 project manager · 1 Agent-tool builder: Build V2 section 737",
  ]);
  assert.deepEqual(tellLines("people-ops", "2026-11-30T21:00:00Z"), []);
});

test("the director's and the VP's reports name the work built outside the floor: a roll-up carries it, and it reads out", () => {
  const out = [`ENTAPPS-742 · ${OUTSIDE_FLOOR} · PR #205 merged 30 Nov`];
  writeReport({ level: "manager", scope: "ENTAPPS-742", at: "2026-11-30T20:00:00Z", by: "agent", health: "on-track", headline: "Form shipped", moved: [], next: [], blocked: [], needsLannon: [] });
  const asked = new Map<string, string>();
  beatChain({ deptKeys: (d) => (d === "legal" ? ["ENTAPPS-742"] : []), depts: ["legal"], window: () => null, tell: () => false, asked, outside: (level) => (level === "director" || level === "vp" ? out : []), at: "2026-11-30T21:00:00Z" }, "ops");
  assert.deepEqual(readReport("director", "legal")?.outside, out);
  assert.deepEqual(readReport("vp", "all")?.outside, out);
  assert.match(render(readReport("director", "legal"), "Director · Legal"), /built outside the floor \(1\): ENTAPPS-742 · built outside the floor · PR #205 merged 30 Nov/);
  assert.equal(rollup("director", "legal", []).outside, undefined, "nothing outside: nothing said");
});

test("ops chain pm says when it can't check (the app is down), and names the PM tells for its director", async () => {
  const { chainPicture } = await import("../../cli/briefs.ts");
  const d = chainPicture("director", "legal");
  assert.match(d, /## Built outside the floor/);
  assert.match(d, /The app on :3010 didn't answer/);
  assert.match(d, /## Project managers building themselves \(flagged, never blocked: playbook rule r_oi1t27g9/);
  assert.match(d, /ENTAPPS-292 project manager · \d+ Agent-tool builders?|\(None seen\.\)/, "the last 7 days of tells, from the beat above");
});
