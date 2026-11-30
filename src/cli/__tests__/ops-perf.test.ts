// `ops perf --base` and `ops pr gate`'s Speed line through the real `ops` (gh#390). `next` is a fake (MC_NEXT_BIN)
// whose routes answer after the delays in the measured commit's v2/slow.json: the PR slows /api/flow past its
// budget and /api/director by more than 25%; slower_min_ms is wide, so the cli path's start-up noise never flags it. gh is a fake too. The "real" ~/.ops has a token, a webhook and
// secrets; the app sees a copy without them, and the real one and the checkout are left as they were.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-perf-cli-")), REPO = path.join(HOME, "mc"), BIN = path.join(HOME, "bin"), REAL = path.join(HOME, ".ops");
const OPS = path.join(import.meta.dirname, "..", "ops.ts"), LOG = path.join(HOME, "next.log");
const git = (...a: string[]) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (root: string, f: string, s: string) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
const run = (...args: string[]) => {
  try { return { code: 0, out: execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...process.env, HOME, OPS_HOME: REAL, MC_NEXT_BIN: path.join(BIN, "next.mjs"), PERF_TEST_LOG: LOG, JIRA_TOKEN: "real-token", OPS_WORKER: "w1", PATH: `${BIN}:${process.env.PATH}` }, cwd: HOME, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 }), err: "" }; }
  catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: x.stdout, err: x.stderr }; }
};
type Seen = { cmd: string; cwd: string; root: string; home: string; files: string[]; env: Record<string, string | null> };
const seen = (): Seen[] => { try { return fs.readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Seen); } catch { return []; } };
/** Every file under a folder with its size and mtime: what "left as it was" compares. */
const snap = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true, recursive: true }).map((e) => { const p = path.join(e.parentPath, e.name), s = fs.lstatSync(p); return `${path.relative(d, p)} ${s.size} ${s.mtimeMs}`; }).sort();

fs.mkdirSync(BIN, { recursive: true });
// The fake next: build writes what it was given to the log; start serves each path after the tree's delay.
fs.writeFileSync(path.join(BIN, "next.mjs"), `import fs from "node:fs"; import http from "node:http"; import path from "node:path";
const [cmd, , port] = process.argv.slice(2), env = process.env;
if (cmd === "build") {
  const cfg = fs.readFileSync("next.config.ts", "utf8");
  fs.appendFileSync(env.PERF_TEST_LOG, JSON.stringify({ cmd, cwd: process.cwd(), root: /root: .*/.exec(cfg)[0], home: env.OPS_HOME, files: fs.readdirSync(env.OPS_HOME, { recursive: true }).sort(),
    env: Object.fromEntries(["OPS_PREVIEW", "JIRA_URL", "PM_JIRA_URL", "JIRA_TOKEN", "OPS_WORKER", "MC_PORT", "OPS_BOARD_URL", "MC_DIST"].map((k) => [k, env[k] ?? null])) }) + "\\n");
  fs.mkdirSync(env.MC_DIST, { recursive: true }); fs.writeFileSync(path.join(env.MC_DIST, "BUILD_ID"), "x");
  process.exit(0);
}
const slow = JSON.parse(fs.readFileSync("slow.json", "utf8"));
http.createServer((req, res) => { const p = req.url.split("?")[0], d = p === "/api/app" ? 0 : slow[p]; if (d === undefined) { res.writeHead(404); return res.end(); } setTimeout(() => { res.writeHead(200); res.end("{}"); }, d); }).listen(Number(port), "127.0.0.1");
`);
fs.writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\ncase "$1 $2" in\n  "pr view") cat "${HOME}/pr.json" ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });

// The real ~/.ops, with what must never reach the app.
for (const f of ["jira.token", "jira.url", "teams-digest.webhook", "secrets/nexus.token", "digests/teams/webhook-test.url"]) put(REAL, f, "secret");
for (const f of ["projects.json", "tickets/001.json", "plans/ENT-1.json"]) put(REAL, f, "{}");

fs.mkdirSync(REPO, { recursive: true });
execFileSync("git", ["init", "-q", "-b", "main", REPO]);
git("config", "user.email", "t@t"); git("config", "user.name", "t");
put(REPO, ".gitignore", "/v2/.perf/\n");
put(REPO, "docs/latency-budget.json", JSON.stringify({ samples: 3, apart_ms: 0, slower: 0.25, slower_min_ms: 300, keys: { MS: "15" }, paths: [
  { id: "/api/flow", kind: "get", path: "/api/flow", ms: 100 },
  { id: "/api/director", kind: "get", path: "/api/director", ms: 900 },
  { id: "ops nap", kind: "cli", argv: ["nap", "<MS>"], ms: 2000 },
] }));
put(REPO, "v2/next.config.ts", 'import path from "node:path";\nexport default { turbopack: { root: path.join(__dirname, "..") } };\n');
put(REPO, "src/cli/ops.ts", "setTimeout(() => {}, Number(process.argv[3]));\n");
put(REPO, "v2/slow.json", JSON.stringify({ "/api/flow": 5, "/api/director": 20 }));
git("add", "-A"); git("commit", "-q", "-m", "main");
const BASE = git("rev-parse", "HEAD");
git("checkout", "-q", "-b", "issue/9-slow");
put(REPO, "v2/slow.json", JSON.stringify({ "/api/flow": 150, "/api/director": 420 }));
git("commit", "-q", "-am", "the PR slows two paths");
const HEAD = git("rev-parse", "HEAD");
const before = snap(REAL);

test("ops perf --base: the checkout and the base, each built and started apart; the slowed paths flagged; nothing left behind", () => {
  const r = run("perf", "--base", BASE, "--repo", REPO);
  assert.equal(r.code, 1, r.err);
  const lines = r.out.trim().split("\n");
  assert.match(lines[0], new RegExp(`at ${HEAD.slice(0, 7)} \\(the checkout as it is\\) against ${BASE.slice(0, 7)}: warm median of 3`));
  assert.match(lines[1], /^path\s+median\s+base\s+change\s+budget$/);
  assert.match(lines[2], /^\/api\/flow\s+\d{3,} ms\s+\d+ ms\s+\+\d+%\s+100 ms {2}OVER$/);
  assert.match(lines[3], /^\/api\/director\s+\d{3} ms\s+\d+ ms\s+\+\d+%\s+900 ms {2}SLOWER$/);
  assert.match(lines[4], /^ops nap\s+\d+ ms\s+\d+ ms\s+[+-]?\d+%\s+2000 ms {2}pass$/);
  assert.match(lines[5], /^2 of 3 paths flagged( \(machine busy: load [\d.]+ on \d+ cores, so a flag may be noise\))?$/);
  const [head, base] = seen().sort((a, b) => a.cwd.length - b.cwd.length);
  // Head is the checkout itself; base a worktree inside it with its Turbopack root moved to the checkout.
  assert.equal(fs.realpathSync(head.cwd), fs.realpathSync(path.join(REPO, "v2")));
  assert.match(base.cwd, /\/v2\/\.perf\/wt-[0-9a-f]{12}-\d+\/v2$/);
  assert.equal(head.root, 'root: path.join(__dirname, "..") } };');
  assert.match(base.root, /^root: "\/.*\/mc" \} \};$/);
  for (const s of [head, base]) {
    assert.notEqual(s.home, REAL);
    assert.ok(s.home.startsWith(fs.realpathSync(os.tmpdir())) || s.home.startsWith(os.tmpdir()), s.home);
    assert.deepEqual(s.files, ["plans", "plans/ENT-1.json", "projects.json", "tickets", "tickets/001.json", "digests", "digests/teams"].sort());
    assert.deepEqual([s.env.OPS_PREVIEW, s.env.JIRA_URL, s.env.PM_JIRA_URL, s.env.JIRA_TOKEN, s.env.OPS_WORKER], ["1", "http://127.0.0.1:9", "http://127.0.0.1:9", null, null]);
    assert.notEqual(s.env.MC_PORT, "3010");
    assert.equal(s.env.OPS_BOARD_URL, `http://127.0.0.1:${s.env.MC_PORT}`);
    assert.equal(fs.existsSync(s.home), false, "the scratch home is removed");
  }
  assert.equal(git("worktree", "list").split("\n").length, 1);
  assert.deepEqual(fs.readdirSync(path.join(REPO, "v2", ".perf")), []);
  assert.equal(git("status", "--porcelain"), "");
  assert.deepEqual(snap(REAL), before);
});

test("ops pr gate on a merged PR: the Speed line, head against base, flags both; a second gate reads the kept result", () => {
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "issue/9-slow", "-m", "Merge pull request #7");
  fs.writeFileSync(path.join(HOME, "pr.json"), JSON.stringify({ number: 7, url: "https://example.test/pr/7", body: "", state: "MERGED", headRefOid: HEAD, baseRefName: "main", baseRefOid: BASE, mergeCommit: { oid: git("rev-parse", "HEAD") } }));
  fs.rmSync(LOG, { force: true });
  const r = run("pr", "gate", "7", "--repo", REPO);
  assert.equal(r.code, 0, r.err);
  const speed = r.out.split("\n").filter((l) => /^- Speed|^ {2}- `(\/api|ops nap)/.test(l));
  assert.match(speed[0], /^- Speed: 2 of 3 paths flagged \(warm median of 3, head against base(; machine busy: [^)]*)?\)$/);
  assert.match(speed[1], /^ {2}- `\/api\/flow` \d{3,} ms against \d+ ms \(\+\d+%\), budget 100 ms · \*\*over budget\*\*$/);
  assert.match(speed[2], /^ {2}- `\/api\/director` \d{3} ms against \d+ ms \(\+\d+%\), budget 900 ms · \*\*slower than base\*\*$/);
  assert.match(speed[3], /^ {2}- `ops nap` \d+ ms against \d+ ms \([+-]?\d+%\), budget 2000 ms$/);
  assert.ok(r.out.indexOf("- Speed") > r.out.indexOf("- Blueprint check") && r.out.indexOf("- Speed") < r.out.indexOf("<!-- /ops pr gate -->"));
  // Both from worktrees at the PR's commits, both gone after.
  assert.deepEqual(seen().map((s) => /\/v2\/\.perf\/wt-([0-9a-f]{12})-/.exec(s.cwd)?.[1]).sort(), [BASE.slice(0, 12), HEAD.slice(0, 12)].sort());
  assert.equal(git("worktree", "list").split("\n").length, 1);
  const j = JSON.parse(run("pr", "gate", "7", "--repo", REPO, "--json").out);
  assert.deepEqual(j.speed.rows.map((x: { flag: string }) => x.flag), ["over", "slower", "pass"]);
  assert.equal(seen().length, 2, "the second gate built nothing");
  assert.equal(run("pr", "gate", "7", "--repo", REPO, "--no-speed").out.split("\n").find((l) => l.startsWith("- Speed")), "- Speed: not measured (--no-speed)");
  // The gate's own import-graph cache (gh#363) is the only thing added; the Speed line touched nothing.
  assert.deepEqual(snap(REAL).filter((l) => !l.startsWith("cache")), before);
});

test("a head with no budget of its own is measured by the checkout's, and the Speed line says so", () => {
  git("checkout", "-q", "-b", "issue/10-old", BASE);
  git("rm", "-q", "docs/latency-budget.json");
  git("commit", "-q", "-m", "a PR from before the budget");
  const head = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  fs.writeFileSync(path.join(HOME, "pr.json"), JSON.stringify({ number: 8, url: "https://example.test/pr/8", body: "", state: "OPEN", headRefOid: head, baseRefName: "main", baseRefOid: git("rev-parse", "main"), mergeCommit: null }));
  const r = run("pr", "gate", "8", "--repo", REPO);
  assert.equal(r.code, 0, r.err);
  const speed = r.out.split("\n").filter((l) => /^- Speed|^ {2}- `(\/api|ops nap)/.test(l));
  assert.match(speed[0], /^- Speed: (all 3 paths within budget|\d of 3 paths flagged) \(warm median of 3, head against base; head has no budget, so the checkout's(; machine busy: [^)]*)?\)$/);
  assert.deepEqual(speed.slice(1).map((l) => /`([^`]+)`/.exec(l)![1]), ["/api/flow", "/api/director", "ops nap"]);
  assert.equal(git("worktree", "list").split("\n").length, 1);
});
