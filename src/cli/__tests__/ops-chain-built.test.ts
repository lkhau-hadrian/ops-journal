// gh#491, through the real `ops`: `ops chain pm <EPIC>` counts what's built. A seeded ticket with ten
// sub-tasks, six Done in Jira, one merged on GitHub and one on its epic's master plan reads "built
// 8/10 · Jira 6/10"; once Jira catches up, "8/10". A scratch ~/.ops, a fake Jira, board and PR list (curl), a fake gh.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ops-chain-built-")));
const BIN = path.join(HOME, "bin"), H = path.join(HOME, ".ops"), FIX = path.join(HOME, "fixtures.json");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
for (const d of [BIN, path.join(H, "crew"), path.join(H, "plans")]) fs.mkdirSync(d, { recursive: true });
const fake = (name: string, body: string) => { fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(BIN, name), 0o755); };

const EPIC = "ENT-700", T = "ENT-737", KEYS = Array.from({ length: 10 }, (_, i) => `ENT-${1081 + i}`);
const row = (key: string, isEpic = false) => ({ key, title: isEpic ? "Controlled files" : "Controlled request documents", status: "In Progress", statusCategory: "indeterminate", owner: "", epic: isEpic ? "" : EPIC, isEpic, planStart: "", planEnd: "", blockedBy: [] });
const seed = (done: number) => fs.writeFileSync(FIX, JSON.stringify({
  board: { tasks: [row(T)], epics: [row(EPIC, true)] },
  // gh via the app, titles as parsePrs leaves them ([KEY] stripped, ticket from it): ENT-1087 merged; S3's PR names no key, so its ticket is the branch's and nothing counts.
  prs: { prs: [{ repo: "o/litt", number: 217, url: "u217", title: "S1: the ADR", branch: "agent/ent-737-s1", state: "merged", created: "", merged: "2026-11-30T19:00:00Z", ticket: "ENT-1087" },
    { repo: "o/litt", number: 219, url: "u219", title: "S3: no key", branch: "agent/ent-737-s3", state: "merged", created: "", merged: "2026-11-30T19:00:00Z", ticket: "ENT-737" }] },
  subs: KEYS.map((key, i) => ({ key, fields: { parent: { key: T }, labels: [], status: { statusCategory: { key: i < done ? "done" : "indeterminate" } } } })),
}));
seed(6);
// The epic's master plan: S2 carries ENT-1088 and has merged on the floor.
const step = (id: string, subtasks: string[]) => ({ id, title: id, subtask: subtasks[0], subtasks, depends_on: [], criteria: ["works"], touches: [] });
fs.writeFileSync(path.join(H, "plans", `${EPIC}.json`), JSON.stringify({ key: EPIC, revision: 1, status: "approved", written: "2026-11-30T00:00:00Z", summary: "the phases", steps: [step("S2", ["ENT-1088"])], design: { parts: [], links: [], machines: [] }, questions: [], approved: { at: "2026-11-30T00:00:00Z", by: "lannon", words: "go" }, changes: [] }));
const item = { key: "ENT-1088", state: "merged", queued: "", updated: "2026-11-30T19:00:00Z", rounds: [], pr: { number: 218, url: "u218", merged: "2026-11-30T19:00:00Z" } };
fs.writeFileSync(path.join(H, "crew", `${EPIC}.json`), JSON.stringify({ key: EPIC, workers: [], log: [], plan: { since: "2026-11-30T00:00:00Z", because: "go", steps: { S2: { branch: "agent/ent-700-s2", worktree: "", repo: "", base: "", seats: {}, items: [item] } } } }));

// curl: the board and the app's PR list (no status line), and Jira's search (its status code last, as -w asks).
fs.writeFileSync(path.join(HOME, "curl.mjs"), `import fs from "node:fs";
const a = process.argv.slice(2), u = a.at(-1), f = JSON.parse(fs.readFileSync(${JSON.stringify(FIX)}, "utf8")), w = a.includes("-w");
const say = (body, code = 200) => process.stdout.write(JSON.stringify(body) + (w ? "\\n" + code : ""));
if (u.includes("/api/pm/legal/board")) say(f.board);
else if (u.includes("/api/pm/departments")) say({ departments: [] });
else if (u.includes("/api/pm/")) say({ tasks: [] });
else if (u.includes("/api/prs")) say(f.prs);
else if (u.includes("/rest/api/2/search")) say({ issues: f.subs, total: f.subs.length });
else say({}, 404);`);
fake("curl", `exec node ${JSON.stringify(path.join(HOME, "curl.mjs"))} "$@"`);
fake("gh", "exit 1");

const env = { ...process.env, HOME, OPS_HOME: H, OPS_BOARD_URL: "http://board.test", JIRA_URL: "https://jira.test", JIRA_TOKEN: "t", PATH: `${BIN}:${process.env.PATH}`, OPS_ROLE: "", OPS_CHAIN_SCOPE: "", OPS_SEAT: "", OPS_WORKER: "" };
const chain = () => execFileSync("node", ["--no-warnings", OPS, "chain", "pm", EPIC], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
const line = (s: string) => s.split("\n").find((l) => l.includes(`${T} · Controlled request documents`)) ?? "";

test("AC-3: ops chain pm counts what's built, Jira's Done after it; one number once Jira catches up", () => {
  const before = chain();
  assert.match(line(before), /· sub-tasks built 8\/10 · Jira 6\/10/, line(before) || before.slice(0, 600));
  assert.match(before, new RegExp(`## ${EPIC} · Controlled files: 1 ticket in the project · open tickets' sub-tasks built 8/10 · Jira 6/10`));
  seed(8);
  const after = chain();
  assert.match(line(after), /· In Progress · sub-tasks 8\/10:/, line(after));
  assert.doesNotMatch(after, /Jira 8\/10/);
});
